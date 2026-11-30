// CRM (CRM-02): núcleo comercial. Interessados: validação, duplicidade, etapas, responsável, permissões, bloqueio do Portal,
// paginação por cursor, filtros, arquivamento, exclusão, integridade do banco, auditoria, anonimização e reversão da migração.
// Banco em memória (d1shim). Nenhum acesso remoto.
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { dumpSql, loadSql } from '../tools/db/dump.mjs';
import { anonymize, leakReport } from '../tools/db/anonymize.mjs';
import { comConviteLink } from './convite_link_adaptador.mjs';   // convite por código desativado: preparação pelo link de 72h

const P = p => fileURLToPath(new URL(p, import.meta.url));
const W = comConviteLink((await import('../web/_worker.js')).default);
const DB = makeD1(); DB.load(P('../db/schema.sql')); DB.load(P('../db/seed_tecnicas.sql'));
const raw = DB.raw;
const env = { DB, ASSETS: { fetch: () => new Response('static') } };
let fails = 0;
const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
const call = async (ck, method, path, body, headers = {}) => {
  const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: r.status, body: await r.json().catch(() => null), cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
};
const rows = (sql, ...p) => raw.prepare(sql).all(...p);
const one = (sql, ...p) => raw.prepare(sql).get(...p);
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const ago = d => new Date(Date.parse(today) - d * 864e5).toISOString().slice(0, 10);
const S = { novo: '0c7a0000-0000-4000-8000-000000000001', contato: '0c7a0000-0000-4000-8000-000000000002', exp: '0c7a0000-0000-4000-8000-000000000003',
  ganho: '0c7a0000-0000-4000-8000-000000000006', perdido: '0c7a0000-0000-4000-8000-000000000007' };

// ---------- cenário ----------
const setupCode = generateCode(); raw.exec(buildSetupSql(setupCode));
const admin = (await call('', 'POST', '/api/setup', { academy_name: 'Academia CRM', name: 'Admin', email: 'admin@x.com', password: 'cordafina-71', setup_code: setupCode })).cookie;
await call(admin, 'POST', '/api/staff', { name: 'Professora Ana', email: 'prof@x.com', password: 'senhaprof1', role: 'professor' });
await call(admin, 'POST', '/api/staff', { name: 'Professor Inativo', email: 'inativo@x.com', password: 'senhaprof2', role: 'professor' });
const prof = (await call('', 'POST', '/api/login', { email: 'prof@x.com', password: 'senhaprof1' })).cookie;
const staffIds = Object.fromEntries((await call(admin, 'GET', '/api/state')).body.staff.map(s => [s.email, s.id]));
const ADMIN = staffIds['admin@x.com'], PROF = staffIds['prof@x.com'], INATIVO = staffIds['inativo@x.com'];
await call(admin, 'PUT', `/api/staff/${INATIVO}`, { active: false });
const aluno = (await call(admin, 'POST', '/api/students', { name: 'Carlos Pereira', phone: '(21) 99123-4567', email: 'carlos@x.com', birth_date: '1990-05-01', start_date: ago(200) })).body.student;
const lesson = (await call(admin, 'POST', '/api/lessons', { date: ago(1), start_time: '19:00', end_time: '20:00', student_ids: [aluno.id] })).body;
const attendanceBefore = one('SELECT count(*) n FROM attendance').n;
const L = body => call(prof, 'POST', '/api/crm/leads', body);
const base = { name: 'Maria Souza', phone: '(11) 98877-6655', source: 'instagram' };

console.log('-- campos obrigatórios e opcionais --');
ok((await L({ ...base, name: undefined })).status === 400, 'sem nome: 400');
ok((await L({ ...base, name: 'M' })).status === 400, 'nome com 1 letra: 400');
ok((await L({ ...base, source: undefined })).status === 400 && (await L({ ...base, source: undefined })).body.error === 'Origem é obrigatória.', 'sem origem: 400 com mensagem');
ok((await L({ ...base, source: 'tiktok' })).status === 400, 'origem fora da lista: 400');
ok((await L({ name: 'Sem Contato', source: 'site' })).body?.error === 'Informe um telefone ou um e-mail para retorno.', 'sem telefone e sem e-mail: 400');
const soEmail = await L({ name: 'Só Email', email: 'SO.EMAIL@X.COM', source: 'site' });
ok(soEmail.status === 201 && soEmail.body.lead.email === 'so.email@x.com' && soEmail.body.lead.phone === null, 'só e-mail: 201 (e-mail guardado em minúsculas)');
const m1 = await L(base);
ok(m1.status === 201 && m1.body.lead.stage.id === S.novo && m1.body.lead.owner.id === PROF && m1.body.lead.status === 'aberto' && m1.body.lead.contact_relation === 'proprio',
  'só telefone: 201; etapa padrão "Novo", responsável padrão = quem cadastrou, situação aberta, contato = a própria pessoa');
ok(one('SELECT phone_digits FROM crm_leads WHERE id = ?', m1.body.lead.id).phone_digits === '11988776655', 'telefone guardado como digitado e também só com os dígitos');
const full = await L({ name: 'Pedro Lima', phone: '11 97777-1234', email: 'pedro@x.com', birth_date: '2015-03-02', interest: 'Kids, turma da tarde', contact_relation: 'pai_mae',
  contact_name: 'Joana Lima', source: 'indicacao', source_detail: 'Indicado pelo Carlos', referred_student_id: aluno.id, stage_id: S.contato, owner_id: ADMIN });
ok(full.status === 201 && full.body.lead.contact_name === 'Joana Lima' && full.body.lead.referred_student_id === aluno.id && full.body.lead.stage.id === S.contato && full.body.lead.owner.id === ADMIN,
  'todos os campos opcionais: 201 (contato, indicação com aluno relacionado, etapa e responsável escolhidos)');
ok((await L({ ...base, contact_relation: 'proprio', contact_name: 'Outra Pessoa' })).body.lead.contact_name === null, 'contato "a própria pessoa": nome de contato descartado');
ok((await L({ ...base, contact_relation: 'avo' })).status === 400, 'relação do contato fora da lista: 400');
ok((await L({ ...base, birth_date: '2099-01-01' })).status === 400 && (await L({ ...base, birth_date: '2020-02-31' })).status === 400, 'nascimento no futuro ou inexistente: 400');
ok((await L({ ...base, interest: 'x'.repeat(81) })).status === 400 && (await L({ ...base, source_detail: 'x'.repeat(121) })).status === 400, 'interesse e detalhe da origem acima do limite: 400');

console.log('-- telefone e e-mail --');
ok((await L({ ...base, phone: '1234-567' })).status === 400, 'telefone com 7 dígitos: 400');
ok((await L({ ...base, phone: '+55 (11) 9 8877-6655 ramal 1234' })).status === 400, 'telefone com mais de 15 dígitos: 400');
ok((await L({ ...base, phone: 'não tenho' })).status === 400, 'telefone sem dígitos: 400');
ok((await L({ ...base, phone: 11988776655 })).status === 400, 'telefone que não é texto: 400');
ok((await L({ ...base, email: 'maria@' })).status === 400 && (await L({ ...base, email: 'maria souza@x.com' })).status === 400, 'e-mail inválido: 400');
ok((await L({ ...base, email: 12 })).status === 400, 'e-mail que não é texto: 400');

console.log('-- duplicidade (aviso, nunca bloqueio) --');
const irmao = await L({ name: 'João Souza', phone: '+55 11 98877-6655', source: 'whatsapp', contact_relation: 'pai_mae', contact_name: 'Maria Souza' });
ok(irmao.status === 201 && irmao.body.possible_duplicates.leads.some(d => d.id === m1.body.lead.id && d.matches.includes('telefone')),
  'mesmo telefone com +55 (família): cadastro aceito e possível duplicata apontada');
const dupAluno = await L({ name: 'Carlos Pereira', phone: '21 99123 4567', source: 'ex_aluno', referred_student_id: aluno.id });
ok(dupAluno.status === 201 && dupAluno.body.possible_duplicates.students.some(d => d.id === aluno.id && d.matches.includes('telefone') && d.matches.includes('nome')),
  'telefone e nome de um aluno existente: aviso aponta a ficha do aluno (telefone e nome)');
let d = (await call(prof, 'GET', '/api/crm/duplicates?email=CARLOS@X.COM')).body;
ok(d.students.some(s => s.id === aluno.id && s.matches.join() === 'email'), 'GET /duplicates: e-mail sem diferenciar maiúsculas encontra o aluno');
d = (await call(prof, 'GET', '/api/crm/duplicates?phone=98877')).body;
ok(d.leads.length === 0 && d.students.length === 0, 'telefone incompleto (digitando): ignorado, sem erro');
d = (await call(prof, 'GET', `/api/crm/duplicates?phone=11988776655&exclude=${m1.body.lead.id}`)).body;
ok(!d.leads.some(x => x.id === m1.body.lead.id) && d.leads.some(x => x.id === irmao.body.lead.id), 'exclude: o próprio interessado fica fora do aviso');
ok((await call(prof, 'GET', '/api/crm/duplicates?exclude=abc')).status === 400, 'exclude inválido: 400');

console.log('-- etapas --');
ok((await L({ ...base, stage_id: S.ganho })).status === 400 && (await L({ ...base, stage_id: S.perdido })).status === 400, 'etapa de ganho ou de perda direto no cadastro: 400');
ok((await L({ ...base, stage_id: '00000000-0000-4000-8000-000000000000' })).body?.error === 'Etapa não encontrada.', 'etapa inexistente: 400');
ok((await L({ ...base, stage_id: 'novo' })).status === 400, 'etapa com id malformado: 400');
raw.prepare('UPDATE crm_stages SET active = 0 WHERE id = ?').run(S.exp);
ok((await L({ ...base, stage_id: S.exp })).status === 400, 'etapa desativada: 400');
raw.prepare("UPDATE crm_stages SET active = 0 WHERE outcome = 'aberto'").run();
ok((await L(base)).status === 409, 'funil sem etapa aberta ativa: 409 (nenhum padrão inventado)');
raw.prepare("UPDATE crm_stages SET active = 1").run();
let threw = false; try { raw.prepare("INSERT INTO crm_stages (id, name, position, outcome) VALUES ('0c7a0000-0000-4000-8000-0000000000ff', 'Outra vitória', 95, 'ganho')").run(); } catch { threw = true; }
ok(threw, 'banco: só uma etapa ativa de ganho');
threw = false; try { raw.prepare("INSERT INTO crm_stages (id, name, position) VALUES ('0c7a0000-0000-4000-8000-0000000000fe', 'novo', 5)").run(); } catch { threw = true; }
ok(threw, 'banco: nome de etapa ativa único, sem diferenciar maiúsculas');

console.log('-- responsável --');
ok((await L({ ...base, owner_id: null })).body.lead.owner === null, 'responsável nulo explícito: sem responsável');
ok((await L({ ...base, owner_id: INATIVO })).status === 400, 'responsável inativo: 400');
ok((await L({ ...base, owner_id: '00000000-0000-4000-8000-000000000000' })).status === 400, 'responsável inexistente: 400');

console.log('-- edição --');
const mid = m1.body.lead.id;
let r = await call(admin, 'PUT', `/api/crm/leads/${mid}`, { ...base, interest: 'Adulto, noite', stage_id: S.contato });
ok(r.status === 200 && r.body.lead.interest === 'Adulto, noite' && r.body.lead.stage.id === S.contato && r.body.lead.owner.id === PROF, 'PUT: dados e etapa mudam; responsável omitido fica como estava');
r = await call(prof, 'PUT', `/api/crm/leads/${mid}`, { ...base, interest: 'Adulto, noite' });
ok(r.status === 200 && r.body.lead.stage.id === S.contato, 'PUT sem etapa: etapa mantida');
const evUpd = rows("SELECT detail FROM audit_log WHERE event = 'crm_lead_updated'").map(x => JSON.parse(x.detail));
ok(evUpd.length === 1 && evUpd[0].campos.join() === 'interest,stage_id', 'PUT sem mudança não grava evento; o evento lista só os campos alterados');
ok((await call(prof, 'PUT', `/api/crm/leads/${mid}`, { ...base, stage_id: S.ganho })).status === 400, 'PUT para etapa de ganho: 400');
ok((await call(prof, 'PUT', '/api/crm/leads/00000000-0000-4000-8000-000000000000', base)).status === 404, 'PUT de interessado inexistente: 404');
ok((await call(prof, 'PUT', `/api/crm/leads/${mid}`, { name: 'Maria Souza', source: 'instagram' })).status === 400, 'PUT tirando telefone e e-mail: 400');
const det = (await call(prof, 'GET', `/api/crm/leads/${full.body.lead.id}`)).body;
ok(det.referred_student?.name === 'Carlos Pereira' && det.created_by?.id === PROF && Array.isArray(det.interactions) && Array.isArray(det.tasks) && det.student === null,
  'GET detalhe: aluno relacionado, quem cadastrou, histórico e tarefas (vazios até a CRM-04/05)');
ok((await L({ ...base, source: 'instagram', referred_student_id: aluno.id })).status === 400, 'aluno relacionado com origem instagram: 400');
ok((await L({ ...base, source: 'indicacao', referred_student_id: '00000000-0000-4000-8000-000000000000' })).status === 400, 'aluno relacionado inexistente: 400');

console.log('-- permissões, CSRF e bloqueio do Portal --');
ok((await call('', 'GET', '/api/crm/leads')).status === 401 && (await call('', 'POST', '/api/crm/leads', base)).status === 401, 'sem sessão: 401');
ok((await call(prof, 'POST', '/api/crm/leads', base, { 'x-tatame': '' })).status === 403, 'escrita sem o cabeçalho x-tatame (CSRF): 403');
const portalStu = (await call(admin, 'POST', '/api/students', { name: 'Aluna Do Portal', birth_date: '1995-01-01', start_date: ago(100) })).body.student;
const inv = (await call(admin, 'POST', `/api/students/${portalStu.id}/portal/invite`, { kind: 'student', email: 'portal@x.com' })).body.issued;
const pAct = await call('', 'POST', '/api/portal/activate', { email: 'portal@x.com', code: inv.code, password: 'portal-senha-26', password_confirm: 'portal-senha-26' });
ok(pAct.status === 200 && /^tatame_pid=/.test(pAct.cookie), 'conta do Portal ativa (cookie do portal)');
ok((await call(pAct.cookie, 'GET', '/api/crm/leads')).status === 401 && (await call(pAct.cookie, 'POST', '/api/crm/leads', base)).status === 401
  && (await call(pAct.cookie, 'GET', `/api/crm/leads/${mid}`)).status === 401, 'sessão do Portal não abre o CRM (401)');
ok((await call(prof, 'DELETE', `/api/crm/leads/${mid}`)).status === 403, 'professor não exclui: 403');
ok(rows("SELECT detail FROM audit_log WHERE event = 'action_denied'").some(x => JSON.parse(x.detail).acao === 'crm_lead_delete'), 'negação registrada (action_denied, crm_lead_delete)');

console.log('-- arquivamento --');
const arch = (await L({ name: 'Arquivável', email: 'arq@x.com', source: 'evento' })).body.lead.id;
ok((await call(prof, 'POST', `/api/crm/leads/${arch}/archive`)).body.lead.archived === true, 'arquivar sem corpo: arquivado');
ok(!(await call(prof, 'GET', '/api/crm/leads?limit=100')).body.items.some(x => x.id === arch), 'arquivado some da lista padrão');
ok((await call(prof, 'GET', '/api/crm/leads?archived=1')).body.items.some(x => x.id === arch), 'archived=1 lista os arquivados');
ok((await call(prof, 'POST', `/api/crm/leads/${arch}/archive`)).status === 409, 'arquivar de novo: 409');
ok((await call(prof, 'PUT', `/api/crm/leads/${arch}`, { name: 'Arquivável', email: 'arq@x.com', source: 'evento' })).status === 409, 'editar arquivado: 409');
ok((await call(prof, 'POST', `/api/crm/leads/${arch}/archive`, { archived: false })).body.lead.archived === false, 'restaurar ({ archived: false })');
ok((await call(prof, 'POST', `/api/crm/leads/${arch}/archive`, { archived: false })).status === 409, 'restaurar o que não está arquivado: 409');
ok((await call(prof, 'POST', `/api/crm/leads/${arch}/archive`, { archived: 'sim' })).status === 400, 'archived inválido: 400');
ok((await call(prof, 'POST', '/api/crm/leads/00000000-0000-4000-8000-000000000000/archive')).status === 404, 'arquivar inexistente: 404');

console.log('-- paginação e filtros --');
const before = (await call(admin, 'GET', '/api/crm/leads?status=todos&limit=100')).body.items.length;
const made = [];
for (let i = 0; i < 7; i++) made.push((await call(admin, 'POST', '/api/crm/leads', { name: `Página ${i}`, email: `pag${i}@x.com`, source: 'site', owner_id: null })).body.lead.id);
const seen = []; let cursor = null, pages = 0;
do {
  const pg = (await call(prof, 'GET', `/api/crm/leads?status=todos&limit=3${cursor ? '&cursor=' + cursor : ''}`)).body;
  seen.push(...pg.items); cursor = pg.next_cursor; pages++;
  if (pages === 2) await call(admin, 'PUT', `/api/crm/leads/${made[0]}`, { name: 'Página 0 editada', email: 'pag0@x.com', source: 'site' });   // edição no meio
} while (cursor && pages < 20);
ok(seen.length === before + 7 && new Set(seen.map(x => x.id)).size === seen.length, `cursor percorre tudo sem repetir nem pular, mesmo com edição no meio (${seen.length} itens, ${pages} páginas)`);
ok(seen.every((x, i) => i === 0 || seen[i - 1].created_at > x.created_at || (seen[i - 1].created_at === x.created_at && seen[i - 1].id > x.id)), 'ordem: mais recentes primeiro (created_at, id)');
const p1 = (await call(prof, 'GET', '/api/crm/leads?limit=100')).body;
ok(p1.next_cursor === null && Array.isArray(p1.stages) && p1.stages.length === 7, 'última página: next_cursor nulo; a lista traz as etapas ativas');
for (const q of ['limit=0', 'limit=101', 'limit=abc', 'cursor=xyz', 'status=ganho', 'archived=2', 'stage=abc', 'owner=abc', 'source=tiktok', 'q=' + 'x'.repeat(81)])
  ok((await call(prof, 'GET', '/api/crm/leads?' + q)).status === 400, `parâmetro inválido (${q.slice(0, 20)}): 400`);
ok((await call(prof, 'GET', '/api/crm/leads?q=souza')).body.items.length >= 2, 'busca por nome (sem diferenciar maiúsculas)');
ok((await call(prof, 'GET', '/api/crm/leads?q=8877-6655')).body.items.every(x => x.phone && x.phone.replace(/\D/g, '').includes('88776655')), 'busca por trecho do telefone (dígitos)');
ok((await call(prof, 'GET', '/api/crm/leads?q=pag3@')).body.items.length === 1, 'busca por e-mail');
ok((await call(prof, 'GET', '/api/crm/leads?q=Joana')).body.items.some(x => x.id === full.body.lead.id), 'busca pelo nome do contato');
ok((await call(prof, 'GET', '/api/crm/leads?q=100%25')).status === 200, 'busca com % é literal (sem curinga)');
ok((await call(prof, 'GET', `/api/crm/leads?stage=${S.contato}`)).body.items.every(x => x.stage.id === S.contato), 'filtro por etapa');
ok((await call(prof, 'GET', '/api/crm/leads?owner=eu')).body.items.every(x => x.owner?.id === PROF), 'filtro owner=eu');
ok((await call(prof, 'GET', '/api/crm/leads?owner=nenhum&limit=100')).body.items.filter(x => x.name.startsWith('Página')).length === 7, 'filtro owner=nenhum');
ok((await call(prof, 'GET', '/api/crm/leads?source=indicacao')).body.items.every(x => x.source === 'indicacao'), 'filtro por origem');

console.log('-- conversão protegida, exclusão e integridade --');
const conv = (await L({ name: 'Já Convertido', email: 'conv@x.com', source: 'site' })).body.lead.id;
raw.prepare("INSERT INTO crm_interactions (id, lead_id, kind, body, occurred_at, staff_id) VALUES ('11111111-1111-4111-8111-111111111111', ?, 'nota', 'conversa', ?, ?)").run(conv, today, PROF);
// A conversão pela API é a CRM-06; aqui o estado convertido é montado no banco para provar as travas.
raw.prepare("UPDATE crm_leads SET status = 'convertido', student_id = ?, converted_at = ?, stage_id = ? WHERE id = ?").run(aluno.id, today + 'T12:00:00.000Z', S.ganho, conv);
ok((await call(admin, 'DELETE', `/api/crm/leads/${conv}`)).status === 409, 'excluir convertido (admin): 409');
ok((await call(admin, 'PUT', `/api/crm/leads/${conv}`, { name: 'Já Convertido', email: 'conv@x.com', source: 'site' })).status === 409, 'editar convertido: 409');
threw = false; try { raw.prepare("UPDATE crm_leads SET status = 'aberto', student_id = NULL WHERE id = ?").run(conv); } catch (e) { threw = /conversao_definitiva/.test(e.message); }
ok(threw, 'banco: conversão não volta atrás (gatilho)');
threw = false; try { raw.prepare('DELETE FROM crm_leads WHERE id = ?').run(conv); } catch (e) { threw = /interessado_convertido/.test(e.message); }
ok(threw, 'banco: convertido não é apagado (gatilho)');
threw = false; try { raw.prepare('DELETE FROM students WHERE id = ?').run(aluno.id); } catch (e) { threw = /FOREIGN KEY/i.test(e.message); }
ok(threw, 'banco: aluno vindo de um interessado convertido não é apagado (FK RESTRICT)');
threw = false; try { raw.prepare("UPDATE crm_leads SET status = 'convertido', student_id = NULL, converted_at = ? WHERE id = ?").run(today, mid); } catch { threw = true; }
ok(threw, 'banco: convertido exige o aluno (CHECK)');
threw = false; try { raw.prepare("UPDATE crm_leads SET status = 'convertido', student_id = ?, converted_at = ? WHERE id = ?").run(aluno.id, today, mid); } catch { threw = true; }
ok(threw, 'banco: um aluno vem de no máximo um interessado convertido (índice único)');
threw = false; try { raw.prepare("INSERT INTO crm_interactions (id, lead_id, student_id, kind, body, occurred_at) VALUES ('22222222-2222-4222-8222-222222222222', ?, ?, 'nota', 'x', ?)").run(mid, aluno.id, today); } catch { threw = true; }
ok(threw, 'banco: interação é de um interessado OU de um aluno, nunca dos dois');
threw = false; try { raw.prepare("INSERT INTO crm_interactions (id, lead_id, kind, body, occurred_at, lesson_id) VALUES ('33333333-3333-4333-8333-333333333333', ?, 'ligacao', 'x', ?, ?)").run(mid, today, lesson.id); } catch { threw = true; }
ok(threw, 'banco: só a aula experimental aponta para uma aula');
threw = false; try { raw.prepare("INSERT INTO crm_tasks (id, title, due_date) VALUES ('44444444-4444-4444-8444-444444444444', 'Ligar', ?)").run(today); } catch { threw = true; }
ok(threw, 'banco: tarefa precisa de um interessado ou de um aluno');
threw = false; try { raw.prepare("INSERT INTO crm_leads (id, name, email, source, stage_id) VALUES ('55555555-5555-4555-8555-555555555555', 'Sem Etapa', 'e@x.com', 'site', '00000000-0000-4000-8000-000000000000')").run(); } catch { threw = true; }
ok(threw, 'banco: etapa inexistente recusada (FK)');
threw = false; try { raw.prepare("INSERT INTO crm_leads (id, name, source, stage_id) VALUES ('66666666-6666-4666-8666-666666666666', 'Sem Contato', 'site', ?)").run(S.novo); } catch { threw = true; }
ok(threw, 'banco: sem telefone e sem e-mail recusado (CHECK)');
// Aula experimental registrada como interação: não é presença.
raw.prepare("INSERT INTO crm_interactions (id, lead_id, kind, body, occurred_at, lesson_id, staff_id) VALUES ('77777777-7777-4777-8777-777777777777', ?, 'aula_experimental', 'fez a aula', ?, ?, ?)").run(mid, today, lesson.id, PROF);
raw.prepare("INSERT INTO crm_tasks (id, lead_id, title, due_date, assignee_id) VALUES ('88888888-8888-4888-8888-888888888888', ?, 'Ligar de novo', ?, ?)").run(mid, today, PROF);
ok(one('SELECT count(*) n FROM attendance').n === attendanceBefore, 'aula experimental e todo o uso do CRM não criaram nenhuma presença (attendance intacta)');
const det2 = (await call(prof, 'GET', `/api/crm/leads/${mid}`)).body;
ok(det2.interactions.length === 1 && det2.interactions[0].kind === 'aula_experimental' && det2.tasks.length === 1, 'detalhe mostra a interação e a tarefa do interessado');
r = await call(admin, 'DELETE', `/api/crm/leads/${mid}`);
ok(r.status === 200 && !one('SELECT 1 x FROM crm_leads WHERE id = ?', mid) && one('SELECT count(*) n FROM crm_interactions WHERE lead_id = ?', mid).n === 0
  && one('SELECT count(*) n FROM crm_tasks WHERE lead_id = ?', mid).n === 0 && one('SELECT 1 x FROM lessons WHERE id = ?', lesson.id), 'admin exclui não convertido: interações e tarefas vão junto; a aula fica');
const delEv = rows("SELECT detail, target_type, target_id, actor_id FROM audit_log WHERE event = 'crm_lead_deleted'").map(x => ({ ...x, d: JSON.parse(x.detail) })).find(x => x.d.lead === mid);
ok(delEv && delEv.d.interacoes === 1 && delEv.d.tarefas === 1 && delEv.target_type === null && delEv.target_id === null && delEv.actor_id === ADMIN, 'crm_lead_deleted: contagens, alvo nulo, ator = admin');
ok((await call(admin, 'DELETE', `/api/crm/leads/${mid}`)).status === 404, 'excluir de novo: 404');
const refLead = (await L({ name: 'Indicado Bruno Alves', phone: '11 95555-0000', source: 'indicacao', referred_student_id: portalStu.id })).body.lead.id;
raw.prepare('DELETE FROM portal_links WHERE student_id = ?').run(portalStu.id);
raw.prepare('DELETE FROM students WHERE id = ?').run(portalStu.id);
ok(one('SELECT referred_student_id r FROM crm_leads WHERE id = ?', refLead).r === null, 'aluno relacionado apagado: o interessado fica, sem a referência (SET NULL)');

console.log('-- auditoria --');
const ev = rows("SELECT event, detail, target_type, target_id, actor_id, staff_id FROM audit_log WHERE event LIKE 'crm_%'");
ok(ev.length > 0 && ev.every(e => e.target_type === null && e.target_id === null && e.actor_id && e.staff_id === null), 'eventos do CRM: alvo nulo (D1), ator preenchido');
const txt = ev.map(e => e.detail).join('\n');
ok(!/Maria|Souza|Joana|Pedro|98877|97777|@x\.com|Kids|Indicado/i.test(txt), 'auditoria sem nome, telefone, e-mail ou texto livre');
ok(ev.filter(e => e.event === 'crm_lead_created').every(e => { const x = JSON.parse(e.detail); return Object.keys(x).join() === 'lead,origem,duplicatas'; }), 'crm_lead_created: só lead, origem e número de duplicatas');
ok(ev.some(e => e.event === 'crm_lead_created' && JSON.parse(e.detail).duplicatas >= 1), 'crm_lead_created conta as possíveis duplicatas');
ok(ev.filter(e => e.event === 'crm_lead_archived').map(e => JSON.parse(e.detail).arquivado).join() === 'true,false', 'crm_lead_archived: arquivar e restaurar');

console.log('-- anonimização --');
{ const db = loadSql(dumpSql(raw)); const { sensitive } = anonymize(db); const rep = leakReport(db, sensitive); if (rep.count) console.log('   vazamento:', JSON.stringify(rep));
  ok(rep.count === 0, 'cópia anonimizada sem vazamento (nomes, contatos, telefones, e-mails e textos do CRM)');
  const l = db.prepare("SELECT * FROM crm_leads WHERE source = 'indicacao' AND contact_name IS NOT NULL").get();
  ok(/^Interessado \d+$/.test(l.name) && l.phone === null && l.phone_digits === null && /^interessado-\d+@exemplo\.invalid$/.test(l.email) && l.contact_name === 'Contato'
    && l.interest === '[anonimizado]' && l.source_detail === '[anonimizado]' && l.birth_date === '2015-07-01' && l.source === 'indicacao', 'interessado: nome, contato, telefone e e-mail pseudonimizados; textos substituídos; origem mantida');
  ok(db.prepare('SELECT count(*) n FROM crm_interactions WHERE body <> ?').get('[anonimizado]').n === 0, 'interações: texto substituído');
  ok(db.prepare("SELECT count(*) n FROM crm_stages").get().n === 7, 'etapas mantidas (configuração)');
  db.prepare("UPDATE crm_leads SET interest = 'Kids, turma da tarde' WHERE source = 'indicacao' AND contact_name IS NOT NULL").run();
  ok(leakReport(db, sensitive).count > 0, 'controle: um texto original do CRM devolvido à cópia é detectado pela varredura');
  db.close(); }

console.log('-- reversão da migração --');
{ const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON');
  for (const f of ['000_base', '001_recuperacao_senha', '002_marcador_de_chamada', '003_auditoria_e_ultimo_admin', '004_agenda_cancelamento', '005_portal_aluno', '006_diario_de_aulas', '007_checkin_solicitacoes', '008_crm'])
    db.exec(readFileSync(P(`../db/migrations/${f}.sql`), 'utf8'));
  db.exec("INSERT INTO students (id, name, start_date, belt_since, degree_since) VALUES ('99999999-9999-4999-8999-999999999999', 'Aluno Fica', '2024-01-01', '2024-01-01', '2024-01-01')");
  db.exec(`INSERT INTO crm_leads (id, name, email, source, stage_id) VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', 'Interessado', 'i@x.com', 'site', '${S.novo}')`);
  db.exec(readFileSync(P('../db/rollbacks/008_crm.down.sql'), 'utf8'));
  ok(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name LIKE 'crm_%'").get().n === 0 && db.prepare('SELECT count(*) n FROM students').get().n === 1, 'reversão: tabelas, índices e gatilhos do CRM saem; alunos ficam');
  db.exec(readFileSync(P('../db/migrations/008_crm.sql'), 'utf8'));
  ok(db.prepare('SELECT count(*) n FROM crm_stages').get().n === 7, 'reaplicar a 008 depois da reversão: funil inicial de volta');
  db.close(); }

console.log(fails ? `\n${fails} FALHA(S) NO CRM` : '\nCRM OK');
process.exit(fails ? 1 : 0);
