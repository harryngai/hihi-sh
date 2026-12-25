// ---
// name: remote-ui.test.mjs
// description: Exercise Remote chat rendering with simulated Pi WebSocket events.
// version: 1.1.0
// updated: 2026.12.24
// ---
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../remote/ui.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

// Run the page's own message handler without a browser, network or Pi credentials.
async function openChat() {
  const rows = [], sent = [], copied = [];
  const saved = new Map([['hihi_last_container', 'test']]);
  const chat = {
    contains: node => rows.includes(node), querySelectorAll: () => [],
    set innerHTML(_) { rows.length = 0; },
    querySelector: () => null,
    appendChild: el => rows.push(el),
  };
  function control() {
    const events = {};
    return {
      addEventListener(name, fn) { (events[name] ||= []).push(fn); },
      fire(name, target) { for (const fn of events[name]) fn({ target }); },
      setAttribute() {}, appendChild() {}, append() {}, replaceChildren() {}, focus() {},
      querySelectorAll: () => [], style: { setProperty() {} }, classList: { toggle() {}, remove() {}, contains: () => false },
      showModal() { this.open = true; }, close() { this.open = false; this.fire('close'); },
    };
  }
  const elements = new Map([['chat', chat]]);
  function el(id) {
    if (!elements.has(id)) elements.set(id, control());
    return elements.get(id);
  }
  const window = control();
  const document = {
    ...control(), documentElement: control(), createElement: control, getElementById: el,
    createRange: () => ({ selectNodeContents() {}, setEnd() {}, toString: () => '' }),
  };
  function pick(text, action) {
    const root = { nodeType: 1, closest: () => rows[0] };
    rows[0].id = 'pi-123';
    window.getSelection = () => ({ rangeCount: 1, toString: () => text, removeAllRanges() {},
      getRangeAt: () => ({ commonAncestorContainer: root, toString: () => text }) });
    document.fire('selectionchange');
    el('pickBar').fire('click', { id: action });
  }
  let socket;
  runInNewContext(script, {
    document, window, navigator: { clipboard: { writeText: text => copied.push(text) } },
    location: { protocol: 'http:', host: 'localhost' },
    localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) },
    fetch: async () => ({ ok: true, json: async () => ({ sessions: [{ name: 'test' }] }) }),
    WebSocket: class { constructor() { socket = this; this.readyState = 1; } send(raw) { sent.push(JSON.parse(raw)); } },
    clearTimeout, setTimeout() {}, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  });
  await new Promise(setImmediate);
  return { rows, el, pick, sent, copied, rpc: event => socket.onmessage({ data: JSON.stringify(event) }) };
}

test('reply keeps the draft and sends command-like text only as an explicitly submitted quote', async () => {
  const { rpc, el, pick, sent } = await openChat();
  rpc({ type: 'message_end', message: { role: 'assistant', content: 'Example' } });
  el('input').innerText = '!my draft';
  pick('!example\n/bash example', 'pickReply');
  assert.equal(el('input').innerText, '!my draft');
  assert.equal(sent.length, 0);
  el('sendBtn').fire('click');
  assert.equal(sent[0].type, 'prompt');
  assert.equal(sent[0].message, '> !example\n> /bash example\n\n!my draft');
  assert.equal(el('quoteBar').hidden, true);
});

test('highlights are explicit, deduplicated, scoped to the chat and copied together', async () => {
  const { rpc, el, pick, copied, sent } = await openChat();
  const session = sessionId => rpc({ type: 'response', success: true, command: 'get_state', data: { sessionId } });
  session('one');
  rpc({ type: 'message_end', message: { role: 'assistant', timestamp: 123, content: 'Some text' } });
  pick('Not saved', 'pickCopy');
  assert.equal(copied.pop(), 'Not saved');
  pick('筆記', 'pickMark');
  pick('筆記', 'pickMark');
  pick('Second\nline', 'pickMark');
  pick('Private', 'pickReply');
  session('two');
  assert.equal(el('noteCount').textContent, 0);
  assert.equal(el('quoteBar').hidden, true);
  session('one');
  assert.equal(el('noteCount').textContent, 2);
  el('notesBtn').onclick();
  el('noteCopy').onclick();
  assert.equal(copied.pop(), '# Highlights\n\n**Pi**\n\n> 筆記\n\n---\n\n**Pi**\n\n> Second\n> line\n');
  assert.equal(sent.length, 0);
});

test('an empty 429 reply is visible once, live and after loading history', async () => {
  const { rows, rpc } = await openChat();
  const message = { role: 'assistant', content: [], stopReason: 'error',
    errorMessage: '429 Monthly allowance reached.\n<details> & **instructions**' };
  rpc({ type: 'message_end', message });
  rpc({ type: 'turn_end', message });
  rpc({ type: 'agent_end', messages: [message] });
  rpc({ type: 'agent_settled' });
  assert.equal(rows.length, 1);
  const rendered = rows[0].innerHTML;
  assert.match(rendered, /429 Monthly allowance reached\.\n&lt;details&gt; &amp; \*\*instructions\*\*/);
  rpc({ type: 'response', command: 'get_messages', success: true, data: { messages: [message] } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].innerHTML, rendered);
});

test('a failure keeps pending text and reports missing details without flagging normal stops or aborts', async () => {
  const { rows, rpc } = await openChat();
  const end = (stopReason, content, errorMessage) => rpc({ type: 'message_end',
    message: { role: 'assistant', stopReason, content, errorMessage } });
  rpc({ type: 'message_start', message: { role: 'assistant' } });
  rpc({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Partial reply' } });
  end('error', []);
  end('aborted', [], 'Request was aborted');
  end('stop', [{ type: 'text', text: 'Done' }]);
  assert.equal(rows.length, 3);
  assert.match(rows[0].innerHTML, /Partial reply/);
  assert.match(rows[1].innerHTML, /Error:/);
  assert.match(rows[2].innerHTML, /Done/);
});
