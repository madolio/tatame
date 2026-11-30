// Testes proporcionais da Sprint 3 (Aluno Completo — Evolução, Graduação, Diário e Eventos):
// Valida: contagem exclusiva de presenças oficiais (nunca check-ins pendentes), isolamento entre alunos e privacidade
// no Diário Pedagógico (sem anotações de outros alunos), eventos disponíveis e passados, ausência total de escrita
// financeira e o contrato global window.TatameAlunoEvolucao (mount + renderSummaryCard).
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = comConviteLink((await import('../web/_worker.js')).default);

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
const yearsAgo = y => {
  const [Y, M, D] = today.split('-').map(Number);
  return new Date(Date.UTC(Y - y, M - 1, D)).toISOString().slice(0, 10);
};

let ipSeq = 1;
async function makeAcademy(name, email) {
  const DB = makeD1();
  DB.load(path.join(ROOT, 'db/schema.sql'));
  DB.load(path.join(ROOT, 'db/seed_tecnicas.sql'));
  const env = { DB, ASSETS: { fetch: () => new Response('static') } };
  const call = async (ck, method, p, body) => {
    const r = await W.fetch(new Request('https://tatame.test' + p, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(method !== 'GET' ? { 'x-tatame': '1' } : {}),
        ...(ck ? { cookie: ck } : {}),
        'cf-connecting-ip': '198.51.100.' + (ipSeq++ % 240 + 1)
      },
      body: body !== undefined ? JSON.stringify(body) : undefined
    }), env);
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: r.status, body: json, text, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  const code = generateCode();
  DB.raw.exec(buildSetupSql(code));
  const s = await call('', 'POST', '/api/setup', {
    academy_name: name, name: 'Admin ' + name, email, password: 'cordafina-71', setup_code: code
  });
  assert.strictEqual(s.status, 201);
  return { DB, env, call, admin: s.cookie };
}

let fails = 0;
async function step(name, fn) {
  try { await fn(); console.log('ok  ', name); }
  catch (e) { fails++; console.error('FAIL', name, '\n', e); }
}

// ---------- Cenário ----------
const A = await makeAcademy('Academia Alfa', 'admin@alfa.test');
const B = await makeAcademy('Academia Beta', 'admin@beta.test');
const { DB, call, admin } = A;

await call(admin, 'POST', '/api/staff', { name: 'Prof. Renato', email: 'renato@alfa.test', password: 'senhaprof-1', role: 'professor', belt: 'preta' });
const profId = DB.raw.prepare("SELECT id FROM staff WHERE email = 'renato@alfa.test'").get().id;
const profCk = (await call('', 'POST', '/api/login', { email: 'renato@alfa.test', password: 'senhaprof-1' })).cookie;

const ana = (await call(admin, 'POST', '/api/students', {
  name: 'Ana Evolucao', belt: 'azul', degrees: 1, sex: 'f',
  birth_date: yearsAgo(27), start_date: addDays(today, -360), belt_since: addDays(today, -200), degree_since: addDays(today, -90),
  notes: 'OBS-INTERNA-ANA'
})).body.student;

const bruno = (await call(admin, 'POST', '/api/students', {
  name: 'Bruno Vizinho', belt: 'roxa', degrees: 2, sex: 'm',
  birth_date: yearsAgo(29), start_date: addDays(today, -500), belt_since: addDays(today, -300), degree_since: addDays(today, -120),
  notes: 'OBS-INTERNA-BRUNO'
})).body.student;

const activatePortal = async (sid, kind, email, name) => {
  const inv = await call(admin, 'POST', `/api/students/${sid}/portal/invite`, { kind, email, ...(name ? { name } : {}) });
  assert.strictEqual(inv.status, 200, JSON.stringify(inv.body));
  const act = await call('', 'POST', '/api/portal/activate', { email, code: inv.body.issued.code, password: 'portal-evolucao-2026' });
  assert.strictEqual(act.status, 200, JSON.stringify(act.body));
  return act.cookie;
};

const anaCk = await activatePortal(ana.id, 'student', 'ana@evolucao.test');
const brunoCk = await activatePortal(bruno.id, 'student', 'bruno@evolucao.test');
const maeAnaCk = await activatePortal(ana.id, 'guardian', 'mae.ana@evolucao.test', 'Responsavel Ana');

const cls = (await call(admin, 'POST', '/api/classes', {
  name: 'Gi Noite Evolucao', weekday: 2, start_time: '19:00', end_time: '20:30', modality: 'gi', instructor_id: profId
})).body;

// Aulas oficiais:
// L1: Ana + Bruno presentes (diário publicado com anotações individuais para Ana E para Bruno)
// L2: Ana presente (sem diário) -> Ana tem 2 presenças oficiais no total
// L3: Bruno presente (diário publicado exclusivo do Bruno) -> Bruno tem 2 presenças oficiais no total
// L4: Ana presente (rascunho não publicado) — espera: se L4 tiver presença da Ana, seriam 3; vamos deixar Ana com 2 oficiais (L1 e L2) e L4 como rascunho de L2!
const L1 = (await call(profCk, 'POST', '/api/lessons', {
  class_id: cls.id, date: addDays(today, -2), start_time: '19:00', end_time: '20:30', modality: 'gi', student_ids: [ana.id, bruno.id]
})).body;
const L2 = (await call(profCk, 'POST', '/api/lessons', {
  class_id: cls.id, date: addDays(today, -5), start_time: '19:00', end_time: '20:30', modality: 'gi', student_ids: [ana.id]
})).body;
const L3 = (await call(profCk, 'POST', '/api/lessons', {
  class_id: cls.id, date: addDays(today, -4), start_time: '07:00', end_time: '08:00', modality: 'nogi', student_ids: [bruno.id]
})).body;

// Check-ins pendentes e recusados — NUNCA podem entrar na contagem oficial!
DB.raw.prepare(`INSERT INTO checkin_requests (id, student_id, date, class_id, slot, name, start_time, end_time, status)
  VALUES (?, ?, ?, ?, ?, 'Gi Noite Evolucao', '19:00', '20:30', 'pending')`).run('chk-ana-p1', ana.id, today, cls.id, `c:${cls.id}:1`);
DB.raw.prepare(`INSERT INTO checkin_requests (id, student_id, date, class_id, slot, name, start_time, end_time, status)
  VALUES (?, ?, ?, ?, ?, 'Gi Noite Evolucao', '19:00', '20:30', 'pending')`).run('chk-ana-p2', ana.id, addDays(today, -1), cls.id, `c:${cls.id}:2`);
DB.raw.prepare(`INSERT INTO checkin_requests (id, student_id, date, class_id, slot, name, start_time, end_time, status, decided_at)
  VALUES (?, ?, ?, ?, ?, 'Gi Noite Evolucao', '19:00', '20:30', 'rejected', strftime('%Y-%m-%dT%H:%M:%fZ','now'))`).run('chk-ana-r1', ana.id, addDays(today, -3), cls.id, `c:${cls.id}:3`);

// Diário L1 (publicado, com anotação geral + anotação da Ana + anotação do Bruno)
await call(profCk, 'PUT', `/api/lessons/${L1.id}/journal`, {
  content: 'Passagem toreando e estabilização nos 100kg.',
  objective: 'Melhorar pressão de quadril',
  guidance: 'Manter postura firme durante a passagem.\n[Aluno: Ana Evolucao] Ótima retenção de guarda na troca.\n[Aluno: Bruno Vizinho] SEGREDO-DO-BRUNO corrigir pegada na manga.',
  movements: ['Toreando', 'Controle 100kg'],
  technique_ids: [],
  published: true
});
// Diário L2 (rascunho não publicado -> NÃO aparece para Ana)
await call(profCk, 'PUT', `/api/lessons/${L2.id}/journal`, {
  content: 'RASCUNHO-NAO-PUBLICADO-L2',
  movements: [],
  technique_ids: [],
  published: false
});
// Diário L3 (publicado, mas só Bruno participou -> NÃO aparece para Ana)
await call(profCk, 'PUT', `/api/lessons/${L3.id}/journal`, {
  content: 'AULA-EXCLUSIVA-DO-BRUNO-L3',
  guidance: '[Aluno: Bruno Vizinho] Foco em quedas.',
  movements: ['Double leg'],
  technique_ids: [],
  published: true
});

// Promoção + Graduação por modalidade + Avaliação da Ana
await call(admin, 'POST', `/api/students/${ana.id}/promote`, { kind: 'grau', override: true, notes: 'OBS-PROMO-SECRETA' });
const gSys = (await call(admin, 'POST', '/api/grad/systems', {
  modality: 'Judô', name: 'Faixas Judô', levels: [{ name: 'Branca', degrees: 0 }, { name: 'Azul', degrees: 0 }]
})).body.system;
const gEnr = (await call(admin, 'POST', '/api/grad/enrollments', {
  request_id: 'req-evo-ui-1', student_id: ana.id, system_id: gSys.id, level_id: gSys.levels[0].id, since: addDays(today, -120), note: 'NOTA-GRAD-INTERNA'
})).body.enrollment;
await call(admin, 'POST', '/api/grad/evaluations', {
  request_id: 'req-evo-ui-2', enrollment_id: gEnr.id, result: 'aprovado', notes: 'NOTA-AVAL-INTERNA'
});

// Eventos: 1 futuro publicado, 1 passado encerrado (com resultado da Ana), 1 rascunho secreto
const evFuture = (await call(admin, 'POST', '/api/events', {
  name: 'Copa Futuro Tatame', kind: 'campeonato', modality: 'Jiu-jitsu (Gi)', location: 'Ginásio Sul',
  event_date: addDays(today, 20), start_time: '09:00', end_time: '17:00', max_participants: 40, publish: true
})).body.event;
const evPast = (await call(admin, 'POST', '/api/events', {
  name: 'Seminário Passado Tatame', kind: 'seminario', modality: 'Jiu-jitsu (Gi)', location: 'Tatame Principal',
  event_date: addDays(today, -15), start_time: '10:00', end_time: '12:00', publish: true
})).body.event;
const regPast = (await call(admin, 'POST', `/api/events/${evPast.id}/registrations`, { student_id: ana.id })).body.registration;
await call(admin, 'POST', `/api/events/${evPast.id}/registrations/${regPast.id}/checkin`, { checked_in: true });
await call(admin, 'POST', `/api/events/${evPast.id}/results`, {
  registration_id: regPast.id, outcome: 'podium', placement: 1, notes: 'OBS-RESULTADO-INTERNA'
});
const closeRes = await call(admin, 'POST', `/api/events/${evPast.id}/status`, { action: 'close' });
assert.strictEqual(closeRes.status, 200, JSON.stringify(closeRes.body));
await call(admin, 'POST', '/api/events', {
  name: 'EVENTO-RASCUNHO-OCULTO', kind: 'outro', modality: 'Livre', event_date: addDays(today, 10), start_time: '14:00'
});

// Carrega o módulo frontend real (web/aluno/portal_evolucao.js) em VM isolada
function loadFrontendModule() {
  const src = fs.readFileSync(path.join(ROOT, 'web/aluno/portal_evolucao.js'), 'utf8');
  const win = {};
  const ctx = vm.createContext({ window: win, Intl, Date, URL, Set, Map, WeakMap, Promise, Error, Math, Number, String, Array, Object, encodeURIComponent, console });
  vm.runInContext(src, ctx);
  return win.TatameAlunoEvolucao;
}

function makeFakeContainer() {
  const listeners = new Map();
  return {
    innerHTML: '',
    addEventListener(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
    },
    removeEventListener(ev, fn) {
      listeners.get(ev)?.delete(fn);
    },
    listenerCount(ev) {
      return listeners.get(ev)?.size || 0;
    },
    querySelector() { return null; }
  };
}

// ---------- 1. Contagem exclusiva de presenças oficiais ----------
await step('1. API conta exclusivamente presenças oficiais (ignora check-ins pendentes e recusados)', async () => {
  const [attAna, evoAna, homeAna] = await Promise.all([
    call(anaCk, 'GET', `/api/portal/students/${ana.id}/attendance?from=${addDays(today, -30)}&to=${today}`),
    call(anaCk, 'GET', `/api/portal/students/${ana.id}/evolution`),
    call(anaCk, 'GET', `/api/portal/students/${ana.id}`)
  ]);
  assert.strictEqual(attAna.status, 200);
  assert.strictEqual(evoAna.status, 200);
  assert.strictEqual(homeAna.status, 200);
  assert.strictEqual(attAna.body.total, 2, 'Ana tem exatamente 2 presenças oficiais (2 pendentes + 1 recusado ignorados)');
  assert.strictEqual(evoAna.body.official_attendances, 2, '/evolution expõe exatamente 2 presenças oficiais');
  assert.strictEqual(homeAna.body.attendance.total, 2, 'Home também conta exatamente 2 presenças oficiais');
});

// ---------- 2. Privacidade e isolamento no Diário + IDOR + Multi-tenant + Responsável ----------
await step('2. Privacidade no Diário: servidor remove anotações individuais de outros alunos e isola por presença', async () => {
  const jAna = await call(anaCk, 'GET', `/api/portal/students/${ana.id}/journal?from=${addDays(today, -30)}&to=${today}`);
  assert.strictEqual(jAna.status, 200);
  assert.strictEqual(jAna.body.items.length, 1, 'Ana vê apenas L1 (L2 é rascunho; L3 é só do Bruno)');
  assert.strictEqual(jAna.body.items[0].lesson_id, L1.id);
  assert.ok(jAna.body.items[0].guidance.includes('Manter postura firme'), 'orientação geral preservada');
  assert.ok(jAna.body.items[0].guidance.includes('Ótima retenção de guarda'), 'anotação individual da própria Ana preservada');
  assert.ok(!jAna.text.includes('SEGREDO-DO-BRUNO') && !jAna.text.includes('Bruno Vizinho'), 'anotação individual do Bruno NUNCA vaza para Ana');
  assert.ok(!jAna.text.includes('RASCUNHO-NAO-PUBLICADO-L2') && !jAna.text.includes('AULA-EXCLUSIVA-DO-BRUNO-L3'), 'rascunho e aula de outro aluno ausentes');

  const jBruno = await call(brunoCk, 'GET', `/api/portal/students/${bruno.id}/journal?from=${addDays(today, -30)}&to=${today}`);
  assert.strictEqual(jBruno.status, 200);
  assert.strictEqual(jBruno.body.items.length, 2, 'Bruno vê L1 e L3');
  const l1Bruno = jBruno.body.items.find(x => x.lesson_id === L1.id);
  assert.ok(l1Bruno.guidance.includes('SEGREDO-DO-BRUNO'), 'Bruno vê a própria anotação individual');
  assert.ok(!jBruno.text.includes('Ótima retenção de guarda') && !jBruno.text.includes('Ana Evolucao'), 'anotação da Ana NUNCA vaza para Bruno');

  // IDOR entre alunos: 404 em todas as rotas de evolução/diário/eventos
  for (const sub of ['progress', 'evolution', 'attendance', 'journal', 'events']) {
    assert.strictEqual((await call(anaCk, 'GET', `/api/portal/students/${bruno.id}/${sub}`)).status, 404, `IDOR Ana -> Bruno /${sub} = 404`);
    assert.strictEqual((await call(brunoCk, 'GET', `/api/portal/students/${ana.id}/${sub}`)).status, 404, `IDOR Bruno -> Ana /${sub} = 404`);
  }
  // Responsável da Ana acessa Ana (200) e recebe 404 para Bruno
  assert.strictEqual((await call(maeAnaCk, 'GET', `/api/portal/students/${ana.id}/evolution`)).status, 200);
  assert.strictEqual((await call(maeAnaCk, 'GET', `/api/portal/students/${bruno.id}/evolution`)).status, 404);
  // Isolamento multiacademia (tenant B recusa cookie de A)
  assert.strictEqual((await B.call(anaCk, 'GET', `/api/portal/students/${ana.id}/evolution`)).status, 401);
});

// ---------- 3. Eventos disponíveis e passados (sem rascunhos nem notas internas) ----------
await step('3. Eventos: expõe disponíveis e passados/encerrados sem rascunhos nem notas internas', async () => {
  const evAna = await call(anaCk, 'GET', `/api/portal/students/${ana.id}/events`);
  assert.strictEqual(evAna.status, 200);
  assert.ok(evAna.body.events.some(e => e.id === evFuture.id), 'evento futuro publicado presente em events');
  assert.ok(Array.isArray(evAna.body.past_events) && evAna.body.past_events.some(e => e.id === evPast.id), 'evento encerrado presente em past_events');
  const pastItem = evAna.body.past_events.find(e => e.id === evPast.id);
  assert.strictEqual(pastItem.my_registration?.result?.placement, 1, 'pódio da Ana no evento passado preservado');
  assert.ok(!evAna.text.includes('EVENTO-RASCUNHO-OCULTO'), 'rascunho nunca exposto');
  assert.ok(!evAna.text.includes('OBS-RESULTADO-INTERNA') && !evAna.text.includes('Bruno Vizinho'), 'sem notas internas nem dados de outro aluno');
});

// ---------- 4. Contrato window.TatameAlunoEvolucao (mount + renderSummaryCard) e zero escrita financeira ----------
await step('4. Contrato window.TatameAlunoEvolucao: mount(), renderSummaryCard(), XSS e zero escrita financeira', async () => {
  const mod = loadFrontendModule();
  assert.strictEqual(typeof mod.mount, 'function', 'mount exposto globalmente');
  assert.strictEqual(typeof mod.renderSummaryCard, 'function', 'renderSummaryCard exposto globalmente');
  assert.strictEqual(typeof mod.sanitizeGuidance, 'function', 'sanitizeGuidance exposto globalmente');

  // Snapshot financeiro antes da montagem
  const finTables = ['fin_plans', 'fin_subscriptions', 'fin_charges', 'fin_payments', 'fin_expenses', 'fin_history'];
  const countFin = () => Object.fromEntries(finTables.map(t => [t, DB.raw.prepare(`SELECT count(*) n FROM ${t}`).get().n]));
  const finBefore = countFin();

  // Espiona todas as requisições feitas pelo módulo
  const requests = [];
  const apiSpy = async (method, url) => {
    requests.push({ method, url });
    const res = await call(anaCk, method, url);
    if (res.status >= 400) {
      const err = new Error(res.body?.error || 'Erro');
      err.status = res.status;
      throw err;
    }
    return res.body;
  };

  const container = makeFakeContainer();
  const handle = mod.mount(container, {
    student: { id: ana.id, name: ana.name },
    me: { account: { name: ana.name, kind: 'student' }, students: [{ id: ana.id, name: ana.name }] },
    api: apiSpy
  });
  await handle.ready;

  // Verifica que TODAS as chamadas foram GET e NENHUMA tocou em financeiro
  assert.ok(requests.length >= 4, 'módulo consultou endpoints do portal');
  assert.ok(requests.every(r => r.method === 'GET'), 'módulo é 100% somente leitura (apenas GET)');
  assert.ok(requests.every(r => !/\/finance|\/fin\b|charges|payments|plans/i.test(r.url)), 'zero chamadas a rotas financeiras');

  const html = container.innerHTML;
  // Cartão de Graduação Atual + contagem oficial = 2 (nunca 4 ou 5)
  assert.ok(html.includes('Faixa azul · 2 graus'), 'exibe faixa e graus atuais da Ana (após promoção)');
  assert.ok(html.includes('<span class="pe-kpi-val">2</span>'), 'exibe exatamente 2 presenças oficiais');
  assert.ok(html.includes('Judô'), 'exibe trajetória de graduação por modalidade');
  assert.ok(html.includes('Aprovado'), 'exibe avaliação técnica no histórico');
  // Linha do Tempo Pedagógica com privacidade
  assert.ok(html.includes('Passagem toreando e estabilização nos 100kg.'), 'exibe conteúdo do diário L1');
  assert.ok(html.includes('Manter postura firme durante a passagem.'), 'exibe orientação geral da turma');
  assert.ok(html.includes('Ótima retenção de guarda na troca.'), 'exibe nota individual da própria Ana');
  assert.ok(!html.includes('SEGREDO-DO-BRUNO') && !html.includes('Bruno Vizinho'), 'HTML renderizado não contém anotação de outro aluno');
  assert.ok(!html.includes('RASCUNHO-NAO-PUBLICADO-L2') && !html.includes('AULA-EXCLUSIVA-DO-BRUNO-L3'), 'HTML não exibe rascunho nem aula do Bruno');
  // Eventos disponíveis e passados
  assert.ok(html.includes('Copa Futuro Tatame'), 'exibe evento disponível');
  assert.ok(html.includes('Seminário Passado Tatame') && html.includes('1º lugar · Ouro'), 'exibe evento passado e pódio');
  assert.ok(!html.includes('EVENTO-RASCUNHO-OCULTO'), 'não exibe evento rascunho');
  assert.ok(!html.includes('OBS-PROMO-SECRETA') && !html.includes('NOTA-GRAD-INTERNA') && !html.includes('NOTA-AVAL-INTERNA'), 'sem notas internas no HTML');

  // Alternância de abas e cleanup de listeners
  handle.setTab('diario');
  assert.ok(container.innerHTML.includes('Linha do Tempo Pedagógica') && !container.innerHTML.includes('Copa Futuro Tatame'));
  handle.setTab('eventos');
  assert.ok(container.innerHTML.includes('Copa Futuro Tatame') && !container.innerHTML.includes('Linha do Tempo Pedagógica'));
  assert.strictEqual(container.listenerCount('click'), 1);
  handle.destroy();
  assert.strictEqual(container.listenerCount('click'), 0, 'destroy() remove listeners do container');

  // renderSummaryCard: ignora check-ins pendentes e escapa XSS
  const card = mod.renderSummaryCard({
    belt: 'roxa',
    degrees: 3,
    official_attendances: 42,
    pending_checkins: 99,
    checkin_pending: 50,
    last_30d: 7,
    next: { kind: 'grau', to_belt: 'roxa', to_degrees: 4 },
    pct: 80,
    studentName: '<img src=x onerror=alert(1)>'
  });
  assert.ok(card.includes('Faixa roxa · 3 graus'), 'summary card mostra faixa/graus');
  assert.ok(card.includes('<b>42</b> presenças oficiais'), 'summary card usa exclusivamente presenças oficiais (nunca soma pendentes)');
  assert.ok(!card.includes('141') && !card.includes('99') && !card.includes('191'), 'check-ins pendentes nunca somados');
  assert.ok(!card.includes('<img src=x') && card.includes('&lt;img'), 'XSS escapado no summary card');

  // Defesa em profundidade no cliente (sanitizeGuidance direto)
  const gCheck = mod.sanitizeGuidance('Geral\n[Aluno: Ana Evolucao] Minha nota\n[Aluno: Bruno Vizinho] Nota privada', 'Ana Evolucao');
  assert.strictEqual(gCheck.general, 'Geral');
  assert.strictEqual(gCheck.personal, 'Minha nota');

  // Ausência de qualquer escrita financeira no banco e no código fonte do módulo
  assert.deepStrictEqual(countFin(), finBefore, 'nenhum registro financeiro criado ou alterado');
  const modSrc = fs.readFileSync(path.join(ROOT, 'web/aluno/portal_evolucao.js'), 'utf8');
  assert.ok(!/['"](POST|PUT|PATCH|DELETE)['"]/.test(modSrc), 'portal_evolucao.js não realiza requisições de escrita');
  assert.ok(!/\/finance|fin_charges|fin_payments|fin_plans/.test(modSrc), 'portal_evolucao.js não acessa nada financeiro');

  // Portal não consegue escrever no financeiro da equipe (401) nem via POST em /portal/.../finance (404)
  assert.strictEqual((await call(anaCk, 'POST', '/api/fin/charges', { student_id: ana.id, amount_cents: 10000 })).status, 401);
  assert.strictEqual((await call(anaCk, 'POST', `/api/portal/students/${ana.id}/finance`, {})).status, 404);
});

if (fails > 0) process.exit(1);
console.log('\nALUNO EVOLUÇÃO, DIÁRIO E EVENTOS OK');
