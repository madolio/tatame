// Tela offline dos dois service workers diante do redirecionamento 308 do Cloudflare Pages (/offline.html → /offline,
// /aluno/offline.html → /aluno/offline; conferido no staging real em 26/11/2026). Defeito encontrado no staging: o SW
// guardava a resposta redirecionada e a usava como documento da navegação offline; o navegador recusava (net::ERR_FAILED).
// Aqui o Worker real (_worker.js) responde por HTTP local, com os arquivos de web/ servidos como no Pages (tests/pages_urls.mjs),
// e cada sw.js roda num contexto próprio com Cache Storage simulado. Nada remoto.
//   node tests/sw_offline.mjs
import assert from 'node:assert';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { pagesPath, redirect308 } from './pages_urls.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = path.join(ROOT, 'web');
const W = (await import('../web/_worker.js')).default;
const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let missing = null;   // caminho que o "Pages" passa a responder 404 (tela offline ausente numa publicação quebrada)
const env = { DB, ASSETS: { fetch: async req => {
  const u = new URL(req.url); const pp = pagesPath(u.pathname, p => fs.existsSync(path.join(WEB, p)));
  if (pp.redirect) return redirect308(pp.redirect, u.search);
  const f = path.join(WEB, pp.file);
  if (pp.file === missing || !fs.existsSync(f) || !fs.statSync(f).isFile() || f.endsWith('_worker.js')) return new Response('nf', { status: 404 });
  return new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' } });
} } };
const server = http.createServer(async (req, res) => {
  const r = await W.fetch(new Request('http://127.0.0.1' + req.url, { method: req.method, headers: req.headers }), env);
  const h = {}; r.headers.forEach((v, k) => { h[k] = v; }); res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;

let fails = 0;
const step = async (name, fn) => { try { await fn(); console.log('ok  ', name); } catch (e) { fails++; console.log('FAIL', name, '\n    ', e.message.split('\n').slice(0, 4).join(' | ')); } };

// Cache Storage mínimo, com a semântica que importa aqui: guarda o objeto Response como veio (inclusive "redirected"),
// match devolve um clone, match com cacheName procura só naquele cache. addAll recusa resposta não-ok, como o navegador.
function makeCaches(realFetch) {
  const store = new Map();
  const key = r => new URL(typeof r === 'string' ? r : r.url, BASE).pathname;
  const cache = name => ({
    async put(r, res) { store.get(name).set(key(r), res); },
    async addAll(reqs) { for (const r of reqs) { const res = await realFetch(r); if (!res.ok) throw new TypeError('addAll: ' + res.status); store.get(name).set(key(r), res); } },
    async keys() { return [...store.get(name).keys()].map(p => ({ url: BASE + p })); }
  });
  return {
    store,
    async open(n) { if (!store.has(n)) store.set(n, new Map()); return cache(n); },
    async keys() { return [...store.keys()]; },
    async delete(n) { return store.delete(n); },
    async match(r, o = {}) {
      for (const [n, m] of store) { if (o.cacheName && n !== o.cacheName) continue; const res = m.get(key(r)); if (res) return res.clone(); }
      return undefined;
    }
  };
}

// Carrega um sw.js num contexto isolado. "net" controla a rede: 'on' usa o servidor local; 'off' falha como sem conexão.
function loadSW(source, scope) {
  const handlers = {};
  const net = { mode: 'on' };
  const toReq = r => (r instanceof Request ? r : new Request(new URL(typeof r === 'string' ? r : r.url, BASE)));
  const doFetch = async r => { if (net.mode === 'off') throw new TypeError('Failed to fetch'); return fetch(toReq(r)); };
  const caches = makeCaches(doFetch);
  const Req = class extends Request { constructor(u, o = {}) { const { cache, ...rest } = o; super(new URL(typeof u === 'string' ? u : u.url, BASE), rest); } };
  const self = { addEventListener: (t, f) => { handlers[t] = f; }, skipWaiting() {}, clients: { claim: async () => {} }, location: new URL(BASE + scope) };
  const ctx = vm.createContext({ self, caches, fetch: doFetch, Request: Req, Response, Headers, URL, Set, Map, Promise, Error, TypeError, console });
  vm.runInContext(source, ctx);
  const run = async (type, extra = {}) => { let p, rp; const ev = { ...extra, waitUntil: x => { p = x; }, respondWith: x => { rp = x; } }; handlers[type](ev); if (p) await p; return rp; };
  const version = source.match(/const VERSION = '([^']+)'/)[1];
  return {
    net, caches, version,
    install: () => run('install'),
    activate: () => run('activate'),
    navigate: url => run('fetch', { request: { method: 'GET', url: BASE + url, mode: 'navigate' } })
  };
}

const SW = [
  { name: 'equipe', file: 'sw.js', scope: '/', offline: '/offline.html', marker: 'Sem conexão', nav: '/agenda', expectVersion: 'tatame-pwa-58' },
  { name: 'Portal', file: 'aluno/sw.js', scope: '/aluno/', offline: '/aluno/offline.html', marker: 'sem conexão', nav: '/aluno/agenda', expectVersion: 'tatame-aluno-19' }
];

await step('o servidor de teste reproduz o Pages: 308 em .html, 200 no endereço sem extensão', async () => {
  for (const s of SW) {
    const r = await fetch(BASE + s.offline, { redirect: 'manual' });
    assert.equal(r.status, 308, s.offline); assert.equal(new URL(r.headers.get('location'), BASE).pathname, s.offline.slice(0, -5));
    const f = await fetch(BASE + s.offline);
    assert.ok(f.redirected && f.status === 200, s.offline + ' seguido: redirected=' + f.redirected);
  }
  assert.equal((await fetch(BASE + '/index.html', { redirect: 'manual' })).status, 308);
});

for (const s of SW) {
  const src = fs.readFileSync(path.join(WEB, s.file), 'utf8');
  const html = fs.readFileSync(path.join(WEB, s.offline), 'utf8');
  const shell = JSON.parse(src.match(/const SHELL = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"'));

  await step(`${s.name}: versão ${s.expectVersion}`, async () => { assert.equal(loadSW(src, s.scope).version, s.expectVersion); });
  if (s.scope === '/') {
    await step('equipe: console web fora da interceptação do Service Worker', async () => {
      const worker = loadSW(src, s.scope);
      assert.equal(await worker.navigate('/superadmin/'), undefined);
    });
  }

  await step(`${s.name}: instalação conclui e o cache tem a lista inteira, com respostas válidas`, async () => {
    const sw = loadSW(src, s.scope); await sw.install(); await sw.activate();
    const m = sw.caches.store.get(sw.version);
    assert.deepEqual([...m.keys()].sort(), [...shell].sort());
    for (const [p, res] of m) assert.ok(res.status === 200, `${p}: ${res.status}`);
  });

  await step(`${s.name}: a tela offline no cache NÃO é uma resposta redirecionada (nem 3xx), e é a tela certa`, async () => {
    const sw = loadSW(src, s.scope); await sw.install();
    const res = sw.caches.store.get(sw.version).get(s.offline);
    assert.ok(res, 'sem tela offline no cache');
    assert.equal(res.redirected, false, 'resposta redirecionada guardada');
    assert.ok(res.status === 200 && res.type !== 'opaqueredirect', 'status ' + res.status + ' ' + res.type);
    assert.match(res.headers.get('content-type') || '', /^text\/html/);
    assert.equal(await res.clone().text(), html, 'conteúdo diferente do arquivo publicado');
    assert.ok(!res.headers.has('content-encoding') && !res.headers.has('content-length'), 'cabeçalho de corpo original copiado');
    assert.ok(res.headers.get('content-security-policy'), 'CSP do servidor não foi mantida na tela offline');
  });

  await step(`${s.name}: sem conexão, a navegação recebe a tela offline (200, sem redirecionamento)`, async () => {
    const sw = loadSW(src, s.scope); await sw.install(); await sw.activate();
    sw.net.mode = 'off';
    const res = await sw.navigate(s.nav);
    assert.ok(res && res.type !== 'error' && res.status === 200 && res.redirected === false, `resposta ${res && res.type} ${res && res.status} redirected=${res && res.redirected}`);
    const t = await res.text(); assert.ok(t.includes(s.marker) && t === html, 'não é a tela offline');
    const again = await sw.navigate(s.nav + '?x=1');   // a mesma resposta serve a várias navegações
    assert.equal(await again.text(), html);
  });

  await step(`${s.name}: com conexão, a navegação continua indo à rede`, async () => {
    const sw = loadSW(src, s.scope); await sw.install(); await sw.activate();
    const res = await sw.navigate(s.scope);
    const t = await res.text();
    assert.ok(res.status === 200 && !t.includes(s.marker), 'navegação online devolveu a tela offline');
  });

  await step(`${s.name}: defesa: uma entrada redirecionada no cache é entregue como cópia limpa`, async () => {
    const sw = loadSW(src, s.scope); await sw.install(); await sw.activate();
    const redirected = await fetch(BASE + s.offline); assert.ok(redirected.redirected);
    sw.caches.store.get(sw.version).set(s.offline, redirected);
    sw.net.mode = 'off';
    const res = await sw.navigate(s.nav);
    assert.ok(res.redirected === false && res.status === 200 && (await res.text()) === html);
  });

  await step(`${s.name}: tela offline ausente na publicação: a instalação falha (a versão anterior continua)`, async () => {
    missing = s.offline.slice(0, -5) + '.html';
    try {
      const sw = loadSW(src, s.scope);
      await assert.rejects(sw.install(), /tela offline inválida \(404/);
    } finally { missing = null; }
  });

  await step(`${s.name}: atualização: a versão nova apaga só os caches antigos do mesmo app`, async () => {
    const sw = loadSW(src, s.scope); const other = s.scope === '/' ? 'tatame-aluno-1' : 'tatame-pwa-1';
    const prefix = sw.version.replace(/\d+$/, '');
    await sw.caches.open(prefix + '1'); await sw.caches.open(other);
    await sw.install(); await sw.activate();
    assert.deepEqual((await sw.caches.keys()).sort(), [other, sw.version].sort());
  });

  await step(`${s.name}: o teste pega o defeito: o sw.js anterior (41b55f8) guardava a tela offline redirecionada`, async () => {
    const old = execFileSync('git', ['show', `41b55f8:web/${s.file}`], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const sw = loadSW(old, s.scope); await sw.install();
    const v = old.match(/const VERSION = '([^']+)'/)[1];
    assert.equal(sw.caches.store.get(v).get(s.offline).redirected, true, 'o cenário não reproduziu o 308');
  });
}

server.close();
if (fails) { console.log(`\n${fails} falha(s)`); process.exit(1); }
console.log('\nTELA OFFLINE DOS SERVICE WORKERS (308 DO PAGES) OK');
