// 公開外鏈巡檢：只讀、低頻、限時、不帶任何身分。只有 dead 與 blocked-private 讓流程失敗。
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP, BlockList } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const UA = 'site-quality-check/1.0';
const FAILING = new Set(['dead', 'blocked-private']);
const LOGIN_HOSTS = new Set(['accounts.google.com', 'login.microsoftonline.com', 'login.live.com']);

const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]]) blocked.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) blocked.addSubnet(net, bits, 'ipv6');

export function isPrivateAddress(ip) {
  return blocked.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
}

async function isPrivateUrl(u, lookup) {
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (isIP(host)) return isPrivateAddress(host);
  return (await lookup(host, { all: true })).some((a) => isPrivateAddress(a.address));
}

// 只看 User-agent: * 的 Disallow 前綴
async function robotsDisallows(u, fetch, timeout) {
  try {
    const r = await fetch(u.origin + '/robots.txt', { method: 'GET', redirect: 'manual', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(timeout) });
    if (r.status !== 200) return false;
    let mine = false, inAgents = false;
    for (const line of (await r.text()).split('\n')) {
      const [, key, value] = line.match(/^\s*([a-z-]+)\s*:\s*([^#]*)/i) || [];
      if (!key) continue;
      if (key.toLowerCase() === 'user-agent') { mine = (inAgents && mine) || value.trim() === '*'; inAgents = true; continue; }
      inAgents = false;
      if (mine && key.toLowerCase() === 'disallow' && value.trim() && u.pathname.startsWith(value.trim())) return true;
    }
  } catch { /* robots.txt 讀不到就照常檢查 */ }
  return false;
}

export async function checkUrl(url, { fetch = globalThis.fetch, lookup = dnsLookup, timeout = 10000 } = {}) {
  let u = new URL(url);
  const done = (category, status) => ({ url, category, status: status ?? null, final: u.href });
  try {
    for (let hop = 0; hop <= 5; hop++) {
      if (!/^https?:$/.test(u.protocol) || await isPrivateUrl(u, lookup)) return done('blocked-private');
      if (LOGIN_HOSTS.has(u.hostname)) return done('requires-login');
      if (await robotsDisallows(u, fetch, timeout)) return done('robots-disallowed');
      const request = (method) => fetch(u.href, { method, redirect: 'manual', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(timeout) });
      let r = await request('HEAD');
      if (r.status === 405 || r.status === 501) r = await request('GET');
      await r.body?.cancel();
      const s = r.status, to = r.headers.get('location');
      if (s >= 300 && s < 400 && to) { u = new URL(to, u); continue; }
      if (s >= 200 && s < 300) return done('ok', s);
      if (s === 404 || s === 410) return done('dead', s);
      if (s === 401 || s === 403) return done('restricted', s);
      if (s === 429) return done('rate-limited', s);
      return done(s >= 500 ? 'server-error' : 'other-status', s);
    }
    return done('redirect-loop');
  } catch (e) {
    if (e.name === 'TimeoutError' || e.name === 'AbortError') return done('timeout');
    if (e.code === 'ENOTFOUND' || e.cause?.code === 'ENOTFOUND') return done('dead');
    return { ...done('network-error'), detail: e.cause?.code || e.code || e.name };
  }
}

export function collectLinks(root = ROOT) {
  const data = JSON.parse(readFileSync(path.join(root, 'tools.json'), 'utf8'));
  const found = [
    ...data.tools.flatMap((t) => t.actions.map((a) => a.href)),
    ...(data.showcase || []).map((s) => s.href)
  ];
  for (const f of readdirSync(path.join(root, 'articles'))) {
    const html = readFileSync(path.join(root, 'articles', f), 'utf8');
    found.push(...[...html.matchAll(/<a\b[^>]*\shref="(https?:[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&')));
  }
  return [...new Set(found.filter((h) => /^https?:\/\//.test(h)))];
}

async function main(argv) {
  const opt = (name, dflt) => { const i = argv.indexOf(name); return i < 0 ? dflt : argv[i + 1]; };
  const urls = opt('--input') ? JSON.parse(readFileSync(opt('--input'), 'utf8')) : collectLinks();
  const out = opt('--out', path.join(process.env.DISPATCH_ACCEPTANCE_DIR || path.join(ROOT, 'reports'), 'link-report.json'));
  const results = [];
  for (const url of urls) {
    results.push(await checkUrl(url));
    console.log(results.at(-1).category.padEnd(18), url);
    if (!opt('--input')) await new Promise((r) => setTimeout(r, 1000));
  }
  mkdirSync(path.dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify({ site: 'ai-tool-hub', checkedAt: new Date().toISOString(), results }, null, 2) + '\n');
  process.exitCode = results.some((r) => FAILING.has(r.category)) ? 1 : 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
