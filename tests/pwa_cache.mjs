// Atualização confiável do PWA: cabeçalhos de cache que o Worker aplica aos arquivos estáticos (como o celular recebe), registro
// dos service workers com updateViaCache 'none' e versões novas dos dois SWs em relação à produção atual (6eba6f6 não tinha SW)
// e à baseline integrada. O Pages entrega os arquivos com o cabeçalho dele; o Worker troca só o que precisa ser revalidado.
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), WEB = join(ROOT, 'web');
const W = (await import('../web/_worker.js')).default;
let fails = 0; const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
// ASSETS simulado: devolve o tipo certo e o cabeçalho de cache "de fábrica" (longo), para provar o que o Worker troca.
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const ext = p => (p.match(/\.[a-z]+$/i) || [''])[0];
const env = { DB: null, ASSETS: { fetch: async req => {
  const u = new URL(req.url);
  if (u.pathname === '/nao-existe.js') return new Response('nf', { status: 404, headers: { 'cache-control': 'public, max-age=14400' } });
  const type = u.pathname.endsWith('/') ? TYPES['.html'] : TYPES[ext(u.pathname)] || 'application/octet-stream';
  return new Response('x', { status: 200, headers: { 'content-type': type, 'cache-control': 'public, max-age=14400', etag: '"v1"' } });
} } };
const get = async p => { const r = await W.fetch(new Request('https://tatame.test' + p), env); return { status: r.status, cc: r.headers.get('cache-control'), etag: r.headers.get('etag'), csp: r.headers.get('content-security-policy') }; };

for (const p of ['/sw.js', '/aluno/sw.js']) {
  const r = await get(p);
  ok(r.status === 200 && /no-store/.test(r.cc) && /no-cache/.test(r.cc) && /must-revalidate/.test(r.cc), `${p}: nunca guardado (${r.cc})`);
}
for (const p of ['/', '/aluno/', '/index.html', '/offline.html', '/aluno/offline.html', '/app.js', '/acesso.js', '/app.css', '/aluno/portal.js', '/aluno/portal.css', '/manifest.webmanifest', '/aluno/manifest.webmanifest', '/preview-version.json']) {
  const r = await get(p);
  ok(r.status === 200 && r.cc === 'no-cache' && r.etag === '"v1"', `${p}: revalidado a cada uso (no-cache), ETag mantido para 304`);
}
for (const p of ['/icons/icon-192.png', '/icon.svg', '/aluno/icons/icon-192.png']) {
  const r = await get(p);
  ok(r.cc === 'public, max-age=14400', `${p}: imagem mantém o cache do Pages`);
}
const nf = await get('/nao-existe.js');
ok(nf.status === 404 && nf.cc === 'public, max-age=14400', 'erro (404) segue como o Pages entrega');
ok((await get('/app.js')).csp && (await get('/sw.js')).csp, 'cabeçalhos de segurança continuam em todos os arquivos');

const src = f => readFileSync(join(WEB, f), 'utf8');
ok(/register\('\/sw\.js', \{ updateViaCache: 'none' \}\)/.test(src('pwa.js')) && /register\('\/aluno\/sw\.js', \{ scope: '\/aluno\/', updateViaCache: 'none' \}\)/.test(src('aluno/pwa-aluno.js')),
  "os dois SWs registrados com updateViaCache 'none'");
const ver = (rev, f) => { try { return execFileSync('git', ['-C', ROOT, 'show', `${rev}:web/${f}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/const VERSION = '([^']+)'/)[1]; } catch { return null; } };
const now = { team: src('sw.js').match(/const VERSION = '([^']+)'/)[1], portal: src('aluno/sw.js').match(/const VERSION = '([^']+)'/)[1] };
const num = v => Number(String(v).match(/(\d+)$/)?.[1] ?? -1);
const base = { team: ver('e7aedad', 'sw.js'), portal: ver('e7aedad', 'aluno/sw.js') };
ok(now.team.startsWith('tatame-pwa-') && now.portal.startsWith('tatame-aluno-'), `prefixos dos caches preservados (${now.team}, ${now.portal})`);
ok(base.team === null || (num(now.team) > num(base.team) && num(now.portal) > num(base.portal)), `versões acima da baseline integrada (${base.team} → ${now.team}; ${base.portal} → ${now.portal})`);
ok(ver('6eba6f6', 'sw.js') === null, 'a produção atual (6eba6f6) não tem service worker: nenhum aparelho preso a cache antigo');
console.log(fails ? `\n${fails} FALHA(S) NO CACHE DO PWA` : '\nCACHE DO PWA OK');
process.exit(fails ? 1 : 0);
