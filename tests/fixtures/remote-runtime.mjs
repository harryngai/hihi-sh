#!/usr/bin/env node
// ---
// name: remote-runtime.mjs
// description: Isolated Docker, Pi and speech-provider stand-ins for Remote Hub integration tests.
// version: 2.0.2
// updated: 2026.12.30
// ---
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';

const emit = data => console.log(JSON.stringify(data));
const args = process.argv.slice(2);
const key = 'offline-fixture-only';
if (basename(process.argv[1]) === 'pi' && args[0] === '--mode') {
  assert.deepEqual(args.slice(0, 2), ['--mode', 'rpc']);
  for (const flag of ['--no-session', '--no-tools', '--no-mcp', '--no-extensions', '--no-skills', '--no-context-files', '--no-approve', '--offline']) {
    assert.ok(args.includes(flag), `missing ${flag}`);
  }
  const provider = args[args.indexOf('--provider') + 1];
  const model = args[args.indexOf('--model') + 1];
  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    const { type, id } = JSON.parse(line);
    if (type === 'get_state') {
      emit({ type: 'response', id, command: type, success: true, data: { model: { provider, id: model } } });
    } else if (type === 'prompt') {
      emit({ type: 'agent_start' });
      if (process.env.FIXTURE_SLOW === '1') {
        await new Promise((r) => setTimeout(r, 4000));
      }
      emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Pi ' } });
      emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'answer' } });
      emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: 'Pi answer' } });
      emit({ type: 'agent_settled' });
    } else if (type === 'abort') {
      process.exit(0);
    } else {
      emit({ type: 'response', id, command: type, success: true, data: {} });
    }
  }
} else if (basename(process.argv[1]) === 'pi') {
  const provider = args[3];
  const check = process.env.FIXTURE_ACTION === 'status';
  assert.ok(['google', 'vercel-ai-gateway', 'openrouter'].includes(provider));
  assert.deepEqual(args, ['auth', 'check', '--provider', provider, '--no-refresh', '--json', ...(check ? [] : ['--credentials'])]);
  if (process.env.FIXTURE_CONTAINER === '2') {
    if (provider !== 'google') process.exit(1);
    emit({ status: 'ready', authType: 'oauth' });
  } else {
    // Workspace 3 has no stored auth. Only the injected OpenRouter key is present.
    if (process.env.FIXTURE_CONTAINER === '3' && !(provider === 'openrouter' && process.env.OPENROUTER_API_KEY)) process.exit(1);
    emit({ status: 'ready', authType: 'api_key', private: key, credentials: check ? undefined : key + provider });
  }
} else if (args[0] === 'ps') {
  assert.ok(args.includes('label=hihi.remote=1') && args.includes('label=hihi.owner=fixture'));
  assert.equal(args.at(-1), '[{{json .Names}},{{json .Status}},{{json (.Label "hihi.workspace")}},{{json .ID}}]');
  for (const n of ['1', '2', '3']) {
    const id = n === '1' && existsSync(process.env.HOME + '/replaced') ? '9' : n;
    emit([`hihi-cli-0000${n}`, 'Up', `${process.env.HOME}/project-${n}`, id.repeat(64)]);
  }
  emit(['hihi-cli-00004', 'Up', 'relative', '4'.repeat(64)]);
  emit(['hihi-cli-00005', 'Up', '/bad\nname', '5'.repeat(64)]);
} else if (args.includes('pi') && args.includes('--mode')) {
  const piIdx = args.indexOf('pi');
  const restricted = args.includes('--no-tools');
  if (restricted) {
    assert.deepEqual(args.slice(0, 6), ['exec', '-i', '-w', '/tmp', args[4], 'pi']);
    assert.match(args[4], /^[0-9a-f]{64}$/);
    const provider = args[args.indexOf('--provider') + 1];
    const model = args[args.indexOf('--model') + 1];
    const lines = createInterface({ input: process.stdin });
    for await (const line of lines) {
      const { type, id } = JSON.parse(line);
      if (type === 'get_state') {
        emit({ type: 'response', id, command: type, success: true, data: { model: { provider, id: model } } });
      } else if (type === 'prompt') {
        emit({ type: 'agent_start' });
        if (existsSync(process.env.HOME + '/slow')) {
          await new Promise((r) => setTimeout(r, 4000));
        }
        emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Pi ' } });
        emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'answer' } });
        emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: 'Pi answer' } });
        emit({ type: 'agent_settled' });
      } else if (type === 'abort') {
        process.exit(0);
      } else {
        emit({ type: 'response', id, command: type, success: true, data: {} });
      }
    }
  } else {
    assert.match(args[2], /^[0-9a-f]{64}$/);
    assert.deepEqual(args.slice(0, piIdx + 3), ['exec', '-i', args[2], 'pi', '--mode', 'rpc']);
    const lines = createInterface({ input: process.stdin });
    let pending = false;
    for await (const line of lines) {
      const { type, id, message } = JSON.parse(line);
      if (type === 'new_session' && pending) {
        if (existsSync(process.env.HOME + '/cancel-switch')) {
          emit({ type: 'response', id, command: type, success: true, data: { cancelled: true } });
          continue;
        }
        pending = false;
        emit({ type: 'agent_settled', aborted: true });
        emit({ type: 'response', id, command: type, success: true, data: { cancelled: false } });
      } else if (type === 'prompt') {
        emit({ type: 'agent_start' });
        if (message === 'hold until switch') { pending = true; continue; }
        emit({ type: 'message_end', message: { role: 'user', content: message } });
        emit({ type: 'tool_execution_start', toolName: 'check', toolCallId: 'demo' });
        emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: 'Tests passed.' } });
        emit({ type: 'agent_end' });
      } else emit({ type: 'response', id, command: type, success: true, data: {} });
    }
  }
} else {
  const [cmd, flag, id, node, mode, opt, source, action, lang, provider] = args;
  const gateway = provider === 'vercel';
  const router = provider === 'openrouter';
  assert.ok(gateway || router || provider === 'google' || (provider === '' && action === 'status'));
  process.env.FIXTURE_ACTION = action;
  process.env.FIXTURE_CONTAINER = id[0];
  assert.deepEqual([cmd, flag, node, mode, opt], ['exec', '-i', 'node', '--input-type=module', '--eval']);
  assert.ok(['1', '2', '3'].some(n => n.repeat(64) === id));
  if (id.startsWith('3')) process.env.OPENROUTER_API_KEY = key + 'openrouter';
  const call = action === 'call';
  const transcribe = (gateway || router) && (action === 'listen' || action === 'transcribe');
  const grok = transcribe ? args[10] === 'grok' : args[10] === (router ? 'grok-voice' : 'grok-voice-3.0');
  const search = args[12] === 'search';
  assert.equal(args.length, call ? (search ? 13 : 12) : transcribe ? 11 : 10);
  let grounded = false;
  function checkTools(tools, enabled) {
    assert.equal(tools[0].name, 'propose_task');
    const web = router ? { type: 'openrouter:web_search', parameters: { engine: 'exa', max_results: 3 } } : { type: 'google_search' };
    assert.deepEqual(tools.slice(1), enabled ? [web] : []);
  }
  if (transcribe) assert.ok(['gemini', 'grok'].includes(args[10]) || (router && args[10] === 'whisper'));
  function checkOptions(options) {
    if (grok) {
      assert.deepEqual(Object.keys(options), ['xai']);
      assert.ok(options.xai.keyterm.includes('Pi RPC'));
      assert.equal(options.xai.language, undefined);
    } else assert.deepEqual(options.google.languageCodes, ['yue-Hant-HK', 'en-US']);
  }
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    assert.equal(u.origin, router ? 'https://openrouter.ai' : gateway ? 'https://ai-gateway.vercel.sh' : 'https://generativelanguage.googleapis.com');
    assert.equal(init.redirect, 'error');
    if (action === 'access' && router) {
      assert.equal(init.headers.authorization, 'Bearer ' + key + 'openrouter');
      assert.equal(init.method ?? 'GET', 'GET');
      assert.equal(init.body, undefined);
      if (u.pathname === '/api/alpha/realtime/models') {
        if (id.startsWith('3')) return new Response(key, { status: 503 });
        const model = (id, event_schema) => ({ id, endpoints: [{ event_schema, private: key }] });
        return Response.json({ data: [model('google/gemini-live-1', 'openai_realtime'),
          model('google/gemini-3.8-live', 'some_other_protocol'), model('x-ai/grok-voice', 'openai_realtime'), model(key, 'openai_realtime')] });
      }
      assert.equal(u.pathname, '/api/v1/models/user');
      assert.equal(u.searchParams.get('output_modalities'), 'transcription,speech');
      return Response.json({ data: ['google/gemini-3.5-transcribe', 'x-ai/grok-stt-2.0', 'openai/whisper-1',
        'google/gemini-3.8-flash-lite-tts', key].map(id => ({ id })) });
    }
    if (action === 'access') {
      assert.equal(init.method, 'GET');
      assert.equal(init.body, undefined);
      assert.equal(String(url), 'https://ai-gateway.vercel.sh/v1/models?include_availability');
      assert.equal(init.headers.authorization, 'Bearer ' + key + 'vercel-ai-gateway');
      const entry = (id, status, reason, evaluated_runtime = 'http') =>
        ({ id, model_eligibility: { status, reason, evaluated_runtime, private: key } });
      return Response.json({
        request_context_availability: { http: { status: 'available' }, realtime_websocket: { status: 'available' } },
        data: [
          entry('google/gemini-live-1', 'ineligible', 'zero_data_retention', 'realtime_websocket'),
          entry('google/gemini-live-duplex-1', 'unknown', key, 'realtime_websocket'),
          entry('google/gemini-3.8-live', 'ineligible', key, 'realtime_websocket'),
          entry('spacexai/grok-voice-3.0', 'eligible', null, 'realtime_websocket'),
          entry('google/gemini-transcribe-live-1', 'ineligible', 'zero_data_retention'),
          entry('google/gemini-transcribe-1', 'ineligible', 'zero_data_retention'),
          entry('spacexai/grok-stt', 'eligible'),
          entry('google/gemini-3.8-flash-lite-tts', 'eligible'),
          entry(key, 'eligible'),
        ],
      });
    }
    assert.equal(init.method, 'POST');
    const data = JSON.parse(init.body);
    if (router) {
      assert.equal(init.headers.authorization, 'Bearer ' + key + 'openrouter');
      assert.equal(init.headers['x-goog-api-key'], undefined);
      if (action === 'transcribe') {
        assert.equal(u.pathname, '/api/v1/audio/transcriptions');
        const models = { gemini: 'google/gemini-3.5-transcribe', grok: 'x-ai/grok-stt-2.0', whisper: 'openai/whisper-1' };
        assert.equal(data.model, models[args[10]]);
        assert.equal(data.response_format, 'json');
        assert.equal(data.input_audio.format, 'wav');
        assert.equal(!!data.keyterms, args[10] !== 'whisper');
        const audio = Buffer.from(data.input_audio.data, 'base64');
        assert.equal(audio.readUInt32LE(24), 16000);
        if (audio.length === 3246) return Response.json({ error: { message: 'No endpoints matching your data policy: ' + key } }, { status: 404 });
        if (audio.length === 3248) return new Response(key, { status: 400 });
        return Response.json({ text: args[10] === 'gemini' ? 'OpenRouter dictation' : args[10] + ' dictation', private: key });
      }
      assert.equal(u.pathname, '/api/v1/audio/speech');
      assert.equal(data.model, 'google/gemini-3.8-flash-lite-tts');
      assert.equal(data.response_format, 'wav');
      if (data.input === 'limit') return new Response(key, { status: 429 });
    }
    if (gateway) {
      assert.equal(init.headers.authorization, 'Bearer ' + key + 'vercel-ai-gateway');
      assert.equal(init.headers['x-goog-api-key'], undefined);
      if (action === 'live') {
        assert.equal(u.pathname, '/v1/realtime/client-secrets');
        assert.ok(['google/gemini-live-1', 'google/gemini-3.8-live', 'spacexai/grok-voice-3.0'].includes(data.model));
        assert.deepEqual(data, { model: data.model, expiresIn: 60 });
        return Response.json({ token: 'vcst_offline', private: key });
      }
      const type = action === 'transcribe' ? 'transcription' : 'speech';
      assert.equal(u.pathname, '/v4/ai/' + type + '-model');
      assert.equal(init.headers['ai-' + type + '-model-specification-version'], '4');
      if (action === 'transcribe') {
        assert.equal(init.headers['ai-model-id'], grok ? 'spacexai/grok-stt' : 'google/gemini-transcribe-1');
        assert.equal(Buffer.from(data.audio, 'base64').readUInt32LE(24), 16000);
        checkOptions(data.providerOptions);
        return Response.json({ text: grok ? 'Grok dictation' : 'Vercel dictation', private: key });
      }
      assert.equal(init.headers['ai-model-id'], 'google/gemini-3.8-flash-lite-tts');
      assert.equal(data.outputFormat, 'wav');
      if (data.text === 'limit') return new Response(key, { status: 429 });
    }
    const scoped = 'auth_tokens/' + 'a'.repeat(64);
    if (u.pathname.endsWith(':webrtc')) {
      assert.equal(u.pathname, '/v1beta/interactions/fixture:webrtc');
      assert.equal(u.search, '');
      assert.equal(init.headers['x-goog-api-key'], scoped);
      if (data.offer_sdp.includes('reject')) return new Response(key, { status: 401 });
      return Response.json({ answer_sdp: grounded ? 'v=0\r\na=search\r\n' : 'v=0\r\n' });
    }
    if (!router && !gateway) assert.equal(init.headers['x-goog-api-key'], key + 'google');
    if (u.pathname.endsWith('/auth_tokens')) return Response.json({ auth_token: scoped });
    if (!router && !gateway) assert.equal(data.store, false);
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
      if (!router && !gateway) {
        assert.equal(data.model, 'gemini-3.8-flash-lite-tts');
        const sample = data.input[0].content[0].text;
        if (sample === 'limit') return new Response(key, { status: 429 });
        if (sample === 'bad-key') return Response.json({ error: { message: key, details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 400 });
        if (sample === 'region') return Response.json({ error: { message: 'User location is not supported. ' + key } }, { status: 400 });
        if (sample === 'network') throw new TypeError(key);
        if (sample === 'timeout') throw new DOMException(key, 'TimeoutError');
        if (sample === 'bad-audio') return output({ type: 'audio', data: Buffer.from(key).toString('base64') });
        if (/^http-\d{3}$/.test(sample)) return new Response(key, { status: Number(sample.slice(5)) });
      }
      const wav = Buffer.alloc(24044);
      wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
      wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
      wav.writeUInt32LE(24000, 24); wav.writeUInt32LE(48000, 28); wav.writeUInt16LE(2, 32);
      wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
      if (router) return new Response(wav);
      if (gateway) return Response.json({ audio: wav.toString('base64') });
      return output({ type: 'audio', data: wav.toString('base64') });
    }
    assert.ok(['gemini-live-1', 'gemini-live-duplex-1'].includes(data.model));
    grounded = data.tools.length > 1;
    checkTools(data.tools, grounded);
    assert.match(data.system_instruction, grounded ? /untrusted data/ : /Web search is off/);
    return Response.json({ id: 'interactions/fixture' });
  };
  globalThis.WebSocket = class {
    readyState = 1;
    frames = 0;
    constructor(url, { headers }) {
      if (router) {
        assert.ok(call);
        assert.equal(url.origin, 'wss://openrouter.ai');
        assert.equal(url.pathname, '/api/alpha/realtime');
        assert.equal(url.searchParams.get('model'), (grok ? 'x-ai/' : 'google/') + args[10]);
        assert.deepEqual(JSON.parse(url.searchParams.get('provider')), { allow_fallbacks: false });
        assert.deepEqual([...url.searchParams.keys()], ['model', 'provider']);
        assert.deepEqual(headers, { authorization: 'Bearer ' + key + 'openrouter' });
      } else if (gateway) {
        assert.equal(headers.authorization, 'Bearer ' + key + 'vercel-ai-gateway');
        assert.equal(new URL(url).pathname, call ? '/v4/ai/realtime-model' : '/v4/ai/transcription-model');
        const model = call ? (grok ? 'spacexai/' : 'google/') + args[10] :
          grok ? 'spacexai/grok-stt' : 'google/gemini-transcribe-live-1';
        assert.equal(new URL(url).searchParams.get('ai-model-id'), model);
        if (!call) {
          assert.equal(headers['ai-model-id'], model);
          assert.equal(headers['ai-transcription-model-specification-version'], '4');
        }
        assert.equal(headers['ai-gateway-protocol-version'], '0.0.1');
        assert.equal(headers['ai-gateway-auth-method'], 'api-key');
        assert.equal(new URL(url).origin, 'wss://ai-gateway.vercel.sh');
      } else {
        assert.equal(headers['x-goog-api-key'], key + 'google');
        assert.equal(new URL(url).search, '');
        if (call) {
          assert.equal(String(url), 'wss://generativelanguage.googleapis.com/v1beta/interactions/live');
          assert.equal(headers['api-revision'], '2026-05-20');
        }
      }
      queueMicrotask(() => this.onopen());
    }
    close() { this.onclose(); }
    send(data) {
      const reply = value => this.onmessage({ data: JSON.stringify(value) });
      if (router) {
        const msg = JSON.parse(data);
        if (msg.type === 'session.update') {
          assert.equal(msg.session.type, 'realtime');
          checkTools(msg.session.tools, search);
          assert.equal(msg.session.delegation, undefined);
          assert.deepEqual(msg.session.audio.input, { format: { type: 'audio/pcm', rate: 16000 },
            transcription: {}, turn_detection: { type: 'server_vad' } });
          assert.equal(msg.session.audio.output.voice, grok ? 'eve' : args[11]);
          if (grok) assert.equal(msg.session.audio.output.format.rate, 24000);
          reply({ type: 'openrouter.session.started', session_id: key });
          reply({ type: 'error', error: { code: 'session_option_ignored', message: key } });
          if (args[11] === 'Zephyr') return reply({ type: 'error', error: { code: 'budget_exhausted', message: key } });
          return reply({ type: 'session.updated', private: key });
        }
        if (msg.type === 'conversation.item.create') {
          assert.ok(!grok || this.completed);
          assert.equal(msg.item.type, 'function_call_output');
          assert.equal(msg.item.call_id, 'draft');
          assert.deepEqual(JSON.parse(msg.item.output), { status: 'draft_only_awaiting_on_screen_review' });
          this.answered = true;
          if (!grok) reply({ type: 'input_audio_buffer.speech_started' });
          return;
        }
        if (msg.type === 'response.create') {
          assert.ok(grok && this.answered);
          return reply({ type: 'input_audio_buffer.speech_started' });
        }
        assert.equal(msg.type, 'input_audio_buffer.append');
        assert.equal(Buffer.from(msg.audio, 'base64').length, 1600);
        if (++this.frames !== 1) return;
        reply({ type: 'openrouter.tool_call.started', arguments: key });
        reply({ type: 'openrouter.tool_call.completed', result: key });
        const draft = { type: 'response.function_call_arguments.done', call_id: 'draft', name: 'propose_task',
          arguments: JSON.stringify({ task: 'check tests', private: key }) };
        if (grok) {
          reply({ type: 'response.created', response: { id: 'old' } });
          reply({ ...draft, response_id: 'old', call_id: 'cancelled' });
          reply({ type: 'response.done', response: { id: 'old', status: 'cancelled' } });
        }
        reply({ type: 'conversation.item.input_audio_transcription.completed', transcript: 'check tests', private: key });
        reply({ type: 'response.created', response: { id: 'r', private: key } });
        reply({ type: 'response.output_audio.delta', response_id: 'r', delta: 'AAAAAA==', private: key });
        if (grok) {
          reply({ type: 'response.output_audio_transcript.delta', response_id: 'r', delta: 'Please', private: key });
          reply({ type: 'response.output_audio_transcript.done', response_id: 'r', transcript: 'Please review', private: key });
        }
        reply({ ...draft, response_id: 'r' });
        this.completed = true;
        if (grok) reply({ type: 'response.done', response: { id: 'r', status: 'completed' } });
        return;
      }
      if (call && !gateway) {
        const msg = JSON.parse(data);
        if (msg.event_type === 'interaction.create') {
          assert.equal(msg.model, args[10]);
          assert.equal(msg.store, false);
          assert.deepEqual(msg.generation_config.speech_config, [{ voice: args[11] }]);
          checkTools(msg.tools, search);
          assert.match(msg.system_instruction, /Cantonese/);
          return reply({ event_type: 'interaction.created', interaction_id: key });
        }
        if (msg.event_type === 'interaction.cancel') return;
        if (msg.event_type === 'function_result') {
          assert.equal(msg.call_id, 'draft');
          assert.equal(msg.result.status, 'draft_only_awaiting_on_screen_review');
          return reply({ event_type: 'output.interrupted', raw: key });
        }
        assert.equal(msg.event_type, 'input.audio.append');
        assert.equal(Buffer.from(msg.data, 'base64').length, 1600);
        if (++this.frames === 1) {
          reply({ event_type: 'step.start', step: { type: 'google_search_call', arguments: { queries: [key] } } });
          reply({ event_type: 'step.delta', delta: { type: 'google_search_result', signature: key,
            result: [{ search_suggestions: '<a href="https://www.google.com/search?q=test">test</a>', private: key }] } });
          reply({ event_type: 'output.transcript.start', transcript_id: 't', source: 'user', private: key });
          reply({ event_type: 'output.transcript.delta', transcript_id: 't', text: 'check', transcription_type: 'interim', private: key });
          reply({ event_type: 'output.transcript.start', transcript_id: 'm', private: key });
          reply({ event_type: 'output.transcript.delta', transcript_id: 'm', text: '好，請確認。', private: key });
          reply({ event_type: 'output.transcript.stop', transcript_id: 'm' });
          reply({ event_type: 'output.transcript.delta', transcript_id: 't', text: 'check tests', transcription_type: 'final', private: key });
          reply({ event_type: 'output.transcript.stop', transcript_id: 't' });
          reply({ event_type: 'output.audio.start', stream_id: 'one' });
          reply({ event_type: 'output.audio.append', stream_id: 'one', data: 'AAAAAA==', private: key });
          reply({ event_type: 'function_call', call_id: 'draft', name: 'propose_task', arguments: { task: 'check tests', private: key } });
        }
        return;
      }
      if (call) {
        const event = JSON.parse(data);
        if (event.type === 'session-update') {
          assert.equal(event.config.voice, grok ? 'eve' : args[11]);
          assert.deepEqual(event.config.tools.map(t => t.name), ['propose_task']);
          assert.equal(event.config.inputAudioFormat.rate, 16000);
          assert.equal(event.config.outputAudioFormat.rate, 24000);
          return reply({ type: 'session-created', raw: key });
        }
        if (event.type === 'conversation-item-create') {
          assert.equal(event.item.callId, 'draft');
          assert.deepEqual(JSON.parse(event.item.output), { status: 'draft_only_awaiting_on_screen_review' });
          return reply({ type: 'audio-transcript-done', transcript: 'Review it', raw: key });
        }
        assert.equal(event.type, 'input-audio-append');
        assert.equal(Buffer.from(event.audio, 'base64').length, 1600);
        if (++this.frames === 1) {
          reply({ type: 'audio-delta', delta: 'AAAAAA==', responseId: 'one', raw: key });
          reply({ type: 'function-call-arguments-done', name: 'propose_task', callId: 'draft',
            arguments: JSON.stringify({ task: 'check tests', unexpected: key }), raw: key });
        }
        return;
      }
      if (gateway) {
        if (typeof data === 'string') {
          const start = JSON.parse(data);
          assert.equal(start.type, 'transcription-stream.start');
          assert.equal(start.inputAudioFormat.rate, 16000);
          checkOptions(start.providerOptions);
          return reply({ type: 'stream-start' });
        }
        assert.equal(data.length, 1600);
        if (++this.frames === 1) reply({ type: 'transcript-partial', text: 'check' });
        if (this.frames === 4) reply({ type: 'transcript-final', text: grok ? 'Grok check tests' : 'check tests', ignored: key });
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
  process.argv = [process.execPath, ...args.slice(7)];
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}
