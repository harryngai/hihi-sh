// ---
// name: gemini.mjs
// description: Single-operation Gemini voice adapter executed only inside the selected hihi container.
// version: 1.0.0
// updated: 2026.12.23
// ---
import { spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';

// The Hub supplies an allowlisted operation and language. No user data in argv.
const [action, lang] = process.argv.slice(1);
const host = 'generativelanguage.googleapis.com';
const vocabulary = ['hihi.sh', 'Pi RPC', 'Docker', 'Cloudflare', 'Wrangler', 'WebSocket', 'Passkey', 'GitHub', 'typecheck'];
const languages = lang === 'hk' ? ['yue-Hant-HK', 'en-US'] : lang === 'en' ? ['en-US'] : [];
const voices = ['Kore', 'Puck', 'Aoede', 'Charon', 'Zephyr'];
const emit = value => process.stdout.write(JSON.stringify(value) + '\n');

function credential(checkOnly) {
  const args = ['auth', 'check', '--provider', 'google', '--no-refresh', '--json'];
  if (!checkOnly) args.push('--credentials');
  const result = spawnSync('pi', args, {
    encoding: 'utf8', timeout: 6000, maxBuffer: 16384, stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (result.status !== 0) return null;
  const data = JSON.parse(result.stdout);
  if (data.status !== 'ready' || data.authType !== 'api_key') return null;
  if (checkOnly) return true;
  return typeof data.credentials === 'string' && data.credentials.trim() ? data.credentials : null;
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
  const headers = { 'content-type': 'application/json' };
  if (key) headers['x-goog-api-key'] = key;
  const res = await fetch(`https://${host}/v1beta/interactions${path}`, {
    method: 'POST', headers, body: JSON.stringify(payload), redirect: 'error', signal: AbortSignal.timeout(28000),
  });
  if (res.status === 429) process.exit(29);
  if (!res.ok) throw new Error();
  return JSON.parse((await read(res.body, 8 * 1024 * 1024)).toString());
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
  const result = await google(key, {
    model: 'gemini-transcribe-1', store: false,
    input: [{ type: 'audio', mime_type: 'audio/wav', data: Buffer.concat([header, pcm]).toString('base64') }],
    generation_config: { transcription_config: { language_codes: languages, custom_vocabulary: vocabulary } },
  });
  const text = result.output_text ?? output(result, 'text').map(p => p.text).join('');
  if (typeof text !== 'string' || !text.trim() || text.length > 4000) process.exit(22);
  emit({ text: text.trim() });
}

async function speak(key, { voice, text, quality }) {
  if (!['lite', 'flash'].includes(quality) || typeof text !== 'string' || !text.trim() || text.length > 600) process.exit(20);
  const style = lang === 'hk' ? 'Natural Hong Kong Cantonese with English technical terms' :
    lang === 'en' ? 'Clear conversational English' : 'Friendly conversational delivery';
  const result = await google(key, {
    model: quality === 'flash' ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts', store: false,
    response_format: { type: 'audio', mime_type: 'audio/wav' },
    input: [{ type: 'user_input', content: [{ type: 'text', text, annotations: [{ type: 'speech_metadata', style }] }] }],
    generation_config: { speech_config: [{ voice }] },
  });
  const data = output(result, 'audio').at(-1)?.data;
  if (!data) throw new Error();
  process.stdout.write(Buffer.from(data, 'base64'));
}

async function live(key, { model, offer, voice }) {
  if (!['gemini-live-1', 'gemini-live-duplex-1'].includes(model) || typeof offer !== 'string' ||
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

// Node 22's WebSocket client accepts handshake headers. Keep the key out of URLs.
function listen(key) {
  const socket = new WebSocket(`wss://${host}/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent`, {
    headers: { 'x-goog-api-key': key },
  });
  socket.binaryType = 'arraybuffer';
  socket.onopen = () => socket.send(JSON.stringify({ setup: {
    model: 'models/gemini-transcribe-live-1', generationConfig: { responseModalities: ['TEXT'] },
    inputAudioTranscription: { languageCodes: languages, customVocabulary: vocabulary },
  } }));
  socket.onerror = socket.onclose = () => process.exit(21);
  socket.onmessage = ({ data }) => {
    try {
      const msg = JSON.parse(typeof data === 'string' ? data : Buffer.from(data).toString());
      if (msg.error) process.exit(21);
      if (msg.setupComplete) emit({ ready: true });
      const content = msg.serverContent;
      const final = content?.inputTranscription?.text;
      const text = final || content?.interimInputTranscription?.text;
      if (typeof text === 'string' && text.trim()) {
        if (text.length > 4000) process.exit(22);
        if (final) {
          socket.onmessage = null;
          process.stdout.write(JSON.stringify({ text, final: true }) + '\n', () => process.exit(0));
        } else emit({ text, final: false });
      }
    } catch { process.exit(21); }
  };
  const frames = createInterface({ input: process.stdin });
  frames.on('line', data => {
    if (socket.readyState !== 1 || socket.bufferedAmount > 96000 || data.length !== 2136) process.exit(21);
    socket.send(JSON.stringify({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data } } }));
  });
  frames.on('close', () => process.exit(0));
}

// Errors, provider responses and auth output must never reach Hub logs or Pi RPC.
setTimeout(() => process.exit(21), action === 'listen' ? 75000 : 40000).unref();
try {
  if (action === 'status') emit({ google: !!credential(true) });
  else {
    const key = credential(false);
    if (!key) process.exit(23);
    if (action === 'listen') listen(key);
    else if (action === 'transcribe') await transcribe(key);
    else {
      const data = JSON.parse((await read(process.stdin, 65536)).toString());
      if (!voices.includes(data?.voice)) process.exit(20);
      if (action === 'live') await live(key, data);
      else if (action === 'speak') await speak(key, data);
      else process.exit(20);
    }
  }
} catch { process.exit(21); }
