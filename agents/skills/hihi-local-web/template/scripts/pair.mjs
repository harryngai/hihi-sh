#!/usr/bin/env node
// ---
// name: pair.mjs
// description: Localhost pairing CLI printing one-time TOTP and pairing URL QR codes (qrencode first, half-block UTF-8 fallback).
// version: 1.0.0
// updated: 2026.12.30
// upstream: hihi-local-web/template/scripts/pair.mjs
// ---
import { renderTerminalBest } from '../lib/qr.mjs';

const port = Number(process.env.APP_PORT || 8790);
const pairPath = process.env.APP_PAIR_PATH || '/v1/pair';
const cfUrl = String(process.env.APP_CF_URL || '').trim().replace(/\/+$/, '');
const base = `http://127.0.0.1:${port}`;
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = {
  reset: useColor ? '\x1b[0m' : '',
  bold: useColor ? '\x1b[1m' : '',
  accent: useColor ? '\x1b[1;35m' : '',
  blue: useColor ? '\x1b[1;34m' : '',
  cyan: useColor ? '\x1b[1;36m' : '',
  yellow: useColor ? '\x1b[1;33m' : '',
  dim: useColor ? '\x1b[2m' : '',
};

async function main() {
  const healthRes = await fetch(`${base}/_local/health`);
  if (!healthRes.ok) throw new Error(`Health check failed (${healthRes.status}) on ${base}`);
  const health = await healthRes.json();

  if ((cfUrl || process.argv.includes('--totp')) && !health.totpConfirmed && health.totpUri) {
    console.log(`\n${c.accent}[pair]${c.reset} ${c.bold}Step 1:${c.reset} Scan once with your Authenticator app ${c.dim}(2FA — required for tunnel access)${c.reset}`);
    console.log(`  ${c.blue}qr link${c.reset} : ${c.cyan}${base}/_local/qr?u=${encodeURIComponent(health.totpUri)}${c.reset}`);
    console.log(`  ${c.blue}secret${c.reset}  : ${c.yellow}${health.totpSecret}${c.reset}`);
    console.log('\n' + renderTerminalBest(health.totpUri) + '\n');
  }

  const pairRes = await fetch(`${base}/_local/pair`, { method: 'POST' });
  if (!pairRes.ok) throw new Error(`Pairing request failed (${pairRes.status})`);
  const { token, expiresAt } = await pairRes.json();

  const localUrl = `${base}${pairPath}?t=${token}`;
  const publicUrl = cfUrl ? `${cfUrl}${pairPath}?t=${token}` : '';
  const qrTarget = publicUrl || localUrl;

  const label = publicUrl ? `${c.yellow}tunnel (TOTP required)${c.reset}` : `${c.dim}local/LAN (token only, no TOTP)${c.reset}`;
  console.log(`${c.accent}[pair]${c.reset} Open ${label} pairing link ${c.dim}(single-use, expires ${expiresAt})${c.reset}`);
  console.log(`  ${c.blue}local${c.reset}   : ${c.cyan}${localUrl}${c.reset}`);
  if (publicUrl) console.log(`  ${c.blue}tunnel${c.reset}  : ${c.cyan}${publicUrl}${c.reset}`);
  console.log(`  ${c.blue}qr link${c.reset} : ${c.cyan}${base}/_local/qr?u=${encodeURIComponent(qrTarget)}${c.reset}`);
  console.log('\n' + renderTerminalBest(qrTarget) + '\n');
}

main().catch((err) => {
  console.error(`[pair] error: ${err.message}`);
  process.exit(1);
});
