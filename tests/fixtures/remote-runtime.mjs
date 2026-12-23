#!/usr/bin/env node
// ---
// name: remote-runtime.mjs
// description: Isolated Docker, Pi, Google and Vercel stand-ins for local Remote Hub integration tests.
// version: 1.1.0
// updated: 2026.12.23
// ---
import assert from 'node:assert/strict';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';

const emit = data => console.log(JSON.stringify(data));
const args = process.argv.slice(2);
const key = 'offline-fixture-only';
if (basename(process.argv[1]) === 'pi') {
  const provider = process.env.EXPECT_GATEWAY ? 'vercel-ai-gateway' : 'google';
  assert.deepEqual(args.slice(0, 6), ['auth', 'check', '--provider', provider, '--no-refresh', '--json']);
  if (process.env.MISSING_GOOGLE) process.exit(1);
  emit({ status: 'ready', authType: 'api_key', credentials: args.includes('--credentials') ? key + provider : undefined });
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
  const [cmd, flag, id, node, mode, opt, source, action, lang, provider] = args;
  const gateway = provider === 'vercel';
  assert.ok(gateway || provider === 'google');
  if (gateway) process.env.EXPECT_GATEWAY = 'yes';
  assert.deepEqual([cmd, flag, node, mode, opt], ['exec', '-i', 'node', '--input-type=module', '--eval']);
  assert.ok(['1'.repeat(64), '2'.repeat(64)].includes(id));
  if (id.startsWith('2')) process.env.MISSING_GOOGLE = '1';
  assert.equal(args.length, 10);
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    assert.equal(u.origin, gateway ? 'https://ai-gateway.vercel.sh' : 'https://generativelanguage.googleapis.com');
    assert.equal(init.redirect, 'error');
    const data = JSON.parse(init.body);
    if (gateway) {
      assert.equal(init.headers.authorization, 'Bearer ' + key + 'vercel-ai-gateway');
      assert.equal(init.headers['x-goog-api-key'], undefined);
      if (action === 'live') {
        assert.equal(u.pathname, '/v1/realtime/client-secrets');
        assert.deepEqual(data, { model: 'google/gemini-live-1', expiresIn: 60 });
        return Response.json({ token: 'vcst_offline', private: key });
      }
      const type = action === 'transcribe' ? 'transcription' : 'speech';
      assert.equal(u.pathname, '/v4/ai/' + type + '-model');
      assert.equal(init.headers['ai-' + type + '-model-specification-version'], '4');
      if (action === 'transcribe') {
        assert.equal(init.headers['ai-model-id'], 'google/gemini-transcribe-1');
        assert.equal(Buffer.from(data.audio, 'base64').readUInt32LE(24), 16000);
        assert.deepEqual(data.providerOptions.google.languageCodes, ['yue-Hant-HK', 'en-US']);
        return Response.json({ text: 'Vercel dictation', private: key });
      }
      assert.equal(init.headers['ai-model-id'], 'google/gemini-3.8-flash-lite-tts');
      assert.equal(data.outputFormat, 'wav');
      if (data.text === 'limit') return new Response(key, { status: 429 });
    }
    if (u.pathname.endsWith(':webrtc')) {
      assert.equal(init.headers['x-goog-api-key'], undefined);
      assert.equal(u.searchParams.get('auth_token'), 'scoped');
      return Response.json({ answer_sdp: 'v=0\r\n' });
    }
    if (!gateway) assert.equal(init.headers['x-goog-api-key'], key + 'google');
    if (u.pathname.endsWith('/auth_tokens')) return Response.json({ auth_token: 'scoped' });
    if (!gateway) assert.equal(data.store, false);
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
      if (!gateway) {
        assert.equal(data.model, 'gemini-3.8-flash-lite-tts');
        if (data.input[0].content[0].text === 'limit') return new Response(key, { status: 429 });
      }
      const wav = Buffer.alloc(24044);
      wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
      wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(24000, 24); wav.writeUInt32LE(48000, 28); wav.writeUInt16LE(2, 32);
      wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
      if (gateway) return Response.json({ audio: wav.toString('base64') });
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
      if (gateway) {
        assert.equal(headers.authorization, 'Bearer ' + key + 'vercel-ai-gateway');
        assert.equal(new URL(url).searchParams.get('ai-model-id'), 'google/gemini-transcribe-live-1');
        assert.equal(new URL(url).origin, 'wss://ai-gateway.vercel.sh');
      } else {
        assert.equal(headers['x-goog-api-key'], key + 'google');
        assert.equal(new URL(url).search, '');
      }
      queueMicrotask(() => this.onopen());
    }
    send(data) {
      const reply = value => this.onmessage({ data: JSON.stringify(value) });
      if (gateway) {
        if (typeof data === 'string') {
          const start = JSON.parse(data);
          assert.equal(start.type, 'transcription-stream.start');
          assert.equal(start.inputAudioFormat.rate, 16000);
          return reply({ type: 'stream-start' });
        }
        assert.equal(data.length, 1600);
        if (++this.frames === 1) reply({ type: 'transcript-partial', text: 'check' });
        if (this.frames === 4) reply({ type: 'transcript-final', text: 'check tests', ignored: key });
        return;
      }
      const msg = JSON.parse(data);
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
  process.argv = [process.execPath, action, lang, provider];
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}
