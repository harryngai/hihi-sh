// ---
// name: remote-voice.test.mjs
// description: Local paired Remote Hub integration tests with synthetic audio and no real credentials.
// version: 1.23.0
// updated: 2026.12.25
// ---
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { startHub } from './fixtures/remote-hub.mjs';
import { call, post as voicePost } from '../remote/voice-audio.js';
import { dictationSuffix, spokenSummary, taskText, trackPi } from '../remote/voice.js';

async function session(t) {
  const { origin, pair, stop } = await startHub();
  t.after(stop);
  const cookie = await pair();
  const headers = { cookie, origin };
  const get = (path, headers) => fetch(origin + path, { headers });
  const open = (path, extra) => new WebSocket(origin.replace('http:', 'ws:') + path, { headers: { ...headers, ...extra } });
  async function select(name) {
    const socket = open('/ws?container=' + name);
    const [event] = await once(socket, 'message');
    const { type, voiceChannel } = JSON.parse(event.data);
    assert.equal(type, 'hub_ready');
    assert.ok(voiceChannel);
    return { socket, channel: voiceChannel };
  }
  const { socket, channel } = await select('hihi-cli-00001');
  const post = (action, data = {}, extra = {}, id = channel, provider = 'google', params = {}) => {
    const binary = Buffer.isBuffer(data);
    const query = new URLSearchParams({ channel: id, ...params });
    if (provider !== null) query.set('provider', provider);
    return fetch(`${origin}/api/voice/${action}?${query}`, {
      method: 'POST', headers: { ...headers, 'content-type': binary ? 'application/octet-stream' : 'application/json', ...extra },
      body: binary ? data : JSON.stringify(data),
    });
  };
  return { get, headers, post, open, socket, channel, pair, select };
}

test('voice requires a paired device, exact origin and its own active Pi connection', { timeout: 15000 }, async t => {
  const { get, headers, post, socket, channel, pair, select } = await session(t);
  for (const path of ['/voice.js', '/voice-audio.js', '/pcm-worklet.js']) {
    assert.equal((await get(path)).status, 401);
    const script = await get(path, headers);
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /javascript/);
  }
  assert.equal((await get('/gemini.mjs', headers)).status, 404);
  assert.equal((await post('status', {}, { cookie: '' })).status, 401);
  assert.equal((await post('status', {}, { origin: 'https://other.test' })).status, 403);
  assert.equal((await post('status', {}, { cookie: await pair() })).status, 403);
  assert.equal((await post('status', {}, {}, 'hihi-cli-00001')).status, 403);
  assert.deepEqual(await (await post('status')).json(), { google: true });
  const other = await select('hihi-cli-00002');
  assert.notEqual(other.channel, channel);
  assert.deepEqual(await (await post('status', {}, {}, other.channel)).json(), { google: false });
  assert.equal((await post('transcribe', Buffer.alloc(3200), {}, other.channel)).status, 503);
  socket.close();
  await once(socket, 'close');
  assert.equal((await post('status')).status, 403);
});

test('workspace discovery returns only usable voice capabilities without fetching keys', { timeout: 15000 }, async t => {
  const { post, channel, select, pair } = await session(t);
  const discover = (id, extra) => post('status', {}, extra, id, null);
  assert.equal((await discover(channel, { cookie: await pair() })).status, 403);
  const result = await discover(channel);
  assert.match(result.headers.get('cache-control'), /no-store/);
  const router = { id: 'openrouter', name: 'OpenRouter', stream: false, live: 'router', search: 'exa',
    models: { 'gemini-live-1': 'Gemini Live 1', 'gemini-3.8-live': 'Gemini 3.8 Live', 'grok-voice': 'Grok Voice · Eve' },
    fixedVoices: { 'grok-voice': 'eve' }, transcribers: { gemini: 'Gemini 3.5 Transcribe', grok: 'Grok STT 2.0', whisper: 'Whisper 1' } };
  const models = { 'gemini-live-1': 'Gemini Live 1', 'gemini-live-duplex-1': 'Gemini Live Duplex 1 · best in English' };
  assert.deepEqual(await result.json(), { providers: [
    { id: 'google', name: 'Google Direct', stream: true, live: 'webrtc', search: 'google', models },
    { id: 'vercel', name: 'Vercel AI Gateway', stream: true, live: 'gateway',
      models: { ...models, 'gemini-3.8-live': 'Gemini 3.8 Live', 'grok-voice-3.0': 'Grok Voice 3.0 · Eve' },
      fixedVoices: { 'grok-voice-3.0': 'eve' }, transcribers: { gemini: 'Gemini Transcribe 1', grok: 'Grok STT' } },
    router,
  ] });
  const oauthOnly = await select('hihi-cli-00002');
  const envOnly = await select('hihi-cli-00003');
  assert.deepEqual(await (await discover(oauthOnly.channel)).json(), { providers: [] });
  assert.deepEqual(await (await discover(envOnly.channel)).json(), { providers: [router] });
  assert.equal((await post('transcribe', Buffer.alloc(3200), {}, envOnly.channel, 'google')).status, 503);
  assert.equal((await post('transcribe', Buffer.alloc(3200), {}, envOnly.channel, null)).status, 400);
  assert.equal((await post('status', {}, {}, channel, '__proto__')).status, 400);
});

test('OpenRouter accepts batch transcription and speech but no direct tokens or live captions', { timeout: 10000 }, async t => {
  const { post, select, open } = await session(t);
  const { channel } = await select('hihi-cli-00003');
  const request = (action, data) => post(action, data, {}, channel, 'openrouter');
  assert.deepEqual(await (await request('transcribe', Buffer.alloc(3200))).json(), { text: 'OpenRouter dictation' });
  const recorded = (transcriber, size = 3200) => post('transcribe', Buffer.alloc(size), {}, channel, 'openrouter', { transcriber });
  for (const id of ['grok', 'whisper']) assert.deepEqual(await (await recorded(id)).json(), { text: id + ' dictation' });
  for (const id of ['constructor', 'other/model']) assert.equal((await recorded(id)).status, 400);
  for (const [size, reason] of [[3202, /policy/], [3204, /rejected the recording/]]) {
    const result = await recorded('gemini', size);
    assert.equal(result.status, 424);
    const body = await result.json();
    assert.match(body.error, reason);
    assert.doesNotMatch(body.error, /offline-fixture/);
  }
  const readout = { text: 'hello', quality: 'lite', voice: 'Kore' };
  const wav = await request('speak', readout);
  assert.equal(wav.headers.get('content-type'), 'audio/wav');
  assert.equal((await wav.arrayBuffer()).byteLength, 24044);
  const quota = await request('speak', { ...readout, text: 'limit' });
  assert.equal(quota.status, 429);
  assert.doesNotMatch(await quota.text(), /offline-fixture/);
  assert.equal((await request('live', { voice: 'Kore', model: 'gemini-live-1' })).status, 400);
  await once(open('/api/voice/listen?channel=' + channel + '&provider=openrouter'), 'error');
});

test('OpenRouter checks the two key-filtered catalogs independently and returns only fixed verdicts', { timeout: 10000 }, async t => {
  const { post, pair, channel, select } = await session(t);
  assert.equal((await post('access', {}, { cookie: await pair() }, channel, 'openrouter')).status, 403);
  const check = async id => (await post('access', {}, {}, id, 'openrouter')).json();
  const results = { 'gemini:batch': 'listed', 'grok:batch': 'listed', 'whisper:batch': 'listed', lite: 'listed', flash: 'unlisted' };
  assert.deepEqual(await check(channel), {
    ...results, 'gemini-live-1': 'listed', 'gemini-3.8-live': 'unlisted', 'grok-voice': 'listed',
  });
  const other = await select('hihi-cli-00003');
  assert.deepEqual(await check(other.channel), {
    ...results, 'gemini-live-1': 'unknown', 'gemini-3.8-live': 'unknown', 'grok-voice': 'unknown',
  });
});

test('OpenRouter calls keep credentials in the workspace and drop cancelled drafts', { timeout: 10000 }, async t => {
  const { channel, open, socket, pair } = await session(t);
  const path = (model, voice) => '/api/voice/call?' + new URLSearchParams({ provider: 'openrouter', channel, model, voice });
  const gemini = path('gemini-live-1', 'Kore');
  await once(open(gemini, { origin: 'https://other.test' }), 'error');
  await once(open(gemini, { cookie: await pair() }), 'error');
  await once(open(path('grok-voice-3.0', 'eve')), 'error');
  await once(open(path('grok-voice', 'Kore')), 'error');
  const refused = open(path('gemini-live-1', 'Zephyr'));
  const [failure] = await once(refused, 'message');
  assert.match(failure.data, /billing/);
  assert.doesNotMatch(failure.data, /offline-fixture/);
  const pi = [];
  socket.onmessage = e => pi.push(JSON.parse(e.data));
  for (const url of [gemini, path('grok-voice', 'eve')]) {
    const events = [];
    const ws = open(url);
    ws.onmessage = e => {
      const event = JSON.parse(e.data);
      events.push(event);
      if (event.type === 'session-created') ws.send(new Int16Array(800));
      if (event.type === 'speech-started') ws.close();
    };
    await once(ws, 'close');
    assert.deepEqual(events, [
      { type: 'session-created' },
      ...(url === gemini ? [] : [{ type: 'response-created', responseId: 'old' }]),
      { type: 'input-transcription-completed', transcript: 'check tests' },
      { type: 'response-created', responseId: 'r' },
      { type: 'audio-delta', responseId: 'r', delta: 'AAAAAA==' },
      ...(url === gemini ? [] : [
        { type: 'audio-transcript-delta', responseId: 'r', delta: 'Please' },
        { type: 'audio-transcript-done', responseId: 'r', transcript: 'Please review' },
      ]),
      { type: 'function-call-arguments-done', name: 'propose_task', arguments: '{"task":"check tests"}' },
      { type: 'speech-started' },
    ]);
  }
  assert.ok(pi.every(e => e.type === 'response'));
});

test('Google batch audio, readout and WebRTC use fixed models, scoped auth and a draft-only tool', { timeout: 15000 }, async t => {
  const { post } = await session(t);
  assert.equal((await post('live', [])).status, 400);
  assert.equal((await post('transcribe')).status, 415);
  assert.equal((await post('transcribe', Buffer.alloc(3201))).status, 400);
  assert.equal((await post('transcribe', Buffer.alloc(60 * 32000 + 2))).status, 413);
  assert.deepEqual(await (await post('transcribe', Buffer.alloc(160000))).json(), { text: '幫我 check tests' });
  const speech = { voice: 'Kore', text: 'Test', quality: 'lite' };
  const spoken = await post('speak', speech);
  assert.equal(spoken.headers.get('content-type'), 'audio/wav');
  assert.equal(spoken.headers.get('cache-control'), 'no-store');
  assert.equal((await spoken.arrayBuffer()).byteLength, 24044);
  assert.equal((await post('speak', { ...speech, text: 'a'.repeat(601) })).status, 400);
  const quota = await post('speak', { ...speech, text: 'limit' });
  assert.equal(quota.status, 429);
  assert.doesNotMatch(await quota.text(), /offline-fixture/);
  const params = { voice: 'Kore', model: 'gemini-live-1', tools: [{ name: 'bash' }], offer: 'v=0\r\nm=audio 9 RTP/AVP 0\r\n' };
  assert.equal((await post('live', { ...params, model: 'other' })).status, 400);
  assert.equal((await post('live', { ...params, offer: params.offer + 'm=video 9\r\n' })).status, 400);
  assert.deepEqual(await (await post('live', params)).json(), { answer: 'v=0\r\n' });
  const rejected = await post('live', { ...params, offer: params.offer + 'a=reject\r\n' });
  assert.equal(rejected.status, 424);
  assert.match((await rejected.json()).error, /WebRTC negotiation/);
});

test('search is opt-in for each Google call and never accepts arbitrary tools or truthy strings', { timeout: 10000 }, async t => {
  const { post, channel } = await session(t);
  const params = { model: 'gemini-live-duplex-1', voice: 'Kore', offer: 'v=0\r\nm=audio 9 RTP/AVP 0\r\n',
    tools: [{ type: 'google_search' }, { type: 'web_fetch' }] };
  for (const search of [null, 'true', 1, {}]) assert.equal((await post('live', { ...params, search })).status, 400);
  assert.equal((await post('live', { ...params, search: true }, {}, channel, 'vercel')).status, 400);
  assert.equal((await post('speak', { voice: 'Kore', text: 'test', search: true })).status, 400);
  for (const search of [undefined, true, false]) {
    const result = await post('live', { ...params, search });
    assert.deepEqual(await result.json(), { answer: search ? 'v=0\r\na=search\r\n' : 'v=0\r\n' });
  }
});

test('workspace search limits opt-in to supported calls, filters private events and preserves task review', { timeout: 10000 }, async t => {
  const { channel, open, socket } = await session(t);
  const path = '/api/voice/call?model=gemini-live-1&voice=Kore&channel=' + channel;
  for (const params of ['provider=vercel&search=1', 'provider=google&search=true', 'provider=google&search=1&search=1']) {
    await once(open(path + '&' + params), 'error');
  }
  const pi = [];
  socket.onmessage = e => pi.push(e.data);
  for (const provider of ['google', 'openrouter']) {
    const ws = open(path + '&provider=' + provider + '&search=1');
    const events = [];
    ws.onmessage = e => {
      const event = JSON.parse(e.data);
      events.push(event);
      if (event.type === 'session-created') ws.send(new Int16Array(800));
      if (event.type === 'speech-started') ws.close();
    };
    await once(ws, 'close');
    const display = provider === 'google' ? { suggestions: ['<a href="https://www.google.com/search?q=test">test</a>'] } : {};
    assert.deepEqual(events.filter(e => e.type === 'search'), [
      { type: 'search', state: 'started' }, { type: 'search', state: 'completed', ...display },
    ]);
    assert.doesNotMatch(JSON.stringify(events), /offline-fixture/);
    assert.deepEqual(events.filter(e => e.name).map(e => e.name), ['propose_task']);
  }
  assert.ok(pi.every(data => JSON.parse(data).type === 'response'));
});

test('WebRTC accepts overlapping text and binary captions without starting another mic meter', async t => {
  const controller = new AbortController();
  const channel = { close() {} }, track = {}, media = { getAudioTracks: () => [track] };
  const levels = [], captions = [], statuses = [];
  let tick, peer, disconnected = false;
  t.after(() => {
    controller.abort();
    delete globalThis.window;
    delete globalThis.Audio;
    delete globalThis.RTCPeerConnection;
  });
  globalThis.window = globalThis;
  globalThis.Audio = class { pause() {} };
  globalThis.RTCPeerConnection = class {
    addTrack(input) { assert.equal(input, track); }
    createDataChannel(name) { assert.equal(name, 'events'); peer = this; return channel; }
    createOffer() { return { sdp: 'offer' }; }
    setLocalDescription() {}
    setRemoteDescription() {}
    close() {}
  };
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    assert.equal(JSON.parse(init.body).search, true);
    return Response.json({ answer: 'answer' });
  });
  t.mock.method(globalThis, 'setInterval', fn => { tick = fn; return fn; });
  t.mock.method(globalThis, 'clearInterval', id => { if (id === tick) tick = null; });
  const analyser = { fftSize: 2, getFloatTimeDomainData: data => data.set([0.25, -0.25]) };
  const context = {
    createAnalyser: () => analyser,
    createMediaStreamSource(input) {
      assert.equal(input, media);
      return { connect(node) { assert.equal(node, analyser); }, disconnect() { disconnected = true; } };
    },
  };
  const searches = [];
  const prefs = { provider: 'google', live: 'webrtc', liveModel: 'gemini-live-duplex-1', search: true };
  await call(context, prefs, media, controller.signal, {
    status: label => statuses.push(label), level: rms => levels.push(rms),
    caption: (...args) => captions.push(args), search: (...args) => searches.push(args), fail: assert.fail,
  });
  channel.readyState = 'open';
  channel.onopen();
  const incoming = { label: 'events', readyState: 'open', close() {} };
  peer.ondatachannel({ channel: incoming });
  assert.equal(incoming.binaryType, 'arraybuffer');
  const binary = event => incoming.onmessage({ data: new TextEncoder().encode(JSON.stringify(event)).buffer });
  const send = event => channel.onmessage({ data: JSON.stringify(event) });
  binary({ event_type: 'step.start', step: { type: 'google_search_call', arguments: { queries: ['private'] } } });
  send({ event_type: 'step.delta', delta: { type: 'google_search_result', result: [{ search_suggestions: 'widget' }] } });
  assert.deepEqual(searches, [['started'], ['completed', ['widget']]]);
  binary({ event_type: 'output.transcript.start', transcript_id: 'u', source: 'user' });
  send({ event_type: 'output.transcript.start', transcript_id: 'm', source: 'model' });
  binary({ event_type: 'output.transcript.delta', transcript_id: 'u', text: '請檢查 ' });
  send({ event_type: 'output.transcript.delta', transcript_id: 'm', text: '好' });
  binary({ event_type: 'output.transcript.delta', transcript_id: 'u', text: 'get', transcription_type: 'interim' });
  binary({ event_type: 'output.transcript.delta', transcript_id: 'u', text: 'Git', transcription_type: 'final' });
  binary({ event_type: 'output.transcript.delta', transcript_id: 'u', text: 'x'.repeat(65536) });
  incoming.onclose();
  send({ event_type: 'output.transcript.delta', transcript_id: 'm', text: '。' });
  assert.deepEqual(statuses, ['Listening']);
  assert.deepEqual(captions, [
    [true, '請檢查 ', true], [false, '好', true], [true, '請檢查 get', false], [true, '請檢查 Git', true], [false, '好。', true],
  ]);
  tick();
  assert.deepEqual(levels, [0.25]);
  channel.send = data => assert.equal(JSON.parse(data).event_type, 'interaction.cancel');
  controller.abort();
  send({ event_type: 'output.transcript.delta', transcript_id: 'm', text: 'late' });
  assert.equal(captions.length, 5);
  assert.equal(tick, null);
  assert.ok(disconnected);
});

test('Google Direct workspace calls bypass WebRTC and filter Gemini Live events', { timeout: 10000 }, async t => {
  const { open, socket, channel } = await session(t);
  const path = '/api/voice/call?provider=google&model=gemini-live-1&voice=Kore&channel=' + channel;
  await once(open(path.replace('google', 'unknown')), 'error');
  await once(open(path, { origin: 'https://other.test' }), 'error');
  const pi = [];
  socket.onmessage = e => pi.push(JSON.parse(e.data));
  const ws = open(path);
  const events = [];
  ws.onmessage = e => {
    const event = JSON.parse(e.data);
    events.push(event);
    if (event.type === 'session-created') ws.send(new Int16Array(800));
    if (event.type === 'speech-started') ws.close();
  };
  await once(ws, 'close');
  assert.deepEqual(events, [
    { type: 'session-created' },
    { type: 'transcript', event_type: 'output.transcript.start', transcript_id: 't', source: 'user' },
    { type: 'transcript', event_type: 'output.transcript.delta', transcript_id: 't', text: 'check', transcription_type: 'interim' },
    { type: 'transcript', event_type: 'output.transcript.start', transcript_id: 'm', source: 'model' },
    { type: 'transcript', event_type: 'output.transcript.delta', transcript_id: 'm', text: '好，請確認。', transcription_type: 'final' },
    { type: 'transcript', event_type: 'output.transcript.stop', transcript_id: 'm' },
    { type: 'transcript', event_type: 'output.transcript.delta', transcript_id: 't', text: 'check tests', transcription_type: 'final' },
    { type: 'transcript', event_type: 'output.transcript.stop', transcript_id: 't' },
    { type: 'response-created', responseId: 'one' },
    { type: 'audio-delta', responseId: 'one', delta: 'AAAAAA==' },
    { type: 'function-call-arguments-done', name: 'propose_task', arguments: '{"task":"check tests"}' },
    { type: 'speech-started' },
  ]);
  assert.ok(pi.every(e => e.type === 'response'));
});

test('provider failures survive the proxy as safe JSON, not a generic HTTP 502', { timeout: 15000 }, async t => {
  const { post } = await session(t);
  for (const [text, reason] of [
    ['bad-key', /API key/], ['region', /location/], ['http-400', /rejected the request/],
    ['http-401', /API key/], ['http-402', /billing/], ['http-403', /access denied/],
    ['http-404', /model or endpoint/], ['http-502', /temporarily unavailable/],
    ['timeout', /timed out/], ['network', /network/], ['bad-audio', /Unexpected voice response/],
  ]) {
    const response = await post('speak', { voice: 'Kore', quality: 'lite', text });
    assert.equal(response.status, 424);
    assert.match(response.headers.get('content-type'), /application\/json/);
    const body = await response.json();
    assert.match(body.error, reason);
    assert.doesNotMatch(JSON.stringify(body), /offline-fixture/);
  }
});

test('the browser distinguishes a proxy page from a Hub error and never resends audio', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('<html>private gateway page</html>', {
    status: 502, headers: { 'content-type': 'text/html' },
  }));
  const prefs = { channel: 'private', provider: 'google', lang: 'hk' };
  await assert.rejects(voicePost('transcribe', prefs, new Blob([Buffer.alloc(3200)])), err => {
    assert.match(err.message, /Transcription .*google.*Remote Hub.*502.*tunnel/);
    assert.doesNotMatch(err.message, /private/);
    return true;
  });
  assert.equal(fetch.mock.callCount(), 1);
  fetch.mock.mockImplementation(async () => Response.json({ error: 'Access denied.' }, { status: 424 }));
  await assert.rejects(voicePost('live', prefs, {}), /Conversation .*google.*Access denied/);
});

test('Vercel uses only the selected workspace key, fixed models and scoped browser token', { timeout: 15000 }, async t => {
  const { post, channel, select } = await session(t);
  const gateway = (action, data, id = channel) => post(action, data, {}, id, 'vercel');
  assert.equal((await post('status', {}, {}, channel, 'unknown')).status, 400);
  assert.deepEqual(await (await gateway('status')).json(), { vercel: true });
  const other = await select('hihi-cli-00002');
  assert.equal((await gateway('transcribe', Buffer.alloc(3200), other.channel)).status, 503);
  assert.deepEqual(await (await gateway('transcribe', Buffer.alloc(3200))).json(), { text: 'Vercel dictation' });
  const speech = { voice: 'Kore', text: 'Hello', quality: 'lite' };
  assert.equal((await gateway('speak', speech)).headers.get('content-type'), 'audio/wav');
  const quota = await gateway('speak', { ...speech, text: 'limit' });
  assert.equal(quota.status, 429);
  assert.doesNotMatch(await quota.text(), /offline-fixture/);
  assert.equal((await gateway('live', { voice: 'Kore', model: 'other' })).status, 400);
  const call = await gateway('live', { voice: 'Kore', model: 'gemini-live-1', tools: ['bash'] });
  assert.match(call.headers.get('cache-control'), /no-store/);
  const { token, setup, modelId } = await call.json();
  assert.equal(modelId, 'google/gemini-live-1');
  assert.equal(token, 'vcst_offline');
  assert.equal(setup.type, 'session-update');
  assert.deepEqual(setup.config.tools.map(t => t.name), ['propose_task']);
  const alt = { voice: 'Kore', model: 'gemini-3.8-live' };
  assert.equal((await gateway('live', alt)).status, 200);
  assert.equal((await post('live', alt)).status, 400);
});

test('Vercel access checks only return known model verdicts to the paired workspace', { timeout: 10000 }, async t => {
  const { post, pair, channel, select } = await session(t);
  const other = await select('hihi-cli-00002');
  assert.equal((await post('access')).status, 400);
  assert.equal((await post('access', {}, { cookie: await pair() }, channel, 'vercel')).status, 403);
  assert.equal((await post('access', {}, {}, other.channel, 'vercel')).status, 503);
  const result = await post('access', {}, {}, channel, 'vercel');
  assert.equal(result.status, 200);
  assert.match(result.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await result.json(), {
    'gemini-live-1': 'zdr', 'gemini-live-duplex-1': 'unknown', 'gemini-3.8-live': 'blocked',
    'grok-voice-3.0': 'eligible', 'gemini:batch': 'zdr', 'gemini:stream': 'zdr',
    'grok:batch': 'eligible', 'grok:stream': 'eligible', lite: 'eligible', flash: 'unknown',
  });
});

test('explicit Grok choices bind Vercel calls, captions and dictation without changing Google', { timeout: 10000 }, async t => {
  const { post, channel, open } = await session(t);
  const pcm = Buffer.alloc(3200);
  const stt = (transcriber, provider = 'vercel') => post('transcribe', pcm, {}, channel, provider, { transcriber });
  for (const id of ['', '__proto__', 'arbitrary/model']) assert.equal((await stt(id)).status, 400);
  assert.equal((await stt('grok', 'google')).status, 400);
  assert.deepEqual(await (await stt('grok')).json(), { text: 'Grok dictation' });
  assert.deepEqual(await (await stt('gemini')).json(), { text: 'Vercel dictation' });
  const captions = '/api/voice/listen?channel=' + channel + '&provider=vercel&transcriber=';
  await once(open(captions + 'constructor'), 'error');
  const stream = open(captions + 'grok');
  const events = [];
  stream.onmessage = e => {
    const event = JSON.parse(e.data);
    events.push(event);
    if (event.ready) for (let n = 0; n < 4; n++) stream.send(new Uint8Array(1600));
  };
  await once(stream, 'close');
  assert.deepEqual(events, [{ ready: true }, { text: 'check', final: false }, { text: 'Grok check tests', final: true }]);

  const call = { model: 'grok-voice-3.0', voice: 'eve' };
  const direct = data => post('live', data, {}, channel, 'vercel');
  assert.equal((await post('live', call)).status, 400);
  assert.equal((await direct({ ...call, voice: 'Kore' })).status, 400);
  assert.equal((await direct({ ...call, model: 'gemini-live-1' })).status, 400);
  const { modelId, setup } = await (await direct(call)).json();
  assert.equal(modelId, 'spacexai/grok-voice-3.0');
  assert.equal(setup.config.voice, 'eve');
  assert.deepEqual(setup.config.tools.map(t => t.name), ['propose_task']);
  const path = '/api/voice/call?channel=' + channel + '&provider=vercel&model=grok-voice-3.0&voice=eve';
  await once(open(path.replace('vercel', 'google')), 'error');
  await once(open(path.replace('eve', 'Kore')), 'error');
  const relay = open(path);
  const [ready] = await once(relay, 'message');
  assert.deepEqual(JSON.parse(ready.data), { type: 'session-created' });
  relay.close();
});

test('workspace calls accept only private, provider-bound PCM and return a draft, not Pi RPC', { timeout: 15000 }, async t => {
  const { socket, open, channel, pair, select } = await session(t);
  const path = '/api/voice/call?provider=vercel&model=gemini-3.8-live&voice=Kore&channel=' + channel;
  await once(open(path, { origin: 'https://other.test' }), 'error');
  await once(open(path, { cookie: await pair() }), 'error');
  for (const other of [path.replace('vercel', 'google'), path.replace('Kore', 'unknown'), path.replace('gemini-3.8-live', '__proto__')]) {
    await once(open(other), 'error');
  }
  const noKey = await select('hihi-cli-00002');
  const rejected = open(path.replace(channel, noKey.channel));
  const [error] = await once(rejected, 'message');
  assert.match(error.data, /Set up the selected API key/);
  const invalid = open(path);
  await once(invalid, 'message');
  invalid.send('{"type":"session-update"}');
  await once(invalid, 'close');
  const pi = [];
  socket.onmessage = e => pi.push(JSON.parse(e.data));
  const ws = open(path);
  const events = [];
  await new Promise(resolve => {
    ws.onmessage = e => {
      events.push(JSON.parse(e.data));
      if (events.length === 1) ws.send(new Uint8Array(1600));
      if (events.length === 4) resolve();
    };
  });
  assert.deepEqual(events, [
    { type: 'session-created' },
    { type: 'audio-delta', responseId: 'one', delta: 'AAAAAA==' },
    { type: 'function-call-arguments-done', name: 'propose_task', arguments: '{"task":"check tests"}' },
    { type: 'audio-transcript-done', transcript: 'Review it' },
  ]);
  assert.ok(pi.every(e => e.type === 'response'));
  const closed = once(ws, 'close');
  socket.close();
  await closed;
});

test('private caption socket enforces PCM frames and never forwards audio or captions to Pi', { timeout: 15000 }, async t => {
  const { socket, open, channel } = await session(t);
  const path = '/api/voice/listen?channel=' + channel;
  const pi = [];
  socket.onmessage = e => pi.push(JSON.parse(e.data));
  const rejected = open(path, { origin: 'https://other.test' });
  await once(rejected, 'error');
  const invalid = open(path + '&provider=google');
  await once(invalid, 'message');
  invalid.send('{"type":"prompt"}');
  await once(invalid, 'close');
  for (const provider of ['google', 'vercel']) {
    const ws = open(path + '&provider=' + provider);
    const captions = [];
    ws.onmessage = e => {
      const message = JSON.parse(e.data);
      captions.push(message);
      if (message.ready) for (let n = 0; n < 4; n++) ws.send(new Uint8Array(1600));
    };
    await once(ws, 'close');
    assert.deepEqual(captions, [{ ready: true }, { text: 'check', final: false }, { text: 'check tests', final: true }]);
  }
  assert.ok(pi.every(e => e.type === 'response' && ['get_state', 'get_messages', 'get_available_models'].includes(e.command)));
  const pending = open(path + '&provider=google');
  await once(pending, 'message');
  socket.close();
  await once(pending, 'close');
});

test('the Hub bounds burst requests and revocation invalidates existing channels', { timeout: 10000 }, async t => {
  const { post, headers, socket } = await session(t);
  for (let i = 0; i < 30; i++) assert.equal((await post('transcribe')).status, 415);
  assert.equal((await post('status')).status, 429);
  const closed = once(socket, 'close');
  const revoked = await fetch(headers.origin + '/_local/clear-devices', { method: 'POST' });
  assert.equal(revoked.status, 200);
  await closed;
  assert.equal((await post('status')).status, 401);
});

test('Live + Pi reports only the approved turn, once, without tool output', () => {
  const tools = [], results = [];
  const rpc = trackPi('v1', 'Check tests', String, n => tools.push(n), text => results.push(text));
  const user = { role: 'user', content: 'Check tests' };
  const answer = content => ({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content } });
  rpc(answer('Previous turn'));
  rpc({ type: 'tool_execution_start' });
  rpc({ type: 'message_start', message: user });
  rpc({ type: 'message_end', message: user });
  rpc(answer('Not final'));
  rpc({ type: 'tool_execution_start', args: 'private' });
  rpc({ type: 'tool_execution_end', result: 'private' });
  rpc(answer('All tests passed.'));
  assert.deepEqual(tools, [1]);
  assert.deepEqual(results, []);
  rpc({ type: 'agent_end' });
  rpc({ type: 'agent_settled' });
  assert.deepEqual(results, ['All tests passed.']);
});

test('Live + Pi drops failed, interrupted, unmatched and other-device replies', () => {
  const user = { type: 'message_end', message: { role: 'user', content: 'Review' } };
  const answer = { type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: 'Private' } };
  for (const events of [
    [answer], [user, answer, { type: 'hub_user_msg' }], [user, answer, { type: 'hub_stderr' }],
    [user, { ...user, message: { role: 'user', content: 'Other' } }, answer],
    [user, answer, { type: 'response', id: 'v1', success: false }],
    [user, answer, { type: 'response', command: 'abort', success: true }],
    [user, { ...answer, message: { ...answer.message, stopReason: 'aborted' } }],
  ]) {
    const results = [];
    const rpc = trackPi('v1', 'Review', String, assert.fail, text => results.push(text));
    for (const event of events) rpc(event);
    rpc({ type: 'agent_end' });
    assert.deepEqual(results, ['']);
  }
});

test('Voice Input appends plain text to the current draft without forming shortcuts', () => {
  assert.equal(dictationSuffix('', ' hello '), 'hello');
  assert.equal(dictationSuffix('Existing draft', '檢查 tests'), ' 檢查 tests');
  assert.equal(dictationSuffix('draft\n', '檢查 tests'), '檢查 tests');
  for (const text of ['!echo', ' /new', '/bash ls']) {
    assert.equal(dictationSuffix(text, 'hello'), null);
    assert.equal(dictationSuffix('draft', text), null);
  }
});

test('voice review rejects shortcuts and bounds sensitive readouts', () => {
  for (const request of ['!ls', ' /new', '/bash pwd', 'a\u202eb', 'a'.repeat(4001)]) assert.equal(taskText(request), null);
  assert.equal(taskText(' 幫我 check tests '), '幫我 check tests');
  assert.equal(spokenSummary('Done.\n```sh\npwd\n```', 'en'), 'Done.');
  assert.equal(spokenSummary('password: private', 'hk'), spokenSummary('', 'hk'));
});
