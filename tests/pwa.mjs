// PWA (entrega 1): conferências estáticas, sem navegador. Roda no npm test.
import assert from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('../web/', import.meta.url));
const read = f => readFileSync(join(WEB, f), 'utf8');
const ok = (c, m) => { assert.ok(c, m); console.log('ok ', m); };
const pngSize = f => { const b = readFileSync(join(WEB, f)); assert.equal(b.toString('latin1', 1, 4), 'PNG', f + ' não é PNG'); return [b.readUInt32BE(16), b.readUInt32BE(20)]; };

// ---------- manifest ----------
const m = JSON.parse(read('manifest.webmanifest'));
ok(m.name && m.short_name && m.short_name.length <= 12, 'manifest: nome e nome curto (até 12 letras, cabe sob o ícone)');
ok(m.start_url === '/' && m.scope === '/' && m.id === '/', 'manifest: id, start_url e scope na raiz');
ok(m.display === 'standalone' && /^#[0-9A-F]{6}$/i.test(m.theme_color) && /^#[0-9A-F]{6}$/i.test(m.background_color), 'manifest: standalone e cores');
const pngs = m.icons.filter(i => i.type === 'image/png');
for (const i of [...pngs, ...m.shortcuts.flatMap(s => s.icons)]) {
  const [w, h] = pngSize(i.src.slice(1)); ok(`${w}x${h}` === i.sizes, `ícone ${i.src}: arquivo existe e tem ${i.sizes}`);
}
ok(pngs.some(i => i.sizes === '192x192' && i.purpose === 'any') && pngs.some(i => i.sizes === '512x512' && i.purpose === 'any'), 'instalável no Chrome: PNG 192 e 512');
ok(pngs.some(i => i.purpose === 'maskable' && i.sizes === '512x512'), 'ícone maskable 512 para o Android');
ok(m.shortcuts.every(s => s.url.startsWith('/#')), 'atalhos apontam para telas do app');

// ---------- index.html ----------
const html = read('index.html');
ok(/<link rel="manifest" href="\/manifest.webmanifest">/.test(html), 'index liga o manifest');
ok(/<link rel="apple-touch-icon" href="\/icons\/apple-touch-icon.png">/.test(html) && pngSize('icons/apple-touch-icon.png').join() === '180,180', 'ícone do iPhone em PNG 180');
ok(/<script src="\/pwa.js" defer><\/script>/.test(html) && !/<script>[^<]/.test(html), 'pwa.js carregado de arquivo (CSP script-src self, sem script inline)');
ok(/viewport-fit=cover/.test(html), 'viewport cobre o recorte da tela (safe-area)');

// ---------- service worker ----------
const sw = read('sw.js');
const shell = JSON.parse(sw.match(/const SHELL = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
for (const u of shell) ok(existsSync(join(WEB, u === '/' ? 'index.html' : u.slice(1))), `pré-cache: ${u} existe em web/`);
// Todo CSS e JS do próprio app carregado pelo index.html está no pré-cache (senão a tela abre sem ele depois de instalada).
const assets = [...html.matchAll(/<(?:script src|link rel="stylesheet" href)="(\/[^"]+)"/g)].map(m => m[1]);
ok(assets.includes('/crm.js') && assets.includes('/crm.css'), 'index.html carrega as telas do CRM (crm.js e crm.css)');
for (const a of assets) ok(shell.includes(a), `pré-cache inclui ${a}, carregado pelo index.html`);
ok(/startsWith\('\/api\/'\)\) return;/.test(sw), 'service worker não intercepta /api/ (dados e sessão nunca vão para o cache)');
ok(/req\.method !== 'GET'\) return;/.test(sw), 'service worker ignora POST/PUT/DELETE');
ok(/url\.origin !== self\.location\.origin\) return;/.test(sw), 'service worker ignora outras origens');
ok(!/caches\.match\([^)]*api/i.test(sw), 'nenhuma resposta de API é servida do cache');

// ---------- CSP do Worker continua aceitando o service worker ----------
const csp = readFileSync(join(WEB, '_worker.js'), 'utf8').match(/'content-security-policy': "([^"]+)"/)[1];
ok(/script-src 'self'/.test(csp) && !/worker-src/.test(csp), "CSP: service worker coberto por script-src 'self'");
ok(/img-src 'self'/.test(csp), 'CSP: ícones PNG da própria origem');
console.log('\nPWA OK');
