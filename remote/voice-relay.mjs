// ---
// name: voice-relay.mjs
// description: Short-lived, device-bound pipes to the selected voice adapter in a verified Pi container.
// version: 1.23.0
// updated: 2026.12.25
// ---
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { callEvent, gatewayCallId, gatewaySetup, providerExit, safeAccess, validCall, voiceProviders } from './gemini.mjs';

// The workspace Node may predate import.meta.main. Always invoke the adapter
// explicitly in --eval, never when this Hub imports its trusted descriptors.
const adapter = readFileSync(new URL('./gemini.mjs', import.meta.url), 'utf8') + '\nawait runVoice();';
const channels = new Map();
const starts = [];
let running = 0;

// Bind to the immutable Docker ID already checked for this Pi socket. Never
// resolve a second, browser-supplied container name or use the Hub's credentials.
export function bindVoice(socket, id, device) {
  if (!device || !/^[0-9a-f]{64}$/.test(id)) return null;
  const channel = randomUUID();
  const lifetime = new AbortController();
  channels.set(channel, { id, device, socket, signal: lifetime.signal });
  socket.once('close', () => {
    channels.delete(channel);
    lifetime.abort();
  });
  return channel;
}

export function voiceTarget(url, device) {
  const target = channels.get(url.searchParams.get('channel'));
  if (!device || !target || target.device !== device || target.socket.destroyed) return { status: 403 };
  const lang = url.searchParams.get('lang') || 'hk';
  const id = url.searchParams.get('provider');
  const discover = url.pathname === '/api/voice/status' && id === null;
  const provider = discover ? null : voiceProviders.find(p => p.id === id);
  if (!['hk', 'auto', 'en'].includes(lang) || (!discover && !provider) ||
      (url.pathname === '/api/voice/access' && !provider?.transcribers) ||
      (url.pathname === '/api/voice/listen' && !provider?.stream) ||
      (url.pathname === '/api/voice/live' && !['webrtc', 'gateway'].includes(provider?.live))) return { status: 400 };
  let stt = url.searchParams.get('transcriber');
  if (provider?.transcribers && ['/api/voice/listen', '/api/voice/transcribe'].includes(url.pathname)) {
    stt ??= 'gemini'; // Older clients only supported Gemini.
    if (!Object.hasOwn(provider.transcribers, stt)) return { status: 400 };
  } else if (stt !== null) return { status: 400 };
  const flags = url.searchParams.getAll('search');
  if (flags.length && (url.pathname !== '/api/voice/call' || flags.length !== 1 || flags[0] !== '1')) return { status: 400 };
  let call;
  if (url.pathname === '/api/voice/call') {
    const model = url.searchParams.get('model'), voice = url.searchParams.get('voice');
    const search = flags.length === 1;
    if (!validCall(provider, model, voice, search)) return { status: 400 };
    call = { model, voice, search };
  }
  const now = Date.now();
  while (starts.length && starts[0] <= now - 60000) starts.shift();
  if (starts.length >= 30 || running >= 4) return { status: 429 };
  starts.push(now);
  return { ...target, lang, provider, call, stt };
}

function launch(target, action, connection) {
  // Only the installed adapter source and allowlisted options are arguments.
  // The image needs no new files or packages. Audio always travels on stdin.
  const args = ['exec', '-i', target.id, 'node', '--input-type=module', '--eval', adapter, action, target.lang, target.provider?.id ?? ''];
  if (target.call) args.push(target.call.model, target.call.voice);
  if (target.call?.search) args.push('search');
  if (target.stt) args.push(target.stt);
  const child = spawn('docker', args, {
    stdio: ['pipe', 'pipe', 'ignore'], timeout: target.call ? 632000 : action === 'listen' ? 76000 : 42000,
  });
  running++;
  const stop = () => {
    child.stdin.destroy();
    if (!child.killed && child.exitCode === null) child.kill();
  };
  target.signal.addEventListener('abort', stop, { once: true });
  connection.once('close', stop);
  child.on('error', () => child.stdin.destroy());
  child.stdin.on('error', stop);
  child.stdout.on('error', stop);
  child.once('close', () => {
    running--;
    target.signal.removeEventListener('abort', stop);
    connection.off('close', stop);
  });
  return child;
}

// A failed dependency is not a broken tunnel. Proxies can replace 502/504
// responses with their own error pages, losing the actionable JSON message.
const invalidReply = [424, 'Unexpected voice response. Check the selected model and audio format.'];
const failures = new Map([
  [20, [400, 'Invalid audio or voice options.']],
  [21, invalidReply],
  [22, [422, 'No usable transcript. Try a shorter recording.']],
  [23, [503, 'Set up the selected API key in Pi for this workspace.']],
  [providerExit.quota, [429, 'Provider rate limit or quota reached.']],
  [providerExit.rejected, [424, 'The provider rejected the request. Check the model and voice settings.']],
  [providerExit.key, [424, 'The provider rejected the workspace API key. Check Pi credentials.']],
  [providerExit.access, [424, 'Provider access denied (403). Check project and model permissions.']],
  [providerExit.billing, [424, 'The provider requires payment. Check credits and billing.']],
  [providerExit.model, [424, 'Provider model or endpoint not found (404). Check model availability.']],
  [providerExit.region, [424, 'The provider does not support the workspace network location.']],
  [providerExit.unavailable, [424, 'The voice service is temporarily unavailable. Try again later.']],
  [providerExit.network, [424, 'Cannot reach the provider. Check the workspace network and DNS.']],
  [providerExit.timeout, [424, 'The voice request timed out. Check the workspace connection.']],
  [providerExit.liveSetup, [424, 'Gemini Live rejected the session. Check model access and voice settings.']],
  [providerExit.liveToken, [424, 'Gemini Live could not issue a call token. Try connecting via the workspace.']],
  [providerExit.webrtc, [424, 'Google WebRTC negotiation failed. Try connecting via the workspace.']],
  [providerExit.routerConnect, [424, 'Could not open OpenRouter Realtime. Check workspace connectivity, alpha access, Global region and available credits.']],
  [providerExit.routerPolicy, [424, 'OpenRouter policy prevents this request. Check permitted models in Voice settings.']],
  [providerExit.routerSTT, [424, 'OpenRouter rejected the recording. Check access or choose another transcription model.']],
]);

export async function voiceRequest(req, res, url, device, json) {
  const error = (status, message) => json(res, status, { error: message });
  const action = url.pathname.slice('/api/voice/'.length);
  if (req.method !== 'POST' || !['status', 'access', 'transcribe', 'speak', 'live'].includes(action)) return error(404, 'Not found.');
  const target = voiceTarget(url, device);
  if (target.status) return error(target.status, target.status === 429 ? 'Voice busy. Try again later.' : 'Reconnect to your workspace.');
  const pcm = action === 'transcribe';
  const mime = req.headers['content-type']?.split(';')[0];
  if (mime !== (pcm ? 'application/octet-stream' : 'application/json')) return error(415, 'Invalid voice content type.');
  const limit = pcm ? 60 * 32000 : 65536;
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      return error(413, 'Recording or voice request too large.');
    }
    chunks.push(chunk);
  }
  if (pcm && (size < 3200 || size % 2)) return error(400, 'Expected 16 kHz mono PCM.');
  const input = Buffer.concat(chunks, size);
  let options;
  if (!pcm) {
    try {
      options = JSON.parse(input.toString());
      if (!options || typeof options !== 'object' || Array.isArray(options)) return error(400, 'Expected a JSON object.');
      if (action !== 'live' && options.search !== undefined) return error(400, 'Search requires a live call.');
      if (action === 'live' && !validCall(target.provider, options.model, options.voice, options.search)) {
        return error(400, 'Invalid call model, voice or search option.');
      }
    } catch { return error(400, 'Invalid voice request.'); }
  }
  if (res.destroyed) return;
  if (target.signal.aborted || target.socket.destroyed) return error(403, 'Workspace disconnected.');
  if (running >= 4) return error(429, 'Voice busy. Try again later.');
  const child = launch(target, action, res);
  const outputLimit = action === 'speak' ? 8 * 1024 * 1024 : 65536;
  const output = [];
  let total = 0;
  child.stdout.on('data', data => {
    total += data.length;
    if (total > outputLimit) return child.kill();
    output.push(data);
  });
  child.once('close', code => {
    if (res.destroyed) return;
    if (target.signal.aborted) return error(403, 'Workspace disconnected.');
    if (failures.has(code)) return error(...failures.get(code));
    if (code === 0 && total <= outputLimit) {
      const data = Buffer.concat(output);
      if (action === 'speak') {
        if (data.length >= 44 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE') {
          res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
          return res.end(data);
        }
      } else {
        try {
          const result = JSON.parse(data.toString());
          if (action === 'status') {
            // Keep the single-provider response for existing clients. Never let
            // the container supply labels, endpoint URLs or arbitrary fields.
            if (target.provider) {
              const { id } = target.provider;
              return json(res, 200, { [id]: result[id] === true });
            }
            const providers = voiceProviders.filter(p => result[p.id] === true)
              .map(({ id, name, stream, live, search, models, fixedVoices, transcribers }) => ({ id, name, stream, live, search, models, fixedVoices, transcribers }));
            return json(res, 200, { providers });
          }
          if (action === 'access') return json(res, 200, safeAccess(target.provider.id, result));
          if (action === 'transcribe' && typeof result.text === 'string' && result.text.length <= 4000) return json(res, 200, { text: result.text });
          if (action === 'live' && target.provider.live === 'gateway') {
            if (typeof result.token === 'string' && /^vcst_[\w.-]{1,4096}$/.test(result.token)) {
              return json(res, 200, { token: result.token, modelId: gatewayCallId(options.model), setup: gatewaySetup(options.voice, target.lang) });
            }
          } else if (action === 'live' && result.answer?.startsWith('v=0')) return json(res, 200, { answer: result.answer });
        } catch { /* Never forward raw process output. */ }
      }
    }
    if (action === 'status' || (code !== 0 && total <= outputLimit)) {
      return error(503, 'Workspace voice adapter failed. Check the running container, Node.js and Pi.');
    }
    error(...invalidReply);
  });
  child.stdin.end(input);
}

// Private caption or call socket. The browser can send only paced PCM, never
// provider events or commands. No voice traffic is broadcast on Pi RPC.
export function listen(target, socket, decode, send) {
  const call = !!target.call;
  const child = launch(target, call ? 'call' : 'listen', socket);
  const maxLine = call ? 262144 : 65536;
  let readyAt = 0, received = 0, pending = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    if (socket.writableEnded || target.signal.aborted) return;
    pending += chunk;
    let newline;
    while ((newline = pending.indexOf('\n')) >= 0) {
      if (newline > maxLine || socket.writableLength > 524288) return socket.destroy();
      try {
        const msg = JSON.parse(pending.slice(0, newline));
        pending = pending.slice(newline + 1);
        if (call) {
          const event = callEvent(msg, target.call.search && target.provider.search);
          if (!event) return socket.destroy();
          if (event.type === 'session-created' || event.type === 'session-updated') readyAt ||= Date.now();
          if (!readyAt) return socket.destroy();
          send(socket, JSON.stringify(event));
        } else if (msg.ready === true && !readyAt) {
          readyAt = Date.now();
          send(socket, '{"ready":true}');
        } else if (readyAt && typeof msg.text === 'string' && msg.text.length <= 4000) {
          send(socket, JSON.stringify({ text: msg.text, final: msg.final === true }));
          if (msg.final === true) return socket.end(Buffer.from([0x88, 2, 3, 232])); // Close 1000
        } else return socket.destroy();
      } catch { return socket.destroy(); }
    }
    if (pending.length > maxLine) socket.destroy();
  });
  child.once('close', code => {
    if (socket.writableEnded || socket.destroyed) return;
    if (!target.signal.aborted && failures.has(code)) {
      send(socket, JSON.stringify({ type: 'relay-error', message: failures.get(code)[1] }));
    }
    socket.end(Buffer.from([0x88, 2, 3, 243])); // Close 1011
  });
  decode(socket, data => {
    if (socket.writableEnded) return;
    received += data.length;
    if (!readyAt || data.length !== 1600 || received > Math.min((call ? 600 : 60) * 32000, (Date.now() - readyAt + 1500) * 32) ||
        child.stdin.writableLength > 64000 || !child.stdin.writable) return socket.destroy();
    child.stdin.write(data.toString('base64') + '\n');
  }, () => child.stdin.end(), true);
}
