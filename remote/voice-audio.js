// ---
// name: voice-audio.js
// description: Browser audio capture, bounded voice transport, playback and Gemini WebRTC calls.
// version: 1.1.0
// updated: 2026.12.23
// ---
// Chat v1.1.0 media core, with requests scoped to the paired Pi socket.
function endpoint(action, prefs) {
  const query = new URLSearchParams({ channel: prefs.channel, lang: prefs.lang });
  return `/api/voice/${action}?${query}`;
}

export async function post(action, prefs, data, signal) {
  const binary = data instanceof Blob;
  const response = await fetch(endpoint(action, prefs), {
    method: "POST", signal,
    headers: { "content-type": binary ? "application/octet-stream" : "application/json" },
    body: binary ? data : JSON.stringify(data),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body.error || `Voice request failed (${response.status}).`);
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

export async function capture(context, media, signal, frame, onLost) {
  if (!context.audioWorklet || context.sampleRate < 16000) throw new Error("This browser does not support microphone processing.");
  await context.audioWorklet.addModule("/pcm-worklet.js");
  signal.throwIfAborted();
  const source = context.createMediaStreamSource(media);
  const node = new AudioWorkletNode(context, "pi-mic", { numberOfOutputs: 0 });
  node.onprocessorerror = () => onLost("Microphone processing stopped.");
  node.port.onmessage = ({ data }) => {
    let power = 0;
    for (const sample of data) power += sample * sample;
    frame(data, Math.sqrt(power / data.length) / 32768);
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
    const lost = () => {
      clearTimeout(timer);
      const why = "Transcription unavailable. Check Pi’s Google key or choose local pause detection.";
      reject(new Error(why));
      if (!signal.aborted) onLost(why);
    };
    socket.onclose = lost;
    socket.onmessage = ({ data }) => {
      if (signal.aborted) return;
      let msg;
      try { msg = JSON.parse(data); } catch { return lost(); }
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
export function liveEvents({ caption, propose, status, fail }, send) {
  const streams = new Map();
  return event => {
    const id = event.transcript_id;
    switch (event.event_type) {
      case "output.transcript.start":
        if (streams.size >= 8) streams.delete(streams.keys().next().value);
        streams.set(id, { user: event.source === "user", text: "" });
        break;
      case "output.transcript.delta": {
        const stream = streams.get(id);
        if (!stream || typeof event.text !== "string") break;
        const interim = event.transcription_type === "interim";
        if (!interim) stream.text = (stream.text + event.text).slice(-4000);
        caption(stream.user, interim ? event.text.slice(-4000) : stream.text, !interim);
        break;
      }
      case "output.transcript.stop": streams.delete(id); break;
      case "output.audio.start": status("Speaking"); break;
      case "output.audio.stop":
      case "output.interrupted": status("Listening"); break;
      case "interaction.status_update":
        if (event.status === "idle") status("Listening");
        if (event.status === "in_progress") status("Thinking");
        break;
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

export async function call(prefs, media, signal, handlers) {
  if (!window.RTCPeerConnection) throw new Error("WebRTC is unavailable in this browser.");
  const pc = new RTCPeerConnection();
  const audio = new Audio();
  const channel = pc.createDataChannel("events");
  const send = event => {
    if (channel.readyState === "open") channel.send(JSON.stringify(event));
  };
  const timeout = setTimeout(() => handlers.fail("Could not connect to Gemini Live."), 30000);
  signal.addEventListener("abort", () => {
    clearTimeout(timeout);
    send({ event_type: "interaction.cancel" });
    channel.close();
    pc.close();
    audio.pause();
    audio.srcObject = null;
  }, { once: true });
  const receive = liveEvents(handlers, send);
  channel.onmessage = event => {
    if (signal.aborted || typeof event.data !== "string" || event.data.length > 65536) return;
    try { receive(JSON.parse(event.data)); } catch { handlers.fail("Invalid live response."); }
  };
  channel.onopen = () => { clearTimeout(timeout); handlers.status("Listening"); };
  channel.onclose = () => handlers.fail("Live call disconnected.");
  pc.onconnectionstatechange = () => {
    if (["failed", "disconnected"].includes(pc.connectionState)) handlers.fail("Voice connection lost.");
  };
  pc.ontrack = ({ track }) => {
    if (signal.aborted || track.kind !== "audio") return;
    audio.srcObject = new MediaStream([track]);
    audio.play().catch(() => handlers.fail("Audio playback blocked by the browser."));
  };
  pc.addTrack(media.getAudioTracks()[0], media);
  await pc.setLocalDescription(await pc.createOffer());
  if (pc.iceGatheringState !== "complete") {
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 2000);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === "complete") { clearTimeout(timer); resolve(); }
      };
    });
  }
  signal.throwIfAborted();
  const response = await post("live", prefs, {
    offer: pc.localDescription.sdp, model: prefs.liveModel, voice: prefs.name,
  }, signal);
  const { answer } = await response.json();
  signal.throwIfAborted();
  await pc.setRemoteDescription({ type: "answer", sdp: answer });
  return audio;
}
