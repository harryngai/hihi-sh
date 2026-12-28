// ---
// name: agy-install
// description: Refresh the shared Linux agy binary inside the isolated CLI container.
// version: 1.0.0
// updated: 2026.12.28
// ---
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, createReadStream, mkdirSync, mkdtempSync, openSync, closeSync, renameSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';

const base = 'https://antigravity-cli-auto-updater-974169037036.us-central1.run.app';
const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
if (!arch) throw new Error('Unsupported agy architecture');
const dir = '/opt/agy-install';
const curl = ['-fsSL', '--proto', '=https', '--connect-timeout', '10'];
const manifest = execFileSync('curl', [...curl, '--max-time', '30', `${base}/manifests/linux_${arch}.json`]);
const { version, url, sha512 } = JSON.parse(manifest);
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version) ||
    typeof url !== 'string' || !url.startsWith('https://storage.googleapis.com/antigravity-public/antigravity-cli/') ||
    typeof sha512 !== 'string' || !/^[a-f0-9]{128}$/.test(sha512)) throw new Error('Invalid agy manifest');

mkdirSync(process.env.HOME, { recursive: true });
function current(path) {
  const result = spawnSync(path, ['--version'], { encoding: 'utf8', timeout: 10000 });
  return result.status === 0 && result.stdout.trim() === version;
}

if (current(`${dir}/agy`)) {
  console.error(`[hihi] agy ${version} is current, using cache`);
} else {
  const stage = mkdtempSync(`${dir}/.staging-`);
  try {
    const archive = '/tmp/agy.tar.gz';
    execFileSync('curl', [...curl, '--max-time', '300', '-o', archive, url]);
    const hash = createHash('sha512');
    for await (const chunk of createReadStream(archive)) hash.update(chunk);
    if (hash.digest('hex') !== sha512) throw new Error('agy checksum mismatch');
    const binary = `${stage}/agy`;
    const fd = openSync(binary, 'wx', 0o600);
    try {
      execFileSync('tar', ['-xOzf', archive, 'antigravity'], { stdio: ['ignore', fd, 'inherit'] });
    } finally { closeSync(fd); }
    chmodSync(binary, 0o755);
    if (!current(binary)) throw new Error('Unexpected agy version');
    renameSync(binary, `${dir}/agy`);
    console.error(`[hihi] Installed agy ${version}`);
  } finally { rmSync(stage, { recursive: true, force: true }); }
}
