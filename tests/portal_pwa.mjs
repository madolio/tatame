// Portal do Aluno como PWA (P9): conferências estáticas, sem navegador.
import assert from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB = fileURLToPath(new URL('../web/', import.meta.url));
const read = f => readFileSync(join(WEB, f), 'utf8');
const ok = (c, m) => { assert.ok(c, m); console.log('ok ', m); };
const png = f => { const b = readFileSync(join(WEB, f)); assert.equal(b.toString('latin1', 1, 4), 'PNG', f); return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`; };

// ---------- manifest do portal ----------
const m = JSON.parse(read('aluno/manifest.webmanifest'));
const staff = JSON.parse(read('manifest.webmanifest'));
ok(m.name === 'Tatame — Portal do Aluno' && m.short_name === 'Tatame Aluno', 'manifest: nome e nome curto do portal');
ok(m.id === '/aluno/' && m.scope === '/aluno/' && m.start_url === '/aluno/', 'manifest: id, scope e start_url em /aluno/ (com barra)');
ok(m.id !== staff.id && m.start_url !== staff.start_url, 'identidade de instalação diferente da equipe (id e start_url)');
ok(m.display === 'standalone' && m.theme_color === '#0A0A0B' && m.background_color === '#0A0A0B', 'standalone e cores pretas do portal');
for (const i of [...m.icons, ...m.shortcuts.flatMap(s => s.icons)]) {
  ok(i.src.startsWith('/aluno/icons/') && png(i.src.slice(1)) === i.sizes, `ícone ${i.src}: próprio do portal e com ${i.sizes}`);
}
ok(['192x192', '512x512'].every(s => m.icons.some(i => i.sizes === s && i.purpose === 'any')) && m.icons.some(i => i.purpose === 'maskable' && i.sizes === '512x512'), 'instalável: PNG 192/512 e maskable 512');
ok(m.shortcuts.every(s => /^\/aluno\/\?abrir=[a-z]+$/.test(s.url)), 'atalhos dentro do portal, pela abertura direta (?abrir=área), que sobrevive à tela de entrada');
ok(m.shortcuts[0].name === 'Check-in' && m.shortcuts[0].url === '/aluno/?abrir=checkin', 'check-in é o primeiro atalho do ícone');
ok(JSON.stringify(m.launch_handler) === JSON.stringify({ client_mode: ['navigate-existing', 'auto'] }), 'atalho reaproveita a janela do app já aberta (launch_handler)');
const primaryIcon = manifest => manifest.icons.find(i => i.sizes === '512x512' && i.purpose === 'any').src;
ok(readFileSync(join(WEB, primaryIcon(m))).equals(readFileSync(join(WEB, primaryIcon(staff)))),
  'Portal e equipe usam a mesma marca oficial no ícone de 512 px, com identidades de instalação próprias');

// ---------- página do portal ----------
const html = read('aluno/index.html');
ok(html.includes('<link rel="manifest" href="/aluno/manifest.webmanifest">'), 'portal liga o próprio manifest');
ok(!html.includes('href="/manifest.webmanifest"'), 'portal NÃO liga o manifest da equipe (não instala o app errado)');
ok(html.includes('href="/aluno/icons/apple-touch-icon.png"') && png('aluno/icons/apple-touch-icon.png') === '180x180', 'ícone do iPhone do portal (180)');
ok(html.includes('<script src="/aluno/pwa-aluno.js" defer></script>') && !/<script>[^<]/.test(html), 'pwa-aluno.js de arquivo (CSP), sem script inline');
ok(!html.includes('/pwa.js') && !html.includes('/pwa.css'), 'portal não carrega a PWA da equipe');
const off = read('aluno/offline.html');
ok(!/<script>[^<]/.test(off) && !/href="\/"/.test(off) && off.includes('href="/aluno/"'), 'offline do portal: sem script inline e sem link para o app da equipe');

// ---------- service workers ----------
const sw = read('aluno/sw.js'), root = read('sw.js');
const shell = JSON.parse(sw.match(/const SHELL = (\[[^\]]+\])/)[1].replace(/'/g, '"'));
// Só /aluno/ e as fontes do próprio app (/fonts/, para o Portal funcionar offline com a mesma tipografia): nada mais fora do escopo do portal.
for (const u of shell) ok((u.startsWith('/aluno/') || u.startsWith('/fonts/')) && existsSync(join(WEB, u.slice(1))), `pré-cache do portal: ${u} existe`);
ok(!shell.some(u => /api|portal\.js/.test(u)), 'pré-cache do portal sem API e sem portal.js');
ok(/!\(url\.pathname\.startsWith\('\/aluno\/'\) \|\| url\.pathname\.startsWith\('\/fonts\/'\)\)\) return;/.test(sw), 'SW do portal só trata /aluno/ e /fonts/: /api/portal/* e /api/status passam direto');
ok(!/addEventListener\('(sync|periodicsync|push)'/.test(sw) && !/backgroundFetch|indexedDB/.test(sw), 'SW do portal sem fila: nenhum pedido (check-in, POST) é guardado para reenviar depois');
const pa = read('aluno/pwa-aluno.js');
ok(!/method:\s*'(POST|PUT|PATCH|DELETE)'/i.test(pa) && !/\/api\//.test(pa), 'pwa-aluno.js não chama a API nem envia nada (só confere se /aluno/ responde)');
ok(/fetch\('\/aluno\/\?pa-probe=1', \{ cache: 'no-store', credentials: 'omit' \}\)/.test(pa), 'tela offline confere a volta pelo portal, sem cookie e sem cache');
ok(/hasArea\(it\.area\)/.test(pa) && /\^\[a-z\]\{2,24\}\$/.test(pa), 'abertura direta: só nome de área simples e só se o portal mostrar o link (sem tela paralela)');
ok(/req\.method !== 'GET'\) return;/.test(sw), 'SW do portal ignora POST (entrar, ativar, senha)');
// O único put é o da instalação, que guarda a tela offline sem a marca de redirecionada (o Pages responde 308 a
// /aluno/offline.html); o tratamento de pedidos (fetch) não guarda nada.
ok((sw.match(/\.put\(/g) || []).length === 1 && /await c\.put\(OFFLINE, await offlineCopy\(/.test(sw) && sw.indexOf('.put(') < sw.indexOf("addEventListener('activate'")
  && !/\.put\(/.test(sw.slice(sw.indexOf("addEventListener('fetch'"))), 'SW do portal nunca guarda o que passa pela rede (só o pré-cache da tela offline, na instalação)');
ok(/register\('\/aluno\/sw\.js', \{ scope: '\/aluno\/', updateViaCache: 'none' \}\)/.test(read('aluno/pwa-aluno.js')), 'registro com escopo /aluno/ e updateViaCache none (o sw.js nunca vem do cache HTTP)');
ok(/register\('\/sw\.js', \{ updateViaCache: 'none' \}\)/.test(read('pwa.js')), 'SW da equipe registrado com updateViaCache none');
ok(/startsWith\('\/aluno\/'\)\) return;/.test(root), 'SW da equipe não intercepta o portal');
ok(/startsWith\('tatame-pwa-'\)/.test(root) && /startsWith\('tatame-aluno-'\)/.test(sw), 'cada SW apaga só os próprios caches');
ok(/startsWith\('\/api\/'\)\) return;/.test(root), 'SW da equipe continua sem tocar em /api/');
console.log('\nPWA DO PORTAL OK');
