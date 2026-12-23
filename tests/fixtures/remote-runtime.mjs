#!/usr/bin/env node
// ---
// name: remote-runtime.mjs
// description: Isolated Docker, Pi and Gemini stand-ins for local Remote Hub integration tests.
// version: 1.0.0
// updated: 2026.12.23
// ---
import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';

const emit = data => console.log(JSON.stringify(data));
const args = process.argv.slice(2);
const key = 'offline-fixture-only';
if (basename(process.argv[1]) === 'pi') {
  assert.deepEqual(args.slice(0, 6), ['auth', 'check', '--provider', 'google', '--no-refresh', '--json']);
  if (process.env.MISSING_GOOGLE) process.exit(1);
  emit({ status: 'ready', authType: 'api_key', credentials: args.includes('--credentials') ? key : undefined });
} else if (args[0] === 'ps') {
  assert.ok(args.includes('label=hihi.remote=1') && args.includes('label=hihi.owner=fixture'));
  for (const n of ['1', '2']) console.log(`hihi-cli-0000${n}\tUp\t/fixture/project-${n}\t${n.repeat(64)}`);
} else if (args[3] === 'pi') {
  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    const { type, id, message } = JSON.parse(line);
    if (type === 'prompt') {
      emit({ type: 'agent_start' });
      emit({ type: 'message_end', message: { role: 'user', content: message } });
      emit({ type: 'tool_execution_start', toolName: 'check', toolCallId: 'demo' });
      emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: 'Tests passed.' } });
      emit({ type: 'agent_end' });
    } else emit({ type: 'response', id, command: type, success: true, data: {} });
  }
} else {
  const [cmd, flag, id, node, mode, opt, source, action, lang] = args;
  assert.deepEqual([cmd, flag, node, mode, opt], ['exec', '-i', 'node', '--input-type=module', '--eval']);
  assert.ok(['1'.repeat(64), '2'.repeat(64)].includes(id));
  if (id.startsWith('2')) process.env.MISSING_GOOGLE = '1';
  assert.equal(args.length, 9);
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    assert.equal(u.origin, 'https://generativelanguage.googleapis.com');
    assert.equal(init.redirect, 'error');
    const data = JSON.parse(init.body);
    if (u.pathname.endsWith(':webrtc')) {
      assert.equal(init.headers['x-goog-api-key'], undefined);
      assert.equal(u.searchParams.get('auth_token'), 'scoped');
      return Response.json({ answer_sdp: 'v=0\r\n' });
    }
    assert.equal(init.headers['x-goog-api-key'], key);
    if (u.pathname.endsWith('/auth_tokens')) return Response.json({ auth_token: 'scoped' });
    assert.equal(data.store, false);
    const output = part => Response.json({ steps: [{ type: 'model_output', content: [part] }] });
    if (action === 'transcribe') {
      assert.equal(data.model, 'gemini-transcribe-1');
      const wav = Buffer.from(data.input[0].data, 'base64');
      assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
      assert.equal(wav.readUInt32LE(24), 16000);
      assert.equal(wav.readUInt32LE(40), wav.length - 44);
      assert.deepEqual(data.generation_config.transcription_config.language_codes, ['yue-Hant-HK', 'en-US']);
      return output({ type: 'text', text: '幫我 check tests' });
    }
    if (action === 'speak') {
      assert.equal(data.model, 'gemini-3.8-flash-lite-tts');
      if (data.input[0].content[0].text === 'limit') return new Response(key, { status: 429 });
      const wav = Buffer.alloc(24044);
      wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
      wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(24000, 24); wav.writeUInt32LE(48000, 28); wav.writeUInt16LE(2, 32);
      wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
      return output({ type: 'audio', data: wav.toString('base64') });
    }
    assert.equal(data.model, 'gemini-live-1');
    assert.deepEqual(data.tools.map(t => t.name), ['propose_task']);
    return Response.json({ id: 'interactions/fixture' });
  };
  globalThis.WebSocket = class {
    readyState = 1;
    frames = 0;
    constructor(url, { headers }) {
      assert.equal(headers['x-goog-api-key'], key);
      assert.equal(new URL(url).search, '');
      queueMicrotask(() => this.onopen());
    }
    send(data) {
      const msg = JSON.parse(data);
      const reply = value => this.onmessage({ data: JSON.stringify(value) });
      if (msg.setup) {
        assert.equal(msg.setup.model, 'models/gemini-transcribe-live-1');
        return reply({ setupComplete: {} });
      }
      assert.equal(Buffer.from(msg.realtimeInput.audio.data, 'base64').length, 1600);
      this.frames++;
      if (this.frames === 1) reply({ serverContent: { interimInputTranscription: { text: 'check' } } });
      if (this.frames === 4) reply({ serverContent: { inputTranscription: { text: 'check tests' } }, ignored: key });
    }
  };
  // Execute the exact adapter sent to Docker, with all outbound APIs replaced.
  process.argv = [process.execPath, action, lang];
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}
