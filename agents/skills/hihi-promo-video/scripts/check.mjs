// ---
// name: check.mjs
// description: Script check.mjs for hihi-promo-video.
// version: "1.0.0"
// updated: "2026.12.30"
// ---
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {resolve, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {readProject, rasterizer, dependency, executable, hash} from './render.mjs';

function insist(condition, message) { if (!condition) throw new Error(message); }

function run(file, args, options = {}) {
  const result = spawnSync(file, args, {encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, ...options});
  if (result.error || result.status !== 0) throw new Error(`${file} failed: ${result.error?.message || String(result.stderr).slice(-2000)}`);
  return result.stdout;
}

async function browserCheck(context, out) {
  const {chromium} = dependency(context.project, 'playwright');
  const browser = await chromium.launch({headless: true});
  const requests = [], errors = [], warnings = [];
  let taggedCopy = 0;
  const monitor = page => {
    page.on('request', request => { if (/^(?:https?|wss?):/i.test(request.url())) requests.push(request.url()); });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  };
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 850}, reducedMotion: 'reduce'});
    monitor(page);
    await page.goto(pathToFileURL(join(out, 'preview.html')).href);
    await page.evaluate(async () => { if (!window.promoFilm) throw new Error('Preview API not found.'); await window.promoFilm.ready; });
    insist(!await page.evaluate(() => window.promoFilm.playing), 'Reduced-motion preview must start paused.');
    const loadedFonts = await page.evaluate(() => window.promoFilm.fonts.every(font => document.fonts.check(`${font.style} ${font.weight} 16px "${font.family}"`)));
    insist(loadedFonts, 'An embedded browser font did not load.');
    for (const scene of context.story.scenes) {
      await page.evaluate(time => window.promoFilm.seek(time), scene.sample);
      const result = await page.evaluate(() => {
        const svg = document.querySelector('#stage > svg');
        if (!svg) throw new Error('Root SVG missing.');
        const bounds = svg.getBoundingClientRect();
        const copy = [...svg.querySelectorAll('[data-check="copy"]')];
        const clipped = copy.filter(node => {
          for (let parent = node; parent && parent !== svg; parent = parent.parentElement) {
            const style = getComputedStyle(parent);
            if (Number(style.opacity) < .01 || style.display === 'none' || style.visibility === 'hidden') return false;
          }
          const box = node.getBoundingClientRect();
          return box.width > 0 && box.height > 0 && (box.left < bounds.left - 1 || box.right > bounds.right + 1 || box.top < bounds.top - 1 || box.bottom > bounds.bottom + 1);
        }).map(node => node.textContent);
        return {count: copy.length, clipped};
      });
      taggedCopy += result.count;
      insist(!result.clipped.length, `Critical copy is clipped in ${scene.id}: ${result.clipped.join(', ')}`);
    }
    if (!taggedCopy) warnings.push('No data-check="copy" elements were found; critical-copy clipping requires manual review.');
    for (const width of [320, 390, 768]) {
      await page.setViewportSize({width, height: 900});
      insist(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), `Preview overflows at ${width}px.`);
    }
    await page.evaluate(() => window.promoFilm.seek(0));
    await page.locator('body').click({position: {x: 1, y: 1}});
    await page.keyboard.press('Space');
    insist(await page.evaluate(() => window.promoFilm.playing), 'Space did not start playback.');
    await page.keyboard.press('Space');
    insist(!await page.evaluate(() => window.promoFilm.playing), 'Space did not pause playback.');
    const seekTime = Math.min(context.story.duration / 2, (context.frameCount - 1) / context.story.fps);
    await page.locator('#seek').evaluate((input, time) => { input.value = String(time); input.dispatchEvent(new Event('input', {bubbles: true})); }, seekTime);
    insist(Math.abs(await page.evaluate(() => window.promoFilm.time) - seekTime) <= 1 / context.story.fps, 'Scrubbing did not update time.');
    await page.locator('body').click({position: {x: 1, y: 1}});
    await page.keyboard.press('ArrowLeft');
    insist(!await page.evaluate(() => window.promoFilm.playing), 'Arrow seeking should pause for review.');
    await page.keyboard.press('r');
    insist(await page.evaluate(() => window.promoFilm.playing), 'Replay did not start playback.');
    await page.locator('#toggle').click();
    insist(!await page.evaluate(() => window.promoFilm.playing), 'Pause button did not pause.');
    await page.close();
    const normal = await browser.newPage({reducedMotion: 'no-preference'});
    monitor(normal);
    await normal.goto(pathToFileURL(join(out, 'preview.html')).href);
    await normal.evaluate(async () => { await window.promoFilm.ready; });
    insist(await normal.evaluate(() => window.promoFilm.playing), 'Normal-motion preview did not start playback.');
    await normal.close();
    insist(!requests.length, `Preview made unexpected network requests: ${requests.join(', ')}`);
    insist(!errors.length, `Preview errors: ${errors.join('; ')}`);
    return {status: 'passed', scenes: context.story.scenes.length, taggedCopy, widths: [320, 390, 768], fonts: context.fonts.length, networkRequests: requests.length, errors, warnings};
  } finally { await browser.close(); }
}

function videoCheck(context, out) {
  const ffprobe = executable('ffprobe', 'FFPROBE_BIN'), ffmpeg = executable('ffmpeg', 'FFMPEG_BIN');
  const file = join(out, 'film.mp4');
  const metadata = JSON.parse(run(ffprobe, ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file]));
  const streams = metadata.streams.filter(stream => stream.codec_type === 'video');
  insist(streams.length === 1, 'Expected exactly one video stream.');
  const stream = streams[0];
  const [numerator, denominator] = stream.avg_frame_rate.split('/').map(Number);
  insist(stream.width === context.story.width && stream.height === context.story.height, 'Encoded dimensions do not match story.json.');
  insist(Math.abs(numerator / denominator - context.story.fps) < 1e-4, 'Encoded frame rate does not match story.json.');
  insist(Number(stream.nb_read_frames) === context.frameCount, 'Encoded frame count does not match story.json.');
  insist(Math.abs(Number(metadata.format.duration) - context.story.duration) <= 1 / context.story.fps, 'Encoded duration does not match story.json.');
  insist(stream.codec_name === 'h264' && stream.pix_fmt === 'yuv420p', 'Expected H.264 YUV420 video.');
  insist(!metadata.streams.some(s => s.codec_type === 'audio'), 'Bundled exporter output should be silent.');
  run(ffmpeg, ['-hide_banner', '-v', 'error', '-xerror', '-i', file, '-map', '0:v:0', '-f', 'null', '-']);
  const qr = [];
  if (context.story.qr) {
    const imported = dependency(context.project, 'jsqr');
    const jsQR = imported.default || imported;
    const record = context.story.qr;
    const widths = record.widths || [...new Set([context.story.width, Math.max(2, Math.round(context.story.width / 2)), Math.max(2, Math.round(context.story.width / 3))])];
    mkdirSync(join(out, 'qr-checks'), {recursive: true});
    for (const width of widths) {
      const height = Math.round(context.story.height * width / context.story.width);
      const bytes = run(ffmpeg, ['-v', 'error', '-i', file, '-ss', String(record.time), '-frames:v', '1', '-vf', `scale=${width}:${height}`, '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'], {encoding: null, maxBuffer: width * height * 4 + 1024 * 1024});
      insist(bytes.length === width * height * 4, `Could not extract the encoded QR frame at ${width}px.`);
      const code = jsQR(new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength), width, height, {inversionAttempts: 'attemptBoth'});
      insist(code?.data === record.expected, `Encoded QR at ${width}px decoded to ${code?.data || '(nothing)'}.`);
      const image = join(out, 'qr-checks', `${width}.png`);
      run(ffmpeg, ['-v', 'error', '-y', '-i', file, '-ss', String(record.time), '-frames:v', '1', '-vf', `scale=${width}:${height}`, image]);
      qr.push({width, height, time: record.time, destination: code.data});
    }
  }
  return {status: 'passed', width: stream.width, height: stream.height, fps: numerator / denominator, frames: Number(stream.nb_read_frames), duration: Number(metadata.format.duration), fullDecode: true, qr};
}

async function main() {
  const {values} = parseArgs({options: {project: {type: 'string'}, out: {type: 'string'}, browser: {type: 'boolean'}, video: {type: 'boolean'}, 'all-frames': {type: 'boolean'}, help: {type: 'boolean'}}});
  if (values.help) { console.log('check.mjs --project DIR [--out DIR] [--browser] [--video] [--all-frames]'); return; }
  if (!values.project) throw new Error('Pass --project with the production input directory.');
  const project = resolve(values.project), out = resolve(values.out || join(project, 'output'));
  const report = {created: new Date().toISOString(), native: {status: 'not run'}, browser: {status: 'not requested'}, video: {status: 'not requested'}, warnings: [], failures: []};
  let context;
  try {
    context = await readProject(project);
    const {pngFromSVG} = rasterizer(context);
    const last = (context.frameCount - 1) / context.story.fps;
    const times = new Set([0, last]);
    if (values['all-frames']) {
      for (let index = 0; index < context.frameCount; index++) times.add(index / context.story.fps);
    } else {
      for (let t = 0; t < context.story.duration; t++) times.add(Math.min(last, t));
      for (const scene of context.story.scenes) [scene.start, scene.sample, Math.max(scene.start, scene.end - 1 / context.story.fps)].forEach(t => times.add(Math.min(last, t)));
    }
    for (const time of times) {
      const first = context.film.frame(time);
      insist(first === context.film.frame(time), `frame(${time}) is not deterministic.`);
      pngFromSVG(first, time);
    }
    report.native = {status: 'passed', sampledFrames: times.size, allFrames: Boolean(values['all-frames']), inputs: context.inputs};
    const manifest = JSON.parse(readFileSync(join(out, 'render-manifest.json'), 'utf8'));
    insist(JSON.stringify(manifest.inputs) === JSON.stringify(context.inputs), 'Outputs are stale; rebuild after changing source inputs.');
    if (values.video) insist(manifest.files.some(record => record.file === 'film.mp4'), 'The current render did not export video; rebuild with --video.');
    for (const record of manifest.files) {
      insist(hash(readFileSync(join(out, record.file))) === record.sha256, `Output differs from its render manifest: ${record.file}`);
    }
    if (context.story.fonts?.length === 0 || !context.story.fonts) report.warnings.push('No embedded fonts: this is suitable only for films without SVG text.');
  } catch (error) {
    report.native = {status: 'failed', message: error.message};
    report.failures.push(`Native/source check: ${error.message}`);
  }
  if (context && values.browser) {
    try { report.browser = await browserCheck(context, out); }
    catch (error) { report.browser = {status: 'failed', message: error.message}; report.failures.push(`Browser check: ${error.message}`); }
  }
  if (context && values.video) {
    try { report.video = videoCheck(context, out); }
    catch (error) { report.video = {status: 'failed', message: error.message}; report.failures.push(`Video check: ${error.message}`); }
  }
  mkdirSync(out, {recursive: true});
  writeFileSync(join(out, 'check-report.json'), JSON.stringify(report, null, 2) + '\n');
  if (report.failures.length) throw new Error(report.failures.join('\n'));
  console.log(`Checks passed. Browser: ${report.browser.status}. Video: ${report.video.status}. Report: ${join(out, 'check-report.json')}`);
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
