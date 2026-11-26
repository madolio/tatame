// Eventos e campeonatos (migração 013): ciclo de vida do evento, categorias flexíveis, validação de faixa/graduação/idade/peso/sexo,
// limite de vagas (evento e categoria), lista de espera FIFO, promoção automática/manual, concorrência atômica, controle de presença
// separado de attendance, pódio (1º, 2º, até dois 3ºs), histórico do aluno, proteção P3-3, isolamento multiacademia, 501 e rollback.
import assert from 'node:assert';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const W = (await import('../web/_worker.js')).default;
const P = p => fileURLToPath(new URL(p, import.meta.url));
let passed = 0;
const ok = (c, m) => { assert.ok(c, m); passed++; console.log('ok ', m); };

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);

async function makeAcademy(name, email) {
  const DB = makeD1();
  DB.load(P('../db/schema.sql'));
  DB.load(P('../db/seed_tecnicas.sql'));
  const env = { DB, ASSETS: { fetch: () => new Response('static') } };
  const call = async (ck, method, path, body) => {
    const r = await W.fetch(new Request('https://t.test' + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' },
      body: body !== undefined ? JSON.stringify(body) : undefined
    }), env);
    const sc = (r.headers.get('set-cookie') || '').split(';')[0];
    return { status: r.status, body: await r.json().catch(() => null), cookie: sc };
  };
  const code = generateCode(); DB.raw.exec(buildSetupSql(code));
  const s = await call('', 'POST', '/api/setup', { academy_name: name, name: 'Admin ' + name, email, password: 'cordafina-71', setup_code: code });
  assert.strictEqual(s.status, 201);
  return { DB, env, call, admin: s.cookie };
}

const A = await makeAcademy('Academia Alfa', 'alfa@x.test');
const B = await makeAcademy('Academia Beta', 'beta@x.test');
const { call, admin, DB } = A;

// Professor (respeita D-002 e permissões)
await call(admin, 'POST', '/api/staff', { name: 'Prof. Ricardo', email: 'ricardo@x.test', password: 'senhaprof123', role: 'professor' });
const prof = (await call('', 'POST', '/api/login', { email: 'ricardo@x.test', password: 'senhaprof123' })).cookie;
const staff = (await call(admin, 'GET', '/api/state')).body.staff;
const profId = staff.find(s => s.email === 'ricardo@x.test').id;

// Sistema de graduação existente (para integração de modalidades e validação por grad_systems)
const gradSys = (await call(admin, 'POST', '/api/grad/systems', {
  modality: 'Muay Thai', name: 'Prajied', levels: [{ name: 'Branco', degrees: 0 }, { name: 'Vermelho', degrees: 0 }, { name: 'Azul Claro', degrees: 0 }]
})).body.system;
const [lvlBranco, lvlVermelho] = gradSys.levels;

// Alunos reais com perfis variados
const mkStu = (o) => call(admin, 'POST', '/api/students', { start_date: addDays(today, -120), ...o }).then(r => { assert.strictEqual(r.status, 201, JSON.stringify(r.body)); return r.body.student; });
const s1 = await mkStu({ name: 'Lucas Adulto Leve', belt: 'azul', degrees: 1, sex: 'm', birth_date: '1998-05-10', weight_kg: 74 });
const s2 = await mkStu({ name: 'Pedro Adulto Leve', belt: 'branca', degrees: 2, sex: 'm', birth_date: '1996-03-20', weight_kg: 75 });
const s3 = await mkStu({ name: 'Rafael Adulto Leve', belt: 'azul', degrees: 0, sex: 'm', birth_date: '1999-08-15', weight_kg: 72 });
const s4 = await mkStu({ name: 'Diego Espera Dois', belt: 'branca', degrees: 0, sex: 'm', birth_date: '1995-01-12', weight_kg: 73 });
const s5 = await mkStu({ name: 'Marina Feminino', belt: 'azul', degrees: 0, sex: 'f', birth_date: '1997-04-02', weight_kg: 62 });
const sKid = await mkStu({ name: 'Enzo Kids', belt: 'cinza', degrees: 1, sex: 'm', birth_date: addDays(today, -365 * 10), weight_kg: 38 });
const sHeavy = await mkStu({ name: 'Bruno Pesado', belt: 'roxa', degrees: 0, sex: 'm', birth_date: '1993-02-02', weight_kg: 96 });
const sInativo = await mkStu({ name: 'Carlos Inativo', belt: 'azul', sex: 'm', birth_date: '1994-06-01', weight_kg: 74, status: 'inativo' });
const sNoProfile = await mkStu({ name: 'Sem Perfil', belt: 'branca' });

// Matricula s1 no sistema de graduação Muay Thai (nível Vermelho)
await call(admin, 'POST', '/api/grad/enrollments', { request_id: 'req-ev-grd-1', student_id: s1.id, system_id: gradSys.id, level_id: lvlVermelho.id, since: addDays(today, -60) });

// ---------- 1. Ciclo de vida do evento e modalidades ----------
const evDate = addDays(today, 20);
const created = await call(prof, 'POST', '/api/events', {
  name: 'Copa Interna Tatame', kind: 'campeonato', modality: 'Jiu-jitsu (Gi)',
  location: 'Tatame Principal', event_date: evDate, start_time: '09:00', end_time: '17:00',
  responsible_id: profId, max_participants: 3, description: 'Campeonato semestral da academia.'
});
ok(created.status === 201 && created.body.event.status === 'draft' && created.body.event.max_participants === 3, 'evento criado em rascunho pelo professor');
const evId = created.body.event.id;

const list0 = await call(admin, 'GET', '/api/events');
ok(list0.status === 200 && list0.body.modalities.includes('Muay Thai') && list0.body.summary.draft === 1, 'GET /api/events reutiliza modalidades de grad_systems e traz KPIs');

// Não aceita inscrição em rascunho
const regDraft = await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: s1.id });
ok(regDraft.status === 409 && /Publique/.test(regDraft.body.error), 'inscrição em rascunho recusada (409)');

// Professor não pode cancelar evento (só admin)
const profCancel = await call(prof, 'POST', `/api/events/${evId}/status`, { action: 'cancel', reason: 'Teste prof' });
ok(profCancel.status === 403, 'professor não pode cancelar evento (403)');

// Professor pode publicar
const pub = await call(prof, 'POST', `/api/events/${evId}/status`, { action: 'publish' });
ok(pub.status === 200 && pub.body.event.status === 'published' && !!pub.body.event.published_at, 'evento publicado com sucesso');

// ---------- 2. Categorias e validações ----------
const badCat = await call(admin, 'POST', `/api/events/${evId}/categories`, { name: 'Inválida', min_age: 30, max_age: 18 });
ok(badCat.status === 400, 'categoria com idade mínima > máxima recusada (400)');

const catLeve = (await call(prof, 'POST', `/api/events/${evId}/categories`, {
  name: 'Adulto Masc · Branca/Azul · até 76 kg',
  sex: 'm', belt_filter: ['branca', 'azul'], min_age: 18, max_age: 35, min_weight_kg: 65, max_weight_kg: 76, max_participants: 2
})).body.category;
ok(!!catLeve && catLeve.max_participants === 2 && catLeve.belt_list.join(',') === 'branca,azul', 'categoria criada com sexo, faixas, idade, peso e limite');

const catFem = (await call(admin, 'POST', `/api/events/${evId}/categories`, {
  name: 'Adulto Feminino · Livre', sex: 'f', min_age: 16
})).body.category;
const catEmpty = (await call(admin, 'POST', `/api/events/${evId}/categories`, { name: 'Categoria Vazia' })).body.category;

// Professor não exclui categoria (só admin)
ok((await call(prof, 'DELETE', `/api/events/${evId}/categories/${catEmpty.id}`)).status === 403, 'professor não pode excluir categoria (403)');
ok((await call(admin, 'DELETE', `/api/events/${evId}/categories/${catEmpty.id}`)).status === 200, 'admin exclui categoria vazia');

// Validação de categoria na inscrição
ok((await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: s1.id })).status === 400, 'evento com categorias exige category_id');
ok((await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: sInativo.id, category_id: catLeve.id })).status === 409, 'aluno inativo bloqueado (409)');
ok((await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: s5.id, category_id: catLeve.id })).status === 409, 'sexo incompatível bloqueado (409)');
ok((await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: sKid.id, category_id: catLeve.id })).status === 409, 'idade abaixo da mínima bloqueada (409)');
ok((await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: sHeavy.id, category_id: catLeve.id })).status === 409, 'peso e faixa incompatíveis bloqueados (409)');
ok((await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: sNoProfile.id, category_id: catLeve.id })).status === 409, 'aluno sem perfil (sexo/nascimento/peso) bloqueado na categoria restrita (409)');

// ---------- 3. Inscrições, duplicidade, vagas, lista de espera e concorrência ----------
const r1 = await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: s1.id, category_id: catLeve.id, seed: 1, notes: 'Cabeça de chave' });
ok(r1.status === 201 && r1.body.registration.status === 'registered' && r1.body.registration.seed === 1, '1º inscrito confirmado na categoria');
const dup = await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: s1.id, category_id: catLeve.id });
ok(dup.status === 409 && /já está inscrito/.test(dup.body.error), 'inscrição duplicada do mesmo aluno no evento bloqueada (409)');

// Corrida simultânea pela última vaga da categoria (max_participants = 2): s2, s3 e s4 disputam a 2ª vaga
const race = await Promise.all([s2, s3, s4].map(st => call(admin, 'POST', `/api/events/${evId}/registrations`, { student_id: st.id, category_id: catLeve.id })));
const wins = race.filter(x => x.status === 201), fulls = race.filter(x => x.status === 409 && x.body.waitlist_available);
ok(wins.length === 1 && fulls.length === 2, `corrida concorrente pela última vaga da categoria: exatamente 1 inscrito e 2x 409 waitlist_available (${race.map(x => x.status).join(',')})`);
const winnerStuId = wins[0].body.registration.student_id;
const losers = [s2, s3, s4].filter(st => st.id !== winnerStuId);

// Os dois perdedores entram na lista de espera em ordem FIFO
const wl1 = await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: losers[0].id, category_id: catLeve.id, allow_waitlist: true });
const wl2 = await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: losers[1].id, category_id: catLeve.id, allow_waitlist: true });
ok(wl1.status === 201 && wl1.body.registration.status === 'waitlist' && wl1.body.registration.position === 1, '1º na lista de espera em posição 1');
ok(wl2.status === 201 && wl2.body.registration.status === 'waitlist' && wl2.body.registration.position === 2, '2º na lista de espera em posição 2');

// Evento ainda tem 1 vaga livre fora de catLeve (max_participants = 3, 2 inscritos): Marina entra em catFem e lota o evento!
const rFem = await call(prof, 'POST', `/api/events/${evId}/registrations`, { student_id: s5.id, category_id: catFem.id });
ok(rFem.status === 201 && rFem.body.event.registered_count === 3 && rFem.body.event.is_full === true, '3ª inscrita (categoria feminina) ocupa última vaga global do evento');

// Não pode reduzir limite abaixo dos inscritos (evento ou categoria)
ok((await call(admin, 'PUT', `/api/events/${evId}`, { name: 'Copa Interna Tatame', kind: 'campeonato', modality: 'Jiu-jitsu (Gi)', event_date: evDate, start_time: '09:00', max_participants: 2 })).status === 409, 'bloqueia reduzir limite global abaixo dos inscritos');
ok((await call(admin, 'PUT', `/api/events/${evId}/categories/${catLeve.id}`, { name: catLeve.name, max_participants: 1 })).status === 409, 'bloqueia reduzir vagas da categoria abaixo dos inscritos');
ok((await call(admin, 'DELETE', `/api/events/${evId}/categories/${catLeve.id}`)).status === 409, 'bloqueia excluir categoria com inscrições');

// ---------- 4. Check-in (presença no evento) — totalmente separado de attendance ----------
const attBefore = DB.raw.prepare('SELECT count(*) n FROM attendance').get().n;
const chk = await call(prof, 'POST', `/api/events/${evId}/registrations/${r1.body.registration.id}/checkin`, { checked_in: true });
const attAfter = DB.raw.prepare('SELECT count(*) n FROM attendance').get().n;
ok(chk.status === 200 && chk.body.registration.checked_in === true && chk.body.event.checked_in_count === 1 && attBefore === attAfter, 'presença no evento registrada sem tocar na tabela attendance de aulas');
ok((await call(prof, 'POST', `/api/events/${evId}/registrations/${wl1.body.registration.id}/checkin`, { checked_in: true })).status === 409, 'lista de espera não recebe check-in (409)');

// ---------- 5. Cancelamento com promoção automática FIFO ----------
const winRegId = wins[0].body.registration.id;
const cancelRes = await call(prof, 'POST', `/api/events/${evId}/registrations/${winRegId}/cancel`, { promote_waitlist: true });
ok(cancelRes.status === 200 && cancelRes.body.promoted && cancelRes.body.promoted.student_id === losers[0].id && cancelRes.body.event.waitlist_count === 1, 'cancelamento com promoção automática promove 1º da fila FIFO');
ok(cancelRes.body.registrations.some(r => r.id === winRegId && r.status === 'cancelled'), 'cancelamento preservado no histórico');

// ---------- 6. Resultados e pódio (1º, 2º, até dois 3ºs) + proteção de histórico ----------
const res1 = await call(prof, 'POST', `/api/events/${evId}/results`, { registration_id: r1.body.registration.id, outcome: 'podium', placement: 1, notes: 'Finalização na final' });
ok(res1.status === 201 && res1.body.result.placement === 1, '1º lugar registrado');
// 1º lugar duplicado na mesma categoria bloqueado
const res1Dup = await call(prof, 'POST', `/api/events/${evId}/results`, { registration_id: cancelRes.body.promoted.id, outcome: 'podium', placement: 1 });
ok(res1Dup.status === 409 && /1º lugar já está ocupado/.test(res1Dup.body.error), '1º lugar duplicado na mesma categoria bloqueado (409)');
// 2º lugar na mesma categoria aceito
const res2 = await call(prof, 'POST', `/api/events/${evId}/results`, { registration_id: cancelRes.body.promoted.id, outcome: 'podium', placement: 2 });
ok(res2.status === 201 && res2.body.result.placement === 2, '2º lugar registrado');
// 1º lugar em OUTRA categoria (catFem) permitido!
const resFem1 = await call(admin, 'POST', `/api/events/${evId}/results`, { registration_id: rFem.body.registration.id, outcome: 'podium', placement: 1 });
ok(resFem1.status === 201 && resFem1.body.result.placement === 1, '1º lugar em categoria diferente aceito');
// Cancelar inscrição que já tem resultado bloqueado
ok((await call(admin, 'POST', `/api/events/${evId}/registrations/${r1.body.registration.id}/cancel`, {})).status === 409, 'bloqueia cancelar inscrição que já possui resultado');

// Encerrar evento e reabrir (só admin)
ok((await call(prof, 'POST', `/api/events/${evId}/status`, { action: 'close' })).body.event.status === 'closed', 'professor encerra evento');
ok((await call(prof, 'POST', `/api/events/${evId}/status`, { action: 'reopen' })).status === 403, 'professor não reabre evento encerrado (403)');
ok((await call(admin, 'POST', `/api/events/${evId}/status`, { action: 'reopen' })).body.event.status === 'published', 'admin reabre evento encerrado');
ok((await call(admin, 'POST', `/api/events/${evId}/status`, { action: 'close' })).body.event.status === 'closed', 'evento encerrado novamente');
ok((await call(admin, 'POST', `/api/events/${evId}/status`, { action: 'cancel', reason: 'Teste' })).status === 409, 'evento encerrado não pode ser cancelado (preserva histórico)');

// ---------- 7. Histórico do aluno + integração com grad_systems ----------
const stuEv = await call(prof, 'GET', `/api/students/${s1.id}/events`);
ok(stuEv.status === 200 && stuEv.body.summary.gold === 1 && stuEv.body.summary.checked_in === 1 && stuEv.body.results.length === 1 && stuEv.body.registrations.length === 1, 'histórico de eventos e medalhas na ficha do aluno ok');

// Integração com grad_systems (Muay Thai)
const evMT = (await call(admin, 'POST', '/api/events', { name: 'Festival Muay Thai', kind: 'festival', modality: 'Muay Thai', event_date: evDate, start_time: '14:00', publish: true })).body.event;
const catMT = (await call(admin, 'POST', `/api/events/${evMT.id}/categories`, { name: 'Prajied Vermelho', grad_system_id: gradSys.id, belt_filter: ['vermelho'] })).body.category;
ok((await call(admin, 'POST', `/api/events/${evMT.id}/registrations`, { student_id: s1.id, category_id: catMT.id })).status === 201, 'validação por grad_systems aceita aluno com nível Vermelho');
ok((await call(admin, 'POST', `/api/events/${evMT.id}/registrations`, { student_id: s2.id, category_id: catMT.id })).status === 409, 'validação por grad_systems bloqueia aluno fora do sistema/nível');

// Dois 3º lugares permitidos, terceiro 3º lugar bloqueado
const evBronze = (await call(admin, 'POST', '/api/events', { name: 'Copa Bronze', modality: 'Jiu-jitsu', event_date: evDate, start_time: '10:00', publish: true })).body.event;
const rb1 = (await call(admin, 'POST', `/api/events/${evBronze.id}/registrations`, { student_id: s1.id })).body.registration;
const rb2 = (await call(admin, 'POST', `/api/events/${evBronze.id}/registrations`, { student_id: s2.id })).body.registration;
const rb3 = (await call(admin, 'POST', `/api/events/${evBronze.id}/registrations`, { student_id: s3.id })).body.registration;
ok((await call(admin, 'POST', `/api/events/${evBronze.id}/results`, { registration_id: rb1.id, outcome: 'podium', placement: 3 })).status === 201, 'primeiro 3º lugar aceito');
ok((await call(admin, 'POST', `/api/events/${evBronze.id}/results`, { registration_id: rb2.id, outcome: 'podium', placement: 3 })).status === 201, 'segundo 3º lugar (duplo bronze) aceito');
ok((await call(admin, 'POST', `/api/events/${evBronze.id}/results`, { registration_id: rb3.id, outcome: 'podium', placement: 3 })).status === 409, 'terceiro 3º lugar na mesma categoria recusado (409)');

// ---------- 8. P3-3: aluno com resultado/presença em evento não pode ser excluído; inscrição sem check-in/resultado pode ----------
const prevS1 = await call(admin, 'GET', `/api/students/${s1.id}/delete-preview`);
ok(prevS1.status === 200 && prevS1.body.allowed === false && prevS1.body.blockers.some(b => b.code === 'event_history'), 'P3-3 bloqueia exclusão de aluno com resultado/presença em evento');
const sTemp = await mkStu({ name: 'Aluno Temporario Evento', belt: 'branca' });
await call(admin, 'POST', `/api/events/${evBronze.id}/registrations`, { student_id: sTemp.id });
const prevTemp = await call(admin, 'GET', `/api/students/${sTemp.id}/delete-preview`);
ok(prevTemp.status === 200 && prevTemp.body.allowed === true, 'P3-3 permite excluir aluno com inscrição sem check-in nem resultado');
const delTemp = await call(admin, 'DELETE', `/api/students/${sTemp.id}`, { preview_token: prevTemp.body.preview_token });
ok(delTemp.status === 200 && DB.raw.prepare('SELECT count(*) n FROM event_registrations WHERE student_id = ?').get(sTemp.id).n === 0, 'P3-3 limpa event_registrations não confirmadas no batch atômico');

// ---------- 9. Isolamento multiacademia (Academia Beta não vê nada de Alfa) ----------
const listB = await B.call(B.admin, 'GET', '/api/events');
ok(listB.status === 200 && listB.body.items.length === 0, 'isolamento multiacademia: Academia Beta não enxerga eventos de Alfa');
ok((await B.call(B.admin, 'GET', `/api/events/${evId}`)).status === 404, 'isolamento multiacademia: evento de Alfa retorna 404 em Beta');

// ---------- 10. Auditoria sem PII ----------
const auditRows = DB.raw.prepare("SELECT event, detail FROM audit_log WHERE event LIKE 'event_%'").all();
const auditStr = JSON.stringify(auditRows);
ok(auditRows.length >= 10 && !/Lucas|Copa Interna|Finalização|Cabeça de chave/.test(auditStr), `auditoria registrou ${auditRows.length} eventos sem dados pessoais nem texto livre`);

// ---------- 11. Degradação 501 e rollback 013 ----------
const C = await makeAcademy('Academia Sem 013', 'sem013@x.test');
C.DB.raw.exec(fs.readFileSync(P('../db/rollbacks/013_eventos_campeonatos.down.sql'), 'utf8'));
ok((await C.call(C.admin, 'GET', '/api/events')).status === 501, 'sem migration 013: /api/events responde 501');
ok((await C.call(C.admin, 'GET', '/api/state')).status === 200, 'sem migration 013: resto do sistema continua 200');
C.DB.raw.exec(fs.readFileSync(P('../db/migrations/013_eventos_campeonatos.sql'), 'utf8'));
ok((await C.call(C.admin, 'GET', '/api/events')).status === 200, 'após reaplicar 013: /api/events volta 200');
ok(DB.raw.prepare('PRAGMA foreign_key_check').all().length === 0, 'integridade referencial (FKs) limpa no final');

console.log(`\nEVENTOS E CAMPEONATOS OK (${passed} verificações)`);
