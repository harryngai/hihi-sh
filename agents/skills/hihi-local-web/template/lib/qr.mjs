// ---
// name: qr.mjs
// description: Zero-dependency ISO 18004 QR generator (ECC-L, V1-V9) with SVG, compact half-block terminal, and qrencode-first helpers.
// version: 1.0.0
// updated: 2026.12.30
// upstream: hihi-local-web/template/lib/qr.mjs
// ---
import { execFileSync } from 'node:child_process';

const DATA_CW = [0, 19, 34, 55, 80, 108, 136, 156, 194, 232];
const ECC_CW = [0, 7, 10, 15, 20, 26, 18, 20, 24, 30];
const BLOCKS = [0, 1, 1, 1, 1, 1, 2, 2, 2, 2];
const ALIGN = [[], [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46]];

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  GF_EXP[i] = x;
  GF_EXP[i + 255] = x;
  GF_LOG[x] = i;
  x = (x << 1) ^ (x & 0x80 ? 0x11d : 0);
}

const gfMul = (a, b) => (a && b ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0);

function rsPoly(deg) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < deg; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly.subarray(1); // omit leading 1
}

function rsEcc(data, deg) {
  const gen = rsPoly(deg);
  const rem = new Uint8Array(deg);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    rem.copyWithin(0, 1);
    rem[deg - 1] = 0;
    for (let j = 0; j < deg; j++) rem[j] ^= gfMul(gen[j], factor);
  }
  return rem;
}

function encodeCodewords(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  let ver = 0;
  for (let v = 1; v <= 9; v++) {
    if (4 + 8 + bytes.length * 8 <= DATA_CW[v] * 8) {
      ver = v;
      break;
    }
  }
  if (!ver) throw new Error(`QR payload too long (${bytes.length} bytes, max 230)`);

  const totalData = DATA_CW[ver];
  const bits = [];
  const pushBits = (val, n) => {
    for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const capBits = totalData * 8;
  pushBits(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  for (let toggle = 0; bits.length < capBits; toggle ^= 1) {
    pushBits(toggle ? 0x11 : 0xec, 8);
  }

  const dataBytes = new Uint8Array(totalData);
  for (let i = 0; i < totalData; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
    dataBytes[i] = b;
  }

  const nBlk = BLOCKS[ver];
  const eccLen = ECC_CW[ver];
  const baseLen = Math.floor(totalData / nBlk);
  const extra = totalData % nBlk;
  const dataBlocks = [];
  const eccBlocks = [];
  for (let i = 0, off = 0; i < nBlk; i++) {
    const len = baseLen + (i >= nBlk - extra ? 1 : 0);
    const blk = dataBytes.subarray(off, off + len);
    off += len;
    dataBlocks.push(blk);
    eccBlocks.push(rsEcc(blk, eccLen));
  }

  const out = [];
  const maxDataLen = baseLen + (extra > 0 ? 1 : 0);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) out.push(blk[i]);
  }
  for (let i = 0; i < eccLen; i++) {
    for (const ecc of eccBlocks) out.push(ecc[i]);
  }
  return { ver, codewords: out };
}

function maskCond(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function penalty(grid) {
  const n = grid.length;
  let score = 0;
  let dark = 0;
  for (let r = 0; r < n; r++) {
    let runH = 1;
    let runV = 1;
    for (let c = 0; c < n; c++) {
      dark += grid[r][c];
      if (c > 0) {
        if (grid[r][c] === grid[r][c - 1]) runH++;
        else { if (runH >= 5) score += runH - 2; runH = 1; }
        if (grid[c][r] === grid[c - 1][r]) runV++;
        else { if (runV >= 5) score += runV - 2; runV = 1; }
      }
      if (r < n - 1 && c < n - 1) {
        const v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
      }
    }
    if (runH >= 5) score += runH - 2;
    if (runV >= 5) score += runV - 2;
  }
  const pct = Math.abs((dark * 100) / (n * n) - 50);
  score += Math.floor(pct / 5) * 10;
  return score;
}

export function buildMatrix(text) {
  const { ver, codewords } = encodeCodewords(text);
  const size = ver * 4 + 17;
  const grid = Array.from({ length: size }, () => new Uint8Array(size));
  const fixed = Array.from({ length: size }, () => new Uint8Array(size));

  const put = (r, c, v) => {
    if (r >= 0 && r < size && c >= 0 && c < size) {
      grid[r][c] = v ? 1 : 0;
      fixed[r][c] = 1;
    }
  };

  // Finder patterns + 1-module separators
  const finder = (r0, c0) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const d = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        put(r0 + dr, c0 + dc, d === 0 || d === 1 || d === 3);
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);

  // Alignment patterns
  for (const r of ALIGN[ver]) {
    for (const c of ALIGN[ver]) {
      if (fixed[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          put(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }

  // Timing patterns & dark module
  for (let i = 8; i < size - 8; i++) {
    put(6, i, i % 2 === 0);
    put(i, 6, i % 2 === 0);
  }
  put(size - 8, 8, 1);

  // Reserve format areas
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      fixed[8][i] = 1;
      fixed[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    fixed[8][size - 1 - i] = 1;
    if (i < 7) fixed[size - 1 - i][8] = 1;
  }

  // Version info (V7-V9)
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const vbits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = (vbits >>> i) & 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      put(a, b, bit);
      put(b, a, bit);
    }
  }

  // Place data & ECC bits
  const totalBits = codewords.length * 8;
  let bitIdx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const up = ((right + 1) & 2) === 0;
        const r = up ? size - 1 - vert : vert;
        if (!fixed[r][c]) {
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          grid[r][c] = bit;
        }
      }
    }
  }

  // Choose lowest-penalty mask
  let bestMask = 0;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const candidate = grid.map((row, r) => row.map((v, c) => (fixed[r][c] ? v : v ^ (maskCond(m, r, c) ? 1 : 0))));
    const sc = penalty(candidate);
    if (sc < bestScore) {
      bestScore = sc;
      bestMask = m;
    }
  }

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (!fixed[r][c] && maskCond(bestMask, r, c)) grid[r][c] ^= 1;
    }
  }

  // Format bits (ECC-L = 01)
  const fmtData = (0b01 << 3) | bestMask;
  let fmtRem = fmtData;
  for (let i = 0; i < 10; i++) fmtRem = (fmtRem << 1) ^ ((fmtRem >>> 9) * 0x537);
  const fmt = ((fmtData << 10) | fmtRem) ^ 0x5412;
  for (let i = 0; i <= 5; i++) put(8, i, (fmt >>> i) & 1);
  put(8, 7, (fmt >>> 6) & 1);
  put(8, 8, (fmt >>> 7) & 1);
  put(7, 8, (fmt >>> 8) & 1);
  for (let i = 9; i < 15; i++) put(14 - i, 8, (fmt >>> i) & 1);
  for (let i = 0; i < 8; i++) put(size - 1 - i, 8, (fmt >>> i) & 1);
  for (let i = 8; i < 15; i++) put(8, size - 15 + i, (fmt >>> i) & 1);

  return grid;
}

export function renderSvg(text, { pad = 4, size = 240 } = {}) {
  const m = buildMatrix(text);
  const n = m.length;
  const full = n + pad * 2;
  let rects = '';
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (m[r][c] === 1) rects += `<rect x="${c + pad}" y="${r + pad}" width="1" height="1"/>`;
    }
  }
  const dim = size > 0 ? ` width="${size}" height="${size}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}"${dim} shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="#fff"/><g fill="#000">${rects}</g></svg>`;
}

export function renderTerminal(text, { pad = 2 } = {}) {
  const m = buildMatrix(text);
  const n = m.length;
  const full = n + pad * 2;
  const isDark = (r, c) => (
    r >= pad && c >= pad && r < n + pad && c < n + pad ? m[r - pad][c - pad] === 1 : false
  );
  const lines = [];
  for (let r = 0; r < full; r += 2) {
    let row = '\x1b[40;37;1m';
    for (let c = 0; c < full; c++) {
      const topWhite = !isDark(r, c);
      const botWhite = r + 1 < full ? !isDark(r + 1, c) : true;
      row += topWhite && botWhite ? '█' : topWhite ? '▀' : botWhite ? '▄' : ' ';
    }
    lines.push(`${row}\x1b[0m`);
  }
  return lines.join('\n');
}

export function renderTerminalBest(text, { extraCommands = [], pad = 2, execFileSyncImpl = execFileSync } = {}) {
  const candidates = [
    ['qrencode', ['-t', 'UTF8', '-m', String(pad), String(text)]],
    ...extraCommands,
  ];
  for (const [cmd, args] of candidates) {
    try {
      const out = execFileSyncImpl(cmd, args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
      const trimmed = String(out || '').trimEnd();
      if (trimmed) return trimmed;
    } catch {}
  }
  return renderTerminal(text, { pad });
}
