// ---
// name: remote-ui.test.mjs
// description: Remote chat, workspace uploads and simulated Pi WebSocket events.
// version: 1.30.0
// updated: 2026.12.30
// ---
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import { createStaleCodeChecker } from '../hub/sandbox.mjs';
import { startHub } from './fixtures/remote-hub.mjs';

const html = readFileSync(new URL('../remote/ui.html', import.meta.url), 'utf8');
assert.ok(html.includes('href="/ui.css"') && html.includes('src="/ui.js"'));
const css = readFileSync(new URL('../remote/ui.css', import.meta.url), 'utf8');
const script = readFileSync(new URL('../remote/ui.js', import.meta.url), 'utf8');

// Run the page's own message handler without a browser, network or Pi credentials.
async function openChat(opts = {}) {
  const rows = [], sent = [], copied = [], uploads = [], fetched = [], downloads = [];
  const timers = new Set();
  function tick() {
    const pending = [...timers];
    timers.clear();
    for (const fn of pending) fn();
  }
  const saved = new Map([['hihi_last_container', 'test']]);
  const chat = {
    ...control(), scrollTop: 0, scrollHeight: 300, clientHeight: 300,
    contains: node => rows.includes(node), querySelector: () => null,
  };
  const chatRows = {
    set innerHTML(_) { rows.length = 0; chat.scrollTop = 0; },
    appendChild: el => rows.push(el), replaceChildren() { this.innerHTML = ''; },
    insertBefore(el, ref) { const i = rows.indexOf(ref); if (i < 0) rows.push(el); else rows.splice(i, 0, el); },
  };
  function control() {
    const events = {}, classes = new Set();
    let html = '';
    return {
      get innerHTML() { return html; },
      set innerHTML(v) { html = String(v); this.children.length = 0; },
      addEventListener(name, fn) { (events[name] ||= []).push(fn); },
      fire(name, target, detail) { for (const fn of events[name]) fn({ target, ...detail }); },
      children: [], appendChild(el) { this.children.push(el); }, append(...nodes) { this.children.push(...nodes); },
      replaceChildren(...nodes) { this.children = nodes; },
      setAttribute(key, val) { this[key] = val; }, removeAttribute(key) { delete this[key]; },
      focus() {}, click() { this.onclick?.(); }, scrollIntoView() {}, remove() {}, querySelector: control,
      querySelectorAll: () => [], style: { setProperty() {} },
      classList: { add: key => classes.add(key), remove: key => classes.delete(key), contains: key => classes.has(key), toggle() {} },
      showModal() { this.open = true; }, close() { this.open = false; this.fire('close'); },
    };
  }
  const elements = new Map([['chat', chat], ['chatRows', chatRows]]);
  function el(id) {
    if (!elements.has(id)) elements.set(id, control());
    return elements.get(id);
  }
  el('jumpLatest').hidden = el('commandMenu').hidden = true;
  const editor = el('input');
  Object.defineProperty(editor, 'innerText', { get() { return this.textContent || ''; }, set(s) { this.textContent = s; } });
  function type(text) { editor.innerText = text; editor.fire('input'); }
  function submit(text) { type(text); el('sendBtn').fire('click'); }
  const window = { ...control(), getSelection: () => null, innerHeight: 760, scrollY: 0, visualViewport: { ...control(), height: 760 } };
  const body = control();
  body.appendChild = node => { body.children.push(node); };
  const document = {
    ...control(), body, documentElement: control(), createElement: tag => {
      const node = control();
      node.tagName = String(tag || '').toUpperCase();
      if (node.tagName === 'A') node.click = () => downloads.push({ href: node.href, download: node.download });
      return node;
    }, getElementById: el,
    createRange: () => ({ selectNodeContents() {}, setEnd() {}, toString: () => '' }),
  };
  function pick(text, action) {
    const root = { nodeType: 1, closest: () => rows[0] };
    rows[0].id = 'pi-123';
    const selection = { rangeCount: 1, isCollapsed: false, toString: () => text,
      removeAllRanges() { this.isCollapsed = true; this.rangeCount = 0; },
      getRangeAt: () => ({ commonAncestorContainer: root, toString: () => text }) };
    window.getSelection = () => selection;
    document.fire('selectionchange');
    el('pickBar').fire('click', { id: action });
  }
  let socket;
  runInNewContext(script, {
    document, window, navigator: { clipboard: { writeText: text => copied.push(text) } },
    location: { protocol: 'http:', host: 'localhost' },
    localStorage: { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key) },
    fetch: async (url, init) => {
      fetched.push(url);
      if (opts.fetch) {
        const custom = await opts.fetch(url, init);
        if (custom) return custom;
      }
      return { ok: true, json: async () => ({ sessions: [{ name: 'test' }], importMaxBytes: 32 * 1024 * 1024 }) };
    },
    prompt: opts.prompt || (() => null),
    confirm: opts.confirm || (() => false),
    URL: { createObjectURL: file => `blob:${file?.name || 'file'}`, revokeObjectURL() {} },
    AbortController, DOMException, File, crypto, NodeFilter: { SHOW_TEXT: 4 },
    XMLHttpRequest: class {
      upload = {}; headers = {};
      open() {}
      setRequestHeader(name, value) { this.headers[name] = value; }
      send(body) { this.body = body; uploads.push(this); }
      abort() { this.aborted = true; this.onabort(); this.onloadend(); }
      finish(data) { this.status = 200; this.response = data; this.onload(); this.onloadend(); }
    },
    WebSocket: class { constructor() { socket = this; this.readyState = 1; } send(raw) { sent.push(JSON.parse(raw)); } close() {} },
    clearTimeout: fn => timers.delete(fn), setTimeout(fn) { timers.add(fn); return fn; },
    requestAnimationFrame(fn) { timers.add(fn); return fn; }, cancelAnimationFrame: fn => timers.delete(fn),
    ResizeObserver: class {
      constructor(fn) { this.notify = fn; }
      observe(node) { node.resize = this.notify; }
    },
  });
  await new Promise(setImmediate);
  return { document, window, rows, el, type, submit, pick, sent, copied, uploads, fetched, downloads, tick, rpc: event => socket.onmessage({ data: JSON.stringify(event) }) };
}

test('paired uploads stream exact bytes and return the final workspace path without overwriting', async t => {
  const { origin, pair, stop, workspace } = await startHub();
  t.after(stop);
  const cookie = await pair();
  const root = join(workspace, '.hihi');
  const dir = join(root, 'import');
  await mkdir(root, { recursive: true });
  const url = origin + '/api/import-file';
  const container = 'hihi-cli-00001';
  const headers = name => ({ cookie, origin, 'content-type': 'application/octet-stream',
    'x-hihi-container': container, 'x-hihi-filename': encodeURIComponent(name) });
  const post = (name, body, extra) => fetch(url, {
    method: 'POST', body, duplex: 'half', headers: { ...headers(name), ...extra },
  });
  const sessions = await fetch(origin + '/api/sessions', { headers: { cookie } });
  assert.equal((await sessions.json()).importMaxBytes, 32 * 1024 * 1024);
  const name = '相片 1.png';
  const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 255]);
  assert.equal((await post(name, bytes, { cookie: '' })).status, 401);
  assert.equal((await post(name, bytes, { 'x-hihi-container': 'hihi-cli-99999' })).status, 404);
  assert.equal((await post('../bad', bytes)).status, 400);
  assert.equal((await post(name, Buffer.alloc(0))).status, 400);
  await symlink(workspace, dir);
  assert.equal((await post(name, bytes)).status, 500);
  await unlink(dir);
  const upload = await post(name, bytes);
  assert.deepEqual(await upload.json(), { ok: true, name, size: bytes.length, pathInContainer: '/home/hihi/.hihi/import/' + name });
  const copy = await post(name, Buffer.from('second'));
  assert.equal((await copy.json()).pathInContainer, '/home/hihi/.hihi/import/相片 1-2.png');
  assert.deepEqual(await readFile(join(dir, name)), bytes);
  assert.equal((await stat(join(dir, name))).mode & 0o777, 0o600);
  const legacy = await post(name, JSON.stringify({ name: 'notes.md', container, dataBase64: 'YWJj' }),
    { 'content-type': 'application/json' });
  assert.equal(legacy.status, 200);
  assert.equal(await readFile(join(dir, 'notes.md'), 'utf8'), 'abc');
  // Chunked bodies have no Content-Length. Check the limit during the stream.
  async function* chunks(count) {
    const chunk = Buffer.alloc(1024 * 1024);
    for (let n = 0; n < count; n++) yield chunk;
  }
  assert.equal((await post('limit.jpg', chunks(32))).status, 200);
  assert.equal((await stat(join(dir, 'limit.jpg'))).size, 32 * 1024 * 1024);
  assert.equal((await post('too-big.jpg', chunks(33))).status, 413);
  const files = ['notes.md', '相片 1-2.png', name, 'limit.jpg'].sort();
  assert.deepEqual((await readdir(dir)).sort(), files);

  // Stop the client only once staging has actually begun. No partial file can be imported.
  async function waitForStaging(present) {
    for (let n = 0; n < 150; n++) {
      if ((await readdir(root)).some(s => s.startsWith('.upload-')) === present) return;
      await delay(20);
    }
    assert.fail(present ? 'staging never began' : 'staging file left behind');
  }
  await waitForStaging(false);
  const interrupted = request(url, { method: 'POST', headers: headers('partial.jpg') });
  interrupted.on('error', () => {}); // Expected socket hang-up on destroy().
  interrupted.write(bytes);
  try {
    await waitForStaging(true);
    assert.deepEqual((await readdir(dir)).sort(), files);
  } finally { interrupted.destroy(); }
  await waitForStaging(false);
  assert.deepEqual((await readdir(dir)).sort(), files);
});

test('only confirmed paths join the next chat prompt, never shell commands or a different session', async () => {
  const { el, rpc, sent, uploads } = await openChat();
  const session = sessionId => rpc({ type: 'response', success: true, command: 'get_state', data: { sessionId } });
  session('one');
  const file = new File(['abc'], '圖.png', { type: 'image/png' });
  const pickFile = () => {
    el('importBtn').fire('click');
    el('importInput').files = [file];
    el('importInput').onchange();
  };
  const send = text => { el('input').innerText = text; el('sendBtn').fire('click'); };
  pickFile();
  await new Promise(setImmediate);
  send('look');
  assert.equal(sent.length, 0);
  assert.equal(uploads[0].body, file);
  assert.equal(uploads[0].headers['X-Hihi-Filename'], encodeURIComponent(file.name));
  const name = '圖-2.png';
  const pathInContainer = '/home/hihi/.hihi/import/' + name;
  uploads[0].finish({ ok: true, size: file.size, name, pathInContainer });
  await new Promise(setImmediate);
  send('!pwd');
  assert.equal(sent[0].command, 'pwd');
  send('look');
  assert.ok(sent[1].message.endsWith(JSON.stringify([pathInContainer])));
  send('again');
  assert.equal(sent[2].message, 'again');
  pickFile();
  await new Promise(setImmediate);
  session('two');
  assert.equal(uploads[1].aborted, true);
  send('new chat');
  assert.equal(sent[3].message, 'new chat');

  pickFile();
  await new Promise(setImmediate);
  uploads[2].finish({ ok: true, name, size: 1, pathInContainer });
  await new Promise(setImmediate);
  send('do not send a truncated upload');
  assert.equal(sent.length, 4);
  session('three');
  el('importBtn').fire('click');
  session('four');
  el('importInput').onchange();
  await new Promise(setImmediate);
  assert.equal(uploads.length, 3);

  pickFile();
  await new Promise(setImmediate);
  uploads[3].finish({ ok: true, size: file.size, name, pathInContainer });
  await new Promise(setImmediate);
  send('/new');
  send('/compact');
  el('sendAsText').click();
  send('too soon');
  assert.equal(sent.at(-1).type, 'new_session');
  rpc({ id: sent.at(-1).id, type: 'response', success: true, command: 'new_session' });
  session('five');
  send('after switch');
  assert.equal(sent.at(-1).message, 'after switch');
});

test('the paired Hub ships a local MathML renderer for multiline display equations', async t => {
  const { origin, pair, stop } = await startHub();
  t.after(stop);
  const url = origin + '/temml.min.js';
  assert.equal((await fetch(url)).status, 401);
  const res = await fetch(url, { headers: { cookie: await pair() } });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /javascript/);
  const library = await res.text();
  assert.equal(library, readFileSync(new URL('../remote/temml.min.js', import.meta.url), 'utf8'));
  const temml = runInNewContext(library + '\ntemml');
  const { document, window, rpc, rows } = await openChat();
  // The page's real delimiter handling and renderer options, using Temml's string
  // output instead of the MathML DOM that Node lacks.
  const rendered = [];
  window.MathMLElement = class {};
  window.temml = { render(tex, target, options) {
    rendered.push(temml.renderToString(tex, options));
  } };
  const create = document.createElement;
  document.createElement = tag => {
    const node = create();
    if (tag === 'div') node.querySelectorAll = selector => selector !== '[data-tex]' ? [] :
      [...node.innerHTML.matchAll(/data-tex="(\w+)">([^<]+)<\/span>/g)].map(([, tex, textContent]) =>
        ({ textContent, dataset: { tex }, removeAttribute() {} }));
    return node;
  };
  const content = String.raw`\[
\text{FIR} =
\frac{\text{Net Asset Cash Income}}
{\text{Household Living Expenses}}
\times 100\%
\]`;
  const message = { role: 'assistant', content };
  rpc({ type: 'message_end', message });
  assert.equal(rendered.length, 1);
  assert.match(rendered[0], /<math display="block"/);
  assert.match(rendered[0], /<mfrac><mtext>Net\sAsset\sCash\sIncome<\/mtext><mtext>Household\sLiving\sExpenses<\/mtext><\/mfrac>/);
  assert.match(rendered[0], /<mo>×<\/mo><mn>100<\/mn><mi>%<\/mi>/);
  rpc({ type: 'response', command: 'get_messages', success: true, data: { messages: [message] } });
  assert.equal(rendered[1], rendered[0]);
  rpc({ type: 'hub_user_msg', text: String.raw`\(x^2\) $a_1$ $$\sqrt{x}$$` });
  assert.match(rendered[2], /<msup>/);
  assert.match(rendered[3], /<msub>/);
  assert.match(rendered[4], /<msqrt>/);
  rpc({ type: 'message_end', message: { role: 'assistant', content: String.raw`\(\badmacro{x}\) \(\includegraphics{https://example.org/x}\)` } });
  assert.equal(rendered.length, 5);
  assert.match(rows.at(-1).innerHTML, /badmacro/);
});

test('math does not intercept prices, code, escaped dollars or URLs and never inserts raw HTML', async () => {
  const { rows, rpc } = await openChat();
  const content = [
    'Pay $5 or $10. Escaped: \\$x\\$. [link](https://example.org/$x$)',
    '`$literal$` and `\\(not math\\)`', '```tex', '\\[a * b\\]', '```',
    '| Value | Ratio |', '| --- | --- |', '| $a * b * c$ | \\(x|y\\) |',
    '\\[\\text{<img src=x>}\\]', '\\[unfinished',
  ].join('\n');
  rpc({ type: 'message_end', message: { role: 'assistant', content } });
  const html = rows[0].innerHTML;
  assert.equal(html.match(/data-tex=/g).length, 3);
  assert.match(html, /<code>\$literal\$<\/code>/);
  assert.match(html, /href="https:\/\/example.org\/\$x\$"/);
  assert.match(html, /a \* b \* c/);
  assert.match(html, /&lt;img src=x&gt;/);
  assert.doesNotMatch(html, /<img|<em>/);
  assert.match(html, /\\\[unfinished/);
});

test('Copy targets only its fenced code block and preserves whitespace', async () => {
  const { rows, rpc, document, copied, el } = await openChat();
  const code = '  x < y && z\n\treturn 42;\n';
  const content = '`inline`\n```js\nfirst\n```\n```\n' + code + '```';
  rpc({ type: 'message_end', message: { role: 'assistant', content } });
  assert.equal(rows[0].innerHTML.match(/aria-label="Copy code"/g).length, 2);
  el('menuPop').contains = () => false;
  document.fire('click', {
    matches: selector => selector === 'button.code-copy',
    closest: selector => selector === 'pre' ? { querySelector: s => s === 'code' && { textContent: code } } : null,
  });
  assert.deepEqual(copied, [code]);
});

test('nested lists stay inside their parent item and flat ordered lists preserve start numbers', async () => {
  const { rows, rpc } = await openChat();
  const content = [
    '1. First',
    '   - Sub A',
    '   - Sub B',
    '2. Second',
    '   - Sub C',
    '',
    '1. Alpha',
    '- Break',
    '2. Beta',
  ].join('\n');
  rpc({ type: 'message_end', message: { role: 'assistant', content } });
  const html = rows[0].innerHTML;
  assert.match(html, /<ol><li>First<ul><li>Sub A<\/li><li>Sub B<\/li><\/ul><\/li><li>Second<ul><li>Sub C<\/li><\/ul><\/li><\/ol>/);
  assert.match(html, /<ol><li>Alpha<\/li><\/ol><ul><li>Break<\/li><\/ul><ol start="2"><li>Beta<\/li><\/ol>/);
});

test('Reply on a completed Pi message quotes the full Markdown without sending or replacing the draft', async () => {
  const { document, rows, el, rpc, sent } = await openChat();
  const content = '**First line**\n\n!example';
  rpc({ type: 'message_end', message: { role: 'assistant', content } });
  assert.match(rows[0].innerHTML, /<button data-reply[^>]*>Reply<\/button>/);
  const button = {
    closest: selector => selector === '.msg' ? rows[0] : button,
    hasAttribute: name => name === 'data-reply',
  };
  el('chat').contains = node => node === button;
  el('menuPop').contains = () => false;
  el('input').innerText = 'Explain this';
  document.fire('click', button);
  assert.equal(el('quoteBar').hidden, false);
  assert.equal(el('quoteText').textContent, content);
  assert.equal(el('input').innerText, 'Explain this');
  assert.equal(sent.length, 0);
  el('sendBtn').fire('click');
  assert.equal(sent[0].message, '> **First line**\n> \n> !example\n\nExplain this');
});

test('reply keeps the draft and sends command-like text only as an explicitly submitted quote', async () => {
  const { rpc, el, pick, sent } = await openChat();
  rpc({ type: 'message_end', message: { role: 'assistant', content: 'Example' } });
  el('input').innerText = '!my draft';
  pick('!example\n/bash example', 'pickReply');
  assert.equal(el('input').innerText, '!my draft');
  assert.equal(sent.length, 0);
  el('sendBtn').fire('click');
  assert.equal(sent[0].type, 'prompt');
  assert.equal(sent[0].message, '> !example\n> /bash example\n\n!my draft');
  assert.equal(el('quoteBar').hidden, true);
});

test('selection action bar overlays footer without resizing chat or showing Latest', () => {
  assert.match(html, /<footer>\s*<div id="pickBar"[^>]*hidden>/);
  assert.match(css, /footer\s*\{\s*position:\s*relative;/);
  assert.match(css, /#pickBar:not\(\[hidden\]\)\s*\{\s*position:\s*absolute;\s*inset:\s*0;/);
});

test('highlights are explicit, deduplicated, scoped to the chat and copied together', async () => {
  const { rpc, el, pick, copied, sent } = await openChat();
  const session = sessionId => rpc({ type: 'response', success: true, command: 'get_state', data: { sessionId } });
  session('one');
  rpc({ type: 'message_end', message: { role: 'assistant', timestamp: 123, content: 'Some text' } });
  pick('Not saved', 'pickCopy');
  assert.equal(copied.pop(), 'Not saved');
  pick('筆記', 'pickMark');
  pick('筆記', 'pickMark');
  pick('Second\nline', 'pickMark');
  pick('Private', 'pickReply');
  session('two');
  assert.equal(el('noteCount').textContent, 0);
  assert.equal(el('quoteBar').hidden, true);
  session('one');
  assert.equal(el('noteCount').textContent, 2);
  el('notesBtn').onclick();
  el('noteCopy').onclick();
  assert.equal(copied.pop(), '# Highlights\n\n**Pi**\n\n> 筆記\n\n---\n\n**Pi**\n\n> Second\n> line\n');
  assert.equal(sent.length, 0);
});

test('scrolling up pauses live output and keyboard resizing until the reader taps Latest', async () => {
  const { el, rpc, rows, tick, window } = await openChat();
  const chat = el('chat'), latest = el('jumpLatest');
  const grow = height => { chat.scrollHeight = height; el('chatRows').resize(); };
  grow(1300);
  assert.equal(chat.scrollTop, 1000);
  rpc({ type: 'agent_start' });
  rpc({ type: 'message_start', message: { role: 'assistant' } });
  const delta = text => rpc({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: text } });
  delta('First');
  tick();
  chat.scrollHeight = 1400;
  chat.fire('scroll'); // Delayed notification of the previous automatic scroll.
  el('chatRows').resize();
  assert.equal(chat.scrollTop, 1100);
  assert.ok(latest.hidden);

  chat.scrollTop = 350;
  chat.fire('scroll');
  assert.equal(latest.hidden, false);
  delta(' and second');
  tick();
  grow(1500);
  assert.match(rows.at(-1).innerHTML, /First and second/);
  assert.equal(chat.scrollTop, 350);
  rpc({ type: 'message_end', message: { role: 'assistant', content: 'Complete' } });
  rpc({ type: 'tool_execution_start', toolCallId: 't', toolName: 'read' });
  grow(1900);
  rpc({ type: 'tool_execution_end', toolCallId: 't', result: { content: 'Done' } });
  rpc({ type: 'bash_execution_update', delta: 'output' });
  rpc({ type: 'extension_ui_request', method: 'confirm', title: 'Continue?' });
  rpc({ type: 'hub_user_msg', text: 'from another device' });
  grow(2200);
  window.visualViewport.height = 480;
  window.visualViewport.fire('resize');
  chat.clientHeight = 180;
  chat.resize();
  assert.equal(chat.scrollTop, 350);
  latest.onclick();
  assert.equal(chat.scrollTop, 2020);
  assert.ok(latest.hidden);
  grow(2400);
  assert.equal(chat.scrollTop, 2220);
});

test('history replay preserves a reading position, and scrolling back or switching chats resumes following', async () => {
  const { el, rpc } = await openChat();
  const chat = el('chat');
  const history = () => rpc({ type: 'response', command: 'get_messages', success: true,
    data: { messages: [{ role: 'assistant', content: 'History' }] } });
  chat.scrollHeight = 1500;
  history();
  assert.equal(chat.scrollTop, 1200);
  chat.scrollTop = 125;
  chat.fire('scroll');
  history();
  assert.equal(chat.scrollTop, 125);
  chat.scrollTop = 1199.5;
  chat.fire('scroll');
  chat.clientHeight = 200;
  chat.resize();
  assert.equal(chat.scrollTop, 1300);
  chat.scrollTop = 0;
  chat.fire('scroll');
  rpc({ type: 'response', command: 'switch_session', success: true, data: {} });
  chat.scrollHeight = 950;
  history();
  assert.equal(chat.scrollTop, 750);
  assert.ok(el('jumpLatest').hidden);
});

test('a saved excerpt jumps to its mark and a highlighted link offers removal without navigating', async () => {
  const { document, rpc, el, pick, rows, sent } = await openChat();
  rpc({ type: 'response', success: true, command: 'get_state', data: { sessionId: 'links' } });
  // Model the one text node inside a link. The page creates the actual mark and its actions.
  const body = el('pi-123');
  body.textContent = 'Read this';
  body.normalize = () => {};
  rows.push(body);
  let mark, jumped, prevented = false;
  document.createTreeWalker = () => {
    let visited = false;
    const node = { data: body.textContent, replaceWith(_, target) { mark = target; } };
    return { currentNode: node, nextNode() { if (visited) return false; visited = true; return true; } };
  };
  pick(body.textContent, 'pickMark');
  const link = { protocol: 'https:', href: 'https://example.org/original' };
  mark.closest = () => link;
  el('chat').scrollHeight = 1000;
  el('chatRows').resize();
  mark.scrollIntoView = opts => { jumped = opts.block; el('chat').scrollTop = 125; };
  el('chat').contains = node => node === body || node === mark;
  el('notesBtn').onclick();
  el('noteItems').children[0].children.at(-1).onclick();
  assert.equal(jumped, 'center');
  el('chat').scrollHeight += 100;
  el('chatRows').resize();
  assert.equal(el('chat').scrollTop, 125);
  assert.equal(el('notesDialog').open, false);
  mark.onclick({ preventDefault() { prevented = true; } });
  assert.ok(prevented);
  assert.equal(el('noteLink').hidden, false);
  assert.equal(el('noteLink').href, link.href);
  assert.equal(el('noteCount').textContent, 1);
  const remove = el('noteItems').children[0].children[0];
  assert.equal(remove.textContent, 'Remove highlight');
  remove.onclick();
  assert.equal(el('noteCount').textContent, 0);
  assert.equal(el('notesDialog').open, false);
  assert.equal(sent.length, 0);
});

test('workspace Markdown is attached only on request, using the returned path even after a name collision', async () => {
  const { el, rpc, pick, sent, uploads } = await openChat();
  rpc({ type: 'response', success: true, command: 'get_state', data: { sessionId: 'notes' } });
  rpc({ type: 'message_end', message: { role: 'assistant', timestamp: 123, content: '筆記' } });
  pick('筆記', 'pickMark');
  el('notesBtn').onclick();
  el('noteName').value = '筆記';
  el('noteActions').fire('click', { id: 'noteWorkspace' });
  const file = uploads[0].body;
  assert.equal(file.name, '筆記.md');
  assert.equal(await file.text(), '# Highlights\n\n**Pi**\n\n> 筆記\n');
  const name = '筆記-2.md', pathInContainer = '/home/hihi/.hihi/import/' + name;
  uploads[0].finish({ ok: true, name, size: file.size, pathInContainer });
  await new Promise(setImmediate);
  assert.equal(el('importList').children.length, 0);
  assert.equal(el('noteAttach').hidden, false);
  el('noteAttach').onclick();
  assert.equal(sent.length, 0);
  el('input').innerText = '/compact';
  el('sendBtn').fire('click');
  const command = sent.shift();
  assert.deepEqual(command, { id: command.id, type: 'compact' });
  rpc({ type: 'compaction_end', reason: 'manual', result: { summary: 'internal' } });
  el('input').innerText = 'Review';
  el('steerBtn').fire('click');
  assert.equal(sent[0].type, 'steer');
  assert.equal(sent[0].message, 'Review\n\nRemote workspace files (paths only):\n' + JSON.stringify([pathInContainer]));
});

test('context uses Pi’s current window, coalesces turn events and discards stale pre-compaction usage', async () => {
  const { rpc, tick, sent, el } = await openChat();
  const meter = el('contextUsage');
  const state = { sessionId: 'one', autoCompactionEnabled: true, model: { id: 'demo', contextWindow: 272000 } };
  const stats = (id, percent, tokens) => rpc({ type: 'response', command: 'get_session_stats', id, success: true,
    data: { sessionId: 'one', tokens: { total: 95000000 }, contextUsage: { tokens, contextWindow: 272000, percent } } });
  rpc({ type: 'response', command: 'get_state', success: true, data: state });
  tick();
  assert.equal(sent[0].type, 'get_session_stats');
  stats(sent[0].id, 94, 255680);
  assert.equal(meter.textContent, 'Context 94.0% / 272k (auto)');
  assert.equal(meter.className, 'high');
  meter.onclick();
  assert.match(el('noteToast').textContent, /255,680 of 272,000/);
  rpc({ type: 'message_update', usage: { totalTokens: 50 }, assistantMessageEvent: { type: 'start' } });
  tick();
  assert.equal(sent.length, 1);

  rpc({ type: 'turn_end' });
  rpc({ type: 'compaction_start', reason: 'threshold' });
  tick();
  assert.equal(sent.length, 2);
  assert.match(el('statusText').textContent, /auto-compacting/);
  assert.match(meter.textContent, /94\.0%/);
  rpc({ type: 'compaction_end', reason: 'threshold', result: { tokensBefore: 255680 } });
  stats(sent[1].id, 94, 255680);
  assert.equal(meter.textContent, 'Context ? / 272k (auto)');
  assert.equal(meter.className, '');
  tick();
  stats(sent[2].id, null, null);
  assert.equal(meter.textContent, 'Context ? / 272k (auto)');
  rpc({ type: 'turn_end' });
  rpc({ type: 'agent_settled' });
  tick();
  stats(sent[3].id, 18.25, 49640);
  assert.equal(meter.textContent, 'Context 18.3% / 272k (auto)');
  assert.equal(sent.length, 4);
  assert.ok(sent.every(item => item.type === 'get_session_stats'));
});

test('context refreshes on chat and model changes and hides when Pi has no estimate', async () => {
  const { rpc, tick, sent, el } = await openChat();
  const meter = el('contextUsage');
  const state = (sessionId, id) => {
    rpc({ type: 'response', command: 'get_state', success: true, data: { sessionId, model: { id } } });
    tick();
    return sent.at(-1).id;
  };
  const stats = (id, sessionId, contextUsage) => rpc({ type: 'response', id, command: 'get_session_stats',
    success: true, data: { sessionId, contextUsage, tokens: { total: 300000 } } });
  const usage = { percent: 75, tokens: 750000, contextWindow: 1000000 };
  const first = state('old', 'large');
  const second = state('new', 'large');
  stats(first, 'old', usage);
  assert.ok(meter.hidden);
  stats(second, 'new', usage);
  assert.equal(meter.textContent, 'Context 75.0% / 1.0M');
  assert.equal(meter.className, 'warn');
  const third = state('new', 'small');
  assert.ok(meter.hidden);
  stats(third, 'new', undefined);
  assert.ok(meter.hidden);
  assert.equal(meter.textContent, '');
});

test('Send lets Pi start or queue once, even when a resumed chat compacts before agent_start', async () => {
  const { el, rpc, pick, sent, rows } = await openChat();
  const send = text => { el('input').innerText = text; el('sendBtn').fire('click'); };
  rpc({ type: 'message_end', message: { role: 'assistant', content: 'Previous answer' } });
  send('continue');
  // The browser still appears idle before Pi announces preflight compaction.
  assert.equal(sent[0].type, 'prompt');
  assert.equal(sent[0].streamingBehavior, 'followUp');
  rpc({ type: 'compaction_start', reason: 'threshold' });
  assert.match(el('statusText').textContent, /auto-compacting/);
  assert.equal(el('abortBtn').style.display, 'inline-flex');
  pick('Previous answer', 'pickReply');
  send('Consider other locations too');
  assert.equal(sent[1].message, '> Previous answer\n\nConsider other locations too');
  assert.equal(sent[1].streamingBehavior, 'followUp');
  rpc({ type: 'queue_update', steering: [], followUp: [sent[1].message] });
  rpc({ type: 'response', id: sent[1].id, command: 'prompt', success: true, data: { disposition: 'queued' } });
  assert.match(el('statusText').textContent, /auto-compacting.*1 queued/);
  rpc({ type: 'compaction_end', reason: 'threshold', result: { summary: 'internal summary' }, willRetry: false });
  assert.equal(el('abortBtn').style.display, 'inline-flex');
  rpc({ type: 'agent_start' });
  assert.match(el('statusText').textContent, /thinking.*1 queued/);
  rpc({ type: 'queue_update', steering: [], followUp: [] });
  rpc({ type: 'agent_end', willRetry: false });
  assert.equal(el('abortBtn').style.display, 'inline-flex');
  rpc({ type: 'agent_settled', aborted: false });
  assert.equal(el('statusText').textContent, '');
  assert.equal(el('abortBtn').style.display, 'none');
  assert.equal(sent.length, 2);
  assert.equal(rows.length, 3);
});

test('Remote stays busy through overflow recovery, reconnects and retries until Pi settles', async () => {
  const { el, rpc, sent } = await openChat();
  rpc({ type: 'agent_start' });
  rpc({ type: 'agent_end', willRetry: true });
  rpc({ type: 'compaction_start', reason: 'overflow' });
  rpc({ type: 'response', command: 'get_state', success: true,
    data: { sessionId: 'resumed', isStreaming: true, isCompacting: true, pendingMessageCount: 1 } });
  assert.match(el('statusText').textContent, /auto-compacting.*1 queued/);
  el('input').innerText = 'change direction';
  el('steerBtn').fire('click');
  assert.equal(sent[0].type, 'steer');
  rpc({ type: 'queue_update', steering: ['change direction'], followUp: ['queued earlier'] });
  rpc({ type: 'compaction_end', reason: 'overflow', willRetry: true });
  assert.match(el('statusText').textContent, /retrying.*2 queued/);
  rpc({ type: 'agent_start' });
  rpc({ type: 'queue_update', steering: [], followUp: [] });
  rpc({ type: 'agent_end', willRetry: true });
  rpc({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3 });
  assert.match(el('statusText').textContent, /retrying/);
  el('input').innerText = 'continue';
  el('sendBtn').fire('click');
  assert.equal(sent[1].streamingBehavior, 'followUp');
  rpc({ type: 'auto_retry_end', success: true });
  rpc({ type: 'agent_settled', aborted: false });
  assert.equal(el('statusText').textContent, '');
  assert.equal(sent.length, 2);
});

test('slash picker filters, handles keyboard and touch, and never runs a completion on selection', async () => {
  const { el, window, type, rpc, sent } = await openChat();
  rpc({ type: 'response', command: 'get_state', success: true, data: { sessionId: 'chat' } });
  const editor = el('input'), menu = el('commandMenu'), list = el('commandOptions');
  const key = (key, extra) => editor.fire('keydown', editor, { key, preventDefault() {}, ...extra });
  window.innerWidth = 1100;
  type('/');
  assert.equal(menu.hidden, false);
  assert.equal(list.children.length, 11);
  type('/co');
  assert.deepEqual(list.children.map(b => b.title.split(' ')[0]), ['/compact', '/copy']);
  key('ArrowUp');
  assert.equal(editor['aria-activedescendant'], list.children[1].id);
  key('ArrowDown');
  assert.equal(list.children[0]['aria-selected'], 'true');
  key('Enter', { isComposing: true });
  key('Enter', { shiftKey: true });
  assert.equal(editor.innerText, '/co');
  key('Enter');
  assert.equal(editor.innerText, '/compact ');
  key('Escape');
  assert.ok(menu.hidden);
  assert.equal(sent.length, 0);
  key('Enter');
  assert.equal(sent[0].type, 'compact');
  rpc({ type: 'compaction_end', reason: 'manual', aborted: true });
  window.innerWidth = 380;
  type('/ba');
  list.children[0].click();
  assert.equal(editor.innerText, '/bash ');
  el('sendBtn').fire('click');
  assert.equal(sent.length, 1);
  type('/bash pwd');
  el('sendBtn').fire('click');
  assert.deepEqual(sent.slice(1), [{ id: sent[1].id, type: 'bash', command: 'pwd' }]);
});

test('Pi commands belong to the current connection, never override builtins and require explicit dispatch', async () => {
  const { el, type, submit, sent, rpc } = await openChat();
  const ready = sessionId => {
    rpc({ type: 'hub_ready' });
    rpc({ type: 'response', command: 'get_state', success: true, data: { sessionId } });
    const request = sent.pop();
    assert.equal(request.type, 'get_commands');
    return request.id;
  };
  const list = (id, commands) => rpc({ type: 'response', command: 'get_commands', success: true, id, data: { commands } });
  const first = ready('one');
  const commands = [
    { name: 'skill:demo', source: 'skill', description: '<img onerror=bad>', sourceInfo: { path: '/private' } },
    { name: 'review', source: 'prompt' }, { name: 'test:2', source: 'extension' },
    { name: 'new', source: 'extension' }, { name: 'bash', source: 'prompt' },
    { name: 'bad name', source: 'extension' }, { name: 'unsupported', source: 'other' }, null,
  ];
  submit('/review');
  list('another-tab', commands);
  submit('/review');
  assert.equal(sent.length, 0);
  list(first, commands);
  type('/');
  assert.equal(el('commandOptions').children.length, 14);
  type('/skill:');
  const option = el('commandOptions').children[0];
  assert.match(option.innerHTML, /&lt;img/);
  assert.doesNotMatch(option.innerHTML, /<img|private/);
  option.click();
  type('/test:2 task');
  el('sendAsText').click();
  submit('/skill:demo\nfirst\nsecond');
  submit('/review patch');
  submit('/test:2 task');
  assert.deepEqual(sent.map(p => p.message), ['> /test:2 task', '/skill:demo first\nsecond', '/review patch', '/test:2 task']);
  assert.ok(sent.every(p => p.type === 'prompt' && p.streamingBehavior === 'followUp'));
  submit('/bash pwd');
  assert.equal(sent.pop().type, 'bash');
  type('/test:2 task');
  el('steerBtn').fire('click');
  assert.match(el('commandHint').textContent, /Use Send/);
  submit('/new not-an-argument');
  assert.equal(sent.length, 4);
  el('sessionSelect').value = 'other';
  el('sessionSelect').fire('change');
  assert.equal(el('input').innerText, '');
  assert.ok(el('commandMenu').hidden);
  const second = ready('two');
  list(first, commands);
  submit('/review');
  list(second, [{ name: 'fresh', source: 'extension' }]);
  submit('/review');
  assert.equal(sent.length, 4);
  submit('/fresh');
  assert.equal(sent.pop().message, '/fresh');
  rpc({ type: 'response', command: 'switch_session', success: true, data: {} });
  const reload = sent.findLast(p => p.type === 'get_commands');
  assert.ok(reload);
  rpc({ type: 'response', id: reload.id, command: 'get_commands', success: false, error: 'not available' });
  rpc({ type: 'response', command: 'get_state', success: true, data: { sessionId: 'three' } });
  const count = sent.length;
  submit('/fresh');
  assert.equal(sent.length, count);
  assert.equal(el('input').innerText, '/fresh');
  assert.match(el('commandHint').textContent, /unavailable/);
});

test('local commands reuse the model and history panels, copy original Markdown and request session data from Pi', async () => {
  const { el, rpc, submit, sent, rows, copied, tick } = await openChat();
  const state = { sessionId: 'active', sessionName: 'Example', model: { id: 'demo' } };
  rpc({ type: 'response', command: 'get_state', success: true, data: state });
  submit('/model demo');
  assert.ok(el('modelModal').classList.contains('open'));
  assert.equal(el('modelSearch').value, 'demo');
  el('closeModelBtn').fire('click');
  submit('/thinking');
  assert.ok(el('modelModal').classList.contains('open'));
  el('closeModelBtn').fire('click');
  submit('/resume');
  assert.ok(el('historyModal').classList.contains('open'));
  el('closeHistoryBtn').fire('click');
  const content = '**Original** $x$';
  rpc({ type: 'message_end', message: { role: 'assistant', content } });
  el('chat').querySelectorAll = selector => selector === '.reply-tools' ? [{ closest: () => rows[0] }] : [];
  submit('/copy');
  assert.deepEqual(copied, [content]);
  submit('/thinking invalid');
  submit('/name');
  assert.equal(sent.length, 0);
  submit('/thinking high');
  assert.deepEqual(sent[0], { id: sent[0].id, type: 'set_thinking_level', level: 'high' });
  submit('/name My chat');
  assert.deepEqual(sent[1], { id: sent[1].id, type: 'set_session_name', name: 'My chat' });
  rpc({ type: 'response', command: 'set_session_name', success: true, id: sent[1].id });
  assert.equal(sent[2].type, 'get_state');
  rpc({ type: 'response', command: 'get_state', success: true, data: { ...state, sessionName: 'My chat' } });
  submit('/session');
  tick();
  assert.ok(el('sessionDialog').open);
  assert.equal(sent[3].type, 'get_session_stats');
  rpc({ type: 'response', command: 'get_session_stats', success: true, id: sent[3].id,
    data: { sessionId: 'active', totalMessages: 18, toolCalls: 5, tokens: { total: 12500 }, cost: 0.045 } });
  assert.match(el('sessionStats').textContent, /My chat[\s\S]+Messages: 18[\s\S]+12,500[\s\S]+0\.045/);
  assert.equal(rows.length, 1);
  rpc({ type: 'response', command: 'new_session', success: true });
  assert.equal(el('sessionDialog').open, false);
});

test('/compact sends one manual RPC, protects the next draft and reports completion without the summary', async () => {
  const { el, rpc, rows, sent, tick } = await openChat();
  rpc({ type: 'response', command: 'get_state', success: true, data: { sessionId: 'chat' } });
  const send = text => { el('input').innerText = text; el('sendBtn').fire('click'); };
  send('  /compact  ');
  assert.ok(sent[0].id);
  assert.deepEqual(sent, [{ id: sent[0].id, type: 'compact' }]);
  assert.equal(rows.length, 0);
  assert.equal(el('input').textContent, '');
  assert.match(el('statusText').textContent, /^compacting/);
  send('/compact');
  send('next draft');
  assert.equal(sent.length, 1);
  rpc({ type: 'compaction_start', reason: 'manual' });
  const result = { summary: 'internal summary' };
  rpc({ type: 'compaction_end', reason: 'manual', result });
  rpc({ type: 'response', id: sent[0].id, command: 'compact', success: true, data: result });
  assert.equal(el('statusText').textContent, '');
  assert.equal(rows.length, 1);
  assert.match(rows[0].innerHTML, /Context compacted/);
  assert.doesNotMatch(rows[0].innerHTML, /internal summary/);
  tick();
  assert.equal(sent[1].type, 'get_session_stats');
  el('sendBtn').fire('click');
  assert.equal(sent[2].message, 'next draft');
  send('/compact'); // Pi has not acknowledged the new prompt yet.
  assert.equal(sent.length, 3);
  rpc({ type: 'response', id: sent[2].id, command: 'prompt', success: true, data: { disposition: 'handled' } });
  el('sendBtn').fire('click');
  assert.equal(sent[3].type, 'compact');
});

test('/compact keeps instructions while Pi is busy, then reports a failure only once', async () => {
  const { el, rpc, rows, sent } = await openChat();
  const draft = '/compact  Keep the decisions\n保留檔案路徑  ';
  el('input').innerText = draft;
  el('sendBtn').fire('click'); // No session state yet.
  rpc({ type: 'response', command: 'get_state', success: true, data: { sessionId: 'chat', isStreaming: true } });
  el('steerBtn').fire('click');
  el('sendBtn').fire('click');
  assert.equal(sent.length, 0);
  assert.equal(el('input').innerText, draft);
  rpc({ type: 'agent_settled' });
  el('sendBtn').fire('click');
  assert.deepEqual(sent, [{ id: sent[0].id, type: 'compact', customInstructions: 'Keep the decisions\n保留檔案路徑' }]);
  rpc({ type: 'compaction_start', reason: 'manual' });
  const error = 'Nothing to compact (session too small)';
  rpc({ type: 'compaction_end', reason: 'manual', errorMessage: 'Compaction failed: ' + error });
  rpc({ type: 'response', command: 'compact', id: sent[0].id, success: false, error });
  assert.equal(rows.length, 1);
  assert.ok(rows[0].innerHTML.includes(error));
  el('input').innerText = '/compact';
  el('sendBtn').fire('click');
  rpc({ type: 'response', command: 'compact', id: 'another-tab', success: false, error: 'other' });
  assert.match(el('statusText').textContent, /^compacting/);
  rpc({ type: 'response', command: 'compact', id: sent[1].id, success: false, error: 'Rejected <request>' });
  assert.equal(el('statusText').textContent, '');
  assert.equal(rows.length, 2);
  assert.match(rows[1].innerHTML, /Rejected &lt;request&gt;/);
});

test('quoted commands stay ordinary text and unsupported shortcuts need explicit Send as text', async () => {
  const { el, rpc, pick, sent, submit } = await openChat();
  rpc({ type: 'response', command: 'get_state', success: true, data: { sessionId: 'chat' } });
  rpc({ type: 'message_end', message: { role: 'assistant', content: 'Example' } });
  pick('Example', 'pickReply');
  el('input').innerText = '/compact';
  el('sendBtn').fire('click');
  submit('/compaction\n/bash pwd');
  assert.equal(sent.length, 1);
  assert.match(el('commandHint').textContent, /Unsupported/);
  assert.equal(el('input').innerText, '/compaction\n/bash pwd');
  el('sendAsText').click();
  assert.deepEqual(sent.map(p => [p.type, p.message]), [['prompt', '> Example\n\n/compact'], ['prompt', '> /compaction\n> /bash pwd']]);
  assert.ok(el('commandMenu').hidden);
});

test('standalone compaction preserves the draft and reports cancellation or escaped failure details', async () => {
  const { el, rpc, sent, rows } = await openChat();
  rpc({ type: 'response', command: 'get_state', success: true,
    data: { sessionId: 'manual', isStreaming: false, isCompacting: true } });
  assert.match(el('statusText').textContent, /compacting/);
  assert.equal(el('steerBtn').style.display, 'none');
  el('input').innerText = 'keep this draft';
  el('sendBtn').fire('click');
  assert.equal(sent.length, 0);
  assert.equal(el('input').innerText, 'keep this draft');
  el('abortBtn').fire('click');
  assert.equal(sent[0].type, 'abort');
  rpc({ type: 'compaction_end', reason: 'manual', aborted: true });
  assert.equal(el('statusText').textContent, '');
  assert.match(rows[0].innerHTML, /cancelled/);
  rpc({ type: 'compaction_start', reason: 'manual' });
  rpc({ type: 'compaction_end', reason: 'manual', aborted: false, errorMessage: 'Compaction failed: <detail>' });
  assert.match(rows[1].innerHTML, /Compaction failed: &lt;detail&gt;/);
  assert.equal(sent.length, 1);
  el('sendBtn').fire('click');
  assert.equal(sent[1].message, 'keep this draft');
});

test('native agy selection uses Pi RPC and keeps its mode and clear controls', async () => {
  const { el, rpc, sent, fetched } = await openChat();
  const respond = (command, data, id) => rpc({ type: 'response', command, success: true, data, id });
  const agy = { provider: 'agy', id: 'cli-model' };
  const other = { provider: 'example', id: 'normal-model' };
  respond('get_available_models', { models: [agy, other] });
  rpc({ type: 'hub_ready' });
  const request = sent.find(m => m.type === 'get_commands');
  assert.ok(request);
  respond('get_commands', { commands: [{ name: 'agy', source: 'extension' }] }, request.id);
  assert.equal(sent.filter(m => m.message === '/agy sync').length, 1);
  rpc({ type: 'extension_ui_request', method: 'setStatus', statusKey: 'agy', statusText: 'agy:MODE (execute)' });
  assert.equal(el('statusText').textContent || '', '');
  el('modelBtn').fire('click');
  const agyPill = el('providerPills').children.find(p => p.textContent === 'agy');
  assert.ok(agyPill);
  agyPill.click();
  assert.match(el('effortPills').children.find(p => p.textContent === 'execute')?.className || '', /\bactive\b/);
  el('modelSearch').value = 'no-such-model';
  el('modelSearch').fire('input');
  assert.match(el('modelList').innerHTML, /No matching models\./);
  assert.doesNotMatch(el('modelList').innerHTML, /Loading agy models/);
  el('modelSearch').value = '';
  el('modelSearch').fire('input');
  const agyRows = el('modelList').children.filter(row => row.innerHTML.includes('cli-model'));
  assert.equal(agyRows.length, 1);
  assert.ok(!fetched.some(url => url.startsWith('/api/agy-models')));
  agyRows[0].click();
  assert.deepEqual(sent.at(-1), { id: sent.at(-1).id, type: 'set_model', provider: 'agy', modelId: 'cli-model' });
  respond('set_model', agy);
  rpc({ type: 'extension_ui_request', method: 'setStatus', statusKey: 'agy', statusText: 'agy:ON (execute · cli-model)' });
  assert.equal(el('agyClearBtn').hidden, false);
  assert.match(el('modelBtn').textContent, /cli-model · execute/);
  el('agyClearBtn').fire('click');
  assert.equal(sent.at(-1).message, '/agy clear');
  respond('set_model', other);
  assert.equal(el('agyClearBtn').hidden, true);
});

test('native agy steps render before the streamed reply and in history', async () => {
  const { rows, rpc, tick } = await openChat();
  const message = { role: 'assistant', provider: 'agy', stopReason: 'stop', content: [
    { type: 'thinking', thinking: 'steps: #2 Read', thinkingSignature: 'agy-steps-v1:' + JSON.stringify({
      status: 'SUCCESS', steps: [{ index: 2, type: 'tool', tool_name: '<Read>', tool_summary: '/home/hihi/<app>.ts' }],
    }) },
    { type: 'text', text: 'Agy reply' },
  ] };
  rpc({ type: 'message_start', message });
  rpc({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Agy reply' } });
  tick();
  rpc({ type: 'message_end', message });
  const live = rows.map(row => row.innerHTML);
  assert.equal(live.length, 2);
  assert.match(live[0], /agy-steps.*&lt;Read&gt;.*\/home\/hihi\/&lt;app&gt;\.ts/);
  assert.match(live[1], /Agy reply/);
  rpc({ type: 'response', command: 'get_messages', success: true, data: { messages: [message] } });
  assert.deepEqual(rows.map(row => row.innerHTML), live);
});

test('an empty 429 reply is visible once, live and after loading history', async () => {
  const { rows, rpc } = await openChat();
  const message = { role: 'assistant', content: [], stopReason: 'error',
    errorMessage: '429 Monthly allowance reached.\n<details> & **instructions**' };
  rpc({ type: 'message_end', message });
  rpc({ type: 'turn_end', message });
  rpc({ type: 'agent_end', messages: [message] });
  rpc({ type: 'agent_settled' });
  assert.equal(rows.length, 1);
  const rendered = rows[0].innerHTML;
  assert.match(rendered, /429 Monthly allowance reached\.\n&lt;details&gt; &amp; \*\*instructions\*\*/);
  rpc({ type: 'response', command: 'get_messages', success: true, data: { messages: [message] } });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].innerHTML, rendered);
});

test('a failure keeps pending text and reports missing details without flagging normal stops or aborts', async () => {
  const { rows, rpc } = await openChat();
  const end = (stopReason, content, errorMessage) => rpc({ type: 'message_end',
    message: { role: 'assistant', stopReason, content, errorMessage } });
  rpc({ type: 'message_start', message: { role: 'assistant' } });
  rpc({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'Partial reply' } });
  end('error', []);
  end('aborted', [], 'Request was aborted');
  end('stop', [{ type: 'text', text: 'Done' }]);
  assert.equal(rows.length, 3);
  assert.match(rows[0].innerHTML, /Partial reply/);
  assert.match(rows[1].innerHTML, /Error:/);
  assert.match(rows[2].innerHTML, /Done/);
});

test('chat session export streams Markdown and delete protects open chats and rejects symlinks', async t => {
  const { origin, pair, stop, workspace } = await startHub();
  t.after(stop);
  const cookie = await pair();
  const chatDir = join(workspace, '.chat', 'pi');
  await mkdir(chatDir, { recursive: true });
  const jsonlA = [
    JSON.stringify({ type: 'session', id: 's1', timestamp: '2026-12-29T00:00:00Z' }),
    JSON.stringify({ type: 'message', id: 'm1', parentId: 's1', message: { role: 'user', content: 'Hello Pi' } }),
    JSON.stringify({ type: 'message', id: 'm2', parentId: 'm1', message: { role: 'assistant', content: [{ type: 'text', text: 'Hi from **agy**' }] } }),
    JSON.stringify({ type: 'session_info', id: 'n1', parentId: 'm2', name: 'My Chat' }),
  ].join('\n') + '\n';
  await writeFile(join(chatDir, 'chat-a.jsonl'), jsonlA);
  await writeFile(join(chatDir, 'chat-b.jsonl'), jsonlA);
  await symlink(join(chatDir, 'chat-a.jsonl'), join(chatDir, 'evil.jsonl'));

  const container = 'hihi-cli-00001';
  const expRes = await fetch(`${origin}/api/chat-sessions/export?container=${container}&file=chat-a.jsonl`, { headers: { cookie } });
  assert.equal(expRes.status, 200);
  const exp = await expRes.json();
  assert.equal(exp.filename, 'My-Chat.md');
  assert.match(exp.markdown, /^# My Chat \(\d{4}\.\d{2}\.\d{2}\)\n\n## User\n\nHello Pi\n\n---\n\n## Assistant\n\nHi from \*\*agy\*\*\n$/);

  assert.equal((await fetch(`${origin}/api/chat-sessions/export?container=${container}&file=../bad.jsonl`, { headers: { cookie } })).status, 400);
  assert.equal((await fetch(`${origin}/api/chat-sessions/export?container=${container}&file=evil.jsonl`, { headers: { cookie } })).status, 400);
  assert.equal((await fetch(`${origin}/api/chat-sessions/export?container=${container}&file=missing.jsonl`, { headers: { cookie } })).status, 404);

  const ws = new WebSocket(`${origin.replace('http:', 'ws:')}/ws?container=${container}&tab=hist-guard-tab`, { headers: { cookie, origin } });
  t.after(() => ws.close());
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  const events = [];
  ws.addEventListener('message', e => events.push(JSON.parse(e.data)));
  ws.send(JSON.stringify({ id: 'sw-1', type: 'switch_session', sessionPath: '/home/hihi/.chat/pi/chat-a.jsonl' }));
  ws.send(JSON.stringify({ id: 'run', type: 'prompt', message: 'hold until switch' }));
  for (let i = 0; i < 100 && !events.some(e => e.type === 'agent_start'); i++) await delay(20);
  assert.ok(events.some(e => e.type === 'agent_start'));

  const postDelete = (file, replaceOpen = false) => fetch(`${origin}/api/chat-sessions/delete`, {
    method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ container, file, replaceOpen }),
  });

  const conflict = await postDelete('chat-a.jsonl');
  assert.equal(conflict.status, 409);
  assert.equal((await postDelete('evil.jsonl')).status, 400);
  assert.equal((await postDelete('../chat-b.jsonl')).status, 400);
  assert.equal((await postDelete('chat-b.jsonl')).status, 200);
  const remaining = await readdir(chatDir);
  assert.ok(remaining.includes('chat-a.jsonl'));
  assert.ok(!remaining.includes('chat-b.jsonl'));

  const cancel = join(workspace, '..', 'cancel-switch');
  await writeFile(cancel, '');
  assert.equal((await postDelete('chat-a.jsonl', true)).status, 409);
  assert.equal(await readFile(join(chatDir, 'chat-a.jsonl'), 'utf8'), jsonlA);
  await unlink(cancel);
  assert.equal((await postDelete('chat-a.jsonl', true)).status, 200);
  assert.ok(!(await readdir(chatDir)).includes('chat-a.jsonl'));
  for (let i = 0; i < 100 && !events.some(e => e.data?.cancelled === false); i++) await delay(20);
  assert.ok(events.some(e => e.type === 'agent_settled' && e.aborted));
  assert.ok(events.some(e => e.command === 'new_session' && e.data?.cancelled === false));

  // /api/import-file/delete rejects symlinks and removes regular files cleanly
  const importDir = join(workspace, '.hihi', 'import');
  await mkdir(importDir, { recursive: true });
  await writeFile(join(importDir, 'note.txt'), 'ok');
  await symlink(join(importDir, 'note.txt'), join(importDir, 'link.txt'));
  const delImport = name => fetch(`${origin}/api/import-file/delete`, {
    method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify({ container, name }),
  });
  assert.equal((await delImport('link.txt')).status, 400);
  assert.equal((await delImport('note.txt')).status, 200);
  assert.equal((await delImport('note.txt')).status, 200);
  assert.ok(!(await readdir(importDir)).includes('note.txt'));
});

test('history confirms deletion and closes only for the active chat', async () => {
  const apiCalls = [];
  let confirmCalls = 0;
  let sessionsList = [
    { file: 'open.jsonl', pathInContainer: '/home/hihi/.chat/pi/open.jsonl', mtime: '2026.12.29 09:00', name: 'Active Chat', preview: 'First' },
    { file: 'old.jsonl', pathInContainer: '/home/hihi/.chat/pi/old.jsonl', mtime: '2026.12.28 18:00', name: '', preview: 'Older chat' },
  ];
  const { el, rpc, downloads } = await openChat({
    prompt: () => 'Renamed Chat',
    confirm: () => { confirmCalls++; return true; },
    fetch: async (url, init) => {
      if (url.startsWith('/api/chat-sessions?')) {
        return { ok: true, json: async () => ({ sessions: sessionsList }) };
      }
      if (url === '/api/chat-sessions/rename') {
        apiCalls.push({ url, body: JSON.parse(init.body) });
        return { ok: true, json: async () => ({ ok: true }) };
      }
      if (url.startsWith('/api/chat-sessions/export?')) {
        apiCalls.push({ url });
        return { ok: true, json: async () => ({ filename: 'Active-Chat.md', markdown: '# Active Chat\n' }) };
      }
      if (url === '/api/chat-sessions/delete') {
        const body = JSON.parse(init.body);
        apiCalls.push({ url, body });
        sessionsList = sessionsList.filter(s => s.file !== body.file);
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return null;
    },
  });
  rpc({ type: 'response', command: 'get_state', success: true, data: { sessionId: 's1', sessionFile: '/home/hihi/.chat/pi/open.jsonl' } });
  el('historyBtn').fire('click');
  await delay(10);

  const histRows = el('historyList').children;
  assert.equal(histRows.length, 2);
  assert.equal(histRows[0].className, 'hist-row');
  assert.equal(histRows[0].children.length, 4);
  const [openBtn, editBtn, dlBtn, openDelBtn] = histRows[0].children;
  assert.match(openBtn.className, /\bactive\b/);
  assert.equal(editBtn.title, 'Rename session');
  assert.equal(dlBtn.title, 'Download Markdown');
  assert.equal(openDelBtn.title, 'Delete session');

  await editBtn.click();
  await delay(10);
  assert.deepEqual(apiCalls[0], { url: '/api/chat-sessions/rename', body: { container: 'test', file: 'open.jsonl', name: 'Renamed Chat' } });

  await dlBtn.click();
  await delay(10);
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].download, 'Active-Chat.md');

  // Deleting an inactive chat prompts and sends POST /api/chat-sessions/delete.
  const inactiveDelBtn = el('historyList').children[1].children[3];
  await inactiveDelBtn.click();
  await delay(10);
  assert.equal(confirmCalls, 1);
  assert.deepEqual(apiCalls.at(-1), { url: '/api/chat-sessions/delete', body: { container: 'test', file: 'old.jsonl', replaceOpen: true } });
  assert.equal(el('historyList').children.length, 1);
  assert.ok(el('historyModal').classList.contains('open'));
  rpc({ type: 'agent_start' });
  await el('historyList').children[0].children[3].onclick();
  assert.equal(confirmCalls, 2);
  assert.deepEqual(apiCalls.at(-1).body, { container: 'test', file: 'open.jsonl', replaceOpen: true });
  assert.ok(!el('historyModal').classList.contains('open'));
});

test('/reload appears in the slash picker, guards busy runs, and restarts Pi via hub_reload', async t => {
  const { el, rpc, type, submit, sent, rows } = await openChat();
  rpc({ type: 'response', command: 'get_state', success: true, data: { sessionId: 'chat', isStreaming: true } });
  type('/rel');
  assert.deepEqual(el('commandOptions').children.map(b => b.title.split(' ')[0]), ['/reload']);
  submit('/reload');
  assert.equal(sent.length, 0);
  rpc({ type: 'agent_settled' });
  submit('/reload');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'hub_reload');
  rpc({ type: 'response', id: sent[0].id, command: 'reload', success: true });
  assert.equal(sent.at(-1).type, 'get_commands');
  assert.match(rows.at(-1).innerHTML, /Reloaded Pi/);

  // Real Hub integration: hub_reload respawns Pi without dropping the WebSocket and reopens saved chat
  const { origin, pair, stop, workspace } = await startHub();
  t.after(stop);
  const cookie = await pair();
  const chatDir = join(workspace, '.chat', 'pi');
  await mkdir(chatDir, { recursive: true });
  await writeFile(join(chatDir, 'keep.jsonl'), JSON.stringify({ type: 'session', id: 's1' }) + '\n');
  const container = 'hihi-cli-00001';
  const ws = new WebSocket(`${origin.replace('http:', 'ws:')}/ws?container=${container}&tab=reload-tab`, { headers: { cookie, origin } });
  t.after(() => ws.close());
  const events = [];
  ws.addEventListener('message', e => events.push(JSON.parse(e.data)));
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  ws.send(JSON.stringify({ id: 'sw-1', type: 'switch_session', sessionPath: '/home/hihi/.chat/pi/keep.jsonl' }));
  await delay(60);
  const beforeCount = events.length;
  ws.send(JSON.stringify({ id: 'rel-1', type: 'hub_reload' }));
  await delay(120);
  const after = events.slice(beforeCount);
  assert.ok(after.some(e => e.type === 'response' && e.command === 'reload' && e.id === 'rel-1' && e.success));
  assert.ok(!after.some(e => e.type === 'hub_exit'));
  assert.equal(ws.readyState, WebSocket.OPEN);
});

test('stale .mjs checker detects newer backend files, ignores non-.mjs/symlinks, and Hub + UI surface restart status', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'hihi-stale-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const remoteDir = join(dir, 'remote');
  const hubDir = join(dir, 'hub');
  await mkdir(remoteDir, { recursive: true });
  await mkdir(hubDir, { recursive: true });
  const mjsFile = join(remoteDir, 'hub.mjs');
  const htmlFile = join(remoteDir, 'ui.html');
  const linkFile = join(remoteDir, 'link.mjs');
  const helperFile = join(hubDir, 'sandbox.mjs');
  await writeFile(mjsFile, '// hub\n');
  await writeFile(htmlFile, '<html></html>\n');
  await writeFile(helperFile, '// sandbox\n');
  await symlink(mjsFile, linkFile);

  const past = new Date(Date.now() - 10_000);
  await utimes(mjsFile, past, past);
  await utimes(htmlFile, past, past);
  await utimes(helperFile, past, past);

  const bootedAtMs = Date.now() - 5_000;
  const check = createStaleCodeChecker({
    dirs: [
      { dir: remoteDir, prefix: 'remote' },
      { dir: hubDir, prefix: 'hub' },
    ],
    bootedAtMs,
    ttlMs: 5000,
  });

  const clean = check();
  assert.equal(clean.restartRequired, false);
  assert.deepEqual(clean.staleFiles, []);
  assert.equal(clean.bootedAt, new Date(bootedAtMs).toISOString());

  // Updating html alone does not trigger restartRequired; updating .mjs flips after TTL/force
  const future = new Date(Date.now() + 5_000);
  await utimes(htmlFile, future, future);
  assert.equal(check(true).restartRequired, false);

  await utimes(mjsFile, future, future);
  // Cached value still returns false within TTL
  assert.equal(check().restartRequired, false);
  const dirty = check(true);
  assert.equal(dirty.restartRequired, true);
  assert.deepEqual(dirty.staleFiles, ['remote/hub.mjs']);
  assert.ok(dirty.staleFiles.every(f => !f.startsWith('/') && !f.includes(dir)));

  // Real Hub endpoints expose clean restart status
  const { origin, pair, stop } = await startHub();
  t.after(stop);
  const health = await (await fetch(origin + '/_local/health')).json();
  assert.equal(health.ok, true);
  assert.equal(health.restartRequired, false);
  assert.deepEqual(health.staleFiles, []);
  assert.match(health.bootedAt, /^\d{4}-\d{2}-\d{2}T/);

  const cookie = await pair();
  const sess = await (await fetch(origin + '/api/sessions', { headers: { cookie } })).json();
  assert.equal(sess.restartRequired, false);
  assert.deepEqual(sess.staleFiles, []);

  // UI hides notice when restartRequired is false and renders filenames when true
  const cleanUi = await openChat({
    fetch: async url => url === '/api/sessions'
      ? { ok: true, json: async () => ({ sessions: [{ name: 'test' }], importMaxBytes: 1024, restartRequired: false, staleFiles: [] }) }
      : null,
  });
  assert.equal(cleanUi.el('restartNotice').hidden, true);
  assert.equal(cleanUi.el('restartNotice').textContent, '');

  const staleUi = await openChat({
    fetch: async url => url === '/api/sessions'
      ? { ok: true, json: async () => ({ sessions: [{ name: 'test' }], importMaxBytes: 1024, restartRequired: true, staleFiles: ['remote/hub.mjs', 'hub/app.mjs'] }) }
      : null,
  });
  assert.equal(staleUi.el('restartNotice').hidden, false);
  assert.match(staleUi.el('restartNotice').textContent, /Hub restart pending/);
  assert.match(staleUi.el('restartNotice').textContent, /remote\/hub\.mjs/);
  assert.match(staleUi.el('restartNotice').textContent, /hihi stop && hihi start/);
});

test('/spec command, Spec toggle, 1-tap Go on capsules, and URL/long-text intent chips work cleanly', async () => {
  const { document, el, rpc, type, submit, sent, rows } = await openChat();
  rpc({ type: 'response', command: 'get_state', success: true, data: { sessionId: 'spec-chat' } });

  // Empty /spec rejects with hint
  submit('/spec');
  assert.equal(sent.length, 0);
  assert.match(el('commandHint').textContent, /Enter a task after \/spec/);

  // /spec <task> sends 4-line capsule request
  submit('/spec build a small timer');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].type, 'prompt');
  assert.match(sent[0].message, /Goal:[\s\S]+Constraints:[\s\S]+Verify:[\s\S]+Ship:[\s\S]+Request: build a small timer/);

  // Spec toggle wraps the next prompt once and resets to false automatically
  el('specBtn').fire('click');
  assert.equal(el('specBtn')['aria-pressed'], 'true');
  assert.ok(el('specBtn').classList.contains('spec-active'));
  submit('refactor hub health');
  assert.equal(sent.length, 2);
  assert.match(sent[1].message, /Goal:[\s\S]+Request: refactor hub health/);
  assert.equal(el('specBtn')['aria-pressed'], 'false');
  assert.equal(el('specBtn').classList.contains('spec-active'), false);

  // Normal reply has no Go button; 4-line spec capsule reply renders Go button and clicking sends "go"
  rpc({ type: 'message_end', message: { role: 'assistant', content: 'Plain status update.' } });
  const plainRow = rows.at(-1);
  assert.doesNotMatch(plainRow.innerHTML, /data-go/);

  const capsuleReply = '- **Goal**: Add /spec\n- **Constraints**: Minimal\n- **Verify**: Run tests\n- **Ship**: Wait for confirm';
  rpc({ type: 'message_end', message: { role: 'assistant', content: capsuleReply } });
  const capRow = rows.at(-1);
  assert.match(capRow.innerHTML, /data-go/);

  const goBtn = {
    hasAttribute: a => a === 'data-go',
    closest: sel => sel === '.reply-tools button' ? goBtn : (sel === '.msg' ? capRow : null),
  };
  el('chat').contains = node => node === goBtn;
  el('menuPop').contains = () => false;
  // Guarded while previous prompt is still in flight
  document.fire('click', goBtn);
  assert.equal(sent.length, 2);
  rpc({ type: 'response', id: sent[1].id, command: 'prompt', success: true });
  rpc({ type: 'agent_settled' });
  document.fire('click', goBtn);
  assert.equal(sent.length, 3);
  assert.equal(sent[2].message, 'go');

  // Intent bar stays hidden on short text and slash commands, appears on URL or >=400 chars
  type('short note');
  assert.equal(el('intentBar').hidden, true);
  type('/review https://example.com');
  assert.equal(el('intentBar').hidden, true);
  type('https://example.com/article');
  assert.equal(el('intentBar').hidden, false);

  // Clicking an intent chip appends and then toggles off cleanly
  const chip = {
    getAttribute: a => a === 'data-intent' ? 'fact check' : null,
    closest: sel => sel === '[data-intent]' ? chip : null,
  };
  el('intentBar').fire('click', chip);
  assert.equal(el('input').innerText, 'https://example.com/article\n\n[fact check]');
  el('intentBar').fire('click', chip);
  assert.equal(el('input').innerText, 'https://example.com/article');

  type('a'.repeat(400));
  assert.equal(el('intentBar').hidden, false);
  type('tiny');
  assert.equal(el('intentBar').hidden, true);

  // CLI prompt template exists with valid frontmatter and arguments placeholder
  const tpl = await readFile(new URL('../agents/prompts/spec.md', import.meta.url), 'utf8');
  assert.match(tpl, /^---\n[\s\S]*description:[\s\S]*---\n/);
  assert.match(tpl, /\$@/);
});
