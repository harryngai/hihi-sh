// ---
// name: remote-hub.mjs
// description: Start a disposable loopback-only Hub using offline Docker and Pi stand-ins.
// version: 2.0.1
// updated: 2026.12.30
// ---
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export async function startHub({ tunnel = '' } = {}) {
  const temp = mkdtempSync(join(tmpdir(), 'hihi-voice-'));
  const listener = createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const port = listener.address().port;
  await new Promise(resolve => listener.close(resolve));
  // /tmp can be mounted noexec. Resolve only these three trusted executables.
  symlinkSync(process.execPath, join(temp, 'node'));
  for (const cmd of ['docker', 'pi']) symlinkSync(new URL('./remote-runtime.mjs', import.meta.url), join(temp, cmd));
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, [fileURLToPath(new URL('../../remote/hub.mjs', import.meta.url))], {
    env: { PATH: temp, HOME: temp, HIHI_OWNER: 'fixture', HIHI_STATE_DIR: temp,
      HIHI_REMOTE_HOST: '127.0.0.1', HIHI_REMOTE_PORT: String(port),
      ...(tunnel ? { HIHI_CF_URL: tunnel, HIHI_REMOTE_AUTH: 'auto' } : {}) },
    stdio: 'ignore',
  });
  const exit = once(child, 'exit');
  async function stop() {
    if (child.exitCode === null) child.kill();
    await exit;
    rmSync(temp, { recursive: true, force: true });
  }
  async function pair() {
    const res = await fetch(origin + '/_local/pair', { method: 'POST' });
    const { token } = await res.json();
    const paired = await fetch(origin + '/pair?t=' + token, {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ t: token }).toString(),
      redirect: 'manual',
    });
    return paired.headers.get('set-cookie').split(';')[0];
  }
  for (let i = 0; i < 80 && child.exitCode === null; i++) {
    if (await fetch(origin + '/api/sessions').then(r => r.status === 401, () => false)) return { origin, pair, stop, workspace: join(temp, 'project-1') };
    await delay(30);
  }
  await stop();
  throw new Error('Test Remote Hub did not start');
}
