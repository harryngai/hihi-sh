// ---
// name: usage-cli.mjs
// description: Summarize and atomically reset global and project token usage ledgers for hihi usage.
// version: 1.0.0
// updated: 2026.12.30
// ---
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';

const [action, file, filterProj, asJsonRaw] = process.argv.slice(2);
const asJson = asJsonRaw === '1';

if (action === 'reset') {
  const lines = fs.readFileSync(file, 'utf8').split('\n').filter((l) => {
    if (!l.trim()) return false;
    try { return JSON.parse(l).project !== filterProj; } catch { return true; }
  });
  const tmp = `${file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  try {
    fs.writeFileSync(tmp, lines.length ? `${lines.join('\n')}\n` : '', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  process.exit(0);
}

const now = Date.now();
const dayMs = 86400000;
const empty = () => ({ input: 0, output: 0, cache_read: 0, total: 0, cost: 0, calls: 0 });
const today = empty();
const week = empty();
const all = empty();
const byProject = {};
const bySource = {};
const byModel = {};
const add = (b, r) => {
  b.input += r.input || 0;
  b.output += r.output || 0;
  b.cache_read += r.cache_read || 0;
  b.total += r.total || 0;
  b.cost += r.cost || 0;
  b.calls += 1;
};

const useColor = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR && process.env.TERM !== 'dumb';
const c = (code, s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
const mag = (s) => c('1;35', s);
const cyan = (s) => c('1;36', s);
const grn = (s) => c('1;32', s);
const yel = (s) => c('1;33', s);
const blu = (s) => c('1;34', s);
const dim = (s) => c('2', s);

for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
  if (!line.trim()) continue;
  let r;
  try { r = JSON.parse(line); } catch { continue; }
  if (filterProj && r.project !== filterProj) continue;
  const age = now - Date.parse(r.ts || '');
  add(all, r);
  if (Number.isFinite(age) && age <= dayMs) add(today, r);
  if (Number.isFinite(age) && age <= 7 * dayMs) add(week, r);
  const p = r.project || 'unknown';
  const s = r.source || 'unknown';
  const prov = s === 'agy' ? 'agy' : (r.provider || 'unknown');
  const m = `${prov}/${r.model || 'unknown'}`;
  add((byProject[p] ||= empty()), r);
  add((bySource[s] ||= empty()), r);
  add((byModel[m] ||= empty()), r);
}

if (asJson) {
  console.log(JSON.stringify({ today, week, all, byProject, bySource, byModel }, null, 2));
  process.exit(0);
}

const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const line = (label, b, labelFn = (x) => x) => {
  const padded = label.padEnd(30);
  const tokStr = `${fmt(b.total).padStart(8)} tok`;
  const detail = `(in ${fmt(b.input)}, out ${fmt(b.output)}, cache ${fmt(b.cache_read)}, ${b.calls} calls${b.cost > 0 ? `, $${b.cost.toFixed(4)}` : ''})`;
  return `  ${labelFn(padded)} ${grn(tokStr)}  ${dim(detail)}`;
};

console.log(`\n${mag('hihi')} ${cyan('token usage')}${filterProj ? ` ${yel(`(${filterProj})`)}` : ''}\n`);
console.log(line('Last 24h', today, blu));
console.log(line('Last 7d', week, blu));
console.log(line('All time', all, blu));
const section = (title, obj, labelFn) => {
  const rows = Object.entries(obj).sort((a, b) => b[1].total - a[1].total);
  if (!rows.length) return;
  console.log(`\n${cyan(title)}:`);
  for (const [k, v] of rows.slice(0, 12)) console.log(line(k, v, labelFn));
};
section('By source', bySource, (s) => (s.trim() === 'agy' ? mag(s) : yel(s)));
if (!filterProj) section('By project', byProject, blu);
section('By model', byModel, (m) => (m.startsWith('agy/') ? mag(m) : yel(m)));
console.log('');
