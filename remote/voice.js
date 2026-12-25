// ---
// name: voice.js
// description: Workspace-scoped voice discovery, composer dictation and reviewed Pi tasks.
// version: 1.23.0
// updated: 2026.12.25
// ---
import { call, captions, capture, microphone, play, post, transcribe, utterance } from "./voice-audio.js";

const byId = name => document.getElementById(`voice-${name}`);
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

// The Pi stream can also carry turns from other devices. A readout belongs
// only to the approved user message and a final, non-tool assistant reply.
export function trackPi(id, text, extractText, progress, done) {
  let matched = false, reply = "", tools = 0;
  function finish(result = "") {
    const callback = done;
    done = null;
    callback(result);
  }
  return event => {
    if (!done) return;
    const { type, message } = event;
    if (type === "hub_user_msg" || type === "hub_stderr" ||
        (type === "response" && (event.command === "abort" || (event.id === id && !event.success)))) return finish();
    if ((type === "message_start" || type === "message_end") && message?.role === "user") {
      if (extractText(message.content).trim() !== text || (matched && type === "message_start")) return finish();
      matched = true;
    } else if (type === "agent_end" || type === "agent_settled") {
      finish(reply);
    } else if (matched && type === "tool_execution_start") {
      reply = "";
      progress(++tools);
    } else if (matched && type === "message_end" && message?.role === "assistant") {
      reply = message.stopReason === "stop" ? extractText(message.content) : "";
    }
  };
}

function preferences() {
  const fields = ["provider", "lang", "recognition", "name", "quality", "speed", "speak", "continue", "cc"];
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem("hihi_remote_voice") || "{}") ?? {}; } catch { /* defaults */ }
  // Options arrive after the paired workspace connects. Keep the requested
  // provider even when another workspace has a different set of credentials.
  const prefs = { provider: typeof saved.provider === "string" ? saved.provider : "google", models: {}, transcribers: {}, routes: {} };
  // The original relay switch applied only to Vercel, never opt Google in implicitly.
  if (saved.routes && typeof saved.routes === "object") prefs.routes = { ...saved.routes };
  else if (saved.relay === true) prefs.routes.vercel = true;
  if (saved.models && typeof saved.models === "object") prefs.models = { ...saved.models };
  else if (typeof saved.liveModel === "string") prefs.models[prefs.provider] = saved.liveModel;
  function save() {
    try { localStorage.setItem("hihi_remote_voice", JSON.stringify(prefs)); } catch { /* session only */ }
  }
  const relay = byId("relay");
  relay.addEventListener("input", () => {
    prefs.routes[prefs.provider] = relay.checked;
    save();
  });
  if (saved.transcribers && typeof saved.transcribers === "object") prefs.transcribers = { ...saved.transcribers };
  for (const [menu, choices] of [[byId("live-model"), prefs.models], [byId("transcriber"), prefs.transcribers]]) {
    menu.addEventListener("input", () => {
      choices[prefs.provider] = menu.value;
      save();
    });
  }
  for (const key of fields) {
    const el = byId(key);
    const value = saved[key];
    if (el.type === "checkbox" && typeof value === "boolean") el.checked = value;
    if (el.type === "range" && Number.isFinite(value)) el.value = value;
    if (el.options && Array.from(el.options).some(o => o.value === value)) el.value = value;
    const read = () => {
      prefs[key] = el.type === "checkbox" ? el.checked : el.type === "range" ? Number(el.value) : el.value;
      byId("speed-value").textContent = `${byId("speed").value}×`;
    };
    if (key !== "provider") read();
    el.addEventListener("input", () => { read(); save(); });
  }
  return prefs;
}

// Keep Google's supplied suggestion chips and light/dark styling together.
// Parse inertly. A workspace is not trusted to inject page markup, load any
// resources, or navigate anywhere other than a Google search result.
function searchWidget(html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const nodes = template.content.querySelectorAll("*");
  if (nodes.length > 200 || !template.content.querySelector("a[href]")) return;
  // Reject imports, escapes and resource-loading functions even inside
  // quoted strings. Never reparse the validated nodes as HTML.
  const safeStyle = css => !/\\|@(?!media\b)|host/i.test(css) &&
    !css.replace(/\b(?:media|and|calc|rgba?|hsla?|light-dark|linear-gradient|var|min|max|clamp)\s*\(/gi, "").includes("(");
  for (const node of nodes) {
    const tag = node.localName;
    const svg = node.namespaceURI === "http://www.w3.org/2000/svg";
    if (svg ? !/^(svg|g|path|circle|rect|title)$/.test(tag) :
        node.namespaceURI !== "http://www.w3.org/1999/xhtml" || !/^(div|span|a|style)$/.test(tag)) return;
    for (const { name, value } of node.attributes) {
      if (/^(class|title|role|aria-label|aria-hidden|dir)$/.test(name)) continue;
      if (tag === "a" && /^(href|target|rel)$/.test(name)) continue;
      if (svg && /^(xmlns|width|height|viewBox|d|x|y|cx|cy|r|fill-rule|clip-rule|transform)$/.test(name)) continue;
      if (!/^(style|fill|stroke)$/.test(name) || !safeStyle(value)) return;
    }
    if (tag === "style" && !safeStyle(node.textContent)) return;
    if (tag === "a") {
      if (!/^https:\/\/(?:www\.google\.com\/search\?|vertexaisearch\.cloud\.google\.com\/grounding-api-redirect\/)/.test(node.getAttribute("href"))) return;
      node.target = "_blank";
      node.rel = "noopener noreferrer";
    }
  }
  const host = document.createElement("div");
  host.attachShadow({ mode: "closed" }).append(template.content);
  return host;
}

function showSearch(status, suggestions, state, items = []) {
  const labels = { started: "Searching…", completed: "Search done", failed: "Search failed", cancelled: "Search cancelled" };
  if (!Object.hasOwn(labels, state)) return;
  status.textContent = labels[state];
  if (state === "started") return;
  suggestions.replaceChildren();
  if (state !== "completed") return;
  if (!Array.isArray(items) || !items.length || items.length > 5 ||
      !items.every(s => typeof s === "string") || items.join("").length > 49152) return;
  for (const item of items) {
    const widget = searchWidget(item);
    if (widget) suggestions.append(widget);
    else status.textContent = "Suggestions unavailable";
  }
}

export function setupVoice({ editor, submit, workspace, busy, extractText }) {
  const panel = byId("panel"), mic = byId("btn"), start = byId("start"), draft = byId("draft");
  const quiet = byId("quiet"), mute = byId("mute"), task = byId("task"), note = byId("test-note");
  const caption = byId("captions"), state = byId("state"), error = byId("error"), clock = byId("clock");
  const subtitles = byId("subtitles"), caller = byId("you"), reply = byId("ai");
  const pi = byId("pi"), readResult = byId("read-result");
  const webSearch = byId("search"), webStatus = byId("search-status"), suggestions = byId("suggestions");
  const prefs = preferences();
  const testHint = note.textContent;
  const agent = byId("agent");
  let activity = "live", held;
  const modeButtons = panel.querySelectorAll("[data-mode]");
  let mode = "input", phase = "idle", active, context, job, proposal, media, remoteAudio, frames, pause;
  const reviewing = () => phase === "review" || (!!pause && !pause.readout);
  const options = byId("options");
  const providerMenu = byId("provider"), info = byId("availability"), refreshButton = byId("refresh");
  let channel, check, selected, providers = [];
  const titles = new Map([mic, agent].map(button => [button, button.title]));

  const modelMenu = byId("live-model"), sttMenu = byId("transcriber");
  const accessButton = byId("access"), report = byId("report");
  const verdicts = { eligible: "eligible", blocked: "blocked", zdr: "blocked (ZDR)", unavailable: "unavailable",
    listed: "listed", unlisted: "not listed", denied: "access denied", unknown: "unknown" };
  let access;
  function config() {
    return { ...prefs, channel, live: selected?.live, liveModel: modelMenu.value, transcriber: sttMenu.value,
      relay: selected?.live === "router" || prefs.routes[selected?.id] === true, recognition: selected?.stream ? prefs.recognition : "batch" };
  }

  function blocked(id) {
    return ["zdr", "blocked", "unavailable", "denied", "unlisted"].includes(access?.[id]);
  }

  function fillModels(menu, entries, saved, suffix) {
    const items = Object.entries(entries ?? {});
    menu.disabled = !items.length;
    menu.replaceChildren(...items.map(([id, name]) => new Option(name + suffix(id), id)));
    if (!items.length) return;
    menu.value = saved ?? items[0][0];
    if (!menu.value) {
      menu.prepend(new Option("Choose a model", ""));
      menu.options[0].disabled = true;
      menu.value = "";
    }
  }

  function syncProvider(message) {
    selected = providers.find(p => p.id === prefs.provider);
    const choices = providers.map(p => new Option(p.name, p.id));
    if (!selected) choices.unshift(new Option(providers.length ? "Choose a provider" : "None available", ""));
    providerMenu.replaceChildren(...choices);
    providerMenu.value = selected?.id ?? "";
    providerMenu.disabled = !providers.length;
    if (!selected) providerMenu.options[0].disabled = true;
    byId("recognition").disabled = !selected?.stream;
    byId("recognition").value = config().recognition;
    byId("route").hidden = !selected?.live || selected.live === "router";
    byId("relay").checked = config().relay;
    byId("transcriber-row").hidden = !selected?.transcribers;
    accessButton.hidden = report.hidden = !selected?.transcribers;
    accessButton.textContent = selected?.live === "router" ? "Check OpenRouter access" : "Check Vercel access";
    fillModels(modelMenu, selected?.models, prefs.models[selected?.id], id => access ? " · " + verdicts[access[id]] : "");
    fillModels(sttMenu, selected?.transcribers, prefs.transcribers[selected?.id], id => {
      if (!access) return "";
      const batch = access[id + ":batch"], stream = access[id + ":stream"];
      return !selected.stream || batch === stream ? " · " + verdicts[batch] : " · see results";
    });
    if (selected && !selected.live && mode === "live") mode = activity = "assistant";
    if (message) info.textContent = message;
    else if (!providers.length) info.textContent = "No voice keys detected. Sign in with a Pi API key and refresh, or create a new container after editing hihi.conf [env].";
    else if (!selected) info.textContent = "Your current provider is unavailable here. Choose another in Voice settings.";
    else if (selected.live === "gateway") info.textContent = "Check the team’s model policy without sending audio or running inference.";
    else if (selected.live === "router") info.textContent = "Realtime is in alpha. Calls go through this workspace and may reserve US$0.50. Pi only detects pauses locally. Check the model lists without sending audio.";
    else info.textContent = "Key detected. Model access and quota are not checked.";
    render();
  }

  // Only an explicit check contacts the provider. Never reuse a different workspace's
  // policy result, treat unknown as a denial, or pick a replacement model.
  accessButton.addEventListener("click", async () => {
    if (!channel || !selected?.transcribers || accessButton.disabled) return;
    reset();
    check?.abort();
    check = new AbortController();
    const { signal } = check;
    accessButton.disabled = true;
    report.textContent = "Checking model access…";
    render();
    try {
      const response = await post("access", config(), {}, signal);
      const result = await response.json();
      if (signal.aborted) return;
      access = result;
      accessButton.disabled = false;
      syncProvider();
    } catch (err) {
      if (signal.aborted) return;
      accessButton.disabled = false;
      render();
      report.textContent = err.message || "Unable to check model access.";
    }
  });

  function clearAccess() {
    check?.abort();
    access = null;
    accessButton.disabled = false;
    report.textContent = "";
  }

  // Discovery belongs to the paired Pi connection, not to the browser profile.
  // No provider is substituted if a saved choice disappears.
  async function refresh() {
    if (!channel) return;
    clearAccess();
    check = new AbortController();
    const { signal } = check;
    mic.disabled = refreshButton.disabled = true;
    let message;
    providers = [];
    syncProvider("Checking workspace voice credentials…");
    try {
      const response = await post("status", { channel }, {}, signal);
      const data = await response.json();
      if (signal.aborted) return;
      if (!Array.isArray(data.providers)) throw new Error("Invalid voice status.");
      providers = data.providers;
    } catch (err) {
      if (signal.aborted) return;
      message = err.message || "Could not check voice credentials.";
    }
    mic.disabled = refreshButton.disabled = false;
    syncProvider(message);
  }

  function connect(id) {
    clearAccess();
    close();
    channel = window.isSecureContext ? id : null;
    for (const [button, title] of titles) {
      button.disabled = !channel;
      button.title = channel ? title : "Voice requires a paired HTTPS workspace or localhost.";
    }
    if (channel) void refresh();
    else {
      providers = [];
      syncProvider("Connect to a paired workspace to check voice providers.");
    }
  }

  function render() {
    const idle = phase === "idle", live = mode === "live", review = reviewing(), input = mode === "input";
    byId("title").textContent = input ? "Voice Input" : phase === "call" ? "Live + Pi" : "Voice Agent";
    byId("choices").hidden = input || phase === "call";
    for (const button of modeButtons) {
      button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
      button.disabled = !idle || (button.dataset.mode === "live" && !selected?.live);
    }
    let hint = input ? "Dictation adds to your message. Nothing is sent to Pi." :
      live ? "Talk freely. Ask Pi to work on a task after you approve it." : "Pause to finish. Review each task before Pi runs it.";
    if (phase === "recording" && input) hint = "Release or tap the mic again to finish. Review in the composer. Charges may apply.";
    if (review || phase === "upload" || phase === "speaking") hint = "Mic off";
    if (phase === "working") hint = "Mic off. Closing voice will not stop Pi.";
    if (pause) hint = pause.enabled ? "Mic and audio paused. The call resumes after review or readout." : "The call stays connected. Your mic stays muted.";
    else if (phase === "call") hint = "Only approved requests go to Pi. The live model cannot see Pi replies.";
    const searchable = ["google", "exa"].includes(selected?.search);
    byId("search-label").hidden = !idle || !live || !selected?.live;
    webSearch.disabled = !searchable;
    webStatus.hidden = suggestions.hidden = !!pause;
    if (idle && live && searchable && webSearch.checked) {
      hint = selected.search === "exa" ?
        "This call sends searches to Exa via OpenRouter. Separate fees and retention apply. Not for ZDR-only data." :
        "This call can use Google Search. Google keeps prompts, context and replies for 30 days. Extra fees may apply.";
    } else if (idle && live && selected?.live && !searchable) hint = "Web search is unavailable here. Provider charges may apply.";
    else if (idle) hint += " Provider charges may apply.";
    const { relay, recognition, transcriber: stt } = config();
    const route = live && selected?.live ? (relay ? " via workspace" : selected.live === "webrtc" ? " · WebRTC" : " direct") : "";
    const manual = mode === "assistant" && recognition === "batch" && phase === "recording";
    byId("finish").hidden = !manual;
    if (manual) hint = "Pause or tap Finish & transcribe. Review the text before sending to Pi.";
    if (assistantContinues() && (idle || phase === "recording" || phase === "speaking")) hint += " The mic reopens after each reply.";
    if (live && idle && selected?.live === "router") hint += " Realtime alpha may reserve US$0.50.";
    const key = live ? modelMenu.value : stt + ":" + (input ? "batch" : recognition);
    const missing = live ? !modelMenu.value : selected?.transcribers && !stt;
    const label = live ? selected?.models?.[modelMenu.value] : selected?.transcribers?.[stt];
    if (access && !accessButton.disabled && options.classList.contains("open")) {
      const result = id => verdicts[access[id]] ?? "unknown";
      const speech = prefs.quality === "device" ? "browser" : result(prefs.quality);
      const details = selected.stream ? `Live captions: ${result(stt + ":stream")}. ZDR means Zero Data Retention.` :
        "Listed models may still be subject to credit, region or policy limits.";
      report.textContent = `Live + Pi: ${result(modelMenu.value)}. Dictation and local pauses: ${result(stt + ":batch")}. ` +
        `Pi readout: ${speech}. ${details} This is not a live test.`;
    }
    if (idle && accessButton.disabled) hint = "Checking model access…";
    else if (idle && missing) hint = "Choose a model in Voice settings.";
    else if (idle && blocked(key)) hint = `Model ${verdicts[access[key]]}. Choose another in Voice settings.`;
    byId("hint").textContent = pause ? hint : selected ? `${selected.name}${route}${label ? " · " + label : ""} · ${hint}` : info.textContent;
    byId("test-sound").disabled = prefs.quality !== "device" && (!selected || accessButton.disabled || blocked(prefs.quality));
    byId("review").hidden = !review;
    byId("read-row").hidden = !review || !pause;
    start.hidden = review || ["speaking", "working", "testing"].includes(phase);
    start.disabled = idle && (!selected || accessButton.disabled || missing || blocked(key));
    start.textContent = idle ? (input ? "Start dictation" : live ? "Start conversation" : "Start listening") :
      live ? "End call" : phase === "recording" && input ? "Finish dictation" : "Cancel";
    byId("cc-label").hidden = !live || !!pause || !selected?.live;
    subtitles.hidden = phase !== "call" || !!pause || !prefs.cc;
    mute.hidden = phase !== "call" || !!pause;
    quiet.hidden = phase !== "speaking" && (phase !== "call" || review || !remoteAudio);
    task.hidden = phase !== "call" || !!pause || !!job || !remoteAudio;
    task.textContent = proposal?.suggested ? "Review Pi task" : "Ask Pi";
    task.classList.toggle("primary", !!proposal?.suggested);
    if (pause?.readout) quiet.textContent = "Stop reading";
    else if (phase === "call" && !pause) {
      const muted = !media?.getAudioTracks()[0].enabled;
      mute.textContent = muted ? "Unmute mic" : "Mute mic";
      if (muted) state.textContent = "Mic muted";
      else if (state.textContent === "Mic muted") state.textContent = "Listening";
      quiet.textContent = remoteAudio?.muted ? "Hear call" : "Mute call";
    } else quiet.textContent = "Stop speech";
    if (idle) state.textContent = refreshButton.disabled ? "Checking…" : start.disabled ? "Check settings" : "Ready";
  }

  // Every capture, network request, call and readout belongs to one abortable operation.
  function reset(next = "idle") {
    active?.abort();
    pause?.readout?.abort();
    active = media = remoteAudio = frames = proposal = job = pause = null;
    phase = next;
    // Consent is for one call only, never a browser or workspace preference.
    webSearch.checked = false;
    webStatus.textContent = "";
    suggestions.replaceChildren();
    pi.textContent = "";
    panel.style.removeProperty("--level");
    clock.textContent = caption.textContent = error.textContent = draft.value = "";
    caller.textContent = reply.textContent = "";
    byId("meter").value = 0;
    note.textContent = testHint;
    byId("test-mic").textContent = "Test mic";
    byId("test-sound").textContent = "Test voice";
    render();
  }

  function close() {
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
    if (next === "live" && selected && !selected.live) next = "assistant";
    mode = next;
    if (next !== "input") activity = next;
    panel.hidden = false;
    mic.setAttribute("aria-expanded", String(mode === "input"));
    agent.setAttribute("aria-expanded", String(mode !== "input"));
    reset();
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

  // Hold the same billable call for private editing or a separate Pi readout.
  // Send silence, never the spoken Pi reply. Preserve both user mute choices.
  function pauseCall(readout) {
    const track = media.getAudioTracks()[0];
    pause = { enabled: track.enabled, muted: remoteAudio.muted, readout };
    track.enabled = false;
    remoteAudio.muted = true;
    panel.style.removeProperty("--level");
    state.textContent = readout ? "Reading Pi reply" : "Confirm task";
    render();
  }

  function resumeCall(message = "") {
    media.getAudioTracks()[0].enabled = pause.enabled;
    remoteAudio.muted = pause.muted;
    pause = null;
    draft.value = "";
    error.textContent = message;
    state.textContent = "Listening";
    render();
    panel.scrollTop = 0;
  }

  function review(text) {
    const target = workspace();
    const quality = config().quality;
    let speech = "";
    if (phase === "call") {
      if (pause || job || !remoteAudio) return;
      proposal = null;
      pi.textContent = error.textContent = "";
      pauseCall();
      const unavailable = quality !== "device" && blocked(quality);
      readResult.disabled = pause.muted || unavailable;
      readResult.checked = prefs.speak && !readResult.disabled;
      byId("read-label").textContent = pause.muted ? "Call muted. Reply on screen only." :
        unavailable ? "Readout unavailable. Check model access." :
        quality === "device" ? "Read this reply with browser speech" : `Send a short reply to ${selected.name} for speech`;
    } else {
      if (!text?.trim()) return fail("No speech detected. Try again.");
      if (text.length > 4000) return fail("Please dictate a shorter request.");
      reset("review");
      state.textContent = "Confirm task";
      if (prefs.speak) speech = quality === "device" ? " Browser speech is on." :
        ` ${selected.name} will receive a short Pi readout.`;
    }
    draft.value = text;
    byId("warning").textContent = `Pi can run tools and change files in “${target}”.${speech}`;
    panel.scrollTop = panel.scrollHeight;
  }

  function upload(samples) {
    if (!samples || samples.length < 3) return fail("Record a little longer before finishing.");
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
    const search = mode === "live" && !webSearch.disabled && webSearch.checked;
    state.textContent = "Connecting…";
    void run("connecting", async (signal, lost) => {
      const options = config();
      const input = await microphone(signal, lost);
      signal.throwIfAborted();
      media = input;
      const track = input.getAudioTracks()[0];
      const level = rms => {
        if (signal.aborted || !track.enabled) return;
        panel.style.setProperty("--level", track.muted ? 0 : Math.min(1, rms * 8));
      };
      if (mode === "live") {
        options.name = selected.fixedVoices?.[options.liveModel] ?? options.name;
        reply.dataset.empty = options.live === "router" && options.liveModel.startsWith("gemini-") ? "Audio only via OpenRouter" : "…";
        options.search = search;
        if (search) webStatus.textContent = "Search on";
        const audio = await call(context, options, media, signal, {
          search: search ? (state, items) => {
            if (!signal.aborted && !pause) showSearch(webStatus, suggestions, state, items);
          } : undefined,
          fail: lost, level,
          status(label) {
            if (signal.aborted || pause) return;
            if (phase !== "call") countdown(signal, 600, () => lost("Ten-minute call limit reached."));
            phase = "call";
            state.textContent = label;
            render();
          },
          caption(user, text, final) {
            if (signal.aborted || pause) return;
            if (prefs.cc) {
              // Scroll each speaker independently so long replies never hide the caller.
              const line = user ? caller : reply;
              line.textContent = text;
              line.classList.toggle("interim", user && !final);
              line.scrollTop = line.scrollHeight;
            }
            if (user && final && !proposal?.suggested && text.trim()) proposal = { text };
          },
          propose(text) {
            if (signal.aborted || pause) return;
            proposal = { text, suggested: true };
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
      const detect = assistant && !stream && utterance();
      const timeoutMessage = stream ? "Listening timed out." : "No pause detected. Try again and tap Finish & transcribe.";
      frames = [];
      await capture(context, media, signal, (frame, rms) => {
        if (signal.aborted) return;
        level(rms);
        if (send) return send(frame);
        // Keep the bounded recording for manual finish even if quiet speech
        // never crossed the pause detector's threshold. Cancel still discards it.
        frames.push(frame);
        if (detect) {
          const result = detect(frame, rms);
          if (result) return upload(result);
          if (frames.length >= limit / 50) lost(timeoutMessage);
        } else if (frames.length >= limit / 50) upload(frames);
      }, lost);
      if (signal.aborted) return;
      phase = "recording";
      state.textContent = assistant ? "Listening" : "Recording";
      countdown(signal, limit / 1000, () => assistant ? lost(timeoutMessage) : upload(frames));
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
    if (blocked(prefs.quality)) return fail("Pi readout unavailable. Check model access in Voice settings.");
    const summary = spokenSummary(text, prefs.lang);
    void run("speaking", async signal => {
      state.textContent = "Speaking";
      caption.textContent = summary;
      await play(context, config(), summary, signal);
      if (!signal.aborted) afterReply();
    });
  }

  async function readInCall(summary) {
    const controller = new AbortController();
    let failure = "";
    pauseCall(controller);
    try {
      await play(context, config(), summary, controller.signal);
    } catch {
      failure = "Could not read the Pi reply. See chat for details.";
    } finally {
      if (pause?.readout === controller) resumeCall(failure);
    }
  }

  function finishTask(text, aloud) {
    job = null;
    if (phase !== "call") return text ? complete(text) : reset();
    const summary = text && spokenSummary(text, prefs.lang);
    pi.textContent = summary ? `Pi · ${summary}` : "Pi · Check chat for task status.";
    if (summary && aloud && !remoteAudio.muted) void readInCall(summary);
    else render();
  }

  byId("approve").addEventListener("click", () => {
    if (!reviewing() || job) return;
    const text = taskText(draft.value);
    if (!text) { error.textContent = "Use a plain request, not a shell or slash command."; return; }
    if (busy()) { error.textContent = "Wait for Pi to finish, then approve again."; return; }
    const id = submit(text, channel);
    if (!id) return fail("Workspace disconnected.");
    const live = phase === "call";
    const aloud = live && readResult.checked && !readResult.disabled;
    if (!live) reset("working");
    const status = live ? pi : state;
    status.textContent = live ? "Pi · Working…" : "Thinking…";
    job = trackPi(id, text, extractText, count => {
      status.textContent = `Pi · Tool ${count}`;
    }, result => finishTask(result, aloud));
    if (live) resumeCall();
  });

  function abortPi() {
    if (phase !== "call") return close();
    if (job) finishTask("");
  }

  function rpc(event) {
    if (event.type === "hub_exit") return connect(null);
    if (event.type === "response" && ["new_session", "switch_session"].includes(event.command)) return close();
    job?.(event);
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
    render();
  });
  function returnToDock() {
    close();
    if (channel && mode !== "input") show(activity);
  }
  byId("done").addEventListener("click", returnToDock);
  options.addEventListener("click", event => { if (event.target === options) returnToDock(); });
  webSearch.addEventListener("input", render);
  byId("cc").addEventListener("input", () => {
    if (!prefs.cc) caller.textContent = reply.textContent = "";
    render();
  });
  byId("discard").addEventListener("click", () => {
    if (!reviewing()) return;
    if (pause) resumeCall();
    else reset();
  });
  task.addEventListener("click", () => {
    if (phase === "call") review(proposal?.text ?? "");
  });
  mute.addEventListener("click", () => {
    if (pause) return;
    const track = media?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    if (!track.enabled) panel.style.removeProperty("--level");
    render();
  });
  quiet.addEventListener("click", () => {
    if (pause?.readout) {
      pause.readout.abort();
      resumeCall();
    } else if (remoteAudio && !pause) { remoteAudio.muted = !remoteAudio.muted; render(); }
    else if (phase === "speaking") reset();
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
    if (!selected) {
      close();
      options.classList.add("open");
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
  byId("finish").addEventListener("click", () => {
    if (phase === "recording" && mode === "assistant" && config().recognition === "batch") upload(frames);
  });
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
  refreshButton.addEventListener("click", () => { reset(); void refresh(); });
  options.addEventListener("input", event => {
    reset();
    if (event.target === providerMenu) {
      clearAccess();
      syncProvider();
    }
  });
  return { close, connect, rpc, abortPi };
}
