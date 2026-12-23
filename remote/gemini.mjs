// ---
// name: gemini.mjs
// description: Trusted voice capabilities and container-local Pi credential resolution for Gemini services.
// version: 1.3.1
// updated: 2026.12.23
// ---
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';

// Only these adapters know where and how to send audio. Pi's reasoning model
// list does not describe speech protocols. Never infer a destination from a key.
const directModels = { 'gemini-live-1': 'Gemini Live 1', 'gemini-live-duplex-1': 'Gemini Live Duplex 1 · best in English' };
const gatewayModels = { ...directModels, 'gemini-3.8-live': 'Gemini 3.8 Live' };
export const voiceProviders = [
  { id: 'google', auth: 'google', name: 'Google Direct', stream: true, live: 'webrtc', models: directModels },
  { id: 'vercel', auth: 'vercel-ai-gateway', name: 'Vercel AI Gateway', stream: true, live: 'gateway', models: gatewayModels },
  { id: 'openrouter', auth: 'openrouter', name: 'OpenRouter', stream: false, live: null },
];

// Only these fixed exit codes cross the container boundary on upstream errors.
// Never relay exception messages, URLs, headers or provider error bodies.
export const providerExit = {
  quota: 29, rejected: 30, key: 31, access: 32, billing: 33, model: 34,
  region: 35, unavailable: 36, network: 37, timeout: 38,
};

// The Hub imports the descriptors above. Only the selected container runs the adapter.
const [action, lang, provider] = process.argv.slice(1);
const vercel = provider === 'vercel';
const router = 'https://openrouter.ai/api/v1/audio';
const gateway = 'ai-gateway.vercel.sh';
const host = 'generativelanguage.googleapis.com';
const vocabulary = ['hihi.sh', 'Pi RPC', 'Docker', 'Cloudflare', 'Wrangler', 'WebSocket', 'Passkey', 'GitHub', 'typecheck'];
const languages = lang === 'hk' ? ['yue-Hant-HK', 'en-US'] : lang === 'en' ? ['en-US'] : [];
const providerOptions = { google: { ...(languages.length ? { languageCodes: languages } : {}), customVocabulary: vocabulary } };
const voices = ['Kore', 'Puck', 'Aoede', 'Charon', 'Zephyr'];
const emit = value => process.stdout.write(JSON.stringify(value) + '\n');

export function validGatewayCall(model, voice) {
  return typeof model === 'string' && Object.hasOwn(gatewayModels, model) && voices.includes(voice);
}

// Both Vercel routes use the same fixed session. No caller-supplied tools or URLs.
export function gatewaySetup(voice, language) {
  const style = language === 'hk' ? 'Speak Hong Kong Cantonese with English technical terms.' :
    language === 'en' ? 'Speak English.' : "Match the user's language.";
  return { type: 'session-update', config: {
    voice, outputModalities: ['audio'], turnDetection: { type: 'server-vad' },
    inputAudioFormat: { type: 'audio/pcm', rate: 16000 }, outputAudioFormat: { type: 'audio/pcm', rate: 24000 },
    inputAudioTranscription: {}, outputAudioTranscription: {},
    instructions: `${style} Keep replies short. You cannot access the workspace. Use propose_task only to draft a request for on-screen review. Never claim it ran. Do not request or repeat secrets.`,
    tools: [{ type: 'function', name: 'propose_task', description: 'Draft only. Never executes.',
      parameters: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] } }],
  } };
}

// Pi already resolves its stored credentials and the effective hihi.conf [env].
// Discovery never asks for key material and never refreshes OAuth.
function credential(auth, checkOnly) {
  const args = ['auth', 'check', '--provider', auth, '--no-refresh', '--json'];
  if (!checkOnly) args.push('--credentials');
  const result = spawnSync('pi', args, {
    encoding: 'utf8', timeout: 6000, maxBuffer: 16384, stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.status !== 0) return null;
  let data;
  try { data = JSON.parse(result.stdout); } catch { return null; }
  if (data?.status !== 'ready' || data.authType !== 'api_key') return null;
  if (checkOnly) return true;
  return typeof data.credentials === 'string' ? data.credentials.trim() || null : null;
}

async function read(stream, limit) {
  let total = 0;
  const chunks = [];
  for await (const chunk of stream) {
    total += chunk.length;
    if (total > limit) throw new Error();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

async function google(key, payload, path = '') {
  if (provider !== 'google') throw new Error();
  const headers = {};
  if (key) headers['x-goog-api-key'] = key;
  return request(`https://${host}/v1beta/interactions${path}`, headers, payload);
}

function gatewayHeaders(key) {
  return { authorization: `Bearer ${key}`, 'ai-gateway-protocol-version': '0.0.1', 'ai-gateway-auth-method': 'api-key' };
}

function gatewayModel(key, type, model, payload) {
  return request(`https://${gateway}/v4/ai/${type}-model`, {
    ...gatewayHeaders(key), [`ai-${type}-model-specification-version`]: '4', 'ai-model-id': `google/${model}`,
  }, payload);
}

async function rejection(res) {
  const { status } = res;
  if (status === 429) return providerExit.quota;
  if (status === 401) return providerExit.key;
  if (status === 402) return providerExit.billing;
  if (status === 404) return providerExit.model;
  if (status === 408 || status === 504) return providerExit.timeout;
  if (status >= 500) return providerExit.unavailable;
  // Google also reports invalid keys and location restrictions as HTTP 400.
  if (status === 400 || status === 403) {
    try {
      const { error } = JSON.parse((await read(res.body, 16384)).toString());
      if (error?.details?.some(d => d.reason === 'API_KEY_INVALID') || error?.code === 'invalid_api_key') return providerExit.key;
      if (/user location is not supported|unsupported country|region not supported/i.test(error?.message)) return providerExit.region;
    } catch { /* A malformed error page must not obscure the HTTP status. */ }
  }
  return status === 403 ? providerExit.access : providerExit.rejected;
}

async function request(url, headers, payload, binary = false) {
  headers['content-type'] = 'application/json';
  let data;
  try {
    const res = await fetch(url, {
      method: 'POST', headers, body: JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(28000),
    });
    if (!res.ok) process.exit(await rejection(res));
    data = await read(res.body, 8 * 1024 * 1024);
  } catch (err) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') process.exit(providerExit.timeout);
    if (err instanceof TypeError) process.exit(providerExit.network);
    throw err;
  }
  return binary ? data : JSON.parse(data.toString());
}

function output(result, type) {
  return (result.steps || []).filter(s => s.type === 'model_output')
    .flatMap(s => s.content || []).filter(p => p.type === type);
}

async function transcribe(key) {
  const pcm = await read(process.stdin, 60 * 32000);
  if (pcm.length < 3200 || pcm.length % 2) process.exit(20);
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  const audio = Buffer.concat([header, pcm]).toString('base64');
  const model = 'gemini-transcribe-1';
  let text;
  if (provider === 'openrouter') {
    const result = await request(`${router}/transcriptions`, { authorization: `Bearer ${key}` }, {
      model: 'google/gemini-3.5-transcribe', input_audio: { data: audio, format: 'wav' },
      language: lang === 'en' ? 'en' : undefined, keyterms: vocabulary,
    });
    text = result.text;
  } else if (vercel) {
    text = (await gatewayModel(key, 'transcription', model, { audio, mediaType: 'audio/wav', providerOptions })).text;
  } else {
    const result = await google(key, {
      model, store: false, input: [{ type: 'audio', mime_type: 'audio/wav', data: audio }],
      generation_config: { transcription_config: { language_codes: languages, custom_vocabulary: vocabulary } },
    });
    text = result.output_text ?? output(result, 'text').map(p => p.text).join('');
  }
  if (typeof text !== 'string' || !text.trim() || text.length > 4000) process.exit(22);
  emit({ text: text.trim() });
}

async function speak(key, { voice, text, quality }) {
  if (!['lite', 'flash'].includes(quality) || typeof text !== 'string' || !text.trim() || text.length > 600) process.exit(20);
  const style = lang === 'hk' ? 'Natural Hong Kong Cantonese with English technical terms' :
    lang === 'en' ? 'Clear conversational English' : 'Friendly conversational delivery';
  const model = quality === 'flash' ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';
  if (provider === 'openrouter') {
    const wav = await request(`${router}/speech`, { authorization: `Bearer ${key}` }, {
      model: `google/${model}`, input: text, voice, instructions: style, response_format: 'wav',
    }, true);
    return process.stdout.write(wav);
  }
  const result = vercel
    ? await gatewayModel(key, 'speech', model, { text, voice, instructions: style, outputFormat: 'wav' })
    : await google(key, {
        model, store: false, response_format: { type: 'audio', mime_type: 'audio/wav' },
        input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style }] }] }],
        generation_config: { speech_config: [{ voice }] },
      });
  const data = vercel ? result.audio : output(result, 'audio').at(-1)?.data;
  if (typeof data !== 'string' || !data) throw new Error();
  process.stdout.write(Buffer.from(data, 'base64'));
}

async function live(key, { model, offer, voice }) {
  if (typeof model !== 'string' || !Object.hasOwn(vercel ? gatewayModels : directModels, model)) process.exit(20);
  if (vercel) {
    const { token } = await request(`https://${gateway}/v1/realtime/client-secrets`, gatewayHeaders(key), {
      model: `google/${model}`, expiresIn: 60,
    });
    if (typeof token !== 'string' || !/^vcst_[\w.-]{1,4096}$/.test(token) || token === key) throw new Error();
    return emit({ token });
  }
  if (typeof offer !== 'string' ||
      offer.length > 32768 || !offer.startsWith('v=0') || !/^m=audio /m.test(offer) || /^m=(?!audio |application )/m.test(offer)) process.exit(20);
  const language = lang === 'hk' ? 'Speak Hong Kong Cantonese with English technical terms.' :
    lang === 'en' ? 'Speak English.' : 'Match the user’s language.';
  const session = await google(key, {
    model, store: false,
    system_instruction: `${language} Keep responses short. You cannot access the workspace. For workspace tasks only call propose_task to offer a draft for on-screen approval. Never claim it was approved or executed. Do not ask for or repeat credentials.`,
    generation_config: { thinking_level: 'low', speech_config: [{ voice }] },
    tools: [{ type: 'function', name: 'propose_task', description: 'Propose a draft only. No execution.',
      parameters: { type: 'object', properties: { task: { type: 'string' } }, required: ['task'] } }],
  });
  const id = session.id?.replace(/^interactions\//, '');
  if (!id || !/^[\w-][\w.~-]*={0,2}$/.test(id)) throw new Error();
  const path = '/' + encodeURIComponent(id);
  const { auth_token } = await google(key, {}, `${path}/auth_tokens`);
  if (!auth_token) throw new Error();
  const { answer_sdp } = await google(null, { offer_sdp: offer }, `${path}:webrtc?auth_token=${encodeURIComponent(auth_token)}`);
  if (!answer_sdp?.startsWith('v=0')) throw new Error();
  emit({ answer: answer_sdp });
}

// Strip provider-specific raw events, diagnostics and any extra tool fields at
// both boundaries. The browser receives only what its voice UI uses.
export function callEvent(event) {
  const { type, responseId, delta, transcript } = event;
  switch (type) {
    case 'session-created': case 'session-updated': case 'speech-started':
      return { type };
    case 'response-created': case 'audio-delta':
      if (responseId != null && (typeof responseId !== 'string' || responseId.length > 512)) throw new Error();
      if (type === 'response-created') return { type, responseId };
      if (typeof delta !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(delta)) throw new Error();
      return { type, responseId, delta };
    case 'audio-transcript-delta':
      if (typeof delta === 'string') return { type, delta: delta.slice(0, 4000) };
      break;
    case 'input-transcription-completed': case 'audio-transcript-done':
      return { type, transcript: typeof transcript === 'string' ? transcript.slice(0, 4000) : undefined };
    case 'function-call-arguments-done': {
      if (event.name !== 'propose_task' || typeof event.arguments !== 'string' || event.arguments.length > 32768) break;
      const { task } = JSON.parse(event.arguments);
      if (typeof task === 'string' && task.trim() && task.length <= 4000) {
        return { type, name: 'propose_task', arguments: JSON.stringify({ task }) };
      }
      break;
    }
  }
}

// Opt-in private PCM relay: Vercel's server WebSocket authenticates via headers.
// Only the selected container sees the key. No browser events reach this socket.
function gatewayCall(key, model, voice) {
  if (!vercel || !validGatewayCall(model, voice)) process.exit(20);
  const url = new URL(`wss://${gateway}/v4/ai/realtime-model`);
  url.searchParams.set('ai-model-id', 'google/' + model);
  const socket = new WebSocket(url, { headers: gatewayHeaders(key) });
  socket.binaryType = 'arraybuffer';
  socket.onopen = () => socket.send(JSON.stringify(gatewaySetup(voice, lang)));
  socket.onerror = () => process.exit(providerExit.network);
  socket.onclose = () => process.exit(providerExit.unavailable);
  socket.onmessage = ({ data }) => {
    try {
      if ((typeof data === 'string' ? data.length : data.byteLength) > 262144 || process.stdout.writableLength > 524288) process.exit(21);
      const event = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString());
      if (event.type === 'error' || event.type === 'session-closed') process.exit(providerExit.rejected);
      const safe = callEvent(event);
      if (safe) emit(safe);
      if (event.type === 'function-call-arguments-done' && typeof event.callId === 'string') {
        socket.send(JSON.stringify({ type: 'conversation-item-create', item: {
          type: 'function-call-output', name: event.name, callId: event.callId,
          output: JSON.stringify({ status: safe ? 'draft_only_awaiting_on_screen_review' : 'rejected' }),
        } }));
      }
    } catch { process.exit(21); }
  };
  microphoneFrames(socket, audio => JSON.stringify({ type: 'input-audio-append', audio }));
}

// Node 22's WebSocket client accepts handshake headers. Keep the key out of URLs.
function listen(key) {
  if (!vercel && provider !== 'google') throw new Error();
  const url = vercel
    ? `wss://${gateway}/v4/ai/transcription-model?ai-model-id=google%2Fgemini-transcribe-live-1`
    : `wss://${host}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent`;
  const socket = new WebSocket(url, { headers: vercel ? gatewayHeaders(key) : { 'x-goog-api-key': key } });
  socket.binaryType = 'arraybuffer';
  const setup = vercel
    ? { type: 'transcription-stream.start', inputAudioFormat: { type: 'audio/pcm', rate: 16000 }, providerOptions }
    : { setup: {
        model: 'models/gemini-transcribe-live-1', generationConfig: { responseModalities: ['TEXT'] },
        inputAudioTranscription: { languageCodes: languages, customVocabulary: vocabulary },
      } };
  let transcript = '';
  socket.onopen = () => {
    socket.send(JSON.stringify(setup));
    if (vercel) emit({ ready: true });
  };
  socket.onerror = socket.onclose = () => process.exit(21);
  socket.onmessage = ({ data }) => {
    try {
      const msg = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString());
      if (msg.error || msg.type === 'error') process.exit(21);
      if (!vercel && msg.setupComplete) emit({ ready: true });
      const content = msg.serverContent;
      let final = !!content?.inputTranscription?.text;
      let text = content?.inputTranscription?.text || content?.interimInputTranscription?.text;
      if (vercel) {
        final = msg.type === 'transcript-final' || msg.type === 'finish';
        if (msg.type === 'transcript-delta' && typeof msg.delta === 'string') text = transcript += msg.delta;
        else if (final || msg.type === 'transcript-partial') text = msg.text;
        else return;
        if (transcript.length > 4000) process.exit(22);
      }
      if (typeof text === 'string' && text.trim()) {
        if (text.length > 4000) process.exit(22);
        if (final) {
          socket.onmessage = null;
          process.stdout.write(JSON.stringify({ text, final: true }) + '\n', () => process.exit(0));
        } else emit({ text, final: false });
      }
    } catch { process.exit(21); }
  };
  microphoneFrames(socket, data => vercel ? Buffer.from(data, 'base64') :
    JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data } } }));
}

function microphoneFrames(socket, encode) {
  const frames = createInterface({ input: process.stdin });
  frames.on('line', data => {
    if (socket.readyState !== 1 || socket.bufferedAmount > 96000 || data.length !== 2136) process.exit(21);
    socket.send(encode(data));
  });
  frames.on('close', () => process.exit(0));
}

// No provider response, diagnostics or auth output in Hub logs or Pi RPC.
export async function runVoice() {
  setTimeout(() => process.exit(providerExit.timeout), action === 'call' ? 630000 : action === 'listen' ? 75000 : 40000).unref();
  try {
    const selected = voiceProviders.find(p => p.id === provider);
    if (provider && !selected) process.exit(20);
    if (action === 'status') {
      const candidates = selected ? [selected] : voiceProviders;
      return emit(Object.fromEntries(candidates.map(p => [p.id, !!credential(p.auth, true)])));
    }
    if (!selected || (action === 'listen' && !selected.stream) || (action === 'live' && !selected.live)) process.exit(20);
    const key = credential(selected.auth, false);
    if (!key) process.exit(23);
    if (action === 'call') return gatewayCall(key, process.argv[4], process.argv[5]);
    if (action === 'listen') return listen(key);
    if (action === 'transcribe') return await transcribe(key);
    const data = JSON.parse((await read(process.stdin, 65536)).toString());
    if (!voices.includes(data?.voice)) process.exit(20);
    if (action === 'live') await live(key, data);
    else if (action === 'speak') await speak(key, data);
    else process.exit(20);
  } catch { process.exit(21); }
}
