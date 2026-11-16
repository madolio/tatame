// Tatame: servidor LOCAL para experimentar a tela de Check-in (sem Cloudflare, sem workerd). Banco em memória: tudo some ao fechar.
// Mesmo servidor do pacote de transferência (tatame-dev.mjs), com dados de exemplo pensados para o check-in:
// quatro aulas no dia de hoje (uma já com presenças, uma cancelada, duas por fazer) e oito semanas de histórico.
// Nunca fala com produção nem com staging: não usa wrangler, não lê chaves, não acessa a internet.
//
// Uso, na pasta do projeto:   node tools/dev-checkin.mjs        -> http://localhost:8788/#checkin
//                             node tools/dev-checkin.mjs 9000   -> outra porta
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
if (!fs.existsSync(path.join(ROOT, 'web', '_worker.js'))) { console.error('Rode este comando DENTRO da pasta do projeto Tatame (onde fica a pasta web/).'); process.exit(2); }
const imp = p => import(pathToFileURL(path.join(ROOT, p)).href);
const { makeD1 } = await imp('tests/d1shim.mjs');
const { generateCode, buildSetupSql } = await imp('tools/setup-token.mjs');
const W = (await imp('web/_worker.js')).default;
const WEB = path.join(ROOT, 'web'), PORT = Number(process.argv[2] || 8788);

const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const env = { DB, ASSETS: { fetch: async req => {
  let p = decodeURIComponent(new URL(req.url).pathname); if (p.endsWith('/')) p += 'index.html';
  let f = path.normalize(path.join(WEB, p)); if (!f.startsWith(WEB)) return new Response('nf', { status: 404 });
  if (!fs.existsSync(f) || !fs.statSync(f).isFile() || f.endsWith('_worker.js')) f = path.join(WEB, 'index.html');
  return new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' } });
} } };

// ---------- dados de exemplo (pela própria API, com as mesmas validações) ----------
let ck = '';
const api = async (m, p, b) => {
  const r = await W.fetch(new Request(`http://localhost:${PORT}${p}`, { method: m, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck }, body: b ? JSON.stringify(b) : undefined }), env);
  const sc = r.headers.getSetCookie(); if (sc.length) ck = sc.map(c => c.split(';')[0]).join('; ');
  const j = await r.json(); if (!r.ok) throw new Error(`${p}: ${JSON.stringify(j)}`); return j;
};
const ADMIN = { email: 'professor@tatame.local', password: 'tatame-local-123' };
const PROF2 = { email: 'marina@tatame.local', password: 'tatame-local-456' };
await api('POST', '/api/setup', { academy_name: 'Academia Tatame (local)', name: 'Prof. Carlos', email: ADMIN.email, password: ADMIN.password, setup_code: SETUP });
const marina = (await api('POST', '/api/staff', { name: 'Prof. Marina', email: PROF2.email, password: PROF2.password, role: 'professor', belt: 'preta' })).id
  || DB.raw.prepare('SELECT id FROM staff WHERE email = ?').get(PROF2.email).id;

// "Hoje" no fuso da academia, como o servidor calcula.
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const wd = new Date(today + 'T00:00:00Z').getUTCDay();
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const cls = async (name, st, en, modality, level, instructor_id) => (await api('POST', '/api/classes', { name, weekday: wd, start_time: st, end_time: en, modality, level, instructor_id })).id
  || DB.raw.prepare('SELECT id FROM classes WHERE name = ? AND start_time = ?').get(name, st).id;
const cManha = await cls('Fundamentos manhã', '07:00', '08:00', 'gi', 'iniciante');
const cAlmoco = await cls('No-gi almoço', '12:15', '13:15', 'nogi', 'todos', marina);
const cNoite = await cls('Fundamentos', '19:00', '20:00', 'gi', 'todos');
const cAvanc = await cls('Avançado', '20:15', '21:30', 'gi', 'avancado', marina);

const PEOPLE = [
  ['Ana Souza', 'Aninha', '1995-03-10', 'azul', 2], ['Bruno Alves', '', '1990-07-15', 'roxa', 1], ['Camila Rocha', 'Cami', '1998-11-02', 'branca', 3],
  ['Diego Martins', '', '1987-01-21', 'marrom', 0], ['Eduarda Lima', 'Duda', '2001-06-30', 'branca', 1], ['Felipe Costa', '', '1993-09-12', 'azul', 0],
  ['Gabriel Nunes', 'Gabi', '1999-04-05', 'branca', 0], ['Helena Duarte', '', '1996-12-18', 'roxa', 3], ['Igor Pacheco', '', '1985-08-08', 'preta', 1],
  ['Júlia Ferreira', 'Ju', '2000-02-14', 'azul', 4], ['Lucas Andrade', '', '1997-05-25', 'branca', 2], ['Mariana Teixeira', 'Mari', '1994-10-03', 'branca', 0],
  ['Otávio Ribeiro', '', '1991-03-29', 'azul', 1], ['Paula Mendes', '', '1989-07-07', 'roxa', 0], ['Rafael Gomes', 'Rafa', '2002-01-11', 'branca', 4],
  ['Sofia Carvalho', '', '1996-08-19', 'azul', 3], ['Tiago Barros', '', '1992-11-27', 'branca', 1], ['Vitória Santos', 'Vivi', '2003-09-09', 'branca', 0]
];
const ids = [];
for (const [name, nickname, birth_date, belt, degrees] of PEOPLE) {
  const id = (await api('POST', '/api/students', { name, nickname, birth_date, start_date: '2024-02-01' })).student.id;
  // Graduação de exemplo direto no banco local (só para a demonstração ter faixas variadas).
  DB.raw.prepare('UPDATE students SET belt = ?, degrees = ? WHERE id = ?').run(belt, degrees, id);
  ids.push(id);
}
// Uma aluna trancada (não aparece no check-in, como na chamada).
const tr = (await api('POST', '/api/students', { name: 'Renata Prado', birth_date: '1993-02-02', start_date: '2024-02-01' })).student.id;
await api('PUT', `/api/students/${tr}`, { name: 'Renata Prado', birth_date: '1993-02-02', start_date: '2024-02-01', status: 'trancado' }).catch(() => {});

// Oito semanas de histórico nas turmas de hoje (cada aluno com um "jeito" de frequentar).
const pick = (arr, f) => arr.filter((_, i) => f(i));
for (let w = 8; w >= 1; w--) {
  const d = addDays(today, -7 * w);
  await api('POST', '/api/lessons', { class_id: cManha, date: d, student_ids: pick(ids, i => i % 3 === 0 && (i + w) % 4 !== 0), technique_ids: [] });
  await api('POST', '/api/lessons', { class_id: cNoite, date: d, student_ids: pick(ids, i => i % 2 === 1 && (i + w) % 5 !== 0), technique_ids: [] });
  await api('POST', '/api/lessons', { class_id: cAvanc, date: d, instructor_id: marina, student_ids: pick(ids, i => [1, 3, 7, 8, 13].includes(i) && (i + w) % 3 !== 0), technique_ids: [] });
}
// Hoje: a aula da manhã já aconteceu, com presenças; a do almoço foi cancelada; as da noite estão por fazer.
await api('POST', '/api/lessons', { class_id: cManha, date: today, student_ids: [ids[0], ids[3], ids[6], ids[9], ids[12]], technique_ids: [] });
await api('POST', '/api/agenda/exceptions', { kind: 'cancel', class_id: cAlmoco, date: today, reason: 'Professora em competição' }).catch(e => console.warn('cancelamento de exemplo não criado:', e.message));

// ---------- servidor ----------
const server = http.createServer(async (req, res) => {
  try {
    const ch = []; for await (const c of req) ch.push(c);
    const r = await W.fetch(new Request(`http://localhost:${PORT}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(ch) }), env);
    const h = {}; r.headers.forEach((v, k) => { if (k !== 'set-cookie') h[k] = v; });
    const sc = r.headers.getSetCookie().map(c => c.replace(/;\s*Secure/i, '')); if (sc.length) h['set-cookie'] = sc;
    res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
server.listen(PORT, '127.0.0.1', () => console.log(`
Tatame LOCAL rodando (banco em memória; nada é enviado a produção ou staging)

  Check-in .......... http://localhost:${PORT}/#checkin
    administrador: ${ADMIN.email}   senha: ${ADMIN.password}
    professora:    ${PROF2.email}     senha: ${PROF2.password}

Para parar: Ctrl+C (os dados de exemplo são recriados na próxima vez).
`));
