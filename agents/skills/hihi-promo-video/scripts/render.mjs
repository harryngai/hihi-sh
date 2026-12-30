// ---
// name: render.mjs
// description: Script render.mjs for hihi-promo-video.
// version: "1.0.0"
// updated: "2026.12.30"
// ---
import {createRequire} from 'node:module';
import {readFileSync, writeFileSync, mkdirSync, existsSync, lstatSync, mkdtempSync, realpathSync, renameSync, rmSync, unlinkSync} from 'node:fs';
import {resolve, dirname, join, relative, isAbsolute} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createHash, randomUUID} from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {parseArgs} from 'node:util';

const SKILL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export const escapeXML = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const requireSkill = createRequire(join(SKILL, 'package.json'));

export function dependency(project, name) {
  for (const require of [createRequire(join(project, 'package.json')), requireSkill]) {
    let location;
    try { location = require.resolve(name); }
    catch (error) { if (error.code === 'MODULE_NOT_FOUND') continue; throw error; }
    return require(location);
  }
  throw new Error(`Missing ${name}. Add it to the production project's dependencies and retain the lockfile.`);
}

function localFile(project, name) {
  if (typeof name !== 'string' || !name || isAbsolute(name)) throw new Error('Asset paths must be relative project paths.');
  const file = realpathSync(resolve(project, name));
  const rel = relative(realpathSync(project), file);
  if (rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) || rel === '..' || isAbsolute(rel)) {
    throw new Error(`Asset is outside the production project: ${name}`);
  }
  return file;
}

export function validateStory(story) {
  if (!story || typeof story !== 'object' || Array.isArray(story)) throw new Error('story.json must contain an object.');
  if (typeof story.title !== 'string' || !story.title.trim()) throw new Error('story.title is required.');
  for (const key of ['width', 'height']) {
    if (!Number.isInteger(story[key]) || story[key] < 2) throw new Error(`story.${key} must be an integer of at least 2.`);
  }
  for (const key of ['fps', 'duration']) {
    if (!Number.isFinite(story[key]) || story[key] <= 0) throw new Error(`story.${key} must be positive and finite.`);
  }
  const frames = story.duration * story.fps;
  if (!Number.isSafeInteger(Math.round(frames)) || Math.round(frames) < 1 || Math.abs(frames - Math.round(frames)) > 1e-6) {
    throw new Error('duration × fps must be a positive integer frame count.');
  }
  if (story.audio) throw new Error('This exporter is silent. Use or extend an audio-capable pipeline for story.audio.');
  if (!Array.isArray(story.scenes) || !story.scenes.length) throw new Error('story.scenes must contain at least one scene.');
  const ids = new Set();
  let end = 0;
  for (const scene of story.scenes) {
    if (!scene || typeof scene.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(scene.id) || ids.has(scene.id)) throw new Error('Scene IDs must be unique lowercase slugs.');
    ids.add(scene.id);
    if (![scene.start, scene.end, scene.sample].every(Number.isFinite)) throw new Error(`Invalid times in ${scene.id}.`);
    if (Math.abs(scene.start - end) > 1e-6 || scene.end <= scene.start) throw new Error(`Gap, overlap, or empty span at ${scene.id}.`);
    if (scene.sample < scene.start || scene.sample >= scene.end) throw new Error(`Sample must lie inside ${scene.id}.`);
    end = scene.end;
  }
  if (Math.abs(end - story.duration) > 1e-6) throw new Error('Scenes must cover the complete duration.');
  if (story.fonts !== undefined && !Array.isArray(story.fonts)) throw new Error('story.fonts must be an array.');
  if (story.qr) {
    if (!Number.isFinite(story.qr.time) || story.qr.time < 0 || story.qr.time >= story.duration || typeof story.qr.expected !== 'string' || !story.qr.expected) {
      throw new Error('story.qr needs a time inside the film and a nonempty expected destination.');
    }
    if (story.qr.widths !== undefined && (!Array.isArray(story.qr.widths) || !story.qr.widths.length || !story.qr.widths.every(w => Number.isInteger(w) && w >= 2))) {
      throw new Error('story.qr.widths must contain integer delivery widths of at least 2.');
    }
  }
  return Math.round(frames);
}

export async function readProject(directory) {
  const project = realpathSync(resolve(directory));
  const storyBytes = readFileSync(join(project, 'story.json'));
  const story = JSON.parse(storyBytes);
  const frameCount = validateStory(story);
  const dataFile = join(project, 'data.json');
  const dataBytes = existsSync(dataFile) ? readFileSync(dataFile) : Buffer.from('{}');
  const data = JSON.parse(dataBytes);
  if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('data.json must contain an object.');
  if (Object.hasOwn(data, 'story')) throw new Error('Keep story only in story.json; remove the duplicate from data.json.');
  data.story = story;
  const source = readFileSync(join(project, 'film.mjs'));
  const encoded = source.toString('base64');
  const module = await import(`data:text/javascript;base64,${encoded}`);
  if (typeof module.createFilm !== 'function') throw new Error('film.mjs must export createFilm(data).');
  const film = module.createFilm(data);
  if (!film || typeof film.frame !== 'function') throw new Error('createFilm must return an object with frame(time).');
  const fonts = (story.fonts || []).map(font => {
    if (!font || !font.family || !font.nativeFamily || !font.license) throw new Error('Every font needs family, nativeFamily, file, and license.');
    const file = localFile(project, font.file);
    const licenseFile = localFile(project, font.license);
    const bytes = readFileSync(file);
    return {...font, file, base64: bytes.toString('base64'), sha256: hash(bytes), weight: String(font.weight || '400'), style: font.style || 'normal', licenseText: readFileSync(licenseFile, 'utf8')};
  });
  return {project, story, data, film, fonts, frameCount, encoded,
    inputs: {story: hash(storyBytes), data: hash(dataBytes), film: hash(source),
      renderer: hash(readFileSync(fileURLToPath(import.meta.url))), player: hash(readFileSync(join(SKILL, 'assets/player.html'))),
      fonts: fonts.map(f => ({file: relative(project, f.file), sha256: f.sha256, licenseSha256: hash(f.licenseText)}))}};
}

const geometry = new Set('d transform x y x1 x2 y1 y2 cx cy r rx ry width height viewBox points opacity fill-opacity stroke-opacity stroke-width stroke-dasharray stroke-dashoffset font-size letter-spacing'.split(' '));
export function assertFrame(svg, label = 'frame') {
  if (typeof svg !== 'string' || !/^\s*<svg\b/.test(svg) || !/<\/svg>\s*$/.test(svg)) throw new Error(`${label}: frame() must return a complete SVG string.`);
  for (const match of svg.matchAll(/\b([\w:-]+)\s*=\s*(["'])(.*?)\2/gs)) {
    const [, name, , value] = match;
    if (geometry.has(name) && /(?:NaN|[+-]?Infinity)/.test(value)) throw new Error(`${label}: non-finite ${name}.`);
    if ((name === 'href' || name === 'xlink:href') && !/^(?:#|data:)/i.test(value)) throw new Error(`${label}: external href breaks offline rendering.`);
    if (/^on/i.test(name)) throw new Error(`${label}: SVG event handlers are outside the shared rendering contract.`);
  }
  if (/<(?:script|foreignObject)\b/i.test(svg) || /@import\b/i.test(svg)) throw new Error(`${label}: browser-only SVG content is unsupported.`);
  for (const match of svg.matchAll(/url\(\s*["']?([^\s)'";]+)/gi)) {
    if (!/^(?:#|data:)/i.test(match[1])) throw new Error(`${label}: external CSS URL breaks offline rendering.`);
  }
  return svg;
}

export function rasterizer(context) {
  const {Resvg} = dependency(context.project, '@resvg/resvg-js');
  const font = {fontFiles: context.fonts.map(f => f.file), loadSystemFonts: false,
    defaultFontFamily: context.story.defaultFontFamily || context.fonts[0]?.nativeFamily || 'sans-serif'};
  const renderSVG = (svg, width = context.story.width) => new Resvg(svg, {font, fitTo: {mode: 'width', value: width}}).render();
  function pngFromSVG(frame, time, width = context.story.width) {
    const svg = assertFrame(frame, `${time}s`);
    if (/<text\b/.test(svg) && !context.fonts.length) throw new Error('SVG text requires local fonts declared in story.fonts.');
    const rendered = renderSVG(svg, width);
    const expectedHeight = Math.round(context.story.height * width / context.story.width);
    if (rendered.width !== width || rendered.height !== expectedHeight) throw new Error(`SVG root dimensions disagree with story.json at ${time}s.`);
    return rendered.asPng();
  }
  return {renderSVG, pngFromSVG, png(time, width) { return pngFromSVG(context.film.frame(time), time, width); }};
}

export function executable(name, variable) {
  const file = process.env[variable] || name;
  const check = spawnSync(file, ['-version'], {encoding: 'utf8'});
  if (check.error || check.status !== 0) throw new Error(`Cannot run ${name}. Install it or set ${variable} to its executable path. ${check.error?.message || check.stderr?.trim() || ''}`);
  return file;
}

async function encode(context, png, output, ffmpeg) {
  const temporary = join(dirname(output), `.film-${randomUUID()}.mp4`);
  let child;
  try {
    child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'image2pipe', '-framerate', String(context.story.fps),
      '-c:v', 'png', '-i', 'pipe:0', '-an', '-c:v', 'libx264', '-preset', 'fast', '-crf', '19', '-pix_fmt', 'yuv420p',
      '-r', String(context.story.fps), '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-movflags', '+faststart', temporary], {stdio: ['pipe', 'ignore', 'pipe']});
    let stderr = '', streamError;
    child.stderr.on('data', bytes => { stderr = (stderr + bytes.toString()).slice(-8192); });
    child.stdin.on('error', error => { streamError = error; });
    // Attach completion handlers immediately so an early encoder failure cannot become unhandled.
    const done = new Promise(resolveDone => {
      child.once('error', error => resolveDone({error}));
      child.once('close', code => resolveDone({code}));
    });
    for (let index = 0; index < context.frameCount; index++) {
      if (streamError || child.exitCode !== null || child.stdin.destroyed) break;
      if (!child.stdin.write(png(index / context.story.fps))) {
        await Promise.race([once(child.stdin, 'drain').catch(error => { streamError = error; }), done]);
      }
      if (index % Math.max(1, Math.round(context.story.fps)) === 0) console.log(`Rendered ${(index / context.story.fps).toFixed(1)}s / ${context.story.duration}s`);
    }
    child.stdin.end();
    const result = await done;
    if (result.error || result.code !== 0 || streamError) throw new Error(`FFmpeg export failed: ${result.error?.message || stderr || streamError?.message || result.code}`);
    renameSync(temporary, output);
  } finally {
    if (child && child.exitCode === null) child.kill();
    rmSync(temporary, {force: true});
  }
}

const MANIFEST = 'render-manifest.json';
const namedOutput = file => /^(preview\.html|poster\.png|storyboard\.png|film\.mp4|stills\/[\w-]+\.png)$/.test(file);

function checkParents(directory) {
  for (let at = directory; ; at = dirname(at)) {
    const st = lstatSync(at, { throwIfNoEntry: false });
    if (st && !st.isDirectory()) throw new Error(`Not a real output directory: ${at}`);
    if (at === dirname(at)) break;
  }
}

function ownedOutputs(directory, wanted, force) {
  checkParents(directory);
  const path = join(directory, MANIFEST);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && (!force || !stat.isFile())) throw new Error('Use a new output directory or --force to replace an intact render.');
  const outputs = new Map();
  if (stat) {
    const bytes = readFileSync(path);
    const old = JSON.parse(bytes.toString('utf8'));
    if (old.renderer !== 'hihi-promo-video/1.0.0' || !Array.isArray(old.files)) throw new Error('Unrecognized render manifest.');
    for (const {file, sha256} of old.files) {
      if (!namedOutput(file) || !/^[a-f0-9]{64}$/.test(sha256) || outputs.has(file)) throw new Error('Invalid render manifest paths.');
      outputs.set(file, sha256);
    }
    outputs.set(MANIFEST, hash(bytes));
  }
  for (const file of new Set([...wanted, ...outputs.keys()])) {
    const target = join(directory, file);
    checkParents(dirname(target));
    const st = lstatSync(target, { throwIfNoEntry: false });
    if (st && (!st.isFile() || !outputs.has(file) || hash(readFileSync(target)) !== outputs.get(file))) {
      throw new Error(`Output is edited or unowned: ${file}`);
    }
  }
  return outputs;
}

export function publishOutputs(stage, directory, files, previous, rename = renameSync) {
  const changes = [];
  try {
    for (const file of new Set([...files.filter(f => f !== MANIFEST), ...[...previous.keys()].filter(f => f !== MANIFEST), MANIFEST])) {
      if (file !== MANIFEST && !namedOutput(file)) throw new Error('Invalid output path');
      const target = join(directory, file);
      const source = join(stage, file);
      checkParents(dirname(target));
      const st = lstatSync(target, { throwIfNoEntry: false });
      if (st && (!st.isFile() || hash(readFileSync(target)) !== previous.get(file))) throw new Error(`Output changed during this render: ${file}`);
      mkdirSync(dirname(target), { recursive: true });
      const old = st ? join(stage, `.rollback-${changes.length}`) : null;
      if (old) rename(target, old);
      const change = { target, old, installed: false };
      changes.push(change);
      if (files.includes(file)) { rename(source, target); change.installed = true; }
    }
  } catch (error) {
    const failures = [];
    for (const { target, old, installed } of changes.reverse()) {
      try {
        if (old) renameSync(old, target);
        else if (installed) unlinkSync(target);
      } catch (failed) { failures.push(failed); }
    }
    if (failures.length) {
      const blocked = new AggregateError([error, ...failures], `Output rollback was incomplete. Preserve the backups in ${stage}.`);
      blocked.keepStage = true;
      throw blocked;
    }
    throw error;
  }
}

async function main() {
  const {values} = parseArgs({options: {project: {type: 'string'}, out: {type: 'string'}, video: {type: 'boolean'}, force: {type: 'boolean'}, help: {type: 'boolean'}}});
  if (values.help) { console.log('render.mjs --project DIR [--out DIR] [--video] [--force]'); return; }
  if (!values.project) throw new Error('Pass --project with the production input directory.');
  const context = await readProject(values.project);
  const {story} = context;
  if (values.video && (story.width % 2 || story.height % 2)) throw new Error('YUV420 video requires even width and height.');
  const ffmpeg = values.video ? executable('ffmpeg', 'FFMPEG_BIN') : null;
  const out = resolve(values.out || join(context.project, 'output'));
  const files = ['preview.html', 'poster.png', 'storyboard.png', 'render-manifest.json', ...story.scenes.map(s => `stills/${s.id}.png`)];
  if (values.video) files.push('film.mp4');
  const previous = ownedOutputs(out, files, values.force);
  const {png, renderSVG} = rasterizer(context);
  const stills = story.scenes.map(scene => ({scene, bytes: png(scene.sample)}));
  const template = readFileSync(join(SKILL, 'assets/player.html'), 'utf8');
  const payload = {module: context.encoded, data: context.data,
    fonts: context.fonts.map(({family, weight, style, base64}) => ({family, weight, style, base64})),
    licenses: context.fonts.map(f => ({family: f.family, text: f.licenseText}))};
  const html = template.replace('__FILM_PAYLOAD__', () => JSON.stringify(payload).replaceAll('<', '\\u003c'));
  const cellWidth = 300, margin = 18, caption = context.fonts.length ? 34 : 0;
  const cellHeight = Math.round(story.height * cellWidth / story.width);
  const columns = Math.min(3, stills.length), rows = Math.ceil(stills.length / columns);
  const width = margin + columns * (cellWidth + margin), height = margin + rows * (cellHeight + caption + margin);
  const tiles = stills.map(({scene, bytes}, index) => {
    const x = margin + (index % columns) * (cellWidth + margin), y = margin + Math.floor(index / columns) * (cellHeight + caption + margin);
    const label = context.fonts.length ? `<text x="${x}" y="${y + cellHeight + 23}" font-size="15" fill="#eeeeee">${index + 1}. ${escapeXML(scene.id)} · ${scene.sample}s</text>` : '';
    return `<image x="${x}" y="${y}" width="${cellWidth}" height="${cellHeight}" href="data:image/png;base64,${bytes.toString('base64')}"/>${label}`;
  }).join('');
  const storyboard = renderSVG(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#17191d"/>${tiles}</svg>`, width).asPng();
  checkParents(dirname(out));
  mkdirSync(dirname(out), { recursive: true });
  const stage = mkdtempSync(join(dirname(out), '.promo-render-'));
  let keepStage = false;
  try {
    mkdirSync(join(stage, 'stills'));
    writeFileSync(join(stage, 'preview.html'), html);
    writeFileSync(join(stage, 'poster.png'), stills[0].bytes);
    writeFileSync(join(stage, 'storyboard.png'), storyboard);
    for (const {scene, bytes} of stills) writeFileSync(join(stage, 'stills', `${scene.id}.png`), bytes);
    if (values.video) await encode(context, png, join(stage, 'film.mp4'), ffmpeg);
    const manifest = {renderer: 'hihi-promo-video/1.0.0', created: new Date().toISOString(),
      story: {title: story.title, width: story.width, height: story.height, fps: story.fps, duration: story.duration, frames: context.frameCount},
      inputs: context.inputs, files: files.filter(f => f !== MANIFEST).map(file => ({file, sha256: hash(readFileSync(join(stage, file)))}))};
    writeFileSync(join(stage, MANIFEST), JSON.stringify(manifest, null, 2) + '\n');
    publishOutputs(stage, out, files, previous);
  } catch (error) {
    keepStage = error.keepStage === true;
    throw error;
  } finally {
    if (!keepStage) rmSync(stage, { recursive: true, force: true });
  }
  console.log(`Created ${values.video ? 'video, ' : ''}offline preview, poster, and ${stills.length} scene stills in ${out}`);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
