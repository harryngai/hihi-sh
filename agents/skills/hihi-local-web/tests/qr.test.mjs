import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildMatrix, renderSvg, renderTerminal, renderTerminalBest } from '../template/lib/qr.mjs';

describe('qr.mjs ISO 18004 generator', () => {
  it('generates valid matrices across V1-V9 and rejects >230 bytes', () => {
    for (const [len, expectedSize] of [[10, 21], [30, 25], [100, 37], [230, 53]]) {
      const m = buildMatrix('a'.repeat(len));
      assert.equal(m.length, expectedSize);
      assert.equal(m[0].length, expectedSize);
      // Top-left finder outer dark ring & center dark module
      assert.equal(m[0][0], 1);
      assert.equal(m[3][3], 1);
      assert.equal(m[1][1], 0);
      // Timing pattern
      assert.equal(m[6][8], 1);
      assert.equal(m[6][9], 0);
      // Dark module
      assert.equal(m[expectedSize - 8][8], 1);
    }
    assert.throws(() => buildMatrix('x'.repeat(231)), /too long/);
  });

  it('renders crisp SVG and compact half-block terminal QR', () => {
    const svg = renderSvg('https://example.test/v1/pair?t=abc', { pad: 4, size: 240 });
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    assert.match(svg, /<rect /);
    assert.match(svg, /shape-rendering="crispEdges"/);

    const term = renderTerminal('https://example.test/v1/pair?t=abc', { pad: 2 });
    const rows = term.split('\n');
    const m = buildMatrix('https://example.test/v1/pair?t=abc');
    const full = m.length + 4;
    assert.equal(rows.length, Math.ceil(full / 2));
    assert.match(term, /[▀▄█]/);
  });

  it('prioritizes qrencode -t UTF8 -m 2 and falls back to renderTerminal', () => {
    const calls = [];
    const out = renderTerminalBest('https://example.test', {
      pad: 2,
      execFileSyncImpl(cmd, args) {
        calls.push([cmd, args]);
        return 'MOCK_QRENCODE_UTF8\n';
      },
    });
    assert.equal(out, 'MOCK_QRENCODE_UTF8');
    assert.deepEqual(calls[0], ['qrencode', ['-t', 'UTF8', '-m', '2', 'https://example.test']]);

    const fallback = renderTerminalBest('https://example.test', {
      pad: 2,
      execFileSyncImpl() {
        throw new Error('ENOENT');
      },
    });
    assert.equal(fallback, renderTerminal('https://example.test', { pad: 2 }));
  });
});
