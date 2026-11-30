// Popula o PREVIEW com uma academia FICTÍCIA, só pela API (mesmas validações, permissões e auditoria do app): equipe, turmas,
// técnicas do currículo base, alunos, quatro semanas de aulas com presença, CRM, estoque com entrega, graduação por
// modalidade, mural e uma conta do Portal já ativada. Nenhum dado real; nenhum SQL direto; nenhum segredo gravado em arquivo.
//
//   node tools/preview-seed.mjs --setup-code <código de setup-code --env preview> [--url https://preview.tatame.com.br]
//
// Travas: só aceita os endereços do preview (preview.tatame.com.br, *.tatame-preview.pages.dev) ou localhost (testes); só
// roda num banco recém-criado (o servidor precisa responder setup_needed: true), então nunca mexe em dados existentes e não
// duplica nada. A senha das contas fictícias vem de TATAME_PREVIEW_PASSWORD ou é gerada e mostrada UMA vez no terminal.
import { readFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const PREVIEW_HOSTS = /^(preview\.tatame\.com\.br|([0-9a-z-]+\.)?tatame-preview\.pages\.dev)$/i;
const LOCAL = /^(localhost|127\.0\.0\.1)$/;
export const ACCOUNTS = { admin: 'admin@preview.tatame.invalid', prof: 'professor@preview.tatame.invalid', aluno: 'aluno@preview.tatame.invalid' };

export function checkUrl(raw) {
  let u; try { u = new URL(raw); } catch { throw new Error('URL inválida.'); }
  if (LOCAL.test(u.hostname)) { if (!/^https?:$/.test(u.protocol)) throw new Error('URL local inválida.'); return u.origin; }
  if (u.protocol !== 'https:' || !PREVIEW_HOSTS.test(u.hostname)) throw new Error(`Destino recusado: ${u.hostname}. O semeador só roda no preview (preview.tatame.com.br ou *.tatame-preview.pages.dev).`);
  return u.origin;
}
export function parseArgs(argv) {
  const o = { url: 'https://preview.tatame.com.br', code: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--url') o.url = argv[++i]; else if (a.startsWith('--url=')) o.url = a.slice(6);
    else if (a === '--setup-code') o.code = argv[++i]; else if (a.startsWith('--setup-code=')) o.code = a.slice(13);
    else throw new Error(`Argumento não aceito: ${a}`);
  }
  o.url = checkUrl(o.url);
  if (!o.code) throw new Error('Informe --setup-code (gerado por: node tools/db.mjs setup-code --env preview).');
  return o;
}
const genPassword = () => 'preview-' + randomBytes(12).toString('base64url');
const tz = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' });
const addDays = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const weekday = d => new Date(d + 'T12:00:00Z').getUTCDay();

// Técnicas do currículo base (db/seed_tecnicas.sql), cadastradas pela API.
export function baseTechniques() {
  const sql = readFileSync(ROOT + 'db/seed_tecnicas.sql', 'utf8'), out = [];
  for (const m of sql.matchAll(/\(\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)'\s*,\s*'([a-z]+)'\s*,\s*(\d+)\s*,\s*'((?:[^']|'')*)'\s*\)/g))
    out.push({ name: m[1].replace(/''/g, "'"), category: m[2].replace(/''/g, "'"), min_belt: m[3], difficulty: Number(m[4]), description: m[5].replace(/''/g, "'") });
  return out;
}

export async function seed({ url, code, password = process.env.TATAME_PREVIEW_PASSWORD || genPassword(), fetchImpl = fetch, log = console.log, today = tz.format(new Date()) }) {
  if (password.length < 10) throw new Error('A senha precisa de pelo menos 10 caracteres.');
  const jars = {};
  const call = async (who, method, path, body) => {
    const r = await fetchImpl(url + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', ...(jars[who] ? { cookie: jars[who] } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const sc = typeof r.headers.getSetCookie === 'function' ? r.headers.getSetCookie() : [r.headers.get('set-cookie')].filter(Boolean);
    const add = sc.map(c => c.split(';')[0]).filter(c => !/=$/.test(c));
    if (add.length) { const m = new Map((jars[who] || '').split('; ').filter(Boolean).map(c => [c.split('=')[0], c])); for (const c of add) m.set(c.split('=')[0], c); jars[who] = [...m.values()].join('; '); }
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${j && j.error ? j.error : ''}`.trim());
    return j;
  };
  const st = await call('anon', 'GET', '/api/status');
  if (!st || st.setup_needed !== true) throw new Error('Este banco já tem academia configurada. O semeador só roda num preview recém-criado (nada foi alterado).');

  log('[seed] academia e equipe');
  await call('admin', 'POST', '/api/setup', { academy_name: 'Academia Preview (dados fictícios)', name: 'Admin Preview', email: ACCOUNTS.admin, password, setup_code: code });
  await call('admin', 'POST', '/api/staff', { name: 'Prof. Marina Fictícia', email: ACCOUNTS.prof, password, role: 'professor', belt: 'preta' });
  const state0 = await call('admin', 'GET', '/api/state');
  const adminId = state0.me.id, profId = state0.staff.find(s => s.name === 'Prof. Marina Fictícia').id;

  log('[seed] técnicas do currículo base');
  const techs = baseTechniques();
  for (const t of techs) await call('admin', 'POST', '/api/techniques', t);
  const techIds = (await call('admin', 'GET', '/api/state')).techniques.map(t => t.id);

  log('[seed] turmas (a grade inclui o dia de hoje)');
  const wd = weekday(today), other = (wd + 2) % 7;
  const CLASSES = [
    { name: 'Manhã', weekday: wd, start_time: '07:00', end_time: '08:00', modality: 'gi', instructor_id: adminId },
    { name: 'Adulto', weekday: wd, start_time: '19:00', end_time: '20:00', modality: 'gi', instructor_id: profId },
    { name: 'No-gi', weekday: other, start_time: '20:00', end_time: '21:00', modality: 'nogi', instructor_id: adminId },
    { name: 'Kids', weekday: (wd + 4) % 7, start_time: '18:00', end_time: '19:00', modality: 'gi', instructor_id: profId }
  ];
  const classIds = [];
  for (const c of CLASSES) { const r = await call('admin', 'POST', '/api/classes', c); classIds.push(r.id); }

  log('[seed] alunos');
  const STUDENTS = [
    ['Aluno Preview', 'Prévia', '1994-05-10', 'azul', 2], ['Bruna Exemplo', 'Bru', '1998-03-02', 'branca', 3], ['Caio Teste', '', '1990-07-21', 'roxa', 1],
    ['Daniela Modelo', 'Dani', '1987-11-30', 'marrom', 0], ['Eduardo Amostra', 'Edu', '2001-01-15', 'branca', 1], ['Fernanda Demo', '', '1995-09-09', 'azul', 4],
    ['Gustavo Simulado', 'Guga', '1992-04-04', 'branca', 0], ['Helena Ficção', '', '1999-12-12', 'branca', 2], ['Igor Protótipo', '', '1985-06-06', 'preta', 1],
    ['Júlia Ensaio', 'Ju', '2003-08-18', 'branca', 4], ['Lucas Kids', '', addDays(today, -365 * 9), 'cinza', 1], ['Marina Kids', '', addDays(today, -365 * 11), 'amarela', 0]
  ];
  const stu = [];
  for (const [name, nickname, birth_date, belt, degrees] of STUDENTS) {
    const r = await call('admin', 'POST', '/api/students', { name, nickname, birth_date, start_date: addDays(today, -400), belt, degrees, belt_since: addDays(today, -300), degree_since: addDays(today, -90) });
    stu.push(r.student.id);
  }

  log('[seed] quatro semanas de aulas com presença');
  let lessons = 0;
  for (let back = 28; back >= 1; back--) {
    const d = addDays(today, -back);
    for (let i = 0; i < CLASSES.length; i++) {
      if (CLASSES[i].weekday !== weekday(d)) continue;
      const kids = CLASSES[i].name === 'Kids';
      const present = (kids ? stu.slice(10) : stu.slice(0, 10)).filter((_, k) => (k + back) % 3 !== 0);
      await call('admin', 'POST', '/api/lessons', { class_id: classIds[i], date: d, student_ids: present, technique_ids: techIds.slice((back * 3) % 40, (back * 3) % 40 + 3) });
      lessons++;
    }
  }

  log('[seed] CRM');
  const leads = [];
  for (const [name, phone, source] of [['Rafael Interessado', '11 90000-0001', 'instagram'], ['Sofia Curiosa', '11 90000-0002', 'indicacao'], ['Tiago Visitante', '11 90000-0003', 'passou_na_porta'], ['Vera Retorno', '11 90000-0004', 'ex_aluno'], ['Wagner Site', '11 90000-0005', 'site']])
    leads.push((await call('admin', 'POST', '/api/crm/leads', { name, phone, source })).lead);
  const stages = (await call('admin', 'GET', '/api/crm/leads?limit=1')).stages.filter(s => s.outcome === 'aberto');
  if (stages[1]) await call('admin', 'POST', `/api/crm/leads/${leads[0].id}/stage`, { stage_id: stages[1].id });
  const ontem10 = addDays(today, -1) + 'T10:00';
  await call('admin', 'POST', `/api/crm/leads/${leads[0].id}/interactions`, { kind: 'whatsapp', body: 'Perguntou dos horários da turma Adulto.', occurred_at: ontem10 });
  await call('admin', 'POST', '/api/crm/tasks', { lead_id: leads[1].id, title: 'Convidar para aula experimental', due_date: addDays(today, 1), assignee_id: profId });
  await call('admin', 'POST', '/api/crm/tasks', { student_id: stu[6], title: 'Ligar: sem treinar há 2 semanas', due_date: today, assignee_id: adminId });

  log('[seed] estoque com entrega');
  const cq = (await call('admin', 'POST', '/api/stock/categories', { name: 'Quimonos' })).category.id;
  const cf = (await call('admin', 'POST', '/api/stock/categories', { name: 'Faixas' })).category.id;
  const pq = (await call('admin', 'POST', '/api/stock/products', { name: 'Quimono Branco', category_id: cq, variants: [{ name: 'A1', initial_qty: 6 }, { name: 'A2', initial_qty: 10 }, { name: 'A3', initial_qty: 3 }] })).product_id;
  await call('admin', 'POST', '/api/stock/products', { name: 'Faixa Azul', category_id: cf, variants: [{ name: 'A2', initial_qty: 4 }] });
  const vA2 = (await call('admin', 'GET', `/api/stock/products/${pq}`)).variants.find(v => v.name === 'A2').id;
  await call('admin', 'POST', '/api/stock/movements', { request_id: 'seed-' + randomUUID(), variant_id: vA2, kind: 'entrega', quantity: 1, student_id: stu[1] });

  log('[seed] graduação por modalidade');
  const sys = (await call('admin', 'POST', '/api/grad/systems', { modality: 'Jiu-jitsu', name: 'Adulto', description: 'Sistema fictício do preview',
    levels: [['Branca', 4, '#f4f4f1'], ['Azul', 4, '#1f5fbf'], ['Roxa', 4, '#6b3fa0'], ['Marrom', 4, '#6d4426'], ['Preta', 6, '#111111']].map(([name, degrees, color]) => ({ name, degrees, color })),
    criteria: [{ name: 'Técnica' }, { name: 'Defesa' }, { name: 'Disciplina' }] })).system;
  const lv = Object.fromEntries(sys.levels.map(l => [l.name, l.id]));
  const enr = [];
  for (const [i, level, degree] of [[0, 'Azul', 2], [1, 'Branca', 3], [2, 'Roxa', 1]])
    enr.push((await call('admin', 'POST', '/api/grad/enrollments', { request_id: 'seed-' + randomUUID(), student_id: stu[i], system_id: sys.id, level_id: lv[level], degree, since: addDays(today, -120) })).enrollment);
  await call('admin', 'POST', '/api/grad/evaluations', { request_id: 'seed-' + randomUUID(), enrollment_id: enr[1].id, status: 'agendada', scheduled_for: addDays(today, 7), evaluator_id: profId });

  log('[seed] mural e Portal do Aluno');
  await call('admin', 'POST', '/api/notices', { title: 'Bem-vindo ao preview', body: 'Ambiente de demonstração com dados fictícios. Pode testar à vontade.', audience: 'todos', pinned: true });
  // Convite por LINK de 72h (o convite por código foi desativado): o administrador emite e a conta é ativada pelo aceite do link.
  const inv = await call('admin', 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'student', email: ACCOUNTS.aluno, student_id: stu[0] });
  await call('aluno', 'POST', '/api/invites/public/consume', { token: inv.token, password });

  const summary = { techniques: techs.length, classes: CLASSES.length, students: STUDENTS.length, lessons, leads: leads.length, products: 2, grad_enrollments: enr.length, notices: 1, portal_accounts: 1 };
  return { summary, password, accounts: ACCOUNTS };
}

async function main(argv) {
  const o = parseArgs(argv);
  const r = await seed({ url: o.url, code: o.code });
  console.log('[seed] pronto:', JSON.stringify(r.summary));
  console.log(`\nContas FICTÍCIAS do preview (${o.url}) — a senha aparece só agora; guarde no seu gerenciador:`);
  console.log(`  equipe (administrador): ${r.accounts.admin}\n  equipe (professora):    ${r.accounts.prof}\n  Portal do Aluno (/aluno/): ${r.accounts.aluno}\n  senha das três: ${r.password}`);
  return 0;
}
if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].replace(/\//g, '\\').toLowerCase()) {
  main(process.argv.slice(2)).then(c => process.exit(c), e => { console.error('[seed] ERRO: ' + e.message); process.exit(3); });
}
