// ---
// name: smoke.mjs
// description: Script smoke.mjs for hihi-promo-video.
// version: "1.0.0"
// updated: "2026.12.30"
// ---
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync, renameSync, symlinkSync, chmodSync, readdirSync, rmSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {dirname, resolve, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {hash} from '../scripts/render.mjs';

const skill = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const {values} = parseArgs({options: {dependencies: {type: 'string'}, help: {type: 'boolean'}}});
if (values.help) {
  console.log('smoke.mjs [--dependencies DIR_WITH_RESVG_DEPENDENCY]');
  process.exit(0);
}
const require = createRequire(join(resolve(values.dependencies || skill), 'package.json'));
const resvg = dirname(require.resolve('@resvg/resvg-js'));
const root = mkdtempSync(join(tmpdir(), 'hihi-promo-smoke-'));
let project = join(root, 'film');
const results = [];
function command(script, args = [], env = {}) {
  return spawnSync(process.execPath, [join(skill, 'scripts', script), '--project', project, ...args], {encoding: 'utf8', env: {...process.env, ...env}});
}
function passed(result) { assert.equal(result.status, 0, result.stderr || result.error?.message); }
function failed(result, pattern) { assert.notEqual(result.status, 0); assert.match(result.stderr, pattern); }
const story = {title: 'Shape study', width: 96, height: 160, fps: 12, duration: 1,
  scenes: [{id: 'opening', start: 0, end: .5, sample: .25}, {id: 'closing', start: .5, end: 1, sample: .75}]};
const film = `export function createFilm({story}) { return {frame(t) {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="'+story.width+'" height="'+story.height+'"><rect width="100%" height="100%" fill="#183d35"/><circle cx="'+(30+t*10)+'" cy="50" r="12" fill="#ffb852"/></svg>';
}}; }`;
try {
  mkdirSync(join(project, 'node_modules', '@resvg'), {recursive: true});
  symlinkSync(resvg, join(project, 'node_modules', '@resvg', 'resvg-js'), 'dir');
  writeFileSync(join(project, 'story.json'), JSON.stringify(story));
  writeFileSync(join(project, 'film.mjs'), film);
  passed(command('render.mjs'));
  passed(command('check.mjs', ['--all-frames']));
  results.push('two-scene portrait export and every-frame native check');

  const poster = readFileSync(join(project, 'output', 'poster.png'));
  failed(command('render.mjs'), /Use a new output directory/);
  assert.deepEqual(readFileSync(join(project, 'output', 'poster.png')), poster);
  results.push('overwrite refusal preserves the existing output');

  writeFileSync(join(project, 'data.json'), '{"revision":2}');
  failed(command('check.mjs'), /Outputs are stale/);
  rmSync(join(project, 'data.json'));
  results.push('source drift is detected');

  writeFileSync(join(project, 'story.json'), JSON.stringify({...story, scenes: [{...story.scenes[0], end: .6}, story.scenes[1]]}));
  failed(command('render.mjs', ['--force']), /Gap, overlap/);
  writeFileSync(join(project, 'story.json'), JSON.stringify(story));
  results.push('overlapping scene spans are rejected');

  writeFileSync(join(project, 'film.mjs'), film.replace('r="12"', 'r="NaN"'));
  failed(command('render.mjs', ['--force']), /non-finite r/);
  writeFileSync(join(project, 'film.mjs'), film);
  results.push('invalid SVG geometry is rejected');

  const encoder = join(root, 'failed-encoder.mjs');
  writeFileSync(encoder, '#!/usr/bin/env node\nif (process.argv.includes("-version")) process.exit(0);\nprocess.stderr.write("Intentional encoder failure"); process.exit(17);\n');
  chmodSync(encoder, 0o755);
  const video = join(project, 'output', 'film.mp4');
  const preserved = Buffer.from('Existing deliverable');
  writeFileSync(video, preserved);
  failed(command('render.mjs', ['--force', '--video'], {FFMPEG_BIN: encoder}), /edited or unowned: film\.mp4/);
  const out = join(project, 'output');
  const manifestFile = join(out, 'render-manifest.json');
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  manifest.files.push({ file: 'film.mp4', sha256: hash(preserved) });
  writeFileSync(manifestFile, JSON.stringify(manifest));
  const original = new Map(['render-manifest.json', ...manifest.files.map(entry => entry.file)].map(file => [file, readFileSync(join(out, file))]));
  writeFileSync(join(out, 'unrelated.txt'), 'keep');
  failed(command('render.mjs', ['--force', '--video'], {FFMPEG_BIN: encoder}), /FFmpeg export failed/);
  for (const [file, bytes] of original) assert.deepEqual(readFileSync(join(out, file)), bytes);
  assert.equal(readFileSync(join(out, 'unrelated.txt'), 'utf8'), 'keep');
  assert(!readdirSync(project).some(name => /^\.promo-render-/.test(name)));
  results.push('encoder failure preserves every owned companion and leaves unrelated files alone');

  const moved = join(root, 'moved film');
  renameSync(project, moved);
  project = moved;
  writeFileSync(join(project, 'story.json'), JSON.stringify({...story, width: 160, height: 96, duration: 1.5,
    scenes: [{id: 'opening', start: 0, end: .5, sample: .25}, {id: 'middle', start: .5, end: 1, sample: .75}, {id: 'closing', start: 1, end: 1.5, sample: 1.25}]}));
  passed(command('render.mjs', ['--force']));
  passed(command('check.mjs', ['--all-frames']));
  results.push('relocated project with spaces, landscape format, and three scenes');
  console.log(JSON.stringify({status: 'passed', checks: results}, null, 2));
} finally {
  rmSync(root, {recursive: true, force: true});
}
