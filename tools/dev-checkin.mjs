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
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.woff2': 'font/woff2' };
const env = { DB, ABACATEPAY_ENV: process.env.ABACATEPAY_ENV, ABACATEPAY_API_KEY: process.env.ABACATEPAY_API_KEY, ASSETS: { fetch: async req => {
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
const wdOf = s => new Date(s + 'T00:00:00Z').getUTCDay();
const carlos = DB.raw.prepare('SELECT id FROM staff WHERE email = ?').get(ADMIN.email).id;

// Grade da semana inteira (segunda a sábado). Nenhum professor tem duas turmas no mesmo horário.
// [nome, dias da semana (0 = domingo), início, fim, modalidade, nível, professor, categorias de técnica da aula]
const GRADE = [
  ['Fundamentos manhã', [1, 2, 3, 4, 5], '07:00', '08:00', 'gi', 'iniciante', carlos, ['Fundamentos', 'Quedas', 'Defesas e saídas']],
  ['No-gi almoço', [1, 3, 5], '12:15', '13:15', 'nogi', 'todos', marina, ['Controle', 'Finalizações']],
  ['Kids', [2, 4], '18:00', '19:00', 'gi', 'kids', marina, ['Fundamentos']],
  ['Fundamentos', [1, 3, 5], '19:00', '20:00', 'gi', 'todos', carlos, ['Fundamentos', 'Controle', 'Defesas e saídas']],
  ['Guarda e raspagens', [2, 4], '19:30', '21:00', 'gi', 'todos', carlos, ['Guarda', 'Raspagens']],
  ['Avançado', [1, 3, 5], '20:15', '21:30', 'gi', 'avancado', marina, ['Passagens', 'Costas', 'Finalizações']],
  ['Open mat', [6], '10:00', '12:00', 'livre', 'todos', carlos, []]
];
const TURMAS = [];   // uma entrada por (turma, dia da semana)
for (const [name, days, st, en, modality, level, instructor_id, cats] of GRADE)
  for (const d of days) {
    // A grade gira para que HOJE seja sempre a segunda-feira da grade (07:00 com chamada, 12:15 cancelada, 19:00 prevista e
    // 20:15 da Marina): demonstração e E2E (tests/e2e_checkin.mjs) ficam iguais em qualquer dia. A rotação preserva a semana
    // inteira, então nenhum professor ganha duas turmas no mesmo horário.
    const weekday = (d - 1 + wd + 7) % 7;
    const id = (await api('POST', '/api/classes', { name, weekday, start_time: st, end_time: en, modality, level, instructor_id })).id
      || DB.raw.prepare('SELECT id FROM classes WHERE name = ? AND weekday = ? AND start_time = ?').get(name, weekday, st).id;
    TURMAS.push({ id, name, weekday, start: st, cats });
  }
const TECHS = DB.raw.prepare('SELECT id, name, category, min_belt FROM techniques WHERE active = 1 ORDER BY id').all();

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

// Crianças da turma Kids.
const KIDS = [];
for (const [name, nickname, birth_date, belt, degrees] of [['Teo Lima', '', '2015-05-02', 'cinza', 2], ['Luísa Lima', 'Lu', '2017-08-20', 'branca', 3], ['Pedro Henrique Dias', 'PH', '2016-03-14', 'amarela', 1]]) {
  const id = (await api('POST', '/api/students', { name, nickname, birth_date, start_date: '2024-02-01' })).student.id;
  DB.raw.prepare('UPDATE students SET belt = ?, degrees = ? WHERE id = ?').run(belt, degrees, id);
  KIDS.push(id);
}

// Henrique Madolio: 5 anos de jiu-jitsu, guardeiro, faixa branca com 4 graus, perto da azul.
// Tempo e aulas na faixa já cumpridos; falta só o currículo (regra da branca: 70% das técnicas no nível 3 ou mais).
const inicioHenrique = addDays(today, -365 * 5 - 1);
const henrique = (await api('POST', '/api/students', { name: 'Henrique Madolio', nickname: 'Guardeiro', birth_date: '1985-06-15', start_date: inicioHenrique,
  goals: 'Guardeiro master. Objetivo: faixa azul.' })).student.id;
DB.raw.prepare('UPDATE students SET belt = ?, degrees = 4, belt_since = ?, degree_since = ?, imported_classes_belt = 480, imported_classes_degree = 40 WHERE id = ?')
  .run('branca', inicioHenrique, addDays(today, -200), henrique);

// Doze semanas de histórico em TODAS as turmas da grade. Cada aluno tem as turmas que frequenta e uma assiduidade.
let seed = 20261116;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const adults = ids.map((id, i) => ({ id, p: 0.35 + (i % 5) * 0.1, likes: new Set(i % 3 === 0 ? ['Fundamentos manhã', 'Open mat'] : i % 3 === 1 ? ['Fundamentos', 'Avançado', 'No-gi almoço'] : ['Fundamentos', 'Guarda e raspagens', 'No-gi almoço', 'Open mat']) }));
const goers = t => t.name === 'Kids'
  ? KIDS.filter(() => rnd() < 0.8)
  : [...adults.filter(a => a.likes.has(t.name) && rnd() < a.p).map(a => a.id),
     ...(['Fundamentos', 'Guarda e raspagens', 'Open mat'].includes(t.name) && rnd() < 0.85 ? [henrique] : [])];
const techsFor = t => { const pool = TECHS.filter(x => t.cats.includes(x.category)); return pool.length ? [...new Set([0, 1].map(() => pool[Math.floor(rnd() * pool.length)].id))] : []; };
for (let d = addDays(today, -84); d < today; d = addDays(d, 1))
  for (const t of TURMAS.filter(x => x.weekday === wdOf(d)))
    await api('POST', '/api/lessons', { class_id: t.id, date: d, student_ids: goers(t), technique_ids: techsFor(t) });

// Currículo do Henrique: guarda e raspagens no topo (nível 5), finalizações e controle bons; o resto ainda em evolução.
const curr = TECHS.filter(t => t.min_belt === 'branca');
const PRIO = ['Guarda', 'Raspagens', 'Finalizações', 'Controle'], prio = t => PRIO.includes(t.category) ? PRIO.indexOf(t.category) : PRIO.length;
const ordem = [...curr].sort((a, b) => prio(a) - prio(b) || a.id - b.id);
const dominadas = Math.round(curr.length * 0.62);
const avaliacoes = ordem.map((t, i) => ({ technique_id: t.id, level: i >= dominadas ? 2 : ['Guarda', 'Raspagens'].includes(t.category) ? 5 : 3 }));
for (let i = 0; i < avaliacoes.length; i += 20) await api('PUT', `/api/students/${henrique}/skills`, { items: avaliacoes.slice(i, i + 20) });

// Hoje: a primeira aula do dia já aconteceu, com presenças; a segunda foi cancelada; as outras estão por fazer.
const hoje = TURMAS.filter(t => t.weekday === wd).sort((a, b) => a.start.localeCompare(b.start));
if (hoje[0]) await api('POST', '/api/lessons', { class_id: hoje[0].id, date: today, student_ids: [ids[0], ids[3], ids[6], ids[9], ids[12]], technique_ids: [] });
if (hoje[1]) await api('POST', '/api/agenda/exceptions', { kind: 'cancel', class_id: hoje[1].id, date: today, reason: 'Professora em competição' }).catch(e => console.warn('cancelamento de exemplo não criado:', e.message));

// A grade "existe" desde o início do histórico (data no fuso da academia: depois das 21h o UTC já é amanhã e a aula de hoje sumiria).
DB.raw.prepare('UPDATE classes SET created_at = ?').run(addDays(today, -84) + 'T03:00:00.000Z');

// ---------- Check-in pelo Portal (migração 007) ----------
// Aula de demonstração que começa agora: a janela de check-in (30 min antes até o fim) está aberta a qualquer hora em que o servidor sobe.
// Sem professor fixo: a regra "um professor não tem duas turmas no mesmo horário" (012) recusava a aula quando o servidor subia no horário
// de uma turma do Carlos (ex.: 19:00–20:00). Aula sem chamada: qualquer pessoa da equipe confirma o check-in (regra do Check-in).
const nowMin = (() => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value])); return +p.hour * 60 + +p.minute; })();
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const demoStart = Math.max(0, Math.floor((nowMin - 10) / 5) * 5), demoEnd = Math.min(23 * 60 + 59, demoStart + 90);
const demo = (await api('POST', '/api/classes', { name: 'Treino livre e revisão de técnicas de guarda (demonstração)', weekday: wd, start_time: hm(demoStart), end_time: hm(demoEnd), modality: 'livre', level: 'todos', instructor_id: null })).id
  || DB.raw.prepare("SELECT id FROM classes WHERE name = 'Treino livre e revisão de técnicas de guarda (demonstração)'").get().id;
DB.raw.prepare('UPDATE classes SET created_at = ? WHERE id = ?').run(today + 'T03:00:00.000Z', demo);

// Contas do portal (senha fictícia, só deste servidor local).
const PORTAL_PASS = 'aluno-local-123';
const portalCall = async (m, p, b, cookie = '') => {
  const r = await W.fetch(new Request(`http://localhost:${PORT}${p}`, { method: m, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie }, body: b ? JSON.stringify(b) : undefined }), env);
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${p}: ${JSON.stringify(j)}`);
  return { j, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};
// Convite por LINK de 72h (o convite por código foi desativado): a administração emite e a pessoa aceita com a senha fictícia.
// Se a conta já está ativa (responsável com outro filho), a emissão só vincula o aluno e não gera link.
const conta = async (sid, kind, email, name) => {
  const r = await api('POST', '/api/admin/invites', { kind: 'entry', target_role: kind === 'guardian' ? 'guardian' : 'student', email, student_id: sid, ...(name ? { name } : {}) });
  if (r.token) await portalCall('POST', '/api/invites/public/consume', { token: r.token, password: PORTAL_PASS, ...(name ? { name } : {}) }).catch(() => {});
};
await conta(henrique, 'student', 'henrique@tatame.local');
await conta(ids[0], 'student', 'ana@tatame.local');
await conta(ids[1], 'student', 'bruno@tatame.local');
await conta(KIDS[0], 'guardian', 'familia@tatame.local', 'Carla Lima');
await conta(KIDS[1], 'guardian', 'familia@tatame.local', 'Carla Lima');   // conta já ativa: só ganha o segundo filho
// Dois alunos e uma responsável já avisaram que chegaram na aula de demonstração: o professor tem o que confirmar.
for (const [email, sid] of [['ana@tatame.local', ids[0]], ['bruno@tatame.local', ids[1]], ['familia@tatame.local', KIDS[0]]]) {
  const { cookie } = await portalCall('POST', '/api/portal/login', { email, password: PORTAL_PASS });
  await portalCall('POST', `/api/portal/students/${sid}/checkin`, { slot: 'c:' + demo }, cookie).catch(e => console.warn('solicitação de exemplo não criada:', e.message));
}

// ---------- financeiro de demonstração (criado pela API REAL do Financeiro; só neste servidor local, banco em memória) ----------
// Para ver e testar o Portal (Mensalidades e recibos) e o Financeiro com dados. Nada disto existe em produção ou staging.
{
  const fin = (m, p, b) => api(m, '/api/fin' + p, b);
  const plan = (await fin('POST', '/plans', { name: 'Mensal Adulto', amount_cents: 20000, period: 'mensal', due_day: 10 })).plan;
  const planKids = (await fin('POST', '/plans', { name: 'Mensal Kids', amount_cents: 15000, period: 'mensal', due_day: 5 })).plan;
  const cobrar = async (sid, description, due, cents) => (await fin('POST', '/charges', { student_id: sid, description, due_date: due, amount_cents: cents })).charge;
  const pagar = (c, cents, method, at) => fin('POST', '/payments', { charge_id: c.id, amount_cents: cents, method, paid_at: at });
  for (const [sid, pl] of [[henrique, plan], [ids[0], plan], [KIDS[0], planKids], [KIDS[1], planKids]]) await fin('POST', '/subscriptions', { student_id: sid, plan_id: pl.id, start_date: addDays(today, -75) });
  // Henrique: um mês pago, um vencido pago pela metade, um a vencer.
  await pagar(await cobrar(henrique, 'Mensalidade Mensal Adulto', addDays(today, -50), 20000), 20000, 'pix', addDays(today, -48));
  await pagar(await cobrar(henrique, 'Mensalidade Mensal Adulto', addDays(today, -15), 20000), 8000, 'dinheiro', addDays(today, -10));
  await cobrar(henrique, 'Mensalidade Mensal Adulto', addDays(today, 12), 20000);
  // Ana: em dia, com um pagamento.
  await pagar(await cobrar(ids[0], 'Mensalidade Mensal Adulto', addDays(today, -20), 20000), 20000, 'cartao_debito', addDays(today, -21));
  await cobrar(ids[0], 'Mensalidade Mensal Adulto', addDays(today, 10), 20000);
  // Teo e Luísa (responsável): Teo com mensalidade vencida; Luísa em dia.
  await cobrar(KIDS[0], 'Mensalidade Mensal Kids', addDays(today, -6), 15000);
  await pagar(await cobrar(KIDS[1], 'Mensalidade Mensal Kids', addDays(today, -25), 15000), 15000, 'pix', addDays(today, -26));
  await cobrar(KIDS[1], 'Mensalidade Mensal Kids', addDays(today, 5), 15000);
  await fin('PUT', '/portal-settings', { enabled: true });
}

const st = await api('GET', '/api/state');
const h = st.students.find(s => s.id === henrique);
console.log(`Henrique Madolio: faixa ${h.belt} ${h.degrees} graus · próximo: ${h.metrics.next && (h.metrics.next.to_belt || 'a definir')} · ${h.metrics.progress}% dos critérios · apto: ${h.metrics.ready ? 'sim' : 'não'}`);
for (const c of h.metrics.criteria || []) console.log(`  ${c.met ? '✓' : '·'} ${c.label}: ${c.current} de ${c.target} ${c.unit}`);

// ---------- servidor ----------
const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host;
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(host)) {
      res.writeHead(403).end('Use localhost ou 127.0.0.1 para acessar o servidor de demonstração.');
      return;
    }
    const ch = []; for await (const c of req) ch.push(c);
    const r = await W.fetch(new Request(`http://${host}${req.url}`, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(ch) }), env);
    const h = {}; r.headers.forEach((v, k) => { if (k !== 'set-cookie') h[k] = v; });
    const sc = r.headers.getSetCookie().map(c => c.replace(/;\s*Secure/i, '')); if (sc.length) h['set-cookie'] = sc;
    res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
server.listen(PORT, '127.0.0.1', () => console.log(`
Tatame LOCAL rodando (banco em memória; nada é enviado a produção ou staging)

  Check-in .......... http://localhost:${PORT}/#checkin
  Plano e assinatura  http://localhost:${PORT}/#assinatura
    administrador: ${ADMIN.email}   senha: ${ADMIN.password}
    professora:    ${PROF2.email}     senha: ${PROF2.password}

  Portal do Aluno ... http://localhost:${PORT}/aluno/#/checkin
    Henrique:      henrique@tatame.local   senha: ${PORTAL_PASS}
    Ana:           ana@tatame.local        senha: ${PORTAL_PASS}
    responsável:   familia@tatame.local    senha: ${PORTAL_PASS}   (Teo e Luísa)

  Financeiro (equipe) ... http://localhost:${PORT}/#financeiro   (administrador)
  Mensalidades e recibos (Portal) ... http://localhost:${PORT}/aluno/#/mensalidades   (já ligado neste servidor)

  Aula de demonstração de hoje: ${hm(demoStart)}–${hm(demoEnd)} (check-in aberto agora)

Para parar: Ctrl+C (os dados de exemplo são recriados na próxima vez).
`));
