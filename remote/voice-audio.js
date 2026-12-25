// ---
// name: voice-audio.js
// description: Browser audio capture, bounded voice transport, playback and calls via WebRTC or WebSocket.
// version: 1.23.0
// updated: 2026.12.25
// ---
function endpoint(action, prefs) {
  const query = new URLSearchParams({ channel: prefs.channel });
  if (action !== "status") {
    query.set("provider", prefs.provider);
    query.set("lang", prefs.lang);
    if (prefs.transcriber && (action === "transcribe" || action === "listen")) query.set("transcriber", prefs.transcriber);
  }
  return `/api/voice/${action}?${query}`;
}

export async function post(action, prefs, data, signal) {
  const binary = data instanceof Blob;
  const response = await fetch(endpoint(action, prefs), {
    method: "POST", signal, redirect: "error",
    headers: {
      "content-type": binary ? "application/octet-stream" : "application/json",
      accept: action === "speak" ? "audio/wav, application/json" : "application/json",
    },
    body: binary ? data : JSON.stringify(data),
  });
  if (!response.ok) {
    const label = { status: "Provider check", access: "Model check", transcribe: "Transcription", speak: "Speech", live: "Conversation" }[action];
    const where = prefs.provider ? `${label} (${prefs.provider})` : label;
    const json = response.headers.get("content-type")?.split(";")[0] === "application/json";
    const body = json ? await response.json().catch(() => null) : null;
    if (typeof body?.error === "string" && body.error) throw new Error(`${where}: ${body.error}`);
    // A proxy error page isn't a provider refusal. Never retry audio automatically.
    throw new Error(`${where}: no details from Remote Hub (HTTP ${response.status}). Check the Hub and tunnel connection.`);
  }
  return response;
}

export async function microphone(signal, onLost) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("A secure browser with microphone access is required.");
  const media = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const stop = () => media.getTracks().forEach(track => track.stop());
  if (signal.aborted) stop(); // Permission prompts may outlive the panel.
  signal.throwIfAborted();
  signal.addEventListener("abort", stop, { once: true });
  media.getAudioTracks()[0].addEventListener("ended", () => onLost("Microphone disconnected."), { signal });
  return media;
}

function rms(samples) {
  let power = 0;
  for (const sample of samples) power += sample * sample;
  return Math.sqrt(power / samples.length);
}

// WebRTC sends the mic track directly, bypassing the PCM worklet. Tap the
// same stream locally without connecting it to speakers or sending more audio.
function monitorMic(context, media, signal, level) {
  if (!level || signal.aborted) return;
  let source, timer;
  const stop = () => { clearInterval(timer); source?.disconnect(); };
  try {
    const analyser = context.createAnalyser();
    const samples = new Float32Array(analyser.fftSize);
    source = context.createMediaStreamSource(media);
    source.connect(analyser);
    timer = setInterval(() => {
      analyser.getFloatTimeDomainData(samples);
      level(rms(samples));
    }, 50);
    signal.addEventListener("abort", stop, { once: true });
  } catch {
    stop(); // An unavailable meter must not interrupt a working call.
  }
}

export async function capture(context, media, signal, frame, onLost) {
  if (!context.audioWorklet || context.sampleRate < 16000) throw new Error("This browser does not support microphone processing.");
  await context.audioWorklet.addModule("/pcm-worklet.js");
  signal.throwIfAborted();
  const source = context.createMediaStreamSource(media);
  const node = new AudioWorkletNode(context, "pi-mic", { numberOfOutputs: 0 });
  node.onprocessorerror = () => onLost("Microphone processing stopped.");
  node.port.onmessage = ({ data }) => {
    if (!signal.aborted) frame(data, rms(data) / 32768);
  };
  signal.addEventListener("abort", () => {
    node.port.close();
    source.disconnect();
    node.disconnect();
  }, { once: true });
  source.connect(node);
}

// Keep a short pre-roll so the first consonant survives local silence detection.
export function utterance() {
  const frames = [];
  let voiced = 0, silence = 0;
  return (samples, rms) => {
    frames.push(samples);
    if (rms > 0.014) {
      voiced++;
      silence = 0;
    } else {
      silence++;
      if (voiced < 3) voiced = 0;
    }
    if (voiced < 3 && frames.length > 7) frames.shift();
    if (voiced >= 3 && silence >= 15) return frames;
    return null;
  };
}

export async function transcribe(prefs, frames, signal) {
  const response = await post("transcribe", prefs, new Blob(frames), signal);
  return (await response.json()).text;
}

export function captions(prefs, signal, onCaption, onLost) {
  const url = new URL(endpoint("listen", prefs), location.href);
  url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(url);
  signal.addEventListener("abort", () => socket.close(), { once: true });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Live transcription timed out.")), 15000);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
    const lost = message => {
      clearTimeout(timer);
      const why = prefs.live === "gateway" ? `Vercel captions: ${message || "connection closed."} Check Vercel access in Voice settings.` :
        message || "Transcription unavailable. Check the selected provider or choose local pause detection.";
      reject(new Error(why));
      if (!signal.aborted) onLost(why);
    };
    socket.onclose = () => lost();
    socket.onmessage = ({ data }) => {
      if (signal.aborted) return;
      let msg;
      try { msg = JSON.parse(data); } catch { return lost(); }
      if (msg.type === "relay-error") return lost(msg.message);
      if (msg.ready) {
        clearTimeout(timer);
        resolve(frame => {
          if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 64000) return lost();
          socket.send(frame);
        });
      }
      if (typeof msg.text === "string" && msg.text) onCaption(msg.text, msg.final === true);
    };
  });
}

export async function play(context, prefs, text, signal) {
  if (prefs.quality === "device") {
    if (!("speechSynthesis" in window)) throw new Error("Browser speech is unavailable.");
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = prefs.lang === "hk" ? "zh-HK" : prefs.lang === "en" ? "en-US" : navigator.language;
    utterance.rate = prefs.speed;
    return new Promise((resolve, reject) => {
      utterance.onend = resolve;
      utterance.onerror = () => reject(new Error("Browser voice unavailable. Check installed voices."));
      signal.addEventListener("abort", () => { speechSynthesis.cancel(); resolve(); }, { once: true });
      speechSynthesis.speak(utterance);
    });
  }
  const response = await post("speak", prefs, { text, quality: prefs.quality, voice: prefs.name }, signal);
  const buffer = await context.decodeAudioData(await response.arrayBuffer());
  signal.throwIfAborted();
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.playbackRate.value = prefs.speed;
  source.connect(context.destination);
  return new Promise(resolve => {
    source.onended = resolve;
    signal.addEventListener("abort", () => { source.stop(); resolve(); }, { once: true });
    source.start();
  });
}

// A call can only suggest a task. Its data channel has no access to the Pi socket.
export function liveEvents({ caption, propose, status, fail, search }, send) {
  const streams = new Map(), latest = {};
  return event => {
    const id = event.transcript_id;
    switch (event.event_type) {
      case "output.transcript.start":
        if (typeof id !== "string" || !id || id.length > 512 || streams.has(id)) break;
        if (streams.size >= 8) streams.delete(streams.keys().next().value);
        streams.set(id, { user: event.source === "user", text: "", pending: false });
        break;
      case "output.transcript.delta": {
        const stream = streams.get(id);
        if (!stream || typeof event.text !== "string") break;
        // Interim hypotheses replace only the uncommitted tail. Both speakers
        // can be mid-sentence at once, even during a short interjection.
        const interim = event.transcription_type === "interim";
        const text = (stream.text + event.text).slice(-4000);
        if (!interim) stream.text = text;
        stream.pending = interim && !!event.text;
        latest[stream.user] = id;
        caption(stream.user, text, !interim);
        break;
      }
      case "output.transcript.stop": {
        const stream = streams.get(id);
        if (stream?.pending && latest[stream.user] === id) caption(stream.user, stream.text, false);
        streams.delete(id);
        break;
      }
      case "output.audio.start": status("Speaking"); break;
      case "output.audio.stop":
      case "output.interrupted": status("Listening"); break;
      case "interaction.status_update":
        if (event.status === "idle") status("Listening");
        if (event.status === "in_progress") status("Thinking");
        break;
      // Native search is executed by Google. Never forward its queries or
      // results to the draft tool, or send a client function_result for it.
      case "step.start": case "step.delta": {
        if (!search) break;
        const step = event.event_type === "step.start" ? event.step : event.delta;
        if (step?.type === "google_search_call") search("started");
        if (step?.type !== "google_search_result") break;
        if (step.is_error) search("failed");
        else if (Array.isArray(step.result) && step.result.length) {
          search("completed", step.result.map(r => r?.search_suggestions).filter(Boolean));
        }
        break;
      }
      case "function_call": {
        const task = event.arguments?.task;
        const valid = event.name === "propose_task" && typeof task === "string" && task.trim() && task.length <= 4000;
        if (valid) propose(task.trim());
        send({ event_type: "function_result", call_id: event.call_id, name: event.name, is_error: !valid,
          result: { status: valid ? "draft_only_awaiting_on_screen_review" : "rejected" } });
        break;
      }
      case "error":
      case "interaction.requires_reconnection":
      case "interaction.completed":
      case "interaction.cancelled": fail("Live call ended. Start a new call to reconnect."); break;
    }
  };
}

// A workspace call sends only PCM to the paired Hub. A direct Vercel call
// sends its short-lived, model-bound secret only to the fixed Gateway host.
async function socketCall(context, prefs, media, signal, handlers) {
  const service = { webrtc: "Google", gateway: "Vercel", router: "OpenRouter" }[prefs.live];
  const model = prefs.liveModel;
  const relay = prefs.live === "router" || prefs.relay === true;
  let socket, setup, opened = false;
  if (relay) {
    const url = new URL(endpoint("call", prefs), location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("model", model);
    url.searchParams.set("voice", prefs.name);
    if (prefs.search === true) url.searchParams.set("search", "1");
    socket = new WebSocket(url);
  } else {
    const response = await post("live", prefs, { model, voice: prefs.name }, signal);
    const data = await response.json();
    signal.throwIfAborted();
    if (typeof data.token !== "string" || !/^vcst_[\w.-]{1,4096}$/.test(data.token)) throw new Error("Invalid call token.");
    setup = data.setup;
    if (setup?.type !== "session-update" || typeof data.modelId !== "string") throw new Error("Restart Remote Hub to update the call settings.");
    const url = new URL("wss://ai-gateway.vercel.sh/v4/ai/realtime-model");
    // The trusted Hub returns the same qualified model it bound to the token.
    url.searchParams.set("ai-model-id", data.modelId);
    socket = new WebSocket(url, ["ai-gateway-realtime.v1", "ai-gateway-auth." + data.token]);
  }
  const setupHint = service === "Google" ? "Check model access or choose another Conversation model." : `Check ${service} access in Voice settings.`;
  const timeout = setTimeout(() => handlers.fail(`${service} call timed out.`), 30000);
  const gain = context.createGain();
  gain.connect(context.destination);
  const playing = new Set();
  let next = 0, ready = false, reply = "", interrupted;
  function flush() {
    for (const source of playing) source.stop();
    playing.clear();
    next = 0;
  }
  signal.addEventListener("abort", () => {
    clearTimeout(timeout);
    socket.close();
    flush();
    gain.disconnect();
  }, { once: true });
  function send(event) {
    if (signal.aborted) return;
    if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 96000) {
      return handlers.fail(`${service} voice connection stalled.`);
    }
    socket.send(relay ? event : JSON.stringify(event));
  }
  // Queue contiguous PCM rather than starting each arriving packet immediately.
  function audio(delta) {
    if (typeof delta !== "string" || !delta || next > context.currentTime + 12 || playing.size >= 512) throw new Error();
    const pcm = new Int16Array(Uint8Array.from(atob(delta), c => c.charCodeAt(0)).buffer);
    const buffer = context.createBuffer(1, pcm.length, 24000);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) samples[i] = pcm[i] / 32768;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    source.onended = () => {
      if (playing.delete(source) && !playing.size && !signal.aborted) handlers.status("Listening");
    };
    if (!playing.size) handlers.status("Speaking");
    playing.add(source);
    next = Math.max(next, context.currentTime + 0.015);
    source.start(next);
    next += buffer.duration;
  }
  socket.onopen = () => {
    opened = true;
    if (!relay) send(setup);
  };
  // A browser error event precedes close and hides the close code. Do not
  // report it first or echo a provider's potentially sensitive reason text.
  socket.onclose = ({ code }) => {
    if (signal.aborted) return;
    const route = relay ? "via workspace" : "direct";
    const hint = !opened ? (relay ? "Reconnect to Remote Hub." : "Try the workspace connection in Voice settings.") :
      !ready ? setupHint : "Start a new call to reconnect.";
    const stage = !opened ? "WebSocket handshake failed" : !ready ? "session setup failed" : "call ended";
    handlers.fail(`${service} ${route}: ${stage} (${code}). ${hint}`);
  };
  // In relay mode the container sends the draft-only tool acknowledgement.
  const receive = liveEvents(handlers, result => !relay && send({ type: "conversation-item-create", item: {
    type: "function-call-output", name: result.name, callId: result.call_id, output: JSON.stringify(result.result),
  } }));
  let current;
  socket.onmessage = ({ data }) => {
    if (signal.aborted) return;
    try {
      if (typeof data !== "string" || data.length > 262144) throw new Error();
      const event = JSON.parse(data);
      switch (event.type) {
        case "session-created":
        case "session-updated":
          if (ready) break;
          ready = true;
          void capture(context, media, signal, (frame, volume) => {
            handlers.level?.(volume);
            if (relay) return send(frame);
            const audio = btoa(String.fromCharCode(...new Uint8Array(frame.buffer, frame.byteOffset, frame.byteLength)));
            send({ type: "input-audio-append", audio });
          }, handlers.fail).then(() => {
            clearTimeout(timeout);
            if (!signal.aborted) handlers.status("Listening");
          }).catch(() => handlers.fail("Microphone processing stopped."));
          break;
        case "speech-started":
          interrupted = current;
          reply = "";
          flush();
          handlers.status("Listening");
          break;
        case "response-created": current = event.responseId; reply = ""; break;
        case "audio-delta":
          if (!interrupted || interrupted !== event.responseId) audio(event.delta);
          break;
        case "search":
          if (relay && prefs.search === true) handlers.search?.(event.state, prefs.live === "webrtc" ? event.suggestions : undefined);
          break;
        case "transcript":
          if (relay && prefs.live === "webrtc") receive(event);
          break;
        case "input-transcription-completed":
          if (typeof event.transcript === "string") handlers.caption(true, event.transcript.slice(0, 4000), true);
          break;
        case "audio-transcript-delta":
          if (typeof event.delta === "string" && (!interrupted || event.responseId !== interrupted)) {
            reply = (reply + event.delta).slice(-4000);
            handlers.caption(false, reply, false);
          }
          break;
        case "audio-transcript-done":
          if (interrupted && event.responseId === interrupted) break;
          if (typeof event.transcript === "string") reply = event.transcript.slice(-4000);
          if (reply) handlers.caption(false, reply, true);
          reply = "";
          break;
        case "function-call-arguments-done":
          receive({ event_type: "function_call", name: event.name, call_id: event.callId, arguments: JSON.parse(event.arguments) });
          break;
        case "relay-error":
          if (relay) handlers.fail(`${service} via workspace: ${event.message}`);
          break;
        case "error":
        case "session-closed":
          handlers.fail(ready ? `${service} ended the call. Check quota and session limits.` :
            `${service} rejected session setup. ${setupHint}`);
          break;
      }
    } catch { handlers.fail(`Invalid ${service} voice response.`); }
  };
  return {
    get muted() { return gain.gain.value === 0; },
    set muted(value) { gain.gain.value = value ? 0 : 1; },
  };
}

export async function call(context, prefs, media, signal, handlers) {
  if (!["gateway", "webrtc", "router"].includes(prefs.live)) throw new Error("Conversation is unavailable with this provider.");
  if (prefs.live !== "webrtc" || prefs.relay) return socketCall(context, prefs, media, signal, handlers);
  if (!window.RTCPeerConnection) throw new Error("WebRTC is unavailable. Try connecting via the workspace.");
  const pc = new RTCPeerConnection();
  const audio = new Audio();
  const channels = new Set();
  let connected = false, active;
  const send = event => {
    if (active?.readyState === "open") active.send(JSON.stringify(event));
  };
  pc.addTrack(media.getAudioTracks()[0], media);
  const failed = () => handlers.fail("Google WebRTC connection failed. Try connecting via the workspace.");
  const timeout = setTimeout(failed, 30000);
  let disconnected;
  signal.addEventListener("abort", () => {
    clearTimeout(timeout);
    clearTimeout(disconnected);
    send({ event_type: "interaction.cancel" });
    for (const channel of channels) channel.close();
    pc.close();
    audio.pause();
    audio.srcObject = null;
  }, { once: true });
  // Gemini can open its own events channel. Accept bounded UTF-8 JSON from
  // either side, but start the call (and the local mic meter) only once.
  const receive = liveEvents(handlers, send);
  const decoder = new TextDecoder();
  function attach(channel) {
    channels.add(channel);
    channel.binaryType = "arraybuffer";
    channel.onmessage = ({ data }) => {
      if (signal.aborted) return;
      if (data instanceof ArrayBuffer && data.byteLength <= 65536) data = decoder.decode(data);
      if (typeof data !== "string" || data.length > 65536) return;
      let event;
      try { event = JSON.parse(data); } catch { return; }
      if (!event || typeof event !== "object") return;
      active = channel;
      receive(event);
    };
    channel.onopen = () => {
      if (signal.aborted || connected) return;
      connected = true;
      active = channel;
      clearTimeout(timeout);
      monitorMic(context, media, signal, handlers.level);
      handlers.status("Listening");
    };
    channel.onclose = () => {
      channels.delete(channel);
      if (active === channel) active = [...channels].find(c => c.readyState === "open");
      if (!signal.aborted && !active && (connected || !channels.size)) handlers.fail("Live call disconnected.");
    };
    if (channel.readyState === "open") channel.onopen();
  }
  pc.ondatachannel = ({ channel }) => {
    if (signal.aborted || (channel.label && channel.label !== "events") || channels.size >= 2) return channel.close();
    attach(channel);
  };
  attach(pc.createDataChannel("events"));
  pc.onconnectionstatechange = () => {
    clearTimeout(disconnected);
    if (signal.aborted) return;
    if (pc.connectionState === "failed") failed();
    // A brief Wi-Fi/mobile handoff is not a terminal ICE failure.
    if (pc.connectionState === "disconnected") disconnected = setTimeout(failed, 5000);
  };
  pc.ontrack = ({ track }) => {
    if (signal.aborted || track.kind !== "audio") return;
    audio.srcObject = new MediaStream([track]);
    audio.play().catch(() => handlers.fail("Audio playback blocked by the browser."));
  };
  // Match Google's SDK: signal the initial offer without waiting for local
  // candidates or uploading the device's gathered network addresses.
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  signal.throwIfAborted();
  const response = await post("live", prefs, {
    offer: offer.sdp, model: prefs.liveModel, voice: prefs.name, search: prefs.search === true,
  }, signal);
  const { answer } = await response.json();
  signal.throwIfAborted();
  try { await pc.setRemoteDescription({ type: "answer", sdp: answer }); }
  catch { throw new Error("Invalid Google WebRTC answer. Try connecting via the workspace."); }
  return audio;
}
