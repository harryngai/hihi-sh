// ---
// name: remote-ui.test.mjs
// description: Exercise Remote chat rendering with simulated Pi WebSocket events.
// version: 1.0.0
// updated: 2026.12.24
// ---
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('../remote/ui.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

// Run the page's own message handler without a browser, network or Pi credentials.
async function openChat() {
  const rows = [];
  const chat = {
    set innerHTML(_) { rows.length = 0; },
    querySelector: () => null,
    appendChild: el => rows.push(el),
  };
  const control = {
    addEventListener() {}, setAttribute() {}, appendChild() {}, querySelectorAll: () => [],
    style: { setProperty() {} }, classList: { toggle() {} },
  };
  let socket;
  runInNewContext(script, {
    document: {
      documentElement: control, addEventListener() {}, createElement: () => ({}),
      getElementById: id => id === 'chat' ? chat : control,
    },
    window: {}, location: { protocol: 'http:', host: 'localhost' },
    localStorage: { getItem: key => key === 'hihi_last_container' ? 'test' : null, setItem() {} },
    fetch: async () => ({ ok: true, json: async () => ({ sessions: [{ name: 'test' }] }) }),
    WebSocket: class { constructor() { socket = this; } },
    clearTimeout, requestAnimationFrame: () => 1, cancelAnimationFrame() {},
  });
  await new Promise(setImmediate);
  return { rows, rpc: event => socket.onmessage({ data: JSON.stringify(event) }) };
}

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
