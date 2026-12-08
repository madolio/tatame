// Tatame: servidor LOCAL de demonstração com TODOS os módulos populados (banco em memória; tudo some ao fechar).
// Dados fictícios e realistas, criados pela própria API (mesmas validações do app), para testar no navegador:
//   ~45 alunos (adultos e menores, várias faixas, inativos, frequência alta e 5 em risco de evasão), famílias no Portal,
//   grade da semana + 60 dias de aulas e presenças, check-ins pendentes hoje (1 de aluno inadimplente), financeiro de 3 meses
//   (pagas, a vencer e atrasadas), diário de aulas, alunos aptos à graduação, estoque com movimentações e 2 itens em estoque
//   baixo, convites pendentes/aceitos/expirados, comunicados, avisos, eventos e interessados (CRM).
// Nunca fala com produção nem com staging: não usa wrangler, não lê chaves, não acessa a internet. Senhas só deste servidor local.
//
// Uso, na pasta do projeto:   node tools/seed-demo-completo.mjs        -> http://localhost:8890
//                             node tools/seed-demo-completo.mjs 9000   -> outra porta
//                             node tools/seed-demo-completo.mjs --check -> só popula, confere o que o seed promete e sai (npm test)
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
const CHECK = process.argv.includes('--check');
const WEB = path.join(ROOT, 'web'), PORT = Number(process.argv.slice(2).find(a => /^d+$/.test(a)) || 8890), HOST = `http://localhost:${PORT}`;

const DB = makeD1(); DB.load(path.join(ROOT, 'db/schema.sql')); DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
const SETUP = generateCode(); DB.raw.exec(buildSetupSql(SETUP));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.json': 'application/json', '.woff2': 'font/woff2', '.otf': 'font/otf' };
const env = { DB, TATAME_DEMO: '1', TATAME_PIX_SANDBOX: '1',   /* Pix do aluno como SIMULAÇÃO (dados fictícios) */ SUPERADMIN_EMAILS: 'superadmin@tatame.demo', ASSETS: { fetch: async req => {
  let p = decodeURIComponent(new URL(req.url).pathname); if (p.endsWith('/')) p += 'index.html';
  let f = path.normalize(path.join(WEB, p)); if (!f.startsWith(WEB)) return new Response('nf', { status: 404 });
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html';   // o Pages publica cada .html no endereço sem extensão (/experimental, /privacidade…)
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f) || !fs.statSync(f).isFile() || f.endsWith('_worker.js')) f = path.join(WEB, 'index.html');
  return new Response(fs.readFileSync(f), { headers: { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' } });
} } };
const sql = (q, ...p) => DB.raw.prepare(q).all(...p), one = (q, ...p) => DB.raw.prepare(q).get(...p), run = (q, ...p) => DB.raw.prepare(q).run(...p);

// ---------- chamadas à API (equipe com cookie próprio; Portal com outro) ----------
const call = async (ck, m, p, b) => {
  const r = await W.fetch(new Request(HOST + p, { method: m, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: b ? JSON.stringify(b) : undefined }), env);
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${m} ${p} ${r.status}: ${JSON.stringify(j)}`);
  return { j, cookie: r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') };
};
let adm = '';
const api = async (m, p, b) => (await call(adm, m, p, b)).j;
let ridN = 0; const RID = () => `demo-${Date.now()}-${++ridN}`;

// ---------- contas de teste (fictícias, só deste servidor) ----------
const LOGINS = {
  admin: { email: 'admin@tatame.local', password: 'Demo-Admin-2026', name: 'Mestre Ricardo Alves' },
  professor: { email: 'professor@tatame.local', password: 'Demo-Prof-2026', name: 'Prof. Marina Costa' },
  superadmin: { email: 'superadmin@tatame.demo', password: 'Demo-SuperAdmin-2026', name: 'Dono Tatame SaaS' },
  aluno: { email: 'aluno@tatame.local', password: 'Demo-Aluno-2026' },
  familia: { email: 'familia@tatame.local', password: 'Demo-Familia-2026', name: 'Carla Lima' }
};
const PORTAL_PASS = 'Demo-Portal-2026';   // demais contas do Portal (alunos e responsáveis extras)
adm = (await call('', 'POST', '/api/setup', { academy_name: 'Academia Tatame Demo', name: LOGINS.admin.name, email: LOGINS.admin.email, password: LOGINS.admin.password, setup_code: SETUP })).cookie;
await api('POST', '/api/staff', { name: LOGINS.professor.name, email: LOGINS.professor.email, password: LOGINS.professor.password, role: 'professor', belt: 'preta' });
await api('POST', '/api/staff', { name: 'Prof. Diego Rocha', email: 'diego@tatame.local', password: 'Demo-Diego-2026', role: 'professor', belt: 'marrom' });
const staffId = e => one('SELECT id FROM staff WHERE email = ?', e).id;
const RICARDO = staffId(LOGINS.admin.email), MARINA = staffId(LOGINS.professor.email), DIEGO = staffId('diego@tatame.local');

// ---------- datas no fuso da academia ----------
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const wdOf = s => new Date(s + 'T00:00:00Z').getUTCDay(), WD = wdOf(today);
const compAdd = (c, n) => { const t = +c.slice(0, 4) * 12 + +c.slice(5, 7) - 1 + n; return `${Math.floor(t / 12)}-${String(t % 12 + 1).padStart(2, '0')}`; };
const CUR = today.slice(0, 7), PREV1 = compAdd(CUR, -1), PREV2 = compAdd(CUR, -2);
const nowMin = (() => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value])); return +p.hour * 60 + +p.minute; })();
const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMin = s => +s.slice(0, 2) * 60 + +s.slice(3, 5);
let seed = 20261130; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const pick = a => a[Math.floor(rnd() * a.length)];

// ---------- grade da semana ----------
// [nome, dias (0 = domingo), início, fim, modalidade, nível, professor, categorias de técnica]
const GRADE = [
  ['Fundamentos manhã', [1, 2, 3, 4, 5], '07:00', '08:00', 'gi', 'iniciante', RICARDO, ['Fundamentos', 'Quedas', 'Defesas e saídas']],
  ['No-gi almoço', [1, 3, 5], '12:15', '13:15', 'nogi', 'todos', MARINA, ['Controle', 'Finalizações']],
  ['Kids', [1, 2, 3, 4, 5], '17:30', '18:30', 'gi', 'kids', MARINA, ['Fundamentos']],
  ['Fundamentos noite', [1, 3, 5], '19:00', '20:00', 'gi', 'todos', RICARDO, ['Fundamentos', 'Controle', 'Defesas e saídas']],
  ['Guarda e raspagens', [2, 4], '19:00', '20:30', 'gi', 'todos', DIEGO, ['Guarda', 'Raspagens']],
  ['Avançado', [1, 2, 3, 4], '20:15', '21:30', 'gi', 'avancado', MARINA, ['Passagens', 'Costas', 'Finalizações']],
  ['Open mat', [6, 0], '10:00', '12:00', 'livre', 'todos', DIEGO, []]
];
const TURMAS = [];
for (const [name, days, st, en, modality, level, instructor_id, cats] of GRADE)
  for (const weekday of days) TURMAS.push({ id: (await api('POST', '/api/classes', { name, weekday, start_time: st, end_time: en, modality, level, instructor_id, max_capacity: level === 'kids' ? 20 : 30 })).id, name, weekday, start: st, end: en, cats, kids: level === 'kids' });
run('UPDATE classes SET created_at = ?', addDays(today, -90) + 'T03:00:00.000Z');
const TECHS = sql('SELECT id, name, category, min_belt FROM techniques WHERE active = 1 ORDER BY id');

// ---------- alunos (~45) ----------
// [nome, apelido, nascimento, faixa, graus, perfil]  perfil: alta (frequência alta) | media | baixa | risco (sumiu) | novo | inativo | trancado
const ADULTS = [
  ['Ana Souza', 'Aninha', '1995-03-10', 'azul', 2, 'alta'], ['Bruno Alves', '', '1990-07-15', 'roxa', 1, 'alta'], ['Camila Rocha', 'Cami', '1998-11-02', 'branca', 3, 'media'],
  ['Diego Martins', '', '1987-01-21', 'marrom', 0, 'alta'], ['Eduarda Lima', 'Duda', '2001-06-30', 'branca', 1, 'media'], ['Felipe Costa', '', '1993-09-12', 'azul', 0, 'media'],
  ['Gabriel Nunes', 'Gabi', '1999-04-05', 'branca', 0, 'baixa'], ['Helena Duarte', '', '1996-12-18', 'roxa', 3, 'alta'], ['Igor Pacheco', '', '1985-08-08', 'preta', 1, 'media'],
  ['Júlia Ferreira', 'Ju', '2000-02-14', 'azul', 4, 'alta'], ['Lucas Andrade', '', '1997-05-25', 'branca', 2, 'media'], ['Mariana Teixeira', 'Mari', '1994-10-03', 'branca', 0, 'baixa'],
  ['Otávio Ribeiro', '', '1991-03-29', 'azul', 1, 'media'], ['Paula Mendes', '', '1989-07-07', 'roxa', 0, 'media'], ['Rafael Gomes', 'Rafa', '2002-01-11', 'branca', 4, 'alta'],
  ['Sofia Carvalho', '', '1996-08-19', 'azul', 3, 'media'], ['Tiago Barros', '', '1992-11-27', 'branca', 1, 'media'], ['Vitória Santos', 'Vivi', '2003-09-09', 'branca', 0, 'media'],
  ['Henrique Madolio', 'Guardeiro', '1985-06-15', 'branca', 4, 'alta'], ['Renan Oliveira', '', '1988-04-22', 'azul', 2, 'media'], ['Larissa Moura', 'Lari', '1999-12-01', 'branca', 2, 'media'],
  ['Marcelo Vieira', '', '1983-02-17', 'marrom', 2, 'media'], ['Natália Prado', '', '1997-06-08', 'azul', 1, 'alta'], ['Pedro Cunha', '', '1994-09-30', 'roxa', 2, 'media'],
  // 5 em risco de evasão (treinavam, sumiram há semanas)
  ['André Siqueira', '', '1991-01-09', 'branca', 2, 'risco'], ['Beatriz Lopes', 'Bia', '1998-05-14', 'azul', 0, 'risco'], ['Caio Fernandes', '', '1993-07-03', 'branca', 1, 'risco'],
  ['Daniela Freitas', 'Dani', '1990-10-25', 'roxa', 1, 'risco'], ['Eduardo Pinto', '', '1986-03-19', 'azul', 3, 'risco'],
  // novos no mês
  ['Fábio Matos', '', '1995-08-28', 'branca', 0, 'novo'], ['Giovana Reis', 'Gio', '2004-02-02', 'branca', 0, 'novo'], ['Hugo Batista', '', '1992-12-12', 'branca', 0, 'novo'],
  // fora da base ativa
  ['Isabela Cruz', '', '1996-04-04', 'branca', 1, 'inativo'], ['João Pedro Sales', 'JP', '1989-11-11', 'azul', 0, 'inativo'], ['Renata Prado', '', '1993-02-02', 'azul', 1, 'trancado']
];
// Menores: [nome, apelido, nascimento, faixa, graus, perfil, família]
const KIDS = [
  ['Teo Lima', '', '2015-05-02', 'cinza', 2, 'alta', 'lima'], ['Luísa Lima', 'Lu', '2017-08-20', 'branca', 3, 'media', 'lima'],
  ['Pedro Henrique Dias', 'PH', '2016-03-14', 'amarela', 1, 'alta', 'dias'], ['Laura Dias', '', '2018-01-30', 'branca', 1, 'media', 'dias'],
  ['Miguel Torres', '', '2014-07-07', 'laranja', 2, 'media', 'torres'], ['Alice Ramos', '', '2016-11-19', 'cinza', 0, 'media', 'ramos'],
  ['Davi Moreira', '', '2013-04-23', 'verde', 1, 'alta', 'moreira'], ['Helena Castro', 'Lena', '2017-02-08', 'branca', 2, 'baixa', null],
  ['Arthur Nogueira', '', '2012-09-15', 'amarela', 3, 'media', null], ['Manuela Pires', 'Manu', '2019-06-01', 'branca', 0, 'novo', null]
];
const STU = [];   // { id, name, kid, profile, family, belt }
const startFor = prof => prof === 'novo' ? addDays(today, -Math.floor(2 + rnd() * Math.max(1, +today.slice(8, 10) - 3))) : addDays(today, -(120 + Math.floor(rnd() * 900)));
const phone = () => `(11) 9${String(Math.floor(1e7 + rnd() * 8.9e7)).slice(0, 4)}-${String(Math.floor(1000 + rnd() * 8999))}`;
for (const [name, nickname, birth_date, belt, degrees, profile, family] of [...ADULTS.map(a => [...a, null]), ...KIDS]) {
  const start_date = profile === 'novo' && startFor(profile).slice(0, 7) !== CUR ? today : startFor(profile);
  const kid = birth_date >= '2009';
  const s = (await api('POST', '/api/students', { name, nickname, birth_date, start_date, phone: kid ? undefined : phone(),
    email: kid ? undefined : `${name.split(' ')[0].normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()}.${name.split(' ').pop().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()}@exemplo.test` })).student;
  run('UPDATE students SET belt = ?, degrees = ?, belt_since = ?, degree_since = ? WHERE id = ?', belt, degrees, addDays(start_date, 30), addDays(today, -60 - Math.floor(rnd() * 200)), s.id);
  STU.push({ id: s.id, name, kid, profile, family, belt, start_date, birth_date });
}
const byName = n => STU.find(s => s.name === n);
for (const s of STU.filter(x => x.profile === 'inativo' || x.profile === 'trancado'))
  await api('PUT', `/api/students/${s.id}`, { name: s.name, birth_date: s.birth_date, start_date: s.start_date, status: s.profile });

// Matrículas nas turmas (módulo Turmas): adultos nas turmas adultas preferidas, crianças no Kids.
const ATIVOS = STU.filter(s => !['inativo', 'trancado'].includes(s.profile));
const PREFS = ['Fundamentos manhã', 'No-gi almoço', 'Fundamentos noite', 'Guarda e raspagens', 'Avançado', 'Open mat'];
for (const s of ATIVOS) s.likes = s.kid ? ['Kids'] : [...new Set([pick(PREFS), pick(PREFS), s.belt === 'branca' ? 'Fundamentos noite' : 'Avançado'])];
const enrolled = new Set();
for (const t of TURMAS) for (const s of ATIVOS.filter(x => x.likes.includes(t.name))) {
  const k = t.name + s.id; if (enrolled.has(k)) continue; enrolled.add(k);
  await api('POST', `/api/classes/${t.id}/enrollments`, { student_id: s.id }).catch(() => {});
}

// ---------- 60 dias de aulas e presenças ----------
const P = { alta: 0.85, media: 0.5, baixa: 0.22, risco: 0.6, novo: 0.7, inativo: 0.3, trancado: 0.3 };
const lastSeen = new Map();
const goes = (s, d) => {
  if (s.start_date > d) return false;
  if (s.profile === 'risco' && d > addDays(today, -(22 + (s.name.length % 15)))) return false;          // sumiu há 3 a 5 semanas
  if ((s.profile === 'inativo' || s.profile === 'trancado') && d > addDays(today, -45)) return false;
  // Quem não é do grupo de risco treina pelo menos uma vez por semana na reta final: "5 em risco" vale em qualquer data.
  const due = s.profile !== 'risco' && d >= addDays(today, -7) && !((lastSeen.get(s.id) || '') >= addDays(d, -6));
  const yes = due || rnd() < P[s.profile]; if (yes) lastSeen.set(s.id, d); return yes;
};
const techsFor = t => { const pool = TECHS.filter(x => t.cats.includes(x.category)); return pool.length ? [...new Set([0, 1, 2].map(() => pick(pool).id))] : []; };
const LESSONS = [];
for (let d = addDays(today, -60); d < today; d = addDays(d, 1))
  for (const t of TURMAS.filter(x => x.weekday === wdOf(d))) {
    const ids = STU.filter(s => s.likes && s.likes.includes(t.name) && goes(s, d)).map(s => s.id);
    if (!ids.length) continue;
    const l = await api('POST', '/api/lessons', { class_id: t.id, date: d, student_ids: ids, technique_ids: techsFor(t) });
    LESSONS.push({ id: l.id, date: d, turma: t, n: ids.length });
  }
// Hoje: as aulas que já terminaram têm chamada feita; as outras ficam por fazer.
for (const t of TURMAS.filter(x => x.weekday === WD && toMin(x.end) < nowMin)) {
  const ids = STU.filter(s => s.likes && s.likes.includes(t.name) && goes(s, today)).map(s => s.id);
  if (ids.length) await api('POST', '/api/lessons', { class_id: t.id, date: today, student_ids: ids, technique_ids: techsFor(t) });
}

// ---------- diário de aulas (últimas 3 semanas) ----------
const PLANOS = [
  ['Passagem de guarda toreando com controle de quadril', 'Trabalhar a pegada na calça e a troca de lado antes da guarda recompor.', 'Bom ritmo; atenção à postura da coluna na passagem.'],
  ['Raspagem de gancho a partir da meia-guarda', 'Construir o underhook e o gancho antes de raspar.', 'Turma assimilou bem; revisar o tempo do gancho na próxima.'],
  ['Defesa de estrangulamento das costas', 'Proteger o pescoço, tirar o primeiro gancho e girar para dentro.', 'Faixas brancas precisam repetir a mão na gola.'],
  ['Finalização: armlock da guarda fechada', 'Quebrar a postura e girar o quadril de 90°.', 'Muitos esquecem de fechar os joelhos; corrigido no drill.'],
  ['Queda: double leg com troca de nível', 'Abaixar o centro, entrar com o joelho e terminar com a cabeça por fora.', 'Treino de quedas no início da aula funcionou bem.'],
  ['Saída da montada com upa', 'Prender braço e perna do mesmo lado, ponte forte e girar.', 'Revisão para a turma iniciante; bom engajamento.']
];
const MOVS = ['toreando', 'raspagem de gancho', 'armlock', 'double leg', 'upa', 'pegada na gola', 'controle lateral', 'kimura'];
let jN = 0;
for (const l of LESSONS.filter(x => x.date >= addDays(today, -21) && x.turma.cats.length).filter((_, i) => i % 2 === 0).slice(0, 16)) {
  const [obj, content, guidance] = PLANOS[jN++ % PLANOS.length];
  await api('PUT', `/api/lessons/${l.id}/journal`, { content: `${content} Aquecimento de 10 min, drill técnico em duplas e 3 rolas de 5 min.`, objective: obj, guidance,
    movements: [pick(MOVS), pick(MOVS)].filter((x, i, a) => a.indexOf(x) === i), technique_ids: techsFor(l.turma).slice(0, 2), published: jN % 3 !== 0 });
}

// ---------- graduação: alunos aptos (tempo e aulas cumpridos para o próximo grau) ----------
for (const n of ['Bruno Alves', 'Helena Duarte', 'Júlia Ferreira', 'Diego Martins', 'Otávio Ribeiro', 'Natália Prado'])
  run('UPDATE students SET degree_since = ?, belt_since = ?, imported_classes_degree = 120, imported_classes_belt = 260 WHERE id = ?', addDays(today, -420), addDays(today, -900), byName(n).id);
// Henrique: 5 anos de treino, faixa branca 4 graus, perto da azul (falta o currículo).
run('UPDATE students SET belt_since = ?, degree_since = ?, imported_classes_belt = 480, imported_classes_degree = 40 WHERE id = ?', addDays(today, -1826), addDays(today, -200), byName('Henrique Madolio').id);
const curr = TECHS.filter(t => t.min_belt === 'branca');
const skills = curr.map((t, i) => ({ technique_id: t.id, level: i < curr.length * 0.6 ? (['Guarda', 'Raspagens'].includes(t.category) ? 5 : 3) : 2 }));
for (let i = 0; i < skills.length; i += 20) await api('PUT', `/api/students/${byName('Henrique Madolio').id}/skills`, { items: skills.slice(i, i + 20) });

// ---------- aula de demonstração agora (check-in aberto) ----------
const demoStart = Math.max(0, Math.floor((nowMin - 10) / 5) * 5), demoEnd = Math.min(23 * 60 + 59, demoStart + 90);
const demo = (await api('POST', '/api/classes', { name: 'Treino livre (demonstração de check-in)', weekday: WD, start_time: hm(demoStart), end_time: hm(demoEnd), modality: 'livre', level: 'todos', instructor_id: null })).id;
run('UPDATE classes SET created_at = ? WHERE id = ?', today + 'T03:00:00.000Z', demo);

// ---------- financeiro: planos, assinaturas e 3 meses de mensalidades ----------
const fin = (m, p, b) => api(m, '/api/fin' + p, b);
const plAdulto = (await fin('POST', '/plans', { name: 'Mensal Adulto', amount_cents: 22000, period: 'mensal', due_day: 10 })).plan;
const plKids = (await fin('POST', '/plans', { name: 'Mensal Kids', amount_cents: 17000, period: 'mensal', due_day: 5 })).plan;
const plTri = (await fin('POST', '/plans', { name: 'Trimestral Adulto', amount_cents: 59000, period: 'trimestral', due_day: 15 })).plan;
const PAGANTES = ATIVOS.filter(s => s.profile !== 'novo' || s.start_date < addDays(today, -1));
for (const s of PAGANTES) {
  const plan = s.kid ? plKids : (s.name.length % 7 === 0 ? plTri : plAdulto);
  const start = s.start_date > PREV2 + '-01' ? s.start_date : PREV2 + '-01';
  await fin('POST', '/subscriptions', { student_id: s.id, plan_id: plan.id, start_date: start, ...(s.family === 'dias' && s.name.startsWith('Laura') ? { discount_cents: 2000 } : {}) }).catch(() => {});
}
for (const c of [PREV2, PREV1, CUR, compAdd(CUR, 1)]) await fin('POST', '/generate', { competence: c });   // mês seguinte já lançado: mensalidades a vencer
// Quem fica devendo: os 5 em risco (em parte), Camila (vai pedir check-in hoje), Teo (família) e mais alguns.
const DEVEDORES = new Set(['Camila Rocha', 'Teo Lima', 'Gabriel Nunes', 'André Siqueira', 'Caio Fernandes', 'Eduardo Pinto', 'Mariana Teixeira', 'Arthur Nogueira'].map(n => byName(n).id));
const METHODS = ['pix', 'pix', 'pix', 'cartao_debito', 'cartao_credito', 'dinheiro'];
for (const c of sql(`SELECT id, student_id, due_date, amount_cents - discount_cents + surcharge_cents - paid_cents open FROM fin_charges WHERE cancelled_at IS NULL ORDER BY due_date`)) {
  if (c.open <= 0) continue;
  const past = c.due_date < today, dev = DEVEDORES.has(c.student_id);
  let pay = past ? (dev ? (c.due_date < PREV1 + '-01' && rnd() < 0.5) : rnd() < 0.93) : rnd() < (c.due_date.slice(0, 7) === CUR ? 0.3 : 0.05);   // poucos pagam o mês seguinte adiantado
  if (!pay) continue;
  const late = past && rnd() < 0.2, paidAt = late ? addDays(c.due_date, 3 + Math.floor(rnd() * 8)) : addDays(c.due_date, -Math.floor(rnd() * 5));
  const at = paidAt > today ? today : paidAt;
  const partial = !dev && past && rnd() < 0.04;
  await fin('POST', '/payments', { charge_id: c.id, amount_cents: partial ? Math.round(c.open / 2) : c.open, method: pick(METHODS), paid_at: at, request_id: RID() });
}
await fin('PUT', '/portal-settings', { enabled: true });

// ---------- Portal: contas de aluno e famílias (convite por link de 72h, aceito com a senha) ----------
const consume = (token, password, name) => call('', 'POST', '/api/invites/public/consume', { token, password, ...(name ? { name } : {}) });
const conta = async (sid, role, email, password, name) => {
  const r = await api('POST', '/api/admin/invites', { kind: 'entry', target_role: role, email, student_id: sid, ...(name ? { name } : {}) });
  if (r.token) await consume(r.token, password, name);
};
await conta(byName('Ana Souza').id, 'student', LOGINS.aluno.email, LOGINS.aluno.password);
await conta(byName('Bruno Alves').id, 'student', 'bruno@tatame.local', PORTAL_PASS);
await conta(byName('Camila Rocha').id, 'student', 'camila@tatame.local', PORTAL_PASS);
await conta(byName('Henrique Madolio').id, 'student', 'henrique@tatame.local', PORTAL_PASS);
await conta(byName('Teo Lima').id, 'guardian', LOGINS.familia.email, LOGINS.familia.password, LOGINS.familia.name);
await conta(byName('Luísa Lima').id, 'guardian', LOGINS.familia.email, LOGINS.familia.password, LOGINS.familia.name);   // conta já ativa: só ganha a Luísa
await conta(byName('Pedro Henrique Dias').id, 'guardian', 'dias@tatame.local', PORTAL_PASS, 'Roberta Dias');
await conta(byName('Laura Dias').id, 'guardian', 'dias@tatame.local', PORTAL_PASS, 'Roberta Dias');
await conta(byName('Davi Moreira').id, 'guardian', 'moreira@tatame.local', PORTAL_PASS, 'Sérgio Moreira');
// Convites pendentes (sem aceite) e expirados (emitidos há mais de 72 h).
for (const [n, role, email, name] of [['Miguel Torres', 'guardian', 'torres@exemplo.test', 'Patrícia Torres'], ['Alice Ramos', 'guardian', 'ramos@exemplo.test', 'Juliana Ramos'],
  ['Rafael Gomes', 'student', 'rafael.gomes@exemplo.test'], ['Sofia Carvalho', 'student', 'sofia.carvalho@exemplo.test']])
  await api('POST', '/api/admin/invites', { kind: 'entry', target_role: role, email, student_id: byName(n).id, ...(name ? { name } : {}) });
await api('POST', '/api/admin/invites', { kind: 'entry', target_role: 'professor', email: 'novo.professor@exemplo.test', name: 'Prof. Tiago Lemos' }).catch(e => console.warn('convite de professor não criado:', e.message));
for (const [n, email] of [['Felipe Costa', 'felipe.costa@exemplo.test'], ['Lucas Andrade', 'lucas.andrade@exemplo.test']]) {
  await api('POST', '/api/admin/invites', { kind: 'entry', target_role: 'student', email, student_id: byName(n).id });
  run("UPDATE access_invites SET created_at = ?, expires_at = ? WHERE email = ?", addDays(today, -9) + 'T15:00:00.000Z', addDays(today, -6) + 'T15:00:00.000Z', email);
}

// ---------- check-ins pendentes hoje (Camila está inadimplente: selo "Pendência financeira") ----------
for (const [email, password, sid] of [[LOGINS.aluno.email, LOGINS.aluno.password, byName('Ana Souza').id], ['bruno@tatame.local', PORTAL_PASS, byName('Bruno Alves').id],
  ['camila@tatame.local', PORTAL_PASS, byName('Camila Rocha').id], [LOGINS.familia.email, LOGINS.familia.password, byName('Teo Lima').id]]) {
  const { cookie } = await call('', 'POST', '/api/portal/login', { email, password });
  await call(cookie, 'POST', `/api/portal/students/${sid}/checkin`, { slot: 'c:' + demo }).catch(e => console.warn('check-in de exemplo não criado:', e.message));
}

// ---------- Termo de Responsabilidade e PAR-Q (migração 018) ----------
// A exigência fica LIGADA nesta academia. Ana (login de aluno) e Carla (login de família) ficam com o aceite PENDENTE para você ver a tela
// do primeiro acesso; as demais contas do Portal já aceitaram (uma delas com restrição de saúde), e isso aparece na Ficha 360° do aluno.
await api('PUT', '/api/settings/terms', { required: true });
const TERMS_VERSION = (await call('', 'POST', '/api/portal/login', { email: 'bruno@tatame.local', password: PORTAL_PASS }).then(async r => (await call(r.cookie, 'GET', '/api/portal/terms')).j.version));
const aceitar = async (email, password, studentIds, answers, notes) => {
  const { cookie } = await call('', 'POST', '/api/portal/login', { email, password });
  await call(cookie, 'POST', '/api/portal/terms/accept', { version: TERMS_VERSION, student_ids: studentIds, answers, notes, agree: true });
};
const NAO = [false, false, false, false, false, false, false];
await aceitar('bruno@tatame.local', PORTAL_PASS, [byName('Bruno Alves').id], NAO);
await aceitar('henrique@tatame.local', PORTAL_PASS, [byName('Henrique Madolio').id], [false, false, false, false, true, false, false], 'Operei o joelho direito em 2024; liberado pelo ortopedista para treinar sem queda de impacto.');
await aceitar('dias@tatame.local', PORTAL_PASS, [byName('Pedro Henrique Dias').id, byName('Laura Dias').id], NAO);
await aceitar('moreira@tatame.local', PORTAL_PASS, [byName('Davi Moreira').id], [false, false, false, false, false, false, true], 'Asma leve; usa bombinha antes do treino.');

// ---------- Aula Experimental: pedidos pela página pública (/<slug>/experimental) ----------
const SLUG = one('SELECT slug FROM academies LIMIT 1').slug;
const turmaExp = TURMAS.find(x => x.name === 'Fundamentos noite');
for (const [name, phone, objective, class_id] of [['Rodrigo Menezes', '(11) 98123-4567', 'Condicionamento', turmaExp.id], ['Aline Barros', '(11) 97654-3210', 'Defesa pessoal', undefined], ['Thiago Pires', '(21) 99876-5432', 'Competir', turmaExp.id]])
  await call('', 'POST', `/api/public/academies/${SLUG}/experimental`, { name, phone, objective, class_id });

// ---------- estoque: categorias, produtos, movimentações e 2 itens em estoque baixo ----------
const cat = async n => (await api('POST', '/api/stock/categories', { name: n })).category.id;
const [cQ, cF, cR, cP] = [await cat('Quimonos'), await cat('Faixas'), await cat('Rashguards'), await cat('Proteção')];
const prod = async (name, category_id, variants, description) => {
  const id = (await api('POST', '/api/stock/products', { name, category_id, description, variants })).product_id;
  return (await api('GET', `/api/stock/products/${id}`)).variants;
};
const qtA = await prod('Quimono Trançado Branco', cQ, [{ name: 'A1', size: 'A1', min_qty: 2, initial_qty: 6 }, { name: 'A2', size: 'A2', min_qty: 3, initial_qty: 12 }, { name: 'A3', size: 'A3', min_qty: 3, initial_qty: 2 }, { name: 'A4', size: 'A4', min_qty: 2, initial_qty: 5 }], 'Algodão trançado, 450 g');
const qtK = await prod('Quimono Kids Azul', cQ, [{ name: 'M1', size: 'M1', min_qty: 2, initial_qty: 7 }, { name: 'M2', size: 'M2', min_qty: 2, initial_qty: 8 }, { name: 'M3', size: 'M3', min_qty: 2, initial_qty: 6 }]);
const fx = await prod('Faixa Oficial', cF, ['branca', 'azul', 'roxa', 'marrom', 'preta'].map(c => ({ name: c, min_qty: 3, initial_qty: c === 'branca' ? 25 : c === 'preta' ? 6 : 12 })));
const fxk = await prod('Faixa Infantil', cF, ['cinza', 'amarela', 'laranja', 'verde'].map(c => ({ name: c, min_qty: 3, initial_qty: c === 'laranja' ? 2 : 10 })));
const rg = await prod('Rashguard Tatame Manga Longa', cR, ['P', 'M', 'G', 'GG'].map(t => ({ name: t, size: t, min_qty: 2, initial_qty: 8 })));
await prod('Protetor Bucal', cP, [{ name: 'Único', min_qty: 5, initial_qty: 30 }]);
await prod('Joelheira de Compressão', cP, ['P', 'M', 'G'].map(t => ({ name: t, size: t, min_qty: 2, initial_qty: 9 })));
const MV = b => api('POST', '/api/stock/movements', { request_id: RID(), ...b });
await MV({ variant_id: qtA[1].id, kind: 'compra', quantity: 6, note: 'Reposição do fornecedor' });
await MV({ variant_id: rg[1].id, kind: 'compra', quantity: 4 });
for (const [v, n] of [[qtA[1], 'Fábio Matos'], [qtA[0], 'Giovana Reis'], [fx[0], 'Hugo Batista'], [fx[0], 'Fábio Matos'], [qtK[1], 'Manuela Pires'], [rg[2], 'Bruno Alves'], [fx[1], 'Ana Souza']])
  await MV({ variant_id: v.id, kind: 'entrega', quantity: 1, student_id: byName(n).id });
await MV({ variant_id: rg[0].id, kind: 'perda', quantity: 1, note: 'Costura aberta' });
await MV({ variant_id: fx[4].id, kind: 'uso_interno', quantity: 1, note: 'Cerimônia de graduação' });
void fxk;

// ---------- comunicação, avisos, eventos e CRM ----------
await api('POST', '/api/comm/campaigns', { request_id: RID(), title: 'Seminário de guarda no sábado', body: 'Sábado às 10h teremos seminário especial de guarda, aberto a todos os alunos. Tragam a família!', category: 'aula', audience_type: 'students', channels: ['internal'], segment: { student_status: 'ativo' }, confirm_mass: true });
await api('POST', '/api/comm/campaigns', { request_id: RID(), title: 'Graduação de fim de ano', body: 'Olá {responsavel}! A cerimônia de graduação de {aluno} será no dia 13/12 às 16h.', category: 'aviso', audience_type: 'guardians', channels: ['internal'], segment: { student_status: 'ativo' }, confirm_mass: true });
await api('POST', '/api/notices', { title: 'Horário de fim de ano', body: 'Entre 24/12 e 01/01 a academia funciona só com open mat às 10h.', audience: 'todos', pinned: 1 });
await api('POST', '/api/notices', { title: 'Reunião de pais do Kids', body: 'Sexta-feira, depois da aula Kids, conversa rápida sobre o campeonato infantil.', audience: 'responsaveis' });
await api('POST', '/api/events', { name: 'Copa Tatame de Verão', kind: 'campeonato', modality: 'Jiu-jitsu (Gi)', event_date: addDays(today, 18), start_time: '09:00', publish: 1 }).catch(e => console.warn('evento não criado:', e.message));
await api('POST', '/api/events', { name: 'Seminário de Guarda com Prof. Diego', kind: 'seminario', modality: 'Jiu-jitsu (Gi)', event_date: addDays(today, 5), start_time: '10:00', publish: 1 }).catch(e => console.warn('evento não criado:', e.message));
for (const [name, source, ph] of [['Marcos Tavares', 'instagram', '(11) 98811-2233'], ['Fernanda Leal', 'indicacao', '(11) 97722-3344'], ['Ricardo Brandão', 'site', '(11) 96633-4455'], ['Clara Antunes', 'passou_na_porta', '(11) 95544-5566']])
  await api('POST', '/api/crm/leads', { name, source, phone: ph }).catch(e => console.warn('interessado não criado:', e.message));

// ---------- Super-Admin + academias fictícias extras para gestão SaaS ----------
await api('POST', '/api/staff', { name: LOGINS.superadmin.name, email: LOGINS.superadmin.email, password: LOGINS.superadmin.password, role: 'admin', belt: 'preta' });
env.SUPERADMIN_STAFF_IDS = DB.raw.prepare('SELECT id FROM staff WHERE email = ?').get(LOGINS.superadmin.email).id;
const extraAcads = [
  ['Alliance Zona Sul', 'alliance-zona-sul', 'Jiu-Jitsu', 'pro', 'active', 'monthly', null],
  ['Dojo Dragão Branco', 'dojo-dragao-branco', 'Judô', 'essencial', 'trialing', 'monthly', new Date(Date.now() + 5 * 864e5).toISOString()],
  ['CT Nova Guarda', 'ct-nova-guarda', 'Jiu-Jitsu & No-Gi', 'master', 'trialing', 'monthly', new Date(Date.now() - 2 * 864e5).toISOString()]
];
for (const [n, sl, mod, pl, stSub, cyc, trEnd] of extraAcads) {
  const aid = `demo-acad-${sl}`;
  run(`INSERT OR IGNORE INTO academies (id, name, slug, primary_modality, plan_code, subscription_status, billing_cycle, trial_ends_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, aid, n, sl, mod, pl, stSub, cyc, trEnd);
}

// ---------- conferência ----------
const st = await api('GET', '/api/state'), K = st.dashboard.kpis, ov = await fin('GET', '/overview'), stk = await api('GET', '/api/stock/overview'), inv = await api('GET', '/api/admin/invites');
const ck = await api('GET', '/api/checkin/requests?date=' + today), brl = c => 'R$ ' + (c / 100).toFixed(2).replace('.', ',');
console.log(`Seed: ${st.students.length} alunos (${K.active_students} ativos, ${K.new_this_month} novos no mês, ${K.at_risk} em risco, ${K.ready} aptos à graduação) · ${LESSONS.length} aulas em 60 dias · ${jN} diários
      financeiro do mês: ${brl(ov.received_cents)} recebido de ${brl(ov.expected_cents)} previsto · em atraso ${brl(ov.overdue_cents)} (${ov.overdue_students} alunos)
      check-ins pendentes hoje: ${ck.items.filter(r => r.status === 'pending').length} · estoque baixo: ${stk.kpis.baixo} (zerado ${stk.kpis.zerado}) · convites: ${inv.counts.pendente} pendentes, ${inv.counts.utilizado} aceitos, ${inv.counts.expirado} expirados`);

if (CHECK) {
  const fails = [], ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails.push(m); };
  const kids = STU.filter(s => s.kid).length, fam = one("SELECT count(*) n FROM portal_links l JOIN portal_accounts a ON a.id = l.account_id WHERE l.relation = 'guardian' AND l.revoked_at IS NULL").n;
  ok(st.students.length >= 40 && kids >= 8 && STU.some(s => s.profile === 'inativo'), `~45 alunos, adultos e menores, com inativos (${st.students.length}, ${kids} menores)`);
  ok(K.at_risk === 5, `5 em risco de evasão (${K.at_risk})`);
  ok(fam >= 5 && one("SELECT count(*) n FROM portal_links l JOIN portal_accounts a ON a.id = l.account_id WHERE a.email = ? AND l.revoked_at IS NULL", LOGINS.familia.email).n === 2, 'famílias vinculadas (família de teste com 2 filhos)');
  ok(LESSONS.length > 150 && one('SELECT min(date) d FROM lessons').d <= addDays(today, -55), `60 dias de aulas e presenças (${LESSONS.length} aulas)`);
  const pend = ck.items.filter(r => r.status === 'pending');
  ok(pend.length >= 3 && pend.some(r => r.fin_pending) && pend.some(r => !r.fin_pending), `check-ins pendentes hoje, 1+ de inadimplente (${pend.length})`);
  ok(ov.received_cents > 0 && ov.overdue_cents > 0 && one("SELECT count(*) n FROM fin_charges WHERE due_date >= ? AND paid_cents = 0", today).n > 0, 'financeiro com pagas, atrasadas e a vencer');
  ok(jN >= 10, `diário de aulas (${jN})`); ok(K.ready >= 3, `alunos aptos à graduação (${K.ready})`);
  ok(stk.kpis.baixo === 2 && stk.kpis.produtos >= 6 && one('SELECT count(*) n FROM stock_movements').n > 20, `estoque com movimentações e 2 itens baixos (${stk.kpis.baixo})`);
  ok(inv.counts.pendente >= 3 && inv.counts.utilizado >= 3 && inv.counts.expirado >= 2, 'convites pendentes, aceitos e expirados');
  const tp = one('SELECT count(*) n, sum(health_status = \'com_restricao\') r FROM terms_acceptances');
  ok(tp.n >= 5 && tp.r >= 2, `termo/PAR-Q: aceites registrados, com restrição de saúde (${tp.n} aceites, ${tp.r} com restrição)`);
  { const r = await W.fetch(new Request(HOST + '/api/portal/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: JSON.stringify({ email: LOGINS.aluno.email, password: LOGINS.aluno.password }) }), env);
    const m = await W.fetch(new Request(HOST + '/api/portal/me', { headers: { cookie: r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') } }), env);
    ok((await m.json()).terms.pending === 1, 'login de aluno (Ana): termo pendente, a tela de aceite aparece no primeiro acesso'); }
  const lx = one("SELECT count(*) n FROM crm_leads WHERE source = 'site' AND source_detail LIKE 'Aula experimental%'").n;
  ok(lx >= 3, `aula experimental: pedidos da página pública no CRM (${lx})`);
  ok((await W.fetch(new Request(HOST + '/' + SLUG + '/experimental'), env)).status === 200, 'página pública /' + SLUG + '/experimental responde 200');
  ok(one('SELECT count(*) n FROM comm_campaigns').n >= 2 && one('SELECT count(*) n FROM notices').n >= 2, 'comunicados e avisos publicados');
  for (const [k, l] of Object.entries(LOGINS)) {
    const r = await W.fetch(new Request(HOST + (k === 'aluno' || k === 'familia' ? '/api/portal/login' : '/api/login'), { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: JSON.stringify({ email: l.email, password: l.password }) }), env);
    ok(r.status === 200, `login de teste: ${k}`);
  }
  const saLogin = await call('', 'POST', '/api/login', { email: LOGINS.superadmin.email, password: LOGINS.superadmin.password });
  const saOv = (await call(saLogin.cookie, 'GET', '/api/superadmin/overview')).j;
  ok(saOv.kpis.total_academies >= 4 && saOv.kpis.mrr_cents > 0, 'painel Super-Admin com múltiplas academias e MRR');
  process.exit(fails.length ? 1 : 0);
}

// ---------- servidor ----------
const server = http.createServer(async (req, res) => {
  try {
    const ch = []; for await (const c of req) ch.push(c);
    const r = await W.fetch(new Request(HOST + req.url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(ch) }), env);
    const h = {}; r.headers.forEach((v, k) => { if (k !== 'set-cookie') h[k] = v; });
    const sc = r.headers.getSetCookie().map(c => c.replace(/;\s*Secure/i, '')); if (sc.length) h['set-cookie'] = sc;
    res.writeHead(r.status, h); res.end(Buffer.from(await r.arrayBuffer()));
  } catch (e) { res.writeHead(500); res.end(String(e)); }
});
server.listen(PORT, '127.0.0.1', () => console.log(`
Tatame DEMO rodando em ${HOST}  (banco em memória; nada é enviado a produção ou staging)

  Painel da equipe ... ${HOST}/
    Admin:      ${LOGINS.admin.email}       senha: ${LOGINS.admin.password}
    Professor:  ${LOGINS.professor.email}   senha: ${LOGINS.professor.password}
  Super-Admin ........ ${HOST}/superadmin
    Dono SaaS:  ${LOGINS.superadmin.email}  senha: ${LOGINS.superadmin.password}
  Landing & Legais ... ${HOST}/site  |  /privacidade  |  /termos  |  /suporte
  Portal ............. ${HOST}/aluno/
    Aluno:      ${LOGINS.aluno.email}       senha: ${LOGINS.aluno.password}   (Ana Souza)
    Família:    ${LOGINS.familia.email}     senha: ${LOGINS.familia.password}   (Teo e Luísa Lima)
  Termo e PAR-Q: Ana e Carla entram com o aceite PENDENTE (tela do primeiro acesso); as demais contas já aceitaram.
  Aula experimental (pública): ${HOST}/${SLUG}/experimental

Para parar: Ctrl+C (os dados são recriados na próxima vez).
`));
