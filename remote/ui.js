// ---
// name: ui.js
// description: Client logic for the mobile-first hihi Remote /chat interface.
// version: 1.2.0
// updated: 2026.12.30
// ---
(() => {
  const appEl = document.getElementById('app');
  const dot = document.getElementById('dot');
  const sessionSelect = document.getElementById('sessionSelect');
  const historyBtn = document.getElementById('historyBtn');
  const newBtn = document.getElementById('newBtn');
  const menuBtn = document.getElementById('menuBtn');
  const menuPop = document.getElementById('menuPop');
  const widthToggleBtn = document.getElementById('widthToggleBtn');
  const widthLabel = document.getElementById('widthLabel');
  const modeToggleBtn = document.getElementById('modeToggleBtn');
  const modeLabel = document.getElementById('modeLabel');
  const fontPills = document.getElementById('fontPills');
  const colorSwatches = document.getElementById('colorSwatches');
  const passkeyBtn = document.getElementById('passkeyBtn');
  const passkeyBadge = document.getElementById('passkeyBadge');
  const passkeyModal = document.getElementById('passkeyModal');
  const closePasskeyModalBtn = document.getElementById('closePasskeyModalBtn');
  const laterPasskeyBtn = document.getElementById('laterPasskeyBtn');
  const setupPasskeyBtn = document.getElementById('setupPasskeyBtn');
  const refreshBtn = document.getElementById('refreshBtn');
  const steerBtn = document.getElementById('steerBtn');
  const abortBtn = document.getElementById('abortBtn');
  const workspacePath = document.getElementById('workspacePath');
  const statusText = document.getElementById('statusText');
  const restartNotice = document.getElementById('restartNotice');
  const specBtn = document.getElementById('specBtn');
  const intentBar = document.getElementById('intentBar');
  const DEFAULT_PLACEHOLDER = 'Message Pi… / commands · ! shell';
  const SPEC_PLACEHOLDER = 'Spec mode (/spec) · describe task for Goal / Constraints / Verify / Ship…';
  let specMode = false;

  function buildSpecPrompt(task) {
    return 'Do not edit files or run mutating commands yet. Turn the request below into a tight 4-line execution capsule, plus files to touch and any key assumptions, then wait for my `go` or `<-` edits:\n\n' +
      '- **Goal:**\n- **Constraints:**\n- **Verify:**\n- **Ship:**\n\nRequest: ' + task;
  }

  function isSpecCapsule(text) {
    const s = String(text || '');
    return ['Goal', 'Constraints', 'Verify', 'Ship'].every(k =>
      new RegExp('\\b' + k + '(?:\\s*\\*+|\\s*\\([^)]*\\)|\\s*（[^）]*）)*\\s*[:：]', 'i').test(s));
  }

  function setSpecMode(on) {
    specMode = Boolean(on);
    if (specBtn) {
      specBtn.setAttribute('aria-pressed', specMode ? 'true' : 'false');
      if (specMode) specBtn.classList.add('spec-active');
      else specBtn.classList.remove('spec-active');
    }
    if (input) input.setAttribute('data-placeholder', specMode ? SPEC_PLACEHOLDER : DEFAULT_PLACEHOLDER);
  }

  function updateIntentBar() {
    if (!intentBar) return;
    const val = (input.innerText || '').trim();
    const show = Boolean(val) && !/^[!/]/.test(val) && (/https?:\/\/\S+/i.test(val) || val.length >= 400);
    intentBar.hidden = !show;
    if (!show) return;
    for (const btn of intentBar.querySelectorAll('[data-intent]')) {
      const tag = btn.getAttribute('data-intent') || '';
      const active = tag ? val.toLowerCase().includes('[' + tag.toLowerCase() + ']') : false;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active) btn.classList.add('active');
      else btn.classList.remove('active');
    }
  }

  function toggleIntent(tag) {
    if (!tag) return;
    const raw = (input.innerText || '').replace(/\s+$/, '');
    const token = '[' + tag + ']';
    const re = new RegExp('\\s*\\[' + tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]\\s*$', 'i');
    input.textContent = re.test(raw) ? raw.replace(re, '') : (raw ? raw + '\n\n' + token : token);
    updateIntentBar();
    input.focus({ preventScroll: true });
  }
  const contextBtn = document.getElementById('contextUsage');
  const modelBtn = document.getElementById('modelBtn');
  const chat = document.getElementById('chat');
  const chatRows = document.getElementById('chatRows');
  const jumpLatest = document.getElementById('jumpLatest');
  const input = document.getElementById('input');
  const importBtn = document.getElementById('importBtn');
  const importInput = document.getElementById('importInput');
  const sendBtn = document.getElementById('sendBtn');
  const historyModal = document.getElementById('historyModal');
  const historyList = document.getElementById('historyList');
  const refreshHistoryBtn = document.getElementById('refreshHistoryBtn');
  const closeHistoryBtn = document.getElementById('closeHistoryBtn');
  const modelModal = document.getElementById('modelModal');
  const closeModelBtn = document.getElementById('closeModelBtn');
  const modelSearch = document.getElementById('modelSearch');
  const providerPills = document.getElementById('providerPills');
  const effortPills = document.getElementById('effortPills');
  const modelList = document.getElementById('modelList');
  const filesModal = document.getElementById('filesModal');
  const filesTitle = document.getElementById('filesTitle');
  const filesCurPath = document.getElementById('filesCurPath');
  const filesUpBtn = document.getElementById('filesUpBtn');
  const filesModeBtn = document.getElementById('filesModeBtn');
  const filesDlBtn = document.getElementById('filesDlBtn');
  const filesList = document.getElementById('filesList');
  const refreshFilesBtn = document.getElementById('refreshFilesBtn');
  const closeFilesBtn = document.getElementById('closeFilesBtn');

  const imports = new Set();
  let uploadTail = Promise.resolve();
  let importMaxBytes = 0;
  let sessions = [];
  let currentContainer = localStorage.getItem('hihi_last_container') || '';
  let ws = null;
  let reconnectTimer = null;
  let pingTimer = null;
  let reconnectDelay = 1000;
  let loadingSessions = false;
  let streamingEl = null;
  let streamingText = '';
  let streamingThink = '';
  let renderRaf = 0;
  let toolCards = new Map();
  let running = false, compaction = '', retrying = false, queued = 0;
  let context = null, statsSerial = 0;
  let voice = null;
  let availableModels = [];
  let modelsLoaded = false;
  let currentModel = null;
  let currentSessionFile = '';
  let currentThinkingLevel = '';
  let selectedProviderFilter = 'all';

  function esc(s) {
    return String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  }

  function highlightCode(escapedCode) {
    return escapedCode.replace(
      /(\/\/[^\n]*|#[^\n]*)|(&quot;[^&\n]*?&quot;|'[^'\n]*?')|\b(const|let|var|function|return|if|else|for|while|switch|case|break|import|export|from|async|await|try|catch|class|new|true|false|null|undefined|def|elif|fi|then|do|done|esac|local)\b|\b(\d+(?:\.\d+)?)\b/g,
      (m, com, str, kw, num) => {
        if (com) return `<span class="tok-com">${com}</span>`;
        if (str) return `<span class="tok-str">${str}</span>`;
        if (kw) return `<span class="tok-kw">${kw}</span>`;
        if (num) return `<span class="tok-num">${num}</span>`;
        return m;
      }
    );
  }

  // Load the local renderer only when a message actually contains math.
  let mathRequested = false;
  function typeset(root) {
    if (!window.MathMLElement) return;
    const formulas = root.querySelectorAll('[data-tex]');
    if (!formulas.length) return;
    if (!window.temml) {
      if (mathRequested) return;
      mathRequested = true;
      const script = document.createElement('script');
      script.src = '/temml.min.js';
      script.onload = () => {
        typeset(document);
        // Offsets after a formula now refer to the rendered text, not the TeX source.
        for (const body of chat.querySelectorAll('.passage')) {
          if (highlights.some(h => h.id === body.id)) paint(body);
        }
      };
      document.head.appendChild(script);
      return;
    }
    for (const el of formulas) {
      const raw = el.textContent;
      const displayMode = el.dataset.tex === 'block';
      const n = raw.startsWith('$') && !displayMode ? 1 : 2;
      el.removeAttribute('data-tex');
      // Build detached MathML nodes. Never put untrusted formula markup into innerHTML.
      const target = document.createElement('span');
      try {
        window.temml.render(raw.slice(n, -n).trim(), target, {
          displayMode, trust: false, strict: true, throwOnError: true,
          maxExpand: 200, maxSize: [20, 120],
        });
        if (!target.querySelector('math') || target.querySelector('a, img, [href], [id]')) continue;
        el.replaceChildren(...target.childNodes);
      } catch { /* Keep the escaped source on unsupported or malformed TeX. */ }
    }
  }

  function renderInline(s) {
    return s
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)\x00]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>')
      .replace(/~~([^~]+)~~/g, '<del>$1</del>');
  }

  // Literal code, URLs and escaped delimiters take priority over TeX. Cap each match
  // so an unclosed delimiter cannot consume the entire chat or a fenced code block.
  const mdTokens = new RegExp([
    /`([^`\n\x00]+)`/, /https?:\/\/[^\s)]+/, /\\[\\$]/,
    /\\\[([^\x00]{1,4096}?)\\\]/, /\\\(([^\x00\n]{1,4096}?)\\\)/,
    /\$\$([^\x00]{1,4096}?)\$\$/,
    // Single dollars must hug the formula, not prices like "$5 and $10".
    /\$(?![\s$])([^$\n\x00`]{0,1023}?[^\s$\\\x00`])\$(?![\w$])/,
  ].map(pattern => pattern.source).join('|'), 'g');

  function renderMd(raw) {
    let text = (raw || '').replace(/\x00/g, '\uFFFD').replace(/\r\n?/g, '\n');
    const blocks = [], inline = [];
    text = text.replace(/```([\w+-]*)[ \t]*\n([\s\S]*?)(?:```|$)/g, (_, lang, code) => {
      const header = `<span class="code-header"><span class="code-lang">${lang}</span>` +
        '<button type="button" class="code-copy" aria-label="Copy code"></button></span>';
      blocks.push('<pre>' + header + '<code>' + highlightCode(esc(code)) + '</code></pre>');
      return '\n\x00BLK' + (blocks.length - 1) + '\x00\n';
    });

    // Protect code and complete formulas before splitting lines, tables or Markdown emphasis.
    // Markers cannot come from the input or appear in a generated href.
    const token = html => '\x00IN' + (inline.push(html) - 1) + '\x00';
    let remaining = 64;
    text = text.replace(mdTokens, (raw, code, bracket, paren, dollars, single, offset) => {
      if (code) return token('<code>' + esc(code) + '</code>');
      if (!(bracket || paren || dollars || single) || (single && /https?:\/\//.test(single))) return raw;
      if (remaining-- <= 0) return token(esc(raw));
      const block = !!(bracket || dollars);
      if (block && text[text.lastIndexOf('\n', offset - 1) + 1] === '>') {
        raw = raw.replace(/\n> ?/g, '\n');
      }
      const mode = block ? 'block' : 'inline';
      return token('<span class="math-' + mode + '" data-tex="' + mode + '">' + esc(raw) + '</span>');
    });
    const lines = esc(text).split('\n');
    const out = [];
    const listStack = [];
    const closeListTop = () => {
      const top = listStack.pop();
      if (top.liOpen) out.push('</li>');
      out.push(`</${top.type}>`);
    };
    const closeLists = () => {
      while (listStack.length) closeListTop();
    };

    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      const blk = line.match(/^\x00BLK(\d+)\x00$/);
      if (blk) {
        closeLists();
        out.push(blocks[Number(blk[1])]);
        continue;
      }
      if (
        idx + 1 < lines.length &&
        line.includes('|') &&
        /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(lines[idx + 1])
      ) {
        closeLists();
        const splitRow = (r) => r.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
        const headers = splitRow(line);
        const aligns = splitRow(lines[idx + 1]).map(s => {
          if (s.startsWith(':') && s.endsWith(':')) return 'center';
          if (s.endsWith(':')) return 'right';
          return 'left';
        });
        let tbl = '<div class="table-wrap"><table><thead><tr>';
        headers.forEach((h, i) => {
          tbl += `<th style="text-align:${aligns[i] || 'left'}">${renderInline(h)}</th>`;
        });
        tbl += '</tr></thead><tbody>';
        idx += 2;
        while (idx < lines.length && lines[idx].includes('|') && lines[idx].trim() !== '') {
          const cols = splitRow(lines[idx]);
          tbl += '<tr>';
          headers.forEach((_, i) => {
            tbl += `<td style="text-align:${aligns[i] || 'left'}">${renderInline(cols[i] || '')}</td>`;
          });
          tbl += '</tr>';
          idx++;
        }
        idx--;
        tbl += '</tbody></table></div>';
        out.push(tbl);
        continue;
      }
      if (/^---+$/.test(line.trim())) {
        closeLists();
        out.push('<hr>');
        continue;
      }
      const h = line.match(/^(#{1,4})\s+(.+)$/);
      if (h) {
        closeLists();
        const lvl = h[1].length;
        out.push(`<h${lvl}>${renderInline(h[2])}</h${lvl}>`);
        continue;
      }
      const bq = line.match(/^&gt;\s?(.*)$/);
      if (bq) {
        closeLists();
        out.push(`<blockquote>${renderInline(bq[1])}</blockquote>`);
        continue;
      }
      const listItem = line.match(/^(\s*)(?:([-*])|(\d+)\.)\s+(.+)$/);
      if (listItem) {
        const indent = listItem[1].replace(/\t/g, '  ').length;
        const type = listItem[2] ? 'ul' : 'ol';
        const startNum = type === 'ol' ? Number(listItem[3]) : 1;
        while (listStack.length && listStack[listStack.length - 1].indent > indent) closeListTop();
        const top = listStack[listStack.length - 1];
        if (!top || top.indent < indent || top.type !== type) {
          if (top && top.indent === indent && top.type !== type) closeListTop();
          listStack.push({ type, indent, liOpen: false });
          out.push(type === 'ol' && startNum !== 1 ? `<ol start="${startNum}">` : `<${type}>`);
        } else if (top.liOpen) {
          out.push('</li>');
        }
        out.push(`<li>${renderInline(listItem[4])}`);
        listStack[listStack.length - 1].liOpen = true;
        continue;
      }
      closeLists();
      if (line.trim() === '') out.push('<br>');
      else out.push(`<div>${renderInline(line)}</div>`);
    }
    closeLists();
    return out.join('').replace(/\x00IN(\d+)\x00/g, (_, index) => inline[index]);
  }

  // Follow the tail only until the reader moves up. A delayed scroll event from
  // our own write can arrive after the next chunk has already grown the chat.
  let lastChatTop = 0;
  function syncChatScroll() {
    const top = chat.scrollTop;
    const bottom = chat.scrollHeight - chat.clientHeight;
    if (bottom <= 0 || bottom - top <= 2) jumpLatest.hidden = true;
    else if (top < lastChatTop || selection) jumpLatest.hidden = false;
    else if (jumpLatest.hidden) chat.scrollTop = bottom;
    lastChatTop = chat.scrollTop;
  }

  function showLatest() {
    jumpLatest.hidden = true;
    chat.scrollTop = chat.scrollHeight - chat.clientHeight;
    lastChatTop = chat.scrollTop;
  }
  jumpLatest.onclick = showLatest;
  chat.addEventListener('scroll', syncChatScroll, { passive: true });
  // Observe content and viewport separately, including tools, math and the mobile keyboard.
  const chatLayout = new ResizeObserver(syncChatScroll);
  chatLayout.observe(chatRows);
  chatLayout.observe(chat);

  function isBusy() {
    return running || !!compaction || retrying;
  }

  function renderActivity() {
    const manual = compaction === 'manual';
    const busy = isBusy();
    abortBtn.style.display = busy ? 'inline-flex' : 'none';
    steerBtn.style.display = busy && !manual ? 'inline-flex' : 'none';
    sendBtn.title = manual ? 'Wait for compaction to finish' : busy ? 'Queue a follow-up' : 'Send';
    const status = compaction ? (manual ? 'compacting…' : 'auto-compacting…')
      : retrying ? 'retrying…' : running ? 'thinking…' : '';
    statusText.classList.remove('agy-status');
    statusText.textContent = [status, queued ? queued + ' queued' : ''].filter(Boolean).join(' · ');
  }

  function windowSize(tokens) {
    if (tokens < 1000) return String(tokens);
    const unit = tokens < 1000000 ? 1000 : 1000000;
    return (tokens / unit).toFixed(tokens < unit * 10 ? 1 : 0) + (unit === 1000 ? 'k' : 'M');
  }

  // Pi's contextUsage drives its CLI footer. Session token totals include compacted history.
  function renderContext(usage) {
    const limit = usage?.contextWindow;
    if (!context || !Number.isSafeInteger(limit) || limit <= 0) {
      contextBtn.hidden = true;
      contextBtn.textContent = contextBtn.title = '';
      return;
    }
    context.limit = limit;
    const { tokens, percent } = usage;
    const known = Number.isFinite(percent) && percent >= 0 && Number.isFinite(tokens) && tokens >= 0;
    const value = known ? percent.toFixed(1) + '%' : '?';
    contextBtn.textContent = 'Context ' + value + ' / ' + windowSize(limit) + (context.auto ? ' (auto)' : '');
    contextBtn.className = !known ? '' : percent > 90 ? 'high' : percent > 70 ? 'warn' : '';
    contextBtn.title = known
      ? tokens.toLocaleString('en-US') + ' of ' + limit.toLocaleString('en-US') + ' context tokens used'
      : 'Waiting for context usage from Pi’s next reply.';
    contextBtn.hidden = false;
  }
  contextBtn.onclick = () => notice(contextBtn.title);

  // Coalesce turn, compaction and settlement events. Never poll or query on individual deltas.
  function requestContext() {
    if (!context || context.timer) return;
    context.timer = setTimeout(() => {
      context.timer = null;
      if (ws?.readyState !== 1) return;
      context.request = 'ctx-' + Date.now() + '-' + (++statsSerial);
      ws.send(JSON.stringify({ id: context.request, type: 'get_session_stats' }));
    }, 150);
  }

  function syncSessionStatus(state = {}) {
    const session = state.sessionId || state.sessionFile;
    if (sessionDialog.open && session !== context?.session) sessionDialog.close();
    const model = JSON.stringify([state.model?.provider, state.model?.id, state.model?.contextWindow]);
    if (!session || session !== context?.session || model !== context.model) {
      clearTimeout(context?.timer);
      context = session ? { session, model } : null;
      renderContext();
    }
    if (context) {
      context.name = state.sessionName || '';
      context.auto = state.autoCompactionEnabled === true;
      requestContext();
    }
    running = !!state.isStreaming;
    // Standalone compaction has no active run to accept a follow-up.
    compaction = (state.isCompacting || context?.compactId) ? (running ? 'auto' : 'manual') : '';
    retrying = false;
    queued = state.pendingMessageCount || 0;
    renderActivity();
  }

  function addMessage(role, html, before) {
    const div = document.createElement('div');
    div.className = `msg ${role}`;
    div.innerHTML = html;
    if (before) chatRows.insertBefore(div, before);
    else chatRows.appendChild(div);
    return div;
  }

  function extractText(content) {
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    return content
      .filter(p => p && p.type === 'text' && p.text)
      .map(p => p.text)
      .join('\n');
  }

  // Only completed chat messages are selectable. Never include tools, thinking or button labels.
  const byId = id => document.getElementById(id);
  const sources = new WeakMap();
  const anchors = new WeakMap();
  const pickBar = byId('pickBar');
  const notesDialog = byId('notesDialog');
  let passageNumber = 0, noteKey = '', highlights = [], selection = null, quoted = '';
  let exportText = '', noteRevision = 0, toastTimer;

  function textMessage(role, source, timestamp, row) {
    const id = role === 'assistant' && Number.isSafeInteger(timestamp)
      ? 'pi-' + timestamp : role + '-' + (++passageNumber);
    let html = '<div class="passage" id="' + id + '">' + renderMd(source) + '</div>';
    if (role === 'assistant') {
      html += '<div class="reply-tools">' +
        (isSpecCapsule(source) ? '<button class="go-btn" data-go title="Approve spec and proceed">Go</button>' : '') +
        '<button data-reply title="Quote the entire reply">Reply</button>' +
        '<button data-copy title="Copy reply as Markdown">Copy</button>' +
        '<button data-save title="Save reply as Markdown">Save…</button></div>';
    }
    if (!row) row = addMessage(role, html);
    else row.innerHTML = html;
    sources.set(row, source);
    typeset(row);
    if (highlights.some(h => h.id === id)) paint(row.firstElementChild);
    if (role === 'assistant') attachScheduleProposals(row);
  }

  function attachScheduleProposals(row) {
    for (const pre of row.querySelectorAll('pre')) {
      const lang = pre.querySelector('.code-lang')?.textContent?.trim();
      if (lang !== 'hihi-schedule') continue;
      let spec;
      try { spec = JSON.parse(pre.querySelector('code')?.textContent || ''); } catch { continue; }
      if (!spec || typeof spec.schedule !== 'string' || typeof spec.prompt !== 'string') continue;
      const card = document.createElement('div');
      card.className = 'sched-card';
      const title = document.createElement('strong');
      title.textContent = spec.id ? `Schedule proposal: ${spec.id}` : 'Schedule proposal';
      const meta = document.createElement('div');
      meta.className = 'sched-meta';
      meta.textContent = [spec.schedule, spec.model, spec.thinking, spec.out].filter(Boolean).join(' · ');
      const body = document.createElement('div');
      body.className = 'sched-prompt';
      body.textContent = spec.prompt;
      const actions = document.createElement('div');
      actions.className = 'sched-actions';
      const approve = document.createElement('button');
      approve.type = 'button';
      approve.className = 'btn primary';
      approve.textContent = 'Approve & save';
      const status = document.createElement('span');
      status.className = 'sched-meta';
      approve.onclick = async () => {
        const project = sessions.find(s => s.name === currentContainer)?.workspace || '';
        if (!project) { status.textContent = 'No active workspace.'; return; }
        approve.disabled = true;
        try {
          const res = await fetch('/api/schedules/save', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...spec, project }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
          approve.textContent = 'Saved';
          status.textContent = data.id ? `Scheduled: ${data.id}` : 'Saved';
        } catch (err) {
          approve.disabled = false;
          status.textContent = err.message || 'Failed';
        }
      };
      actions.append(approve, status);
      card.append(title, meta, body, actions);
      pre.replaceWith(card);
    }
  }

  function notice(text) {
    if (notesDialog.open) { byId('noteStatus').textContent = text; return; }
    const toast = byId('noteToast');
    toast.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.textContent = ''; }, 2800);
  }

  function quote(text) {
    return text.replace(/\r\n?/g, '\n').split('\n').map(line => '> ' + line).join('\n');
  }

  function setQuote(text) {
    quoted = text;
    if (quoted) closeCommands();
    byId('quoteText').textContent = text;
    byId('quoteBar').hidden = !text;
  }

  function clearPick() {
    selection = null;
    pickBar.hidden = true;
  }

  function setNoteSession(sessionId) {
    const workspace = sessions.find(s => s.name === currentContainer)?.workspace || currentContainer;
    const key = workspace && sessionId ? 'hihi_highlights:' + JSON.stringify([workspace, sessionId]) : '';
    if (key === noteKey && key) return;
    if (noteKey || !key) clearImports();
    noteKey = key;
    clearPick();
    setQuote('');
    if (notesDialog.open) notesDialog.close();
    readHighlights();
  }

  function readHighlights() {
    highlights = [];
    try {
      const data = noteKey && JSON.parse(localStorage.getItem(noteKey) || '[]');
      if (Array.isArray(data)) highlights = data.filter(h => h && typeof h.text === 'string' &&
        typeof h.id === 'string' && Number.isSafeInteger(h.start) && h.start >= 0 &&
        Number.isSafeInteger(h.end) && h.end > h.start);
    } catch { notice('Could not load highlights in this browser.'); }
    byId('noteCount').textContent = highlights.length;
    chat.querySelectorAll('.passage').forEach(body => {
      if (body.querySelector('mark') || highlights.some(h => h.id === body.id)) paint(body);
    });
  }

  window.addEventListener('storage', event => {
    if (!noteKey || (event.key !== null && event.key !== noteKey)) return;
    readHighlights();
    if (notesDialog.open && !byId('noteItems').hidden) showHighlights();
  });

  function storeHighlights(next, id) {
    try {
      if (next.length) localStorage.setItem(noteKey, JSON.stringify(next));
      else localStorage.removeItem(noteKey);
    } catch {
      notice('Browser storage unavailable or full. Use Save… to export instead.');
      return false;
    }
    highlights = next;
    byId('noteCount').textContent = next.length;
    const body = byId(id);
    if (body && chat.contains(body)) paint(body);
    return true;
  }

  // Offsets use DOM text, not Markdown. Split only text nodes to preserve links, code and lists.
  function paint(body) {
    for (const mark of body.querySelectorAll('mark')) mark.replaceWith(mark.textContent);
    body.normalize();
    const text = body.textContent;
    const spans = highlights.filter(h => h.id === body.id &&
      text.slice(h.start, h.end).replace(/\s/g, '') === h.text.replace(/\s/g, ''))
      .sort((a, b) => a.start - b.start);
    if (!spans.length) return;
    // Split overlaps at their boundaries so each saved excerpt has its own exact target.
    const edges = [...new Set(spans.flatMap(h => [h.start, h.end]))].sort((a, b) => a - b);
    const segments = [];
    for (let i = 1; i < edges.length; i++) {
      const start = edges[i - 1], end = edges[i];
      const notes = spans.filter(h => h.start <= start && h.end >= end);
      if (notes.length) segments.push({ start, end, notes });
    }
    for (const h of spans) anchors.delete(h);
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    let offset = 0;
    for (const node of nodes) {
      const value = node.data;
      const parts = [];
      let used = 0;
      for (const span of segments) {
        const start = Math.max(used, span.start - offset);
        const end = Math.min(value.length, span.end - offset);
        if (start >= end) continue;
        const mark = document.createElement('mark');
        mark.textContent = value.slice(start, end);
        mark.tabIndex = 0;
        mark.setAttribute('role', 'button');
        mark.title = 'Highlight options';
        if (mark.textContent.trim()) {
          for (const h of span.notes) if (!anchors.has(h)) anchors.set(h, mark);
        }
        mark.onclick = e => {
          e.preventDefault();
          if (window.getSelection()?.isCollapsed === false) return;
          openNotes('', 'highlights', span.notes);
          const link = mark.closest('a[href]');
          if (link && /^https?:$/.test(link.protocol)) {
            byId('noteLink').href = link.href;
            byId('noteLink').hidden = false;
          }
        };
        mark.onkeydown = e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); mark.click(); }
        };
        parts.push(value.slice(used, start), mark);
        used = end;
      }
      if (used) node.replaceWith(...parts, value.slice(used));
      offset += value.length;
    }
  }

  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return clearPick();
    const range = sel.getRangeAt(0);
    const root = range.commonAncestorContainer;
    const body = (root.nodeType === 1 ? root : root.parentElement)?.closest('.passage');
    if (!body || !chat.contains(body)) return clearPick();
    const text = sel.toString().trim();
    if (!text) return clearPick();
    const prefix = document.createRange();
    prefix.selectNodeContents(body);
    prefix.setEnd(range.startContainer, range.startOffset);
    const start = prefix.toString().length;
    selection = { id: body.id, start, end: start + range.toString().length, text };
    pickBar.hidden = false;
  });

  // Keep the native selection through a tap on the action bar, including mobile Safari.
  pickBar.addEventListener('pointerdown', e => e.preventDefault());
  pickBar.addEventListener('click', e => {
    if (!selection) return;
    const item = selection;
    switch (e.target.id) {
      case 'pickMark':
        if (!noteKey) return notice('Wait for the chat session to connect.');
        if (highlights.some(h => h.id === item.id && h.start === item.start && h.end === item.end)) {
          notice('Already highlighted');
        } else {
          if (!storeHighlights([...highlights, item], item.id)) return;
          notice('Saved in this browser · Menu → Highlights');
        }
        break;
      case 'pickCopy': copyText(item.text); break;
      case 'pickReply': setQuote(item.text); break;
      case 'pickSave': openNotes(item.text, 'selection'); break;
      default: return;
    }
    clearPick();
    window.getSelection().removeAllRanges();
    if (e.target.id === 'pickReply') input.focus();
  });
  byId('quoteCancel').onclick = () => setQuote('');

  async function copyText(text) {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else {
        const area = document.createElement('textarea');
        area.value = text;
        (notesDialog.open ? notesDialog : document.body).appendChild(area);
        try {
          area.select();
          if (!document.execCommand('copy')) throw new Error();
        } finally { area.remove(); }
      }
      notice('Copied');
    } catch { notice('Copy unavailable. Select text and use your device’s Copy action.'); }
  }

  intentBar?.addEventListener('click', e => {
    const intentBtn = e.target.closest?.('[data-intent]');
    if (intentBtn) toggleIntent(intentBtn.getAttribute('data-intent'));
  });

  document.addEventListener('click', e => {
    if (e.target.matches?.('button.code-copy')) {
      const code = e.target.closest('pre')?.querySelector('code');
      if (code) copyText(code.textContent);
      return;
    }
    const button = e.target.closest('.reply-tools button');
    if (!button || !chat.contains(button)) return;
    const text = sources.get(button.closest('.msg'));
    if (!text) return;
    if (button.hasAttribute('data-go')) {
      if (!ws || ws.readyState !== 1) return notice('Wait for this chat to connect.');
      if (isBusy() || context?.promptId || compaction === 'manual') return notice('Wait for Pi to finish before sending Go.');
      dispatchPrompt('go');
    } else if (button.hasAttribute('data-reply')) {
      setQuote(text);
      input.focus();
    } else if (button.hasAttribute('data-copy')) copyText(text);
    else if (button.hasAttribute('data-save')) openNotes(text, 'reply');
  });

  // Never offer the result of a slow save in a different dialog or a revised list.
  function setNoteExport(text) {
    noteRevision++;
    exportText = text;
    byId('noteAttach').hidden = byId('noteLink').hidden = true;
    byId('noteAttach').onclick = null;
    byId('noteStatus').textContent = '';
  }

  function showHighlights(selected) {
    const list = byId('noteItems');
    list.replaceChildren();
    const blocks = [];
    for (const h of selected || highlights) {
      const author = h.id.startsWith('user-') ? 'You' : 'Pi';
      blocks.push('**' + author + '**\n\n' + quote(h.text));
      const card = document.createElement('section');
      card.className = 'note-item';
      const remove = document.createElement('button');
      remove.className = 'btn';
      remove.textContent = selected ? 'Remove highlight' : 'Remove';
      remove.onclick = () => {
        if (!storeHighlights(highlights.filter(entry => entry !== h), h.id)) return;
        if (selected) notesDialog.close();
        else showHighlights();
      };
      const reply = document.createElement('button');
      reply.className = 'btn';
      reply.textContent = 'Reply';
      reply.onclick = () => { notesDialog.close(); setQuote(h.text); input.focus(); };
      const excerpt = document.createElement(selected ? 'div' : 'button');
      excerpt.className = 'note-excerpt';
      excerpt.textContent = h.text;
      if (!selected) {
        excerpt.title = 'Go to highlight';
        excerpt.onclick = () => {
          const target = anchors.get(h);
          if (!target || !chat.contains(target)) return notice('Original message is not in the loaded chat.');
          notesDialog.close();
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: 'center', inline: 'nearest' });
          syncChatScroll();
        };
      }
      card.append(remove, reply, author, excerpt);
      list.appendChild(card);
    }
    setNoteExport(blocks.length ? '# Highlights\n\n' + blocks.join('\n\n---\n\n') + '\n' : '');
    if (selected) {
      byId('noteTitle').textContent = 'Highlight options';
      byId('noteHint').textContent = 'Removing a highlight keeps the message and any exported files.';
      byId('noteFile').hidden = byId('noteTarget').hidden = byId('noteActions').hidden = true;
      return;
    }
    byId('noteTitle').textContent = 'Highlights (' + blocks.length + ')';
    byId('noteHint').textContent = blocks.length
      ? 'Tap an excerpt to find it in chat. Highlights are saved only in this browser unless exported.'
      : 'Select text in a message and tap Highlight. Highlights stay in this browser for this chat.';
    byId('noteFile').hidden = byId('noteTarget').hidden = byId('noteActions').hidden = !blocks.length;
  }

  function openNotes(text, kind, selected) {
    menuPop.classList.remove('open');
    if (text) setNoteExport(text);
    byId('noteName').value = 'hihi-' + kind + '-' + new Date().toISOString().slice(0, 10).replaceAll('-', '.') + '.md';
    byId('noteDevice').textContent = window.showSaveFilePicker ? 'Save as…' : 'Download';
    byId('noteShare').hidden = !navigator.canShare?.({ files: [new File(['x'], 'note.md', { type: 'text/markdown' })] });
    byId('noteTarget').textContent = 'Workspace saves a new file in .hihi/import/. Existing files are never overwritten.' +
      (byId('noteShare').hidden ? '' : ' On iPhone, choose Share → Save to Files.');
    byId('noteFile').hidden = byId('noteTarget').hidden = byId('noteActions').hidden = false;
    byId('noteItems').hidden = byId('noteCopy').hidden = !!text;
    if (text) {
      byId('noteTitle').textContent = kind === 'reply' ? 'Save reply' : 'Save selection';
      byId('noteHint').textContent = kind === 'reply' ? 'Save the original Markdown, including code blocks.' : 'Save just the selected text.';
    } else showHighlights(selected);
    notesDialog.showModal();
  }

  byId('notesBtn').onclick = () => openNotes('', 'highlights');
  byId('noteDone').onclick = () => notesDialog.close();
  byId('noteCopy').onclick = () => copyText(exportText);
  notesDialog.addEventListener('close', () => {
    if (notesDialog.open) return;
    setNoteExport('');
    byId('noteItems').replaceChildren();
  });

  byId('noteActions').addEventListener('click', async e => {
    const action = e.target.id;
    if (!exportText || !['noteDevice', 'noteShare', 'noteWorkspace'].includes(action)) return;
    const stem = byId('noteName').value.trim().replace(/\.md$/i, '').trim();
    if (!stem || /[\\/:*?"<>|\x00-\x1f]/.test(stem) || /^\./.test(stem)) return notice('Choose a filename without a path.');
    const file = new File([exportText], stem + '.md', { type: 'text/markdown' });
    const revision = noteRevision;
    const container = currentContainer;
    e.target.disabled = true;
    byId('noteStatus').textContent = '';
    try {
      if (action === 'noteWorkspace') {
        if (!container || !ws || ws.readyState !== 1) return notice('Reconnect to the workspace first.');
        const key = noteKey;
        const attach = byId('noteAttach');
        attach.hidden = true;
        const result = await uploadFile(file, container);
        if (container !== currentContainer || key !== noteKey) return;
        if (notesDialog.open && revision !== noteRevision) return;
        notice('Saved .hihi/import/' + result.name);
        if (!notesDialog.open) return;
        attach.hidden = false;
        attach.onclick = () => {
          if (key !== noteKey || container !== currentContainer) return;
          queueImport(null, result);
          notesDialog.close();
          input.focus();
        };
      } else if (action === 'noteShare') {
        await navigator.share({ files: [file] });
      } else if (window.showSaveFilePicker) {
        const handle = await window.showSaveFilePicker({ suggestedName: file.name });
        const stream = await handle.createWritable();
        await stream.write(file);
        await stream.close();
        notice('Saved to device');
      } else {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(file);
        link.download = file.name;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        notice('Download requested');
      }
    } catch (err) {
      if (err.name !== 'AbortError' && revision === noteRevision) {
        notice(action === 'noteWorkspace' ? err.message : 'Could not save. Try another destination.');
      }
    } finally { e.target.disabled = false; }
  });

  // Pi reports provider failures separately from any partial assistant text.
  function showAssistantError(message) {
    if (message.stopReason !== 'error') return;
    const detail = typeof message.errorMessage === 'string' ? message.errorMessage.trim() : '';
    addMessage('error', `<strong>Error:</strong> ${esc(detail || 'Pi could not complete the request.')}`);
  }

  function fmtAgyDur(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return '';
    return seconds < 10 ? `${seconds.toFixed(1)}s` : `${Math.round(seconds)}s`;
  }

  function renderAgyStepsCard(details) {
    const steps = Array.isArray(details?.steps)
      ? details.steps.filter((s) => s && s.type !== 'user_input')
      : [];
    const status = details?.status || '';
    const dur = fmtAgyDur(details?.duration_seconds);
    const totalTok = typeof details?.usage?.total_tokens === 'number'
      ? details.usage.total_tokens.toLocaleString()
      : '';
    const leftParts = ['agy'];
    if (status) leftParts.push(status);
    if (steps.length) leftParts.push(`${steps.length} step${steps.length === 1 ? '' : 's'}`);
    const rightParts = [];
    if (dur) rightParts.push(dur);
    if (totalTok) rightParts.push(`${totalTok} tok`);
    rightParts.push('▾');
    const hdrParts = [];
    if (details?.conversation_id) hdrParts.push(`conversation_id: ${details.conversation_id}`);
    if (typeof details?.num_turns === 'number') hdrParts.push(`turns: ${details.num_turns}`);
    if (details?.mode) hdrParts.push(`mode: ${details.mode}`);
    const rows = steps.map((s) => {
      const label = s.tool_name || s.type || 'step';
      const sub = s.tool_summary ? `<span class="agy-step-sub">${esc(s.tool_summary)}</span>` : '';
      const metaParts = [];
      const sd = fmtAgyDur(s.duration_seconds);
      if (sd) metaParts.push(sd);
      if (typeof s.tokens === 'number') metaParts.push(`${s.tokens.toLocaleString()} tok`);
      return `<div class="agy-step-row"><span class="agy-step-idx">#${esc(String(s.index ?? '?'))}</span><span class="agy-step-main">${esc(label)}${sub}</span><span class="agy-step-meta">${esc(metaParts.join(' · '))}</span></div>`;
    }).join('');
    const hdr = hdrParts.length ? `<div class="agy-step-hdr">${esc(hdrParts.join(' | '))}</div>` : '';
    const body = rows ? `<div class="agy-step-list">${rows}</div>` : '';
    return `<details class="tool agy-steps"><summary><span>${esc(leftParts.join(' · '))}</span><span>${esc(rightParts.join(' · '))}</span></summary><div class="tool-body">${hdr}${body}</div></details>`;
  }

  function showNativeAgySteps(message, before) {
    if (message.provider !== 'agy' || !Array.isArray(message.content)) return;
    const prefix = 'agy-steps-v1:';
    const signature = message.content.find(p => p?.type === 'thinking' &&
      typeof p.thinkingSignature === 'string' && p.thinkingSignature.startsWith(prefix))?.thinkingSignature;
    if (!signature) return;
    try {
      const details = JSON.parse(signature.slice(prefix.length));
      if (details && typeof details === 'object' && (details.status || details.conversation_id || details.steps?.length)) {
        addMessage('assistant', renderAgyStepsCard(details), before);
      }
    } catch { /* An unreadable card must not hide the reply. */ }
  }

  function extractAgyBody(txt) {
    const lines = txt.split('\n');
    let i = 0;
    if (i < lines.length && /^(?:status|conversation_id|turns|time|tokens):\s/.test(lines[i])) i++;
    if (i < lines.length && /^steps:\s/.test(lines[i])) i++;
    while (i < lines.length && !lines[i].trim()) i++;
    return lines.slice(i).join('\n').trim();
  }

  function renderCustomMessage(m, live = false) {
    if (!m || m.display === false) return;
    const txt = extractText(m.content);
    if (!txt || !txt.trim()) return;
    if (m.customType === 'agy' && m.details && m.details.role === 'prompt') {
      if (live) return;
      textMessage('user', txt.replace(/^>\s?/, ''));
      return;
    }
    const empty = chat.querySelector('.empty');
    if (empty) empty.remove();
    if (m.customType === 'agy' && m.details && Array.isArray(m.details.steps)) {
      const hasCard = m.details.steps.some((s) => s && s.type !== 'user_input') || m.details.conversation_id || m.details.status;
      if (hasCard) addMessage('assistant', renderAgyStepsCard(m.details));
      const body = typeof m.details.response === 'string' && m.details.response.trim()
        ? m.details.response
        : (m.details.error ? `Error: ${m.details.error}` : (hasCard ? extractAgyBody(txt) : txt));
      if (body) textMessage('assistant', body, m.timestamp);
      return;
    }
    textMessage('assistant', txt, m.timestamp);
  }

  function renderFullHistory(messages) {
    // Reconnecting (even from another tab) can replay the current chat.
    const readingTop = jumpLatest.hidden ? null : chat.scrollTop;
    clearPick();
    passageNumber = 0;
    chatRows.innerHTML = '';
    streamingEl = null;
    toolCards.clear();
    if (!messages || !messages.length) {
      chatRows.innerHTML = '<div class="empty">Connected to <b>pi</b>.<br>Send a message or <code>!command</code> to start.</div>';
      showLatest();
      return;
    }
    for (const m of messages) {
      if (m.role === 'user') {
        const txt = extractText(m.content);
        if (txt && txt.trim()) textMessage('user', txt);
      } else if (m.role === 'assistant') {
        showNativeAgySteps(m);
        const txt = extractText(m.content);
        if (txt && txt.trim()) textMessage('assistant', txt, m.timestamp);
        if (Array.isArray(m.content)) {
          for (const p of m.content) {
            if (p && p.type === 'toolCall') {
              const args = typeof p.arguments === 'string' ? p.arguments : JSON.stringify(p.arguments || {}, null, 2);
              addMessage('assistant', `<details class="tool"><summary><span>⚙ ${esc(p.name)}</span><span>done</span></summary><div class="tool-body"><pre>${esc(args)}</pre></div></details>`);
            }
          }
        }
        showAssistantError(m);
      } else if (m.role === 'custom') {
        renderCustomMessage(m, false);
      }
    }
    if (readingTop === null) showLatest();
    else chat.scrollTop = readingTop;
  }

  function ensureStreamEl() {
    if (!streamingEl) {
      const empty = chat.querySelector('.empty');
      if (empty) empty.remove();
      streamingEl = addMessage('assistant', '');
    }
    return streamingEl;
  }

  function flushStreamEl() {
    renderRaf = 0;
    if (!streamingEl) return;
    if (!streamingText.trim() && !streamingThink.trim()) return;
    let html = '';
    if (streamingThink.trim()) {
      html += `<div class="thinking">${esc(streamingThink.slice(-400))}</div>`;
    }
    if (streamingText.trim()) {
      html += renderMd(streamingText);
    }
    streamingEl.innerHTML = html;
    typeset(streamingEl);
  }

  function scheduleStreamRender() {
    if (renderRaf) return;
    renderRaf = requestAnimationFrame(flushStreamEl);
  }

  function clearEmptyStreamEl() {
    if (renderRaf) { cancelAnimationFrame(renderRaf); flushStreamEl(); }
    if (streamingEl && !streamingText.trim() && !streamingThink.trim()) {
      streamingEl.remove();
    }
    streamingEl = null;
  }

  let agyMode = '';
  let agyModeSynced = false;

  function hasAgyCommand() {
    return Boolean(ws && ws.commands && ws.commands.has('agy'));
  }

  function hasNativeAgy() {
    return currentModel?.provider === 'agy' || availableModels.some(m => m.provider === 'agy');
  }

  function isAgyActive() {
    return currentModel?.provider === 'agy';
  }

  function sendAgyCmd(cmd) {
    if (!ws || ws.readyState !== 1) return false;
    ws.send(JSON.stringify({ id: `agy-${Date.now()}`, type: 'prompt', message: cmd, streamingBehavior: 'followUp' }));
    return true;
  }

  function maybeSyncAgyMode() {
    if (agyModeSynced || running || !hasNativeAgy() || !hasAgyCommand()) return;
    agyModeSynced = true;
    sendAgyCmd('/agy sync');
  }

  const agyClearBtn = document.getElementById('agyClearBtn');
  if (agyClearBtn) {
    agyClearBtn.addEventListener('click', () => {
      if (!hasAgyCommand()) return;
      sendAgyCmd('/agy clear');
      notice('agy context cleared. Next message starts fresh.');
    });
  }

  function renderModelSelect(model) {
    if (model) currentModel = model;
    if (agyClearBtn) {
      const show = isAgyActive() && hasAgyCommand();
      agyClearBtn.hidden = !show;
      agyClearBtn.disabled = !show;
      agyClearBtn.style.display = show ? '' : 'none';
    }
    if (isAgyActive()) {
      modelBtn.classList.add('agy-active');
      const label = `agy / ${currentModel.id || 'default'}${agyMode ? ` · ${agyMode}` : ''}`;
      modelBtn.textContent = `${label} ▾`;
      modelBtn.title = label;
      if (modelModal.classList.contains('open')) renderModelModal();
      return;
    }
    modelBtn.classList.remove('agy-active');
    modelBtn.title = 'Select model';
    const eff = currentThinkingLevel ? ` · ${currentThinkingLevel}` : '';
    if (currentModel && currentModel.id) {
      const p = currentModel.provider ? `${currentModel.provider} / ` : '';
      modelBtn.textContent = `${p}${currentModel.id}${eff} ▾`;
    } else {
      modelBtn.textContent = `Select model${eff} ▾`;
    }
    if (modelModal.classList.contains('open')) renderModelModal();
  }

  const thinkingLevels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  function setThinking(level) {
    if (ws?.readyState !== 1) return;
    currentThinkingLevel = level;
    renderModelSelect(null);
    ws.send(JSON.stringify({ id: 'thk-' + Date.now(), type: 'set_thinking_level', level }));
  }

  function renderModelModal() {
    const q = (modelSearch.value || '').trim().toLowerCase();
    const providers = Array.from(new Set(availableModels.map(m => m.provider).filter(Boolean))).sort();
    providerPills.innerHTML = '';
    for (const p of ['all', ...providers]) {
      const pill = document.createElement('button');
      pill.className = 'pill' + (p === 'agy' ? ' agy-pill' : '') + (selectedProviderFilter === p ? ' active' : '');
      pill.textContent = p === 'all' ? 'All' : p;
      pill.onclick = () => { selectedProviderFilter = p; renderModelModal(); };
      providerPills.appendChild(pill);
    }

    const effortRowLbl = document.getElementById('effortRowLbl');
    effortPills.innerHTML = '';
    if (selectedProviderFilter === 'agy') {
      if (effortRowLbl) effortRowLbl.textContent = 'Mode';
      for (const mode of ['plan', 'execute']) {
        const pill = document.createElement('button');
        pill.className = 'pill agy-pill' + (agyMode === mode ? ' active' : '');
        pill.textContent = mode;
        pill.onclick = () => {
          agyMode = mode;
          sendAgyCmd(`/agy mode ${mode}`);
          renderModelSelect(null);
        };
        effortPills.appendChild(pill);
      }
    } else {
      if (effortRowLbl) effortRowLbl.textContent = 'Effort';
      for (const lvl of thinkingLevels) {
        const pill = document.createElement('button');
        pill.className = 'pill' + (currentThinkingLevel === lvl ? ' active' : '');
        pill.textContent = lvl;
        pill.onclick = () => setThinking(lvl);
        effortPills.appendChild(pill);
      }
    }

    const filtered = availableModels.filter(m => {
      if (selectedProviderFilter !== 'all' && m.provider !== selectedProviderFilter) return false;
      if (!q) return true;
      const hay = `${m.provider || ''} ${m.id || ''} ${m.provider || ''}/${m.id || ''} ${m.name || ''}`.toLowerCase();
      return hay.includes(q);
    });

    modelList.innerHTML = '';
    if (!filtered.length) {
      modelList.innerHTML = '<div style="padding:12px;color:var(--muted)">No matching models.</div>';
      return;
    }
    for (const m of filtered) {
      const isAgy = m.provider === 'agy';
      const isCur = Boolean(currentModel && currentModel.id === m.id && (!currentModel.provider || currentModel.provider === m.provider));
      const btn = document.createElement('button');
      btn.className = 'hist-item' + (isCur ? ' active' : '');
      const provStyle = isAgy ? ' style="color:#5eead4"' : '';
      btn.innerHTML = `<div class="mdl-row"><span class="hist-prev">${esc(m.id || m.name || 'model')}</span><span class="mdl-prov"${provStyle}>${esc(m.provider || 'unknown')}</span></div>${m.name && m.name !== m.id ? `<div class="hist-meta" style="margin:2px 0 0">${esc(m.name)}</div>` : ''}`;
      btn.onclick = () => {
        modelModal.classList.remove('open');
        if (ws && ws.readyState === 1) {
          ws.send(JSON.stringify({ id: `mdl-${Date.now()}`, type: 'set_model', provider: m.provider, modelId: m.id }));
        }
        renderModelSelect(null);
      };
      modelList.appendChild(btn);
    }
  }

  function handleRpcEvent(ev) {
    if (!ev || !ev.type) return;

    if (ev.type === 'hub_ready') {
      loadCommands();
      ws.voiceChannel = ev.voiceChannel;
      voice?.connect(ev.voiceChannel);
      dot.className = 'dot ok';
      return;
    }
    voice?.rpc(ev);
    if (ev.type === 'hub_stderr') {
      addMessage('system', esc(ev.message));
      return;
    }
    if (ev.type === 'hub_exit') {
      syncSessionStatus();
      dot.className = 'dot err';
      addMessage('system', `Container exited (${ev.code ?? '?'})`);
      return;
    }
    if (ev.type === 'response' && ev.command === 'compact') {
      // Pi normally emits compaction_end first, even on failure. Only use a matching
      // reply as a fallback if no terminal event arrived. Replies reach every tab.
      if (!ev.id || ev.id !== context?.compactId) return;
      ev = { type: 'compaction_end', reason: 'manual', result: ev.data,
        errorMessage: ev.success ? undefined : ev.error || 'Compaction failed.' };
    }
    if (ev.type === 'response') {
      if (ev.command === 'get_commands') return receiveCommands(ev);
      if (ev.command === 'set_session_name') {
        if (!ev.id || ev.id !== context?.renameId) return;
        context.renameId = null;
        if (!ev.success) return notice(ev.error || 'Could not rename chat.');
        notice('Chat renamed.');
        ws.send(JSON.stringify({ id: 'name-st-' + Date.now(), type: 'get_state' }));
        return;
      }
      if (ev.command === 'reload') {
        if (ev.id && context?.reloadId && ev.id !== context.reloadId) return;
        if (context) context.reloadId = null;
        if (!ev.success) return notice(ev.error || 'Could not reload Pi.');
        agyMode = '';
        agyModeSynced = false;
        loadCommands();
        addMessage('system', 'Reloaded Pi extensions, skills and models.');
        return;
      }
      if (ev.id && ev.id === ws.changingChat) ws.changingChat = null;
      if (ev.command === 'prompt' && ev.id && ev.id === context?.promptId) context.promptId = null;
      if (ev.command === 'get_state' && ev.success && ev.data) {
        currentSessionFile = typeof ev.data.sessionFile === 'string' ? ev.data.sessionFile : '';
        setNoteSession(ev.data.sessionId || ev.data.sessionFile);
        ws.sessionReady = true;
        if (typeof ev.data.thinkingLevel === 'string') currentThinkingLevel = ev.data.thinkingLevel;
        currentModel = ev.data.model || null;
        renderModelSelect();
        syncSessionStatus(ev.data);
      } else if (ev.command === 'get_session_stats') {
        // The Hub broadcasts RPC responses to every open tab.
        if (!context?.request || ev.id !== context.request) return;
        context.request = null;
        if (ev.success && (ev.data?.sessionId || ev.data?.sessionFile) !== context.session) return;
        renderContext(ev.data?.contextUsage);
        showStats(ev.success && ev.data);
      } else if (ev.command === 'get_available_models' && ev.success && ev.data) {
        availableModels = ev.data.models || [];
        modelsLoaded = true;
        maybeSyncAgyMode();
        renderModelSelect();
      } else if (ev.command === 'set_model' && ev.success && ev.data) {
        renderModelSelect(ev.data);
        const label = ev.data.provider ? `${ev.data.provider} / ${ev.data.id || ev.data.name}` : (ev.data.id || ev.data.name || 'selected');
        addMessage('system', `Model switched to ${esc(label)}`);
        ws.send(JSON.stringify({ id: `mdl-st-${Date.now()}`, type: 'get_state' }));
      } else if (ev.command === 'set_thinking_level') {
        if (ev.success) {
          addMessage('system', `Thinking effort set to ${esc(currentThinkingLevel || 'updated')}`);
          ws.send(JSON.stringify({ id: `thk-st-${Date.now()}`, type: 'get_state' }));
        } else if (ev.error) {
          addMessage('system', `Error: ${esc(ev.error)}`);
          ws.send(JSON.stringify({ id: `thk-st-${Date.now()}`, type: 'get_state' }));
        }
      } else if (ev.command === 'get_messages' && ev.success && ev.data) {
        renderFullHistory(ev.data.messages || []);
      } else if (ev.command === 'switch_session' && ev.success) {
        if (ev.data && ev.data.cancelled) {
          addMessage('system', 'Session switch cancelled');
        } else {
          currentSessionFile = '';
          setNoteSession('');
          syncSessionStatus();
          renderFullHistory([]);
          loadCommands();
          ws.send(JSON.stringify({ id: `sw-st-${Date.now()}`, type: 'get_state' }));
          ws.send(JSON.stringify({ id: `sw-msg-${Date.now()}`, type: 'get_messages' }));
        }
      } else if (ev.command === 'new_session' && ev.success && !ev.data?.cancelled) {
        currentSessionFile = '';
        setNoteSession('');
        syncSessionStatus();
        renderFullHistory([]);
        loadCommands();
        ws.send(JSON.stringify({ id: `new-st-${Date.now()}`, type: 'get_state' }));
        addMessage('system', 'Started new pi session');
      } else if (ev.command === 'bash') {
        const key = ev.id || 'bash-live';
        let card = toolCards.get(key);
        if (!card) {
          card = addMessage('assistant', `<details class="tool" open><summary><span>$ bash</span><span>running</span></summary><div class="tool-body"><pre class="tool-out"></pre></div></details>`);
          toolCards.set(key, card);
        }
        const status = card.querySelector('summary span:last-child');
        const outEl = card.querySelector('.tool-out');
        if (ev.success && ev.data) {
          const d = ev.data;
          if (status) {
            status.textContent = d.cancelled ? 'cancelled' : (d.exitCode && d.exitCode !== 0 ? `exit ${d.exitCode}` : 'done');
          }
          if (outEl) {
            let txt = typeof d.output === 'string' ? d.output : outEl.textContent;
            if (d.truncated && d.fullOutputPath) txt += `\n[truncated; full output: ${d.fullOutputPath}]`;
            outEl.textContent = txt.slice(0, 8000);
          }
        } else {
          if (status) status.textContent = 'error';
          if (outEl && ev.error) outEl.textContent = ev.error;
        }
        toolCards.delete(key);
      } else if (!ev.success && ev.error) {
        addMessage('system', `Error: ${esc(ev.error)}`);
      }
      return;
    }
    // A low-level agent_end may be followed by compaction, a retry or queued work.
    // Only agent_settled ends the session run. Compaction can also precede agent_start.
    if (ev.type === 'agent_start') {
      running = true;
      retrying = false;
    } else if (ev.type === 'agent_end' || ev.type === 'agent_settled') {
      clearEmptyStreamEl();
      if (ev.type === 'agent_end') return;
      running = retrying = false;
      compaction = '';
      if (!ev.aborted) queued = 0;
      requestContext();
    } else if (ev.type === 'turn_end') {
      return requestContext();
    } else if (ev.type === 'compaction_start') {
      compaction = ev.reason === 'manual' ? 'manual' : 'auto';
      if (compaction === 'auto') running = true;
      requestContext();
    } else if (ev.type === 'compaction_end') {
      if (ev.reason === 'manual' && context) context.compactId = null;
      compaction = '';
      retrying = !!ev.willRetry;
      if (ev.result && context) {
        // A late pre-compaction reply must not put the old percentage back.
        context.request = null;
        renderContext({ contextWindow: context.limit });
      }
      requestContext();
      if (ev.aborted) addMessage('system', 'Context compaction cancelled.');
      else if (ev.errorMessage) addMessage('error', '<strong>Error:</strong> ' + esc(ev.errorMessage));
      else if (ev.reason === 'manual' && ev.result) addMessage('system', 'Context compacted.');
    } else if (ev.type === 'auto_retry_start' || ev.type === 'auto_retry_end') {
      retrying = ev.type === 'auto_retry_start';
    } else if (ev.type === 'queue_update') {
      queued = (ev.steering?.length || 0) + (ev.followUp?.length || 0);
    } else {
      return handleChatEvent(ev);
    }
    renderActivity();
  }

  function handleChatEvent(ev) {
    if (ev.type === 'hub_user_msg' && ev.text) {
      if (ev.kind === 'bash') {
        addMessage('user', `<code>$ ${esc(ev.text)}</code>`);
      } else {
        textMessage('user', ev.text);
      }
      return;
    }
    if (ev.type === 'message_start' && ev.message && ev.message.role === 'assistant') {
      streamingEl = null;
      streamingText = '';
      streamingThink = '';
      return;
    }
    if (ev.type === 'message_update' && ev.assistantMessageEvent) {
      const ame = ev.assistantMessageEvent;
      if (ame.type === 'text_delta' && ame.delta) {
        streamingText += ame.delta;
        if (streamingText.trim()) {
          ensureStreamEl();
          scheduleStreamRender();
        }
      } else if (ame.type === 'thinking_delta' && ame.delta && ev.message?.provider !== 'agy') {
        streamingThink += ame.delta;
        if (streamingThink.trim()) {
          ensureStreamEl();
          scheduleStreamRender();
        }
      }
      return;
    }
    if (ev.type === 'message_end' && ev.message && ev.message.role === 'custom') {
      renderCustomMessage(ev.message, true);
      return;
    }
    if (ev.type === 'message_end' && ev.message && ev.message.role === 'assistant') {
      showNativeAgySteps(ev.message, streamingEl);
      const txt = extractText(ev.message.content);
      if (txt && txt.trim()) {
        if (renderRaf) { cancelAnimationFrame(renderRaf); renderRaf = 0; }
        textMessage('assistant', txt, ev.message.timestamp, ensureStreamEl());
      } else {
        clearEmptyStreamEl();
      }
      streamingEl = null;
      showAssistantError(ev.message);
      return;
    }
    if (ev.type === 'tool_execution_start') {
      const id = ev.toolCallId || `t-${Date.now()}`;
      const args = typeof ev.args === 'string' ? ev.args : JSON.stringify(ev.args || {}, null, 2);
      const wrap = addMessage('assistant', `<details class="tool" open><summary><span>⚙ ${esc(ev.toolName || 'tool')}</span><span>running…</span></summary><div class="tool-body"><pre>${esc(args)}</pre><pre class="tool-out" style="display:none"></pre></div></details>`);
      toolCards.set(id, wrap);
      return;
    }
    if (ev.type === 'tool_execution_end') {
      const wrap = toolCards.get(ev.toolCallId);
      if (wrap) {
        const det = wrap.querySelector('details');
        const status = wrap.querySelector('summary span:last-child');
        if (status) status.textContent = ev.isError ? 'error' : 'done';
        if (det && !ev.isError) det.open = false;
        const outEl = wrap.querySelector('.tool-out');
        const outTxt = extractText(ev.result && ev.result.content ? ev.result.content : '');
        if (outEl && outTxt) {
          outEl.style.display = 'block';
          outEl.textContent = outTxt.slice(0, 4000);
        }
      }
      return;
    }
    if (ev.type === 'bash_execution_update') {
      const key = ev.id || 'bash-live';
      let card = toolCards.get(key);
      if (!card) {
        card = addMessage('assistant', `<details class="tool" open><summary><span>$ bash</span><span>running</span></summary><div class="tool-body"><pre class="tool-out"></pre></div></details>`);
        toolCards.set(key, card);
      }
      const outEl = card.querySelector('.tool-out');
      const chunk = ev.delta ?? ev.output;
      if (outEl && chunk) outEl.textContent += chunk;
      return;
    }
    if (ev.type === 'extension_ui_request') {
      renderExtUi(ev);
    }
  }

  function renderExtUi(req) {
    if (req.method === 'notify') {
      const msg = req.message || req.title || '';
      if (msg) notice(msg);
      return;
    }
    if (req.method === 'setStatus') {
      const clean = req.statusText ? String(req.statusText).replace(/\x1b\[[0-9;]*m/g, '').trim() : '';
      if (req.statusKey === 'agy') {
        const modeOnly = clean.match(/^agy:MODE\s*\((plan|execute)\)$/);
        if (modeOnly) {
          agyMode = modeOnly[1];
          agyModeSynced = true;
          renderModelSelect(null);
          return;
        }
        const m = clean.match(/^agy:ON\s*\((plan|execute)(?:\s*·\s*([^)]+))?\)$/);
        if (m) {
          agyMode = m[1];
          agyModeSynced = true;
          renderModelSelect(null);
        }
        if (statusText) {
          if (clean) {
            statusText.textContent = clean;
            statusText.classList.add('agy-status');
          } else if (statusText.classList.contains('agy-status')) {
            statusText.textContent = '';
            statusText.classList.remove('agy-status');
          }
        }
        return;
      }
      if (statusText && req.statusText !== undefined) {
        statusText.textContent = clean;
        statusText.classList.remove('agy-status');
      }
      return;
    }
    if (req.method === 'setTitle' || req.method === 'setWidget' ||
        req.method === 'setWorkingMessage' || req.method === 'setWorkingVisible' ||
        req.method === 'setEditorText') {
      return;
    }
    if (req.method !== 'confirm' && req.method !== 'select' &&
        req.method !== 'input' && req.method !== 'editor') {
      return;
    }
    const box = document.createElement('div');
    box.className = 'ext-ui';
    const title = document.createElement('div');
    title.innerHTML = `<strong>${esc(req.title || 'Action required')}</strong>${req.message ? `<div style="margin-top:4px;color:var(--muted)">${esc(req.message)}</div>` : ''}`;
    box.appendChild(title);
    const actions = document.createElement('div');
    actions.className = 'ext-actions';

    const reply = (val) => {
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: 'extension_ui_response', id: req.id, value: val }));
      }
      box.remove();
    };

    if (req.method === 'confirm') {
      const yes = document.createElement('button');
      yes.className = 'btn primary'; yes.textContent = 'Confirm';
      yes.onclick = () => reply(true);
      const no = document.createElement('button');
      no.className = 'btn'; no.textContent = 'Cancel';
      no.onclick = () => reply(false);
      actions.append(yes, no);
    } else if (req.method === 'select' && Array.isArray(req.options)) {
      for (const opt of req.options) {
        const label = typeof opt === 'string' ? opt : (opt.label || opt.value);
        const val = typeof opt === 'string' ? opt : opt.value;
        const b = document.createElement('button');
        b.className = 'btn'; b.textContent = label;
        b.onclick = () => reply(val);
        actions.appendChild(b);
      }
    } else {
      const inp = document.createElement('input');
      inp.style.cssText = 'flex:1;padding:7px;border-radius:6px;border:1px solid var(--border);background:var(--bg);color:var(--text)';
      const ok = document.createElement('button');
      ok.className = 'btn primary'; ok.textContent = 'Submit';
      ok.onclick = () => reply(inp.value);
      actions.append(inp, ok);
    }
    box.appendChild(actions);
    chatRows.appendChild(box);
  }

  function connectWs(container) {
    availableModels = [];
    modelsLoaded = false;
    currentModel = null;
    currentSessionFile = '';
    agyMode = '';
    agyModeSynced = false;
    closeCommands();
    voice?.connect(null);
    syncSessionStatus();
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = null;
      ws.close();
      ws = null;
    }
    if (!container) {
      setNoteSession('');
      dot.className = 'dot err';
      chatRows.innerHTML = '<div class="empty">No running <code>hihi remote</code> container found.<br><br>Start one on your MacBook with:<br><code>hihi remote</code></div>';
      return;
    }

    dot.className = 'dot';
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let tabId = '';
    try {
      tabId = sessionStorage.getItem('hihi_tab_id') || '';
      if (!/^[a-zA-Z0-9_-]{8,48}$/.test(tabId)) {
        tabId = (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
        sessionStorage.setItem('hihi_tab_id', tabId);
      }
    } catch {}
    const socket = new WebSocket(`${proto}//${location.host}/ws?container=${encodeURIComponent(container)}${tabId ? '&tab=' + encodeURIComponent(tabId) : ''}`);
    ws = socket;
    let lastHeard = Date.now();
    socket.onopen = () => {
      dot.className = 'dot ok';
      pingTimer = setInterval(() => {
        if (socket.readyState !== WebSocket.OPEN) return;
        if (Date.now() - lastHeard > 60000) return socket.close();
        socket.send(JSON.stringify({ type: 'hub_ping' }));
      }, 20000);
    };
    socket.onmessage = (e) => {
      lastHeard = Date.now();
      reconnectDelay = 1000;
      try { handleRpcEvent(JSON.parse(e.data)); } catch {}
    };
    socket.onclose = () => {
      if (ws !== socket) return;
      voice?.connect(null);
      closeCommands();
      syncSessionStatus();
      ws = null;
      dot.className = 'dot err';
      clearInterval(pingTimer);
      reconnectTimer = setTimeout(loadSessions, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 30000);
    };
  }

  function updateRestartNotice(data) {
    if (!restartNotice) return;
    if (!data || data.restartRequired !== true) {
      restartNotice.hidden = true;
      restartNotice.textContent = '';
      restartNotice.title = '';
      return;
    }
    const files = Array.isArray(data.staleFiles) ? data.staleFiles.filter(f => typeof f === 'string' && f) : [];
    const shown = files.length > 2 ? `${files.slice(0, 2).join(', ')} +${files.length - 2}` : files.join(', ');
    const detail = shown ? ` (${shown})` : '';
    restartNotice.textContent = `Hub restart pending${detail} · run on host: hihi stop && hihi start`;
    restartNotice.title = files.length ? `Modified since Hub start: ${files.join(', ')}` : 'Hub backend files modified since start';
    restartNotice.hidden = false;
  }

  async function loadSessions() {
    if (loadingSessions) return;
    loadingSessions = true;
    clearTimeout(reconnectTimer);
    try {
      const res = await fetch('/api/sessions', { cache: 'no-store' });
      if (res.status === 401) { location.reload(); return; }
      if (!res.ok) throw new Error('session list unavailable');
      const data = await res.json();
      updateRestartNotice(data);
      sessions = data.sessions || [];
      importMaxBytes = data.importMaxBytes || 0;
      sessionSelect.innerHTML = '';
      if (!sessions.length) {
        const opt = document.createElement('option');
        opt.textContent = 'No active remote sessions';
        opt.value = '';
        sessionSelect.appendChild(opt);
        currentContainer = '';
        workspacePath.textContent = 'Run hihi remote in a project';
        connectWs('');
        return;
      }
      for (const s of sessions) {
        const opt = document.createElement('option');
        opt.value = s.name;
        opt.textContent = `${s.title} (${s.name.replace(/^hihi-cli-/, '')})`;
        sessionSelect.appendChild(opt);
      }
      if (!sessions.some(s => s.name === currentContainer)) {
        currentContainer = '';
        const opt = new Option('Select workspace', '', true, true);
        opt.disabled = true;
        sessionSelect.prepend(opt);
        sessionSelect.value = '';
        workspacePath.textContent = 'Select a workspace';
        connectWs('');
        chatRows.innerHTML = '<div class="empty">Select a workspace to start Pi.</div>';
        return;
      }
      if (!ws || ws.readyState > WebSocket.OPEN) selectContainer(currentContainer);
      else sessionSelect.value = currentContainer;
    } catch {
      dot.className = 'dot err';
      reconnectTimer = setTimeout(loadSessions, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 30000);
    } finally {
      loadingSessions = false;
    }
  }

  function selectContainer(name) {
    if (name !== currentContainer) {
      setNoteSession('');
      setSpecMode(false);
      chatRows.replaceChildren();
      showLatest();
      input.textContent = '';
      updateIntentBar();
      toolCards.clear();
      streamingEl = null;
    }
    currentContainer = name;
    sessionSelect.value = currentContainer;
    localStorage.setItem('hihi_last_container', currentContainer);
    const cur = sessions.find(s => s.name === currentContainer);
    const wsText = cur ? (cur.workspaceDisplay || cur.workspace || cur.name) : '';
    workspacePath.textContent = wsText;
    workspacePath.title = wsText;
    connectWs(currentContainer);
  }

  function changeChat(sessionPath) {
    if (!ws || ws.readyState !== 1 || ws.changingChat) return;
    const request = sessionPath
      ? { id: 'sw-' + Date.now(), type: 'switch_session', sessionPath }
      : { id: 'new-' + Date.now(), type: 'new_session' };
    // A queued prompt must not carry paths into the next chat before Pi acknowledges the switch.
    ws.changingChat = request.id;
    ws.send(JSON.stringify(request));
  }

  const commandMenu = byId('commandMenu');
  const commandOptions = byId('commandOptions');
  const sessionDialog = byId('sessionDialog');
  byId('sessionDone').onclick = () => sessionDialog.close();

  function showStats(data) {
    if (!sessionDialog.open) return;
    const count = n => Number.isFinite(n) ? n.toLocaleString('en-US') : '?';
    byId('sessionStats').textContent = !data ? 'Session statistics unavailable.' : [
      context.name || 'Untitled chat',
      modelBtn.textContent.replace(/ ▾$/, ''),
      contextBtn.textContent,
      '',
      'Messages: ' + count(data.totalMessages) + ' (' + count(data.userMessages) + ' you, ' + count(data.assistantMessages) + ' Pi)',
      'Tool calls: ' + count(data.toolCalls),
      'Session tokens: ' + count(data.tokens?.total),
      'Input: ' + count(data.tokens?.input) + ' · Output: ' + count(data.tokens?.output),
      'Cache read: ' + count(data.tokens?.cacheRead) + ' · Write: ' + count(data.tokens?.cacheWrite),
      Number.isFinite(data.cost) ? 'Estimated cost: $' + data.cost.toFixed(4) : '',
    ].join('\n');
  }

  // Only locally defined actions can dispatch RPCs or shell commands. Pi's
  // extensions, skills and prompt templates are invoked through prompt.
  const builtins = new Map([
    ['compact', { label: 'Compact context', args: '[instructions]', run(args) {
      // Pi aborts an active turn before compacting, including during prompt preflight.
      if (isBusy() || context.promptId) return 'Wait for Pi to finish, then send /compact again.';
      const id = 'compact-' + Date.now();
      ws.send(JSON.stringify({ id, type: 'compact', customInstructions: args || undefined }));
      context.compactId = id;
      compaction = 'manual';
      renderActivity();
    } }],
    ['model', { label: 'Select model', args: '[search]', run(args) { openModels(args); } }],
    ['thinking', { label: 'Thinking level', args: '[level]', run(level) {
      if (!level) openModels('', true);
      else if (thinkingLevels.includes(level)) setThinking(level);
      else return 'Level: ' + thinkingLevels.join(', ');
    } }],
    ['session', { label: 'Session statistics', run() {
      byId('sessionStats').textContent = 'Loading…';
      sessionDialog.showModal();
      requestContext();
    } }],
    ['new', { label: 'Start a new chat', run() { changeChat(); } }],
    ['resume', { label: 'Resume a saved chat', run() { openHistory(); } }],
    ['reload', { label: 'Reload extensions, skills and models', run() {
      if (isBusy() || context?.promptId) return 'Wait for Pi to finish, then send /reload again.';
      const id = 'reload-' + Date.now();
      if (context) context.reloadId = id;
      ws.send(JSON.stringify({ id, type: 'hub_reload' }));
    } }],
    ['name', { label: 'Rename this chat', args: '<name>', run(name) {
      if (!name || name.length > 120 || /[\u0000-\u001f]/.test(name)) return 'Enter a name on one line (1–120 characters).';
      context.renameId = 'name-' + Date.now();
      ws.send(JSON.stringify({ id: context.renameId, type: 'set_session_name', name }));
    } }],
    ['copy', { label: 'Copy last reply as Markdown', run() {
      // Copy from the current chat inside the user gesture, as required on iOS.
      const replies = chat.querySelectorAll('.reply-tools');
      const text = sources.get(replies[replies.length - 1]?.closest('.msg'));
      if (!text) return 'No completed Pi reply to copy.';
      copyText(text);
    } }],
    ['bash', { label: 'Run in the workspace shell', args: '<command>', run(command) {
      if (!command) return 'Enter a command after /bash or !';
      addMessage('user', '<code>$ ' + esc(command) + '</code>');
      ws.send(JSON.stringify({ id: 'bash-' + Date.now(), type: 'bash', command }));
    } }],
    ['spec', { label: 'Draft Goal / Constraints / Verify / Ship before editing', args: '<task>', run(task) {
      if (!task) return 'Enter a task after /spec';
      setSpecMode(false);
      dispatchPrompt(buildSpecPrompt(task));
    } }],
  ]);

  function loadCommands() {
    ws.commands = new Map(builtins);
    ws.commandRequest = 'commands-' + crypto.getRandomValues(new Uint32Array(2)).join('-');
    ws.commandError = false;
    ws.send(JSON.stringify({ id: ws.commandRequest, type: 'get_commands' }));
    if (!commandMenu.hidden) renderCommands();
    syncAgyModal();
  }

  function receiveCommands(ev) {
    // The Hub broadcasts replies, including requests from other tabs.
    if (!ev.id || ev.id !== ws.commandRequest) return;
    ws.commandRequest = null;
    ws.commandError = !ev.success || !Array.isArray(ev.data?.commands);
    if (!ws.commandError) {
      for (const item of ev.data.commands) {
        const { name, description, source } = item || {};
        if (!['extension', 'prompt', 'skill'].includes(source) || typeof name !== 'string' ||
            !/^[\p{L}\p{M}\p{N}_.:@+-]{1,128}$/u.test(name) || ws.commands.has(name)) continue;
        const label = typeof description === 'string' ? description.slice(0, 240) : '';
        ws.commands.set(name, { label: source + (label ? ' · ' + label : ''), args: '[arguments]' });
      }
    }
    if (!commandMenu.hidden) renderCommands();
    syncAgyModal();
  }

  function parseCommand(text) {
    const shell = text.startsWith('!');
    const name = shell ? 'bash' : text.slice(1).split(/\s/, 1)[0];
    const rest = text.slice(shell ? 1 : name.length + 1);
    const commands = ws?.commands || builtins;
    return { name, rest, commands, command: commands.get(name) };
  }

  let activeCommand = -1;
  function closeCommands() {
    if (commandMenu.hidden) return;
    commandMenu.hidden = true;
    commandOptions.replaceChildren();
    input.removeAttribute('aria-activedescendant');
    activeCommand = -1;
  }

  function completeCommand(name) {
    // Selecting a suggestion edits the draft only. Even /new and /bash need Send.
    input.textContent = '/' + name + ' ';
    input.focus({ preventScroll: true });
    window.getSelection()?.collapse(input.firstChild, input.textContent.length);
    renderCommands();
  }

  function renderCommands(error = '') {
    if (quoted || !input.textContent.trimStart().startsWith('/')) return closeCommands();
    const { name, rest, commands, command } = parseCommand(input.innerText.trimStart());
    const filter = name.toLowerCase();
    closeCommands();
    commandMenu.hidden = false;
    if (!rest) {
      for (const [key, spec] of commands) {
        if (!key.toLowerCase().startsWith(filter)) continue;
        const option = document.createElement('button');
        option.type = 'button';
        option.tabIndex = -1;
        option.id = 'slash-' + commandOptions.children.length;
        option.setAttribute('role', 'option');
        option.setAttribute('aria-selected', 'false');
        option.innerHTML = '<strong>/' + esc(key) + '</strong><span>' + esc(spec.label) + '</span>';
        option.title = '/' + key + ' · ' + spec.label;
        option.onclick = () => completeCommand(key);
        commandOptions.appendChild(option);
        if (commandOptions.children.length === 60) break;
      }
    }
    commandOptions.scrollTop = 0;
    byId('commandHint').textContent = error || (command ? '/' + name + ' ' + (command.args || command.label)
      : ws?.commandRequest ? 'Loading workspace commands…'
      : ws?.commandError ? 'Workspace commands unavailable.'
      : commandOptions.children.length ? 'Select to fill in · Send to run' : 'Unsupported command. Draft kept.');
  }

  function commandKey(e) {
    if (commandMenu.hidden) return false;
    if (e.key === 'Escape') { closeCommands(); return true; }
    const options = commandOptions.children;
    if (!options.length || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return false;
    if (e.key === 'Enter') {
      if (activeCommand < 0 && parseCommand(input.innerText.trim()).command) return false;
      options[Math.max(0, activeCommand)].click();
      return true;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return false;
    options[activeCommand]?.setAttribute('aria-selected', 'false');
    if (e.key === 'ArrowDown') activeCommand = (activeCommand + 1) % options.length;
    else activeCommand = activeCommand <= 0 ? options.length - 1 : activeCommand - 1;
    const option = options[activeCommand];
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
    return true;
  }

  commandMenu.addEventListener('mousedown', e => e.preventDefault());
  function dismissCommands(e) {
    if (!commandMenu.hidden && !commandMenu.contains(e.target) && !input.contains(e.target)) closeCommands();
  }
  document.addEventListener('pointerdown', dismissCommands);
  document.addEventListener('focusin', dismissCommands);
  byId('sendAsText').onclick = () => sendPrompt('text');

  function clearDraft() {
    voice?.close();
    input.textContent = '';
    closeCommands();
    updateIntentBar();
  }

  function dispatchPrompt(val, forceMode = 'auto') {
    chat.querySelector('.empty')?.remove();
    textMessage('user', val);
    const id = `p-${Date.now()}`;
    // Pi decides atomically: start if idle, otherwise queue once. UI events can lag the run.
    const payload = forceMode === 'steer'
      ? { id, type: 'steer', message: val }
      : { id, type: 'prompt', message: val, streamingBehavior: 'followUp' };
    ws.send(JSON.stringify(payload));
    if (context && payload.type === 'prompt') context.promptId = id;
  }

  function sendPrompt(forceMode = 'auto') {
    let val = (input.innerText || '').trim();
    if (!val || !ws || ws.readyState !== 1) return;
    if (compaction === 'manual') return notice('Wait for compaction to finish, then send your draft.');
    const shortcut = !quoted && /^[!/]/.test(val);
    if (shortcut && (!context || ws.changingChat)) return notice('Wait for this chat to connect.');
    if (forceMode === 'text') {
      if (!shortcut || !val.startsWith('/')) return;
      // Even a plain prompt starting with / can execute a Pi extension or skill.
      val = quote(val);
    } else if (shortcut) {
      const { name, rest, command } = parseCommand(val);
      const args = rest.trim();
      const reject = reason => val.startsWith('!') ? notice(reason) : renderCommands(reason);
      if (!command) return reject(ws.commandRequest ? 'Wait for workspace commands, then try again.'
        : ws.commandError ? 'Workspace commands unavailable. Draft kept.' : 'Unsupported command. Draft kept.');
      if (forceMode === 'steer') return reject('Use Send for commands, not Steer.');
      if (args && !command.args) return reject('/' + name + ' takes no arguments.');
      if (command.run) {
        const error = command.run(args);
        if (error) return reject(error);
        clearDraft();
        return;
      }
      // Pi separates extension and skill names from arguments with a literal space.
      val = '/' + name + (args ? ' ' + args : '');
    }

    const includeFiles = imports.size && !shortcut;
    if (includeFiles && (!ws.sessionReady || ws.changingChat)) return notice('Wait for this chat to connect before sending file paths.');
    if (includeFiles && [...imports].some(item => !item.saved)) {
      return notice('Wait for uploads, retry failed files or detach them before sending.');
    }
    if (quoted) {
      val = quote(quoted) + '\n\n' + val;
      setQuote('');
    }
    const useSpec = specMode && !shortcut && forceMode !== 'steer';
    if (useSpec) {
      val = buildSpecPrompt(val);
      setSpecMode(false);
    }
    clearDraft();
    if (includeFiles) {
      const paths = [...imports].map(item => item.saved.pathInContainer);
      val += '\n\nRemote workspace files (paths only):\n' + JSON.stringify(paths);
    }
    dispatchPrompt(val, forceMode);
    if (includeFiles) clearImports();
  }

  function syncAgyModal() {
    maybeSyncAgyMode();
    renderModelSelect();
  }

  sessionSelect.addEventListener('change', () => selectContainer(sessionSelect.value));

  const HIST_EDIT_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';
  const HIST_DL_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>';
  const HIST_DEL_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>';
  let historyRequest = 0;

  function triggerMarkdownDownload(filename, mdText) {
    const file = new File([mdText], filename, { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  async function openHistory() {
    voice?.close();
    const container = currentContainer;
    if (!container) return;
    const reqSeq = ++historyRequest;
    const isCurrent = () => reqSeq === historyRequest && container === currentContainer && historyModal.classList.contains('open');
    historyList.innerHTML = '<div style="padding:12px;color:var(--muted)">Loading sessions…</div>';
    historyModal.classList.add('open');
    try {
      const res = await fetch(`/api/chat-sessions?container=${encodeURIComponent(container)}`, { cache: 'no-store' });
      if (!res.ok) throw new Error('load failed');
      const data = await res.json();
      if (!isCurrent()) return;
      const items = data.sessions || [];
      historyList.innerHTML = '';
      if (!items.length) {
        historyList.innerHTML = '<div style="padding:12px;color:var(--muted)">No saved sessions yet.</div>';
        return;
      }
      for (const item of items) {
        const isActive = Boolean(currentSessionFile && (currentSessionFile === item.pathInContainer || currentSessionFile.endsWith('/' + item.file)));
        const row = document.createElement('div');
        row.className = 'hist-row';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hist-item' + (isActive ? ' active' : '');
        const title = item.name ? `<span style="color:var(--accent);font-weight:600">${esc(item.name)}</span> · ${esc(item.mtime)}` : esc(item.mtime);
        btn.innerHTML = `<div class="hist-meta">${title}</div><div class="hist-prev">${esc(item.preview)}</div>`;

        const doRename = async () => {
          const next = prompt('Rename session:', item.name || item.preview || '');
          if (next === null) return;
          try {
            const r = await fetch('/api/chat-sessions/rename', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ container, file: item.file, name: next }),
            });
            if (!r.ok) {
              const err = await r.json().catch(() => ({}));
              return notice(err.error || 'Could not rename chat.');
            }
            if (isCurrent()) openHistory();
          } catch {
            notice('Could not rename chat.');
          }
        };

        btn.addEventListener('contextmenu', (e) => { e.preventDefault(); doRename(); });
        btn.onclick = () => {
          historyModal.classList.remove('open');
          if (item.pathInContainer) changeChat(item.pathInContainer);
        };

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'btn hist-act';
        editBtn.title = 'Rename session';
        editBtn.setAttribute('aria-label', 'Rename session');
        editBtn.innerHTML = HIST_EDIT_ICON;
        editBtn.onclick = (e) => { e?.stopPropagation?.(); doRename(); };

        const dlBtn = document.createElement('button');
        dlBtn.type = 'button';
        dlBtn.className = 'btn hist-act';
        dlBtn.title = 'Download Markdown';
        dlBtn.setAttribute('aria-label', 'Download Markdown');
        dlBtn.innerHTML = HIST_DL_ICON;
        dlBtn.onclick = async (e) => {
          e?.stopPropagation?.();
          dlBtn.disabled = true;
          try {
            const r = await fetch(`/api/chat-sessions/export?container=${encodeURIComponent(container)}&file=${encodeURIComponent(item.file)}`, { cache: 'no-store' });
            const exp = await r.json().catch(() => ({}));
            if (!r.ok || typeof exp.markdown !== 'string') {
              return notice(exp.error || 'Could not download this chat.');
            }
            triggerMarkdownDownload(exp.filename || `${item.file.replace(/\.jsonl$/, '')}.md`, exp.markdown);
            notice('Download requested');
          } catch {
            notice('Could not download this chat.');
          } finally {
            dlBtn.disabled = false;
          }
        };

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn danger hist-act';
        delBtn.title = 'Delete session';
        delBtn.setAttribute('aria-label', 'Delete session');
        delBtn.innerHTML = HIST_DEL_ICON;
        delBtn.onclick = async (e) => {
          e?.stopPropagation?.();
          const label = item.name || item.preview || item.file;
          const warning = isActive
            ? 'Delete this chat and start a new one?'
            : 'Delete this chat?';
          if (!confirm(`${warning}\n${label}\n\nAny work running in this chat will stop in all tabs.`)) return;
          delBtn.disabled = true;
          try {
            const r = await fetch('/api/chat-sessions/delete', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ container, file: item.file, replaceOpen: true }),
            });
            const body = await r.json().catch(() => ({}));
            if (!r.ok) return notice(body.error || 'Could not delete this chat.');
            notice('Chat deleted.');
            if (!isCurrent()) return;
            if (isActive) historyModal.classList.remove('open');
            else openHistory();
          } catch {
            notice('Could not delete this chat.');
          } finally {
            delBtn.disabled = false;
          }
        };

        row.append(btn, editBtn, dlBtn, delBtn);
        historyList.appendChild(row);
      }
    } catch {
      if (isCurrent()) {
        historyList.innerHTML = '<div style="padding:12px;color:var(--err)">Failed to load sessions.</div>';
      }
    }
  }

  function openModels(search, effort = false) {
    voice?.close();
    if (search !== undefined) {
      modelSearch.value = search;
      selectedProviderFilter = 'all';
    }
    modelModal.classList.add('open');
    maybeSyncAgyMode();
    renderModelModal();
    setTimeout(() => {
      if (effort) (effortPills.querySelector('.active') || effortPills.firstElementChild)?.focus();
      else modelSearch.focus();
    }, 50);
  }
  modelBtn.addEventListener('click', () => openModels());
  closeModelBtn.addEventListener('click', () => modelModal.classList.remove('open'));
  modelModal.addEventListener('click', (e) => { if (e.target === modelModal) modelModal.classList.remove('open'); });
  modelSearch.addEventListener('input', renderModelModal);
  historyBtn.addEventListener('click', openHistory);
  refreshHistoryBtn.addEventListener('click', openHistory);
  closeHistoryBtn.addEventListener('click', () => historyModal.classList.remove('open'));
  historyModal.addEventListener('click', (e) => { if (e.target === historyModal) historyModal.classList.remove('open'); });
  newBtn.addEventListener('click', () => {
    voice?.close();
    changeChat();
  });
  function applyAppearance() {
    const full = localStorage.getItem('hihi_full_width') === '1';
    appEl.classList.toggle('full', full);
    widthLabel.textContent = full ? 'Full' : 'Fixed';

    const mode = localStorage.getItem('hihi_theme_mode') || 'dark';
    document.documentElement.setAttribute('data-mode', mode);
    modeLabel.textContent = mode === 'light' ? 'Light' : 'Dark';
    const tcMeta = document.getElementById('themeColorMeta');
    if (tcMeta) tcMeta.setAttribute('content', mode === 'light' ? '#f2f2f7' : '#0d1117');

    const fs = localStorage.getItem('hihi_font_size') || '15px';
    document.documentElement.style.setProperty('--font-size', fs);
    fontPills.querySelectorAll('.pill').forEach(p => p.classList.toggle('active', p.dataset.fs === fs));

    const accent = localStorage.getItem('hihi_accent') || '#c084fc';
    document.documentElement.style.setProperty('--accent', accent);
    colorSwatches.querySelectorAll('.swatch').forEach(s => s.classList.toggle('active', s.dataset.c === accent));
  }

  let curFilesPath = '';
  let previewFilePath = '';

  function fmtSize(n) {
    if (!n) return '0 B';
    if (n < 1024) return `${n} B`;
    if (n < 1048576) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1048576).toFixed(1)} MB`;
  }

  async function openFiles(relPath = curFilesPath) {
    voice?.close();
    const container = currentContainer;
    if (!container) return;
    curFilesPath = relPath;
    previewFilePath = '';
    filesTitle.textContent = 'Project Files';
    filesModeBtn.style.display = 'none';
    filesDlBtn.style.display = 'none';
    filesUpBtn.style.display = curFilesPath ? 'inline-flex' : 'none';
    filesList.innerHTML = '<div style="padding:12px;color:var(--muted)">Loading…</div>';
    filesModal.classList.add('open');
    try {
      const r = await fetch(`/api/files?container=${encodeURIComponent(container)}&path=${encodeURIComponent(curFilesPath)}`);
      const d = await r.json();
      if (container !== currentContainer) return;
      if (!r.ok) throw new Error(d.error || 'Failed');
      filesCurPath.textContent = d.path ? `${d.root}/${d.path}` : d.root;
      filesList.innerHTML = '';
      if (!d.entries.length) {
        filesList.innerHTML = '<div style="padding:12px;color:var(--muted)">Empty folder.</div>';
        return;
      }
      for (const ent of d.entries) {
        const entryRel = d.path ? `${d.path}/${ent.name}` : ent.name;
        const row = document.createElement('div');
        row.className = 'file-row';
        const mainBtn = document.createElement('button');
        mainBtn.className = 'file-main';
        if (ent.type === 'dir') {
          mainBtn.innerHTML = `<span class="file-name">📁 ${esc(ent.name)}/</span>`;
          mainBtn.onclick = () => openFiles(entryRel);
          row.appendChild(mainBtn);
        } else {
          mainBtn.innerHTML = `<span class="file-name">📄 ${esc(ent.name)}</span><span class="file-size">${fmtSize(ent.size)}</span>`;
          mainBtn.onclick = () => openFilePreview(entryRel, ent.name, ent.size);
          row.appendChild(mainBtn);
          const dl = document.createElement('a');
          dl.className = 'file-dl';
          dl.textContent = '↓';
          dl.title = `Download ${ent.name}`;
          dl.href = `/api/file?container=${encodeURIComponent(currentContainer)}&path=${encodeURIComponent(entryRel)}&download=1`;
          dl.download = ent.name;
          row.appendChild(dl);
          if (d.path === '.hihi/import') {
            const rm = document.createElement('button');
            rm.className = 'upload-x';
            rm.textContent = '×';
            rm.title = `Remove ${ent.name}`;
            rm.setAttribute('aria-label', `Remove ${ent.name}`);
            rm.onclick = async () => {
              if (container !== currentContainer) return;
              rm.disabled = true;
              try {
                const rr = await fetch('/api/import-file/delete', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ container, name: ent.name }),
                });
                if (!rr.ok) throw new Error('Remove failed');
                if (container !== currentContainer) return;
                for (const item of imports) if (item.saved?.name === ent.name) detachImport(item);
                openFiles(curFilesPath);
              } catch {
                rm.disabled = false;
              }
            };
            row.appendChild(rm);
          }
        }
        filesList.appendChild(row);
      }
      if (d.truncated) {
        const note = document.createElement('div');
        note.style.cssText = 'padding:6px 10px;font-size:12px;color:var(--muted);text-align:center';
        note.textContent = 'Showing first 200 items';
        filesList.appendChild(note);
      }
    } catch (e) {
      filesList.innerHTML = `<div style="padding:12px;color:var(--err)">${esc(e.message || 'Failed to load files')}</div>`;
    }
  }

  let previewMode = 'preview';
  let previewCache = null;

  function renderFilePreviewBody() {
    if (!previewCache) return;
    const { ext, rawUrl, name, txt } = previewCache;
    if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) {
      filesList.innerHTML = `<img class="file-img" src="${rawUrl}" alt="${esc(name)}">`;
      return;
    }
    if (previewMode === 'preview') {
      if (ext === 'svg') {
        filesList.innerHTML = `<img class="file-img" src="${rawUrl}" alt="${esc(name)}">`;
        return;
      }
      if (ext === 'md' || ext === 'markdown') {
        filesList.innerHTML = `<div class="msg assistant" style="border:none;background:transparent;padding:8px 10px">${renderMd(txt)}</div>`;
        typeset(filesList);
        return;
      }
      if (ext === 'html' || ext === 'htm') {
        const frame = document.createElement('iframe');
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.style.cssText = 'width:100%;height:54dvh;border:none;background:#fff;border-radius:8px';
        frame.srcdoc = txt;
        filesList.innerHTML = '';
        filesList.appendChild(frame);
        return;
      }
    }
    const codeExts = ['js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'py', 'sh', 'bash', 'css', 'json', 'jsonl', 'yml', 'yaml', 'html', 'htm', 'svg', 'xml', 'sql'];
    if (codeExts.includes(ext)) {
      filesList.innerHTML = `<pre class="file-preview">${highlightCode(esc(txt))}</pre>`;
    } else {
      filesList.innerHTML = `<pre class="file-preview">${esc(txt)}</pre>`;
    }
  }

  filesModeBtn.addEventListener('click', () => {
    previewMode = previewMode === 'preview' ? 'code' : 'preview';
    filesModeBtn.textContent = previewMode === 'preview' ? 'Code' : 'Preview';
    renderFilePreviewBody();
  });

  async function openFilePreview(relPath, name, size) {
    previewFilePath = relPath;
    previewCache = null;
    filesTitle.textContent = name;
    filesUpBtn.style.display = 'inline-flex';
    const rawUrl = `/api/file?container=${encodeURIComponent(currentContainer)}&path=${encodeURIComponent(relPath)}`;
    filesDlBtn.href = `${rawUrl}&download=1`;
    filesDlBtn.download = name;
    filesDlBtn.style.display = 'inline-flex';
    const ext = name.split('.').pop().toLowerCase();
    const hasPreviewToggle = ['md', 'markdown', 'html', 'htm', 'svg'].includes(ext);
    previewMode = hasPreviewToggle ? 'preview' : 'code';
    filesModeBtn.style.display = hasPreviewToggle ? 'inline-flex' : 'none';
    filesModeBtn.textContent = 'Code';

    if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext)) {
      previewCache = { ext, rawUrl, name, txt: '' };
      renderFilePreviewBody();
      return;
    }
    if (size > 256 * 1024) {
      filesModeBtn.style.display = 'none';
      filesList.innerHTML = `<div style="padding:16px;text-align:center;color:var(--muted)">File too large to preview (${fmtSize(size)}). Tap ↓ above.</div>`;
      return;
    }
    filesList.innerHTML = '<div style="padding:12px;color:var(--muted)">Loading preview…</div>';
    try {
      const r = await fetch(rawUrl);
      if (!r.ok || Number(r.headers.get('Content-Length')) > 256 * 1024) throw new Error('preview unavailable');
      const txt = await r.text();
      if (previewFilePath !== relPath) return;
      if (/[\x00-\x08\x0e-\x1f]/.test(txt.slice(0, 512))) {
        filesModeBtn.style.display = 'none';
        filesList.innerHTML = '<div style="padding:16px;text-align:center;color:var(--muted)">Binary file. Tap ↓ above.</div>';
        return;
      }
      previewCache = { ext, rawUrl, name, txt };
      renderFilePreviewBody();
    } catch {
      filesModeBtn.style.display = 'none';
      filesList.innerHTML = '<div style="padding:12px;color:var(--err)">Failed to preview file.</div>';
    }
  }

  workspacePath.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!currentContainer) return;
    menuPop.classList.remove('open');
    openFiles('');
  });
  filesUpBtn.addEventListener('click', () => {
    if (previewFilePath) {
      openFiles(curFilesPath);
      return;
    }
    const parts = curFilesPath.split('/').filter(Boolean);
    parts.pop();
    openFiles(parts.join('/'));
  });
  refreshFilesBtn.addEventListener('click', () => {
    if (previewFilePath) openFilePreview(previewFilePath, filesTitle.textContent, 0);
    else openFiles(curFilesPath);
  });
  closeFilesBtn.addEventListener('click', () => filesModal.classList.remove('open'));
  filesModal.addEventListener('click', (e) => { if (e.target === filesModal) filesModal.classList.remove('open'); });
  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    menuPop.classList.toggle('open');
  });
  document.addEventListener('click', (e) => {
    if (!menuPop.contains(e.target) && e.target !== menuBtn) menuPop.classList.remove('open');
  });
  widthToggleBtn.addEventListener('click', () => {
    const next = localStorage.getItem('hihi_full_width') === '1' ? '0' : '1';
    localStorage.setItem('hihi_full_width', next);
    applyAppearance();
  });
  modeToggleBtn.addEventListener('click', () => {
    const next = (localStorage.getItem('hihi_theme_mode') || 'dark') === 'dark' ? 'light' : 'dark';
    localStorage.setItem('hihi_theme_mode', next);
    applyAppearance();
  });
  fontPills.addEventListener('click', (e) => {
    const btn = e.target.closest('.pill');
    if (!btn) return;
    localStorage.setItem('hihi_font_size', btn.dataset.fs);
    applyAppearance();
  });
  colorSwatches.addEventListener('click', (e) => {
    const btn = e.target.closest('.swatch');
    if (!btn) return;
    localStorage.setItem('hihi_accent', btn.dataset.c);
    applyAppearance();
  });

  refreshBtn.addEventListener('click', () => { menuPop.classList.remove('open'); location.reload(); });
  steerBtn.addEventListener('click', () => sendPrompt('steer'));
  abortBtn.addEventListener('click', () => {
    voice?.abortPi();
    if (ws && ws.readyState === 1) ws.send(JSON.stringify({ id: `abort-${Date.now()}`, type: 'abort' }));
  });
  specBtn?.addEventListener('click', () => {
    setSpecMode(!specMode);
    input.focus({ preventScroll: true });
  });
  sendBtn.addEventListener('click', () => sendPrompt('auto'));
  input.addEventListener('input', () => {
    if (input.innerHTML === '<br>') input.textContent = '';
    renderCommands();
    updateIntentBar();
  });
  input.addEventListener('focus', () => renderCommands());
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (commandKey(e)) { e.preventDefault(); return; }
    if (e.key === 'Enter' && !e.shiftKey && window.innerWidth > 768) {
      e.preventDefault();
      sendPrompt('auto');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && (!ws || ws.readyState !== 1)) {
      loadSessions();
    }
  });

  const b64uToBuf = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const bufToB64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const bufToB64 = b => {
    const bytes = new Uint8Array(b);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  };

  // New Hubs accept the File itself. Only use JSON for a Hub still running the old protocol.
  const uploadLimit = () => importMaxBytes || 24 * 1024 * 1024 - 1024;

  async function uploadFile(file, container, progress, signal) {
    if (!file.size) throw new Error('Empty file.');
    if (file.size > uploadLimit()) throw new Error('Limit: ' + fmtSize(uploadLimit()) + ' per file.');
    const binary = !!importMaxBytes;
    const body = binary ? file : JSON.stringify({
      container, name: file.name, dataBase64: bufToB64(await file.arrayBuffer()),
    });
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/import-file');
      xhr.timeout = 180000;
      xhr.responseType = 'json';
      xhr.setRequestHeader('Content-Type', binary ? 'application/octet-stream' : 'application/json');
      if (binary) {
        xhr.setRequestHeader('X-Hihi-Container', container);
        xhr.setRequestHeader('X-Hihi-Filename', encodeURIComponent(file.name));
      }
      const cancel = () => xhr.abort();
      signal?.addEventListener('abort', cancel, { once: true });
      xhr.onloadend = () => signal?.removeEventListener('abort', cancel);
      xhr.upload.onprogress = ev => {
        if (ev.lengthComputable && ev.total) progress?.(Math.round(100 * ev.loaded / ev.total));
      };
      xhr.onload = () => {
        const result = xhr.response;
        if (xhr.status === 401) return reject(new Error('Pairing expired. Reconnect first.'));
        if (xhr.status === 413) return reject(new Error('File too large. Choose a smaller file.'));
        if (xhr.status !== 200 || !result?.ok) return reject(new Error(result?.error || 'Upload failed (HTTP ' + xhr.status + ').'));
        if (typeof result.name !== 'string' || !result.name || /[\\/\x00-\x1f]/.test(result.name) || result.size !== file.size ||
            result.pathInContainer !== '/home/hihi/.hihi/import/' + result.name) {
          return reject(new Error('Upload not confirmed. Check Project Files.'));
        }
        resolve(result);
      };
      xhr.onerror = () => reject(new Error('Connection lost. Check Project Files before retrying.'));
      xhr.ontimeout = () => reject(new Error('Upload timed out. Check Project Files before retrying.'));
      xhr.onabort = () => reject(new DOMException('Cancelled', 'AbortError'));
      xhr.send(body);
    });
  }

  // Conversion is opt-in. Keep originals byte-for-byte by default, including GIFs and transparency.
  async function jpegCopy(file) {
    const img = new Image();
    img.src = URL.createObjectURL(file);
    try {
      await img.decode();
      const scale = Math.min(1, 2560 / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      if (!blob || blob.type !== 'image/jpeg') throw new Error();
      return new File([blob], file.name.replace(/\.[^.]*$/, '') + '.jpg', { type: blob.type });
    } catch {
      throw new Error('Cannot convert here. Choose a JPEG or PNG from your device.');
    } finally { URL.revokeObjectURL(img.src); }
  }

  function detachImport(item) {
    imports.delete(item);
    item.controller.abort();
    item.card.remove();
    byId('importTray').hidden = !imports.size;
  }

  function clearImports() {
    for (const item of imports) detachImport(item);
  }

  function queueImport(file, saved) {
    const container = currentContainer;
    if (!sessions.some(s => s.name === container)) return notice('Select a workspace first.');
    const card = document.createElement('div');
    card.className = 'upload-card';
    card.innerHTML = '<div class="upload-row"><span class="upload-lbl"></span><button class="upload-x" aria-label="Cancel upload">×</button></div>' +
      '<div class="upload-bar"><div class="upload-fill"></div></div><div class="upload-options"></div>';
    const label = card.querySelector('.upload-lbl');
    const close = card.querySelector('.upload-x');
    const bar = card.querySelector('.upload-bar');
    const fill = card.querySelector('.upload-fill');
    const options = card.querySelector('.upload-options');
    const item = { card, controller: new AbortController(), saved: null };
    imports.add(item);
    byId('importTray').hidden = false;
    byId('importList').appendChild(card);
    close.onclick = () => detachImport(item);

    function option(title, click) {
      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.textContent = title;
      btn.onclick = click;
      options.appendChild(btn);
    }
    function ready(result) {
      item.saved = result;
      label.textContent = 'Ready · .hihi/import/' + result.name;
      label.title = result.pathInContainer;
      close.title = 'Detach without deleting the file';
      close.setAttribute('aria-label', close.title);
      bar.hidden = true;
      file = null;
    }
    function start(convert) {
      options.replaceChildren();
      bar.hidden = false;
      fill.style.width = '0%';
      label.style.color = '';
      label.textContent = 'Queued · ' + file.name;
      // Only one photo is decoded or transmitted at a time, including across picker invocations.
      uploadTail = uploadTail.then(async () => {
        if (!imports.has(item)) return;
        const signal = item.controller.signal;
        try {
          if (convert) label.textContent = 'Preparing JPEG · ' + file.name;
          const source = convert ? await jpegCopy(file) : file;
          if (signal.aborted) return;
          label.textContent = 'Uploading · ' + source.name;
          const result = await uploadFile(source, container, percent => {
            label.textContent = (percent < 100 ? percent + '% · ' : 'Saving · ') + source.name;
            fill.style.width = percent + '%';
          }, signal);
          if (imports.has(item)) ready(result);
        } catch (err) {
          if (!imports.has(item)) return;
          bar.hidden = true;
          label.style.color = 'var(--err)';
          label.textContent = file.name + ': ' + err.message;
          option('Retry', () => start(convert));
          if (convert && file.size <= uploadLimit()) option('Original', () => start(false));
        }
      });
    }
    if (saved) return ready(saved);
    const large = file.size > uploadLimit();
    const incompatible = /^(image\/(heic|heif|avif))$/i.test(file.type) || /\.(heic|heif|avif)$/i.test(file.name);
    const photo = incompatible || /^image\/(jpeg|png|webp)$/i.test(file.type);
    if (large || incompatible || !file.size) {
      bar.hidden = true;
      label.textContent = file.name + (!file.size ? ' · Empty file.' : large
        ? ' · Over ' + fmtSize(uploadLimit()) + '.' : ' · Pi may not read the original format.');
      if (file.size && photo && file.size <= 64 * 1024 * 1024) option('JPEG copy', () => start(true));
      if (file.size && !large) option('Original', () => start(false));
    } else start(false);
  }

  // The picker can stay open while the connection changes. Never redirect those files.
  importBtn.addEventListener('click', () => {
    const container = currentContainer, key = noteKey;
    if (!container) return notice('Select a workspace first.');
    importInput.onchange = () => {
      const files = Array.from(importInput.files || []);
      importInput.value = '';
      if (container !== currentContainer || (key && key !== noteKey)) {
        return notice('The chat changed. Choose the files again.');
      }
      for (const file of files) queueImport(file);
    };
    importInput.click();
  });

  input.addEventListener('paste', e => {
    const images = Array.from(e.clipboardData?.files || []).filter(f => f.type.startsWith('image/'));
    if (!images.length || e.clipboardData.getData('text/plain')) return;
    e.preventDefault();
    for (const file of images) queueImport(file);
  });
  appEl.addEventListener('dragover', e => {
    if (e.dataTransfer.types.includes('Files')) e.preventDefault();
  });
  appEl.addEventListener('drop', e => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    for (const file of e.dataTransfer.files) queueImport(file);
  });

  async function initPasskeyUi() {
    if (!window.isSecureContext || location.protocol !== 'https:' || !navigator.credentials || !navigator.credentials.create) return;
    try {
      const r = await fetch('/api/auth-info');
      if (!r.ok) return;
      const d = await r.json();
      if (!d.passkeyEligible) return;
      passkeyBtn.style.display = 'flex';
      passkeyBadge.textContent = d.passkeyCount > 0 ? `${d.passkeyCount}` : '+';
      if (d.passkeyCount === 0 && !sessionStorage.getItem('hihi_pk_dismissed')) {
        passkeyModal.classList.add('open');
      }
    } catch {}
  }

  function dismissPasskeyModal() {
    sessionStorage.setItem('hihi_pk_dismissed', '1');
    passkeyModal.classList.remove('open');
  }

  async function registerPasskey() {
    try {
      const r = await fetch('/api/passkey/reg-options', { method: 'POST' });
      const opts = await r.json();
      if (!r.ok) throw new Error(opts.error || 'Failed');
      opts.challenge = b64uToBuf(opts.challenge);
      opts.user.id = b64uToBuf(opts.user.id);
      opts.excludeCredentials = (opts.excludeCredentials || []).map(c => ({ ...c, id: b64uToBuf(c.id) }));
      const cred = await navigator.credentials.create({ publicKey: opts });
      const vr = await fetch('/api/passkey/reg-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: cred.id,
          clientDataJSON: bufToB64u(cred.response.clientDataJSON),
          attestationObject: bufToB64u(cred.response.attestationObject),
        }),
      });
      const vd = await vr.json();
      if (!vr.ok) throw new Error(vd.error || 'Registration failed');
      passkeyBadge.textContent = String(vd.passkeyCount || 1);
      sessionStorage.removeItem('hihi_pk_dismissed');
      passkeyModal.classList.remove('open');
      menuPop.classList.remove('open');
      addMessage('system', 'Passkey registered for this domain.');
    } catch (e) {
      passkeyModal.classList.remove('open');
      addMessage('system', `Passkey error: ${e.message || e}`);
    }
  }

  passkeyBtn.addEventListener('click', registerPasskey);
  setupPasskeyBtn.addEventListener('click', registerPasskey);
  closePasskeyModalBtn.addEventListener('click', dismissPasskeyModal);
  laterPasskeyBtn.addEventListener('click', dismissPasskeyModal);
  passkeyModal.addEventListener('click', (e) => { if (e.target === passkeyModal) dismissPasskeyModal(); });

  if (window.visualViewport) {
    let maxVh = Math.max(window.innerHeight, window.visualViewport.height);
    const syncViewport = () => {
      const vh = window.visualViewport.height;
      if (vh > maxVh) maxVh = vh;
      const kbOpen = vh < maxVh - 100 || document.activeElement === input;
      appEl.style.height = `${vh}px`;
      appEl.style.setProperty('--view-height', `${vh}px`);
      appEl.classList.toggle('kb-open', kbOpen);
      if (window.scrollY !== 0) window.scrollTo(0, 0);
    };
    window.visualViewport.addEventListener('resize', syncViewport);
    window.visualViewport.addEventListener('scroll', syncViewport);
    input.addEventListener('focus', () => setTimeout(syncViewport, 50));
    input.addEventListener('blur', () => setTimeout(syncViewport, 50));
    syncViewport();
  }

  // Voice is optional. An unavailable audio module must not break text chat.
  import('/voice.js').then(({ setupVoice }) => {
    voice = setupVoice({
      editor: input,
      submit(message, channel) {
        if (!channel || channel !== ws?.voiceChannel || ws.readyState !== WebSocket.OPEN || isBusy()) return null;
        const id = 'voice-' + crypto.randomUUID();
        // Do not hand dictated input to the composer's shell or slash shortcuts.
        ws.send(JSON.stringify({ id, type: 'prompt', message }));
        chat.querySelector('.empty')?.remove();
        textMessage('user', message);
        return id;
      },
      workspace: () => sessionSelect.selectedOptions[0]?.textContent || currentContainer,
      busy: isBusy,
      extractText,
    });
    voice.connect(ws?.voiceChannel);
  }).catch(() => {
    for (const id of ['voice-btn', 'voice-agent']) document.getElementById(id).title = 'Voice unavailable';
  });

  applyAppearance();
  initPasskeyUi();
  loadSessions();
})();
