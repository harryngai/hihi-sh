/**
 * ---
 * name: session-title.test
 * description: Unit tests for AI session title extraction, sanitization, manual rename protection, and throttled backfill.
 * version: "1.1.0"
 * updated: "2026.12.30"
 * ---
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  sanitizeTitle,
  compactSnippet,
  extractExchangeFromEntries,
  parseSessionLines,
  resolveTitleModel,
  appendSessionNameIfEmpty,
  backfillUntitledSessions,
} from '../agents/extensions/session-title.ts';

test('sanitizeTitle strips quotes, prefixes, newlines, and trailing punctuation', () => {
  assert.equal(sanitizeTitle('Title: "Fix Docker build cache"\nExtra line'), 'Fix Docker build cache');
  assert.equal(sanitizeTitle('標題：「修正登入驗證錯誤」。'), '修正登入驗證錯誤');
  assert.equal(sanitizeTitle('  # - Refactor auth middleware!  '), 'Refactor auth middleware');
  assert.equal(sanitizeTitle('   \n   '), '');
  assert.equal(sanitizeTitle('a'.repeat(80)).length, 60);
});

test('compactSnippet replaces fenced code blocks and normalizes whitespace', () => {
  const input = 'Check this:\n```js\nconst x = 1;\n```\nPlease fix it.';
  assert.equal(compactSnippet(input), 'Check this: [code] Please fix it.');
});

test('extractExchangeFromEntries reads first user/assistant pair and detects session_info name', () => {
  const entries = [
    { type: 'session', id: 's1' },
    { type: 'message', id: 'm1', message: { role: 'user', content: [{ type: 'text', text: 'How do I deploy?' }] } },
    { type: 'message', id: 'm2', message: { role: 'assistant', content: 'Run the release script.' } },
    { type: 'message', id: 'm3', message: { role: 'user', content: 'Second question' } },
    { type: 'session_info', id: 'i1', name: 'Manual Name' },
  ];
  const ex = extractExchangeFromEntries(entries);
  assert.equal(ex.user, 'How do I deploy?');
  assert.equal(ex.assistant, 'Run the release script.');
  assert.equal(ex.hasName, true);
  assert.equal(ex.name, 'Manual Name');
  assert.equal(ex.lastId, 'i1');
});

test('appendSessionNameIfEmpty writes session_info only when unnamed', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hihi-title-'));
  try {
    const file = path.join(dir, 'chat-1.jsonl');
    const lines = [
      JSON.stringify({ type: 'message', id: 'u1', message: { role: 'user', content: 'Explain TLS' } }),
      JSON.stringify({ type: 'message', id: 'a1', message: { role: 'assistant', content: 'TLS encrypts traffic.' } }),
    ];
    await fs.writeFile(file, lines.join('\n') + '\n', 'utf8');

    const first = await appendSessionNameIfEmpty(file, '"TLS Encryption Overview."');
    assert.equal(first, true);

    const parsed = parseSessionLines(await fs.readFile(file, 'utf8'));
    const info = parsed.at(-1);
    assert.equal(info.type, 'session_info');
    assert.equal(info.name, 'TLS Encryption Overview');
    assert.equal(info.parentId, 'a1');

    // Manual or existing name must never be overwritten
    const second = await appendSessionNameIfEmpty(file, 'Should Not Overwrite');
    assert.equal(second, false);
    const parsedAfter = parseSessionLines(await fs.readFile(file, 'utf8'));
    assert.equal(parsedAfter.length, 3);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('resolveTitleModel prefers openai-codex/gpt-6.3-astra when authenticated and falls back to ctx.model', () => {
  const preferred = { provider: 'openai-codex', id: 'gpt-6.3-astra' };
  const active = { provider: 'github-copilot', id: 'gemini-helium' };

  const picked = resolveTitleModel({
    model: active,
    modelRegistry: {
      find: (p, id) => (p === 'openai-codex' && id === 'gpt-6.3-astra' ? preferred : null),
      hasConfiguredAuth: () => true,
    },
  });
  assert.deepEqual(picked, preferred);

  const fallback = resolveTitleModel({
    model: active,
    modelRegistry: {
      find: () => preferred,
      hasConfiguredAuth: () => false,
    },
  });
  assert.deepEqual(fallback, active);
});

test('backfillUntitledSessions skips active/named/incomplete files and enforces maxItems', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hihi-backfill-'));
  try {
    const writeSession = async (name, records, mtimeOffsetMs) => {
      const full = path.join(dir, name);
      await fs.writeFile(full, records.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8');
      const t = new Date(Date.now() - mtimeOffsetMs);
      await fs.utimes(full, t, t);
      return full;
    };

    const pair = (u, a) => [
      { type: 'message', id: 'u1', message: { role: 'user', content: u } },
      { type: 'message', id: 'a1', message: { role: 'assistant', content: a } },
    ];

    await writeSession('active.jsonl', pair('active prompt', 'active reply'), 100);
    await writeSession('named.jsonl', [...pair('old prompt', 'old reply'), { type: 'session_info', id: 'i1', name: 'Keep Me' }], 200);
    await writeSession('incomplete.jsonl', [{ type: 'message', id: 'u1', message: { role: 'user', content: 'only user' } }], 300);
    const f1 = await writeSession('old-1.jsonl', pair('first old', 'first reply'), 400);
    const f2 = await writeSession('old-2.jsonl', pair('second old', 'second reply'), 500);
    await writeSession('old-3.jsonl', pair('third old', 'third reply'), 600);

    const calls = [];
    const attempted = new Set();
    const controller = new AbortController();
    const renamed = await backfillUntitledSessions({
      sessionDir: dir,
      activeFile: path.join(dir, 'active.jsonl'),
      attempted,
      maxItems: 2,
      stepDelayMs: 0,
      signal: controller.signal,
      generate: async (ex) => {
        calls.push(ex.user);
        return ex.user === 'first old' ? 'First Summary' : '';
      },
    });

    assert.deepEqual(calls, ['first old', 'second old']);
    assert.equal(renamed, 1);

    const ex1 = extractExchangeFromEntries(parseSessionLines(await fs.readFile(f1, 'utf8')));
    const ex2 = extractExchangeFromEntries(parseSessionLines(await fs.readFile(f2, 'utf8')));
    assert.equal(ex1.name, 'First Summary');
    assert.equal(ex2.hasName, false);
    assert.equal(attempted.has('old-1.jsonl'), true);
    assert.equal(attempted.has('old-2.jsonl'), true);
    assert.equal(attempted.has('old-3.jsonl'), false);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
