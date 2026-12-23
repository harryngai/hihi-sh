// ---
// name: voice.js
// description: Composer dictation and Voice Agent conversations with explicit Pi task review.
// version: 1.2.1
// updated: 2026.12.23
// ---
import { call, captions, capture, microphone, play, post, transcribe, utterance } from "./voice-audio.js";

const byId = name => document.getElementById(`voice-${name}`);
const labels = { google: "Google Direct", vercel: "Vercel" };
const limit = 60_000;

// Only summarize the matched final assistant message. Suppress likely credentials,
// commands, code, tables and URLs before sending anything for speech.
export function spokenSummary(text, lang) {
  const fallback = lang === "hk" ? "請查看畫面上的工作結果。" : "Check the result on screen.";
  const sensitive = /secret|password|passcode|credential|token|api[ _-]?key|authorization|bearer|private key|\b(?:pin|otp)\b|密碼|金鑰|密鑰|憑證|驗證碼|[a-z\d_+\/-]{24,}|\d{6,}|\S+@\S+/i;
  if (!text || text.length > 8000 || sensitive.test(text)) return fallback;
  const clean = text.replace(/(?:```|~~~)[\s\S]*?(?:```|~~~|$)/g, " ").replace(/`[^`\n]*(?:`|$)/g, " ")
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/https?:\/\/\S+/g, " ")
    .split("\n").filter(line => !/^\s*(?:[>$]|-{3}|#{1,6} |git |npm |curl |sudo )|^ {4}|[|{}=<>`]/.test(line))
    .join(" ").replace(/[*_#~]/g, "").replace(/\s+/g, " ").trim();
  if (!clean) return fallback;
  if (clean.length <= 280) return clean;
  const sentences = clean.match(/[^。！？.!?]+[。！？.!?]+/g) || [];
  const short = sentences.filter(s => s.length < 150);
  return short.length ? [...new Set([short[0], short.at(-1)])].join(" ").slice(0, 280) : fallback;
}

export function taskText(value) {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || text.length > 4000 || /^[!\/]/.test(text) || /[\u0000\u202a-\u202e\u2066-\u2069]/.test(text)) return null;
  return text;
}

// Preserve the current draft, including edits made during transcription.
// Don't insert provider output into shell or slash-command shortcuts.
export function dictationSuffix(draft, transcript) {
  const words = taskText(transcript);
  if (!words || /^[!\/]/.test(draft.trimStart())) return null;
  return draft && !/\s$/.test(draft) ? " " + words : words;
}

function preferences() {
  const fields = ["provider", "lang", "recognition", "live-model", "name", "quality", "speed", "speak", "continue"];
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("hihi_remote_voice") || "{}") ?? {}; } catch { /* defaults */ }
  const prefs = {};
  for (const field of fields) {
    const el = byId(field);
    const key = field === "live-model" ? "liveModel" : field;
    const value = saved[key];
    if (el.type === "checkbox" && typeof value === "boolean") el.checked = value;
    if (el.type === "range" && Number.isFinite(value)) el.value = value;
    if (el.options && Array.from(el.options).some(o => o.value === value)) el.value = value;
    const read = () => {
      prefs[key] = el.type === "checkbox" ? el.checked : el.type === "range" ? Number(el.value) : el.value;
      byId("speed-value").textContent = `${byId("speed").value}×`;
    };
    read();
    el.addEventListener("input", () => {
      read();
      try { localStorage.setItem("hihi_remote_voice", JSON.stringify(prefs)); } catch { /* session only */ }
    });
  }
  return prefs;
}

export function setupVoice({ editor, submit, workspace, busy, extractText }) {
  const panel = byId("panel"), mic = byId("btn"), start = byId("start"), draft = byId("draft");
  const quiet = byId("quiet"), mute = byId("mute"), task = byId("task"), note = byId("test-note");
  const caption = byId("captions"), state = byId("state"), error = byId("error"), clock = byId("clock");
  const prefs = preferences();
  const testHint = note.textContent;
  const agent = byId("agent");
  let activity = "live", held;
  const modeButtons = panel.querySelectorAll("[data-mode]");
  let mode = "input", phase = "idle", active, context, job, proposal, media, remoteAudio, frames;
  const options = byId("options");
  let channel, check, ready;
  const titles = new Map([mic, agent].map(button => [button, button.title]));

  function config() {
    return { ...prefs, channel };
  }

  async function refresh() {
    check?.abort();
    check = new AbortController();
    const { signal } = check;
    const info = byId("availability");
    ready = undefined;
    const provider = prefs.provider;
    const name = labels[provider];
    info.textContent = `Checking Pi’s ${name} key…`;
    render();
    try {
      const response = await post("status", config(), {}, signal);
      const data = await response.json();
      if (signal.aborted) return;
      ready = data[provider] === true;
      const id = provider === "vercel" ? "vercel-ai-gateway" : "google";
      info.textContent = ready ? `${name} API key configured in Pi.` : `Set up ${name} with pi auth login ${id} --api-key in this workspace.`;
    } catch (err) {
      if (signal.aborted) return;
      ready = false;
      info.textContent = err.message || "Could not check voice credentials.";
    }
    render();
  }

  function connect(id) {
    close();
    channel = id;
    ready = undefined;
    for (const [button, title] of titles) {
      button.disabled = !channel || !window.isSecureContext;
      button.title = button.disabled ? "Voice requires a paired HTTPS workspace or localhost." : title;
    }
  }

  function render() {
    const idle = phase === "idle", live = mode === "live", review = phase === "review", input = mode === "input";
    const { provider } = prefs;
    const missing = ready === false;
    byId("title").textContent = input ? "Voice Input" : "Voice Agent";
    byId("choices").hidden = input;
    for (const button of modeButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
      button.disabled = !idle;
    }
    let hint = input ? "Dictation adds to your message. Nothing is sent to Pi." :
      live ? "Talk to Gemini. Interrupt by speaking. No workspace access." : "Pause to finish. Review each task before Pi runs it.";
    if (phase === "recording" && input) hint = "Release or tap the mic again to finish. Review in the composer. Charges may apply.";
    if (review || phase === "upload" || phase === "speaking") hint = "Mic off";
    if (phase === "working") hint = "Mic off. Closing voice will not stop Pi.";
    if (idle) hint += " Provider charges may apply.";
    if (assistantContinues() && (idle || phase === "recording" || phase === "speaking")) hint += " The mic reopens after each reply.";
    byId("hint").textContent = idle && (missing || (!input && !ready)) ? byId("availability").textContent :
      `${labels[provider]} · ${hint}`;
    byId("test-sound").disabled = !ready && config().quality !== "device";
    byId("review").hidden = !review;
    start.hidden = review || ["speaking", "working", "testing"].includes(phase);
    start.disabled = idle && (missing || (!input && !ready));
    start.textContent = idle ? (input ? "Start dictation" : live ? "Start conversation" : "Start listening") :
      live ? "End call" : phase === "recording" && input ? "Finish dictation" : "Cancel";
    mute.hidden = !live || phase !== "call";
    quiet.hidden = phase !== "speaking" && (phase !== "call" || !remoteAudio);
    task.hidden = phase !== "call" || !proposal;
    if (phase === "call") {
      const muted = !media?.getAudioTracks()[0].enabled;
      mute.textContent = muted ? "Unmute mic" : "Mute mic";
      if (muted) state.textContent = "Mic muted";
      else if (state.textContent === "Mic muted") state.textContent = "Listening";
      quiet.textContent = remoteAudio?.muted ? "Hear call" : "Mute call";
    } else quiet.textContent = "Stop speech";
    if (idle) state.textContent = start.disabled ? "Check settings" : "Ready";
  }

  // Every capture, network request, call and readout belongs to one abortable operation.
  function reset(next = "idle") {
    active?.abort();
    active = media = remoteAudio = frames = proposal = job = null;
    phase = next;
    task.textContent = "Review task";
    panel.style.removeProperty("--level");
    clock.textContent = caption.textContent = error.textContent = draft.value = "";
    byId("meter").value = 0;
    note.textContent = testHint;
    byId("test-mic").textContent = "Test mic";
    byId("test-sound").textContent = "Test voice";
    render();
  }

  function close() {
    check?.abort();
    options.classList.remove("open");
    held = null;
    reset();
    panel.hidden = true;
    mic.setAttribute("aria-expanded", "false");
    agent.setAttribute("aria-expanded", "false");
    if (context) void context.close().catch(() => {});
    context = null;
  }

  function show(next) {
    const openingAgent = (panel.hidden || mode === "input") && next !== "input";
    mode = next;
    if (next !== "input") activity = next;
    panel.hidden = false;
    mic.setAttribute("aria-expanded", String(mode === "input"));
    agent.setAttribute("aria-expanded", String(mode !== "input"));
    reset();
    if (openingAgent) void refresh();
  }

  function fail(reason) {
    const testing = phase === "testing";
    reset();
    (testing ? note : error).textContent = reason;
  }

  async function run(next, action) {
    reset(next);
    active = new AbortController();
    const { signal } = active;
    const lost = reason => { if (!signal.aborted) fail(reason); };
    try {
      context ??= new AudioContext();
      if (context.state !== "running") await context.resume();
      signal.throwIfAborted();
      await action(signal, lost);
    } catch (err) {
      lost(err.name === "NotAllowedError" ? "Allow microphone access in browser settings." : err.message || "Voice unavailable.");
    }
  }

  function countdown(signal, seconds, done) {
    const until = Date.now() + seconds * 1000;
    const timer = setInterval(() => {
      const left = Math.ceil((until - Date.now()) / 1000);
      clock.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
      if (left <= 0) { clearInterval(timer); done(); }
    }, 250);
    signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  }

  function review(text) {
    if (!text?.trim()) return fail("No speech detected. Try again.");
    if (text.length > 4000) return fail("Please dictate a shorter request.");
    reset("review");
    state.textContent = "Confirm task";
    draft.value = text;
    const speech = !prefs.speak ? "" : prefs.quality === "device" ? " Browser speech is on." :
      ` ${labels[prefs.provider]} will receive a short Pi readout.`;
    byId("warning").textContent = `Pi can run tools and change files in “${workspace()}”.${speech}`;
    panel.scrollTop = panel.scrollHeight;
  }

  function upload(samples) {
    if (!samples || samples.length < 3) return fail("Hold the mic a little longer.");
    void run("upload", async signal => {
      state.textContent = "Transcribing…";
      const text = await transcribe(config(), samples, signal);
      if (signal.aborted) return;
      if (mode !== "input") return review(text);
      const suffix = dictationSuffix(editor.innerText, text);
      if (!suffix) return fail("Dictation is for plain messages, not commands.");
      editor.append(document.createTextNode(suffix));
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.scrollTop = editor.scrollHeight;
      close();
    });
  }

  function begin() {
    if (phase !== "idle" || panel.hidden || start.disabled) return;
    state.textContent = "Connecting…";
    void run("connecting", async (signal, lost) => {
      const options = config();
      const input = await microphone(signal, lost);
      signal.throwIfAborted();
      media = input;
      if (mode === "live") {
        const lines = { user: "", model: "" };
        let suggested = false;
        const audio = await call(context, options, media, signal, {
          fail: lost,
          status(label) {
            if (signal.aborted) return;
            if (phase !== "call") countdown(signal, 600, () => lost("Ten-minute call limit reached."));
            phase = "call";
            state.textContent = label;
            render();
          },
          caption(user, text, final) {
            lines[user ? "user" : "model"] = text;
            caption.textContent = [lines.user && `You: ${lines.user}`, lines.model && `Gemini: ${lines.model}`].filter(Boolean).join("\n");
            caption.scrollTop = caption.scrollHeight;
            if (user && final && !suggested) proposal = text;
            render();
          },
          propose(text) {
            suggested = true;
            proposal = text;
            task.textContent = "Review suggested task";
            render();
          },
        });
        if (!signal.aborted) { remoteAudio = audio; render(); }
        return;
      }
      const assistant = mode === "assistant";
      const stream = assistant && options.recognition === "stream";
      const send = stream && await captions(options, signal, (text, final) => {
        if (final) review(text);
        else caption.textContent = text;
      }, lost);
      signal.throwIfAborted();
      const detect = utterance();
      frames = [];
      await capture(context, media, signal, (frame, rms) => {
        if (signal.aborted) return;
        panel.style.setProperty("--level", Math.min(1, rms * 8));
        if (send) send(frame);
        else if (assistant) {
          const result = detect(frame, rms);
          if (result) upload(result);
        } else {
          frames.push(frame);
          if (frames.length >= limit / 50) upload(frames);
        }
      }, lost);
      if (signal.aborted) return;
      phase = "recording";
      state.textContent = assistant ? "Listening" : "Recording";
      countdown(signal, limit / 1000, () => assistant ? lost("Listening timed out.") : upload(frames));
      render();
    });
  }

  function finish() {
    if (phase === "recording" && mode === "input") upload(frames);
    else reset();
  }

  function assistantContinues() {
    return prefs.continue && mode === "assistant" && !document.hidden && !panel.hidden;
  }

  function afterReply() {
    reset();
    if (assistantContinues()) begin();
  }

  function complete(text) {
    if (!prefs.speak) return afterReply();
    const summary = spokenSummary(text, prefs.lang);
    void run("speaking", async signal => {
      state.textContent = "Speaking";
      caption.textContent = summary;
      await play(context, config(), summary, signal);
      if (!signal.aborted) afterReply();
    });
  }

  byId("approve").addEventListener("click", () => {
    const text = taskText(draft.value);
    if (phase !== "review") return;
    if (!text) { error.textContent = "Use a plain request, not a shell or slash command."; return; }
    if (busy()) { error.textContent = "Wait for Pi to finish, then approve again."; return; }
    const id = submit(text, channel);
    if (!id) return fail("Workspace disconnected.");
    reset("working");
    job = { text, id, reply: "", matched: false, tools: 0 };
    state.textContent = "Thinking…";
  });

  // This workspace may have other connected clients. Read only our own matched turn.
  function rpc(event) {
    if (event.type === "hub_exit") return connect(null);
    if (event.type === "response" && ["new_session", "switch_session"].includes(event.command)) return close();
    if (!job) return;
    if (event.type === "hub_user_msg" || event.type === "hub_stderr" ||
        (event.type === "response" && event.id === job.id && !event.success)) return reset();
    if ((event.type === "message_start" || event.type === "message_end") && event.message?.role === "user") {
      job.matched = extractText(event.message.content).trim() === job.text;
      if (!job.matched) reset();
    } else if (event.type === "tool_execution_start") {
      job.reply = "";
      state.textContent = `Working · Tool ${++job.tools}`;
    } else if (event.type === "message_end" && event.message?.role === "assistant") {
      job.reply = event.message.stopReason === "stop" ? extractText(event.message.content) : "";
    } else if (event.type === "agent_end" || event.type === "agent_settled") {
      if (job.matched && job.reply) complete(job.reply);
      else reset();
    }
  }

  for (const button of modeButtons) button.addEventListener("click", () => show(button.dataset.mode));
  agent.addEventListener("click", () => {
    if (!panel.hidden && mode !== "input") return close();
    show(activity);
  });
  byId("close").addEventListener("click", close);
  byId("settings").addEventListener("click", () => {
    close();
    options.classList.add("open");
    void refresh();
  });
  function returnToDock() {
    close();
    if (channel && mode !== "input") show(activity);
  }
  byId("done").addEventListener("click", returnToDock);
  options.addEventListener("click", event => { if (event.target === options) returnToDock(); });
  byId("discard").addEventListener("click", () => reset());
  task.addEventListener("click", () => { if (proposal) review(proposal); });
  mute.addEventListener("click", () => {
    const track = media?.getAudioTracks()[0];
    if (track) { track.enabled = !track.enabled; render(); }
  });
  quiet.addEventListener("click", () => {
    if (remoteAudio) { remoteAudio.muted = !remoteAudio.muted; render(); }
    else reset();
  });
  // A short tap toggles dictation. A hold finishes on release. Only keyboard
  // and accessibility clicks need handling after the pointer events.
  function dictate() {
    if (!panel.hidden && mode === "input" && phase !== "idle") {
      if (phase === "recording") finish();
      else close();
      return;
    }
    if (!panel.hidden && mode !== "input" && phase !== "idle") {
      error.textContent = "Finish or close Voice Agent before dictating.";
      return;
    }
    show("input");
    begin();
  }
  mic.addEventListener("pointerdown", event => {
    if (event.button !== 0 || !event.isPrimary || mic.disabled) return;
    const starting = panel.hidden || phase === "idle";
    dictate();
    if (starting && phase === "connecting") {
      mic.setPointerCapture(event.pointerId);
      held = { id: event.pointerId, since: event.timeStamp };
    }
  });
  mic.addEventListener("pointerup", event => {
    if (held?.id !== event.pointerId) return;
    const elapsed = event.timeStamp - held.since;
    held = null;
    if (elapsed < 300 || mode !== "input") return;
    if (phase === "recording") finish();
    else if (phase === "connecting") fail("Hold again until the mic is ready.");
  });
  mic.addEventListener("lostpointercapture", event => {
    if (held?.id === event.pointerId && mode === "input") close();
  });
  mic.addEventListener("contextmenu", event => event.preventDefault());
  mic.addEventListener("click", event => { if (event.detail === 0) dictate(); });
  start.addEventListener("click", () => phase === "idle" ? begin() : finish());
  document.addEventListener("visibilitychange", () => { if (document.hidden) close(); });
  window.addEventListener("pagehide", close);
  document.addEventListener("keydown", e => { if (e.key === "Escape" && (!panel.hidden || options.classList.contains("open"))) close(); });

  function test(speaker) {
    if (phase === "testing") { reset(); note.textContent = "Test stopped."; return; }
    void run("testing", async (signal, lost) => {
      byId(speaker ? "test-sound" : "test-mic").textContent = "Stop test";
      if (speaker) {
        note.textContent = "Playing voice sample…";
        await play(context, config(), prefs.lang === "hk" ? "你好，我係你嘅語音助理。" : "Hi, your voice assistant is ready.", signal);
        if (!signal.aborted) { reset(); note.textContent = "Voice test complete."; }
      } else {
        const input = await microphone(signal, lost);
        let peak = 0;
        await capture(context, input, signal, (_, rms) => {
          peak = Math.max(peak, rms);
          byId("meter").value = Math.min(1, rms * 8);
        }, lost);
        signal.throwIfAborted();
        note.textContent = "Speak for five seconds. Nothing is uploaded.";
        countdown(signal, 5, () => {
          reset();
          note.textContent = peak > 0.01 ? "Microphone signal detected." : "No clear signal. Check your microphone.";
        });
      }
    });
  }
  byId("test-mic").addEventListener("click", () => test(false));
  byId("test-sound").addEventListener("click", () => test(true));
  options.addEventListener("input", event => {
    reset();
    if (event.target === byId("provider")) void refresh();
  });
  return { close, connect, rpc };
}
