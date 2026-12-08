// Prontidão da produção: compatibilidade entre o código publicado e o banco, nos dois sentidos, sem tocar em nada remoto.
// Produção hoje: código 6eba6f6 (Entrega 1) e, pela documentação, migrações 000 a 003. Este teste prova, em memória:
//   (A) 004..011 aplicadas sobre um banco 000..003 COM dados criados pelo código de produção: tudo aditivo, dados antigos
//       intactos, schema final igual a db/schema.sql, quick_check e FKs limpos;
//   (B) o código integrado (HEAD) sobre um banco 000..003 quebra telas que hoje funcionam: por isso migrar ANTES de publicar;
//   (C) o código de produção (6eba6f6) continua funcionando sobre o banco 000..011: o rollback do código não exige banco.
// Precisa do histórico do git (git show 6eba6f6:web/_worker.js). Não entra no npm test: npm run test:producao-compat.
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PROD_COMMIT = '6eba6f6';
let fails = 0;
const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
const MIG = join(ROOT, 'db', 'migrations');
const files = readdirSync(MIG).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort();
const upTo3 = files.filter(f => Number(f.slice(0, 3)) <= 3), after3 = files.filter(f => Number(f.slice(0, 3)) > 3);
const sql = f => readFileSync(join(MIG, f), 'utf8');

let oldSrc;
try { oldSrc = execFileSync('git', ['-C', ROOT, 'show', `${PROD_COMMIT}:web/_worker.js`]); }
catch { console.log(`Sem o commit ${PROD_COMMIT} no histórico: este teste precisa de um clone com o histórico completo.`); process.exit(2); }
ok(execFileSync('git', ['-C', ROOT, 'diff', '--stat', PROD_COMMIT, 'HEAD', '--', ...upTo3.map(f => 'db/migrations/' + f)], { encoding: 'utf8' }).trim() === '',
  `000..003 idênticas às do código de produção (${PROD_COMMIT})`);
const tmp = mkdtempSync(join(tmpdir(), 'tatame-prod-compat-'));
try {
  writeFileSync(join(tmp, 'old_worker.mjs'), oldSrc);
  const OLD = (await import(pathToFileURL(join(tmp, 'old_worker.mjs')).href)).default;
  const NEW = (await import(pathToFileURL(join(ROOT, 'web', '_worker.js')).href)).default;
  const DB = makeD1(); for (const f of upTo3) DB.raw.exec(sql(f));
  const env = { DB, ASSETS: { fetch: () => new Response('x') } };
  const mk = W => async (ck, method, path, body) => {
    const r = await W.fetch(new Request('https://t.test' + path, { method, headers: { 'content-type': 'application/json', 'x-tatame': '1', cookie: ck || '' }, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    let b = null; try { b = await r.json(); } catch { /* sem corpo */ }
    return { status: r.status, body: b, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
  };
  const oc = mk(OLD), nc = mk(NEW), raw = DB.raw;

  console.log('-- produção simulada: banco 000..003 com dados criados pelo código de produção --');
  const code = generateCode(); raw.exec(buildSetupSql(code));
  const adm = (await oc('', 'POST', '/api/setup', { academy_name: 'Academia', name: 'Admin Bia', email: 'a@x.test', password: 'cordafina-71', setup_code: code })).cookie;
  ok(/^tatame_sid=/.test(adm), 'código de produção: setup do administrador no banco 000..003');
  ok((await oc(adm, 'POST', '/api/staff', { name: 'Prof Rafa', email: 'p@x.test', password: 'senhaprof1', role: 'professor' })).status === 201, 'código de produção: cadastra professor');
  const s = (await oc(adm, 'POST', '/api/students', { name: 'Aluno Antigo', birth_date: '1990-01-01', start_date: '2025-01-10' })).body;
  const SID = s?.student?.id || s?.id;
  ok(!!SID && (await oc(adm, 'POST', '/api/lessons', { date: '2026-01-20', start_time: '19:00', end_time: '20:00', student_ids: [SID] })).status === 201, 'código de produção: aluno e chamada');
  const oldTables = new Set(raw.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map(x => x.name));
  const CORE = ['students', 'staff', 'lessons', 'attendance', 'promotions', 'skills', 'skill_history', 'settings', 'rules', 'audit_log', 'auth_sessions'];
  // Compara só as colunas que já existiam: migrações aditivas (ex.: a 017 acrescenta academy_id com DEFAULT) não alteram valores antigos.
  const colsOf = t => raw.prepare(`SELECT name FROM pragma_table_info('${t}')`).all().map(c => c.name);
  const OLD_COLS = Object.fromEntries(CORE.map(t => [t, colsOf(t)]));
  const snap = () => JSON.stringify(CORE.map(t => raw.prepare(`SELECT ${OLD_COLS[t].map(c => `"${c}"`).join(', ')} FROM ${t} ORDER BY 1`).all()));

  console.log('-- (B) código integrado sobre o banco 000..003 (publicar antes de migrar) --');
  const nadm = (await nc('', 'POST', '/api/login', { email: 'a@x.test', password: 'cordafina-71' })).cookie;
  ok(/^tatame_sid=/.test(nadm) && (await nc(nadm, 'GET', '/api/state')).status === 200, 'login e estado funcionam');
  const broken = [];
  for (const p of [`/api/students/${SID}`, '/api/crm/leads?limit=1', '/api/stock/overview', '/api/grad/systems', `/api/students/${SID}/portal`, '/api/journal?from=2026-01-01&to=2026-01-31'])
    if ((await nc(nadm, 'GET', p)).status >= 500) broken.push(p.replace(SID, ':id'));
  ok(broken.includes('/api/students/:id'), `quebra a ficha do aluno, que hoje funciona (5xx em: ${broken.join(', ')}): migrar ANTES de publicar o código`);
  ok((await nc(nadm, 'GET', '/api/checkin/requests')).status === 501 && (await nc(nadm, 'GET', '/api/notices')).status === 501, 'check-in e mural se desligam sozinhos sem as tabelas (501)');

  console.log('-- (A) 004..011 sobre o banco com dados --');
  const before = snap(); let applied = 0;
  for (const f of after3) { try { raw.exec(sql(f)); applied++; } catch (e) { console.log('   falhou:', f, e.message); break; } }
  ok(applied === after3.length, `aplicadas ${applied}/${after3.length} (${after3[0]}..${after3.at(-1)})`);
  ok(snap() === before, 'dados existentes intactos (alunos, equipe, aulas, presenças, graduações, técnicas, ajustes, auditoria, sessões)');
  { const DEF = '00000000-0000-4000-8000-000000000001';
    const withAcad = CORE.filter(t => colsOf(t).includes('academy_id') && !OLD_COLS[t].includes('academy_id'));
    ok(withAcad.length > 0 && withAcad.every(t => raw.prepare(`SELECT COUNT(*) n FROM ${t} WHERE academy_id IS NOT '${DEF}'`).get().n === 0),
      `017: linhas antigas vinculadas à academia padrão (${withAcad.join(', ')})`);
    const ac = raw.prepare('SELECT subscription_status, trial_ends_at FROM academies WHERE id = ?').get(DEF);
    ok(ac?.subscription_status === 'active' && ac.trial_ends_at === null, '017: academia padrão ativa e sem prazo de trial (produção não expira)'); }
  const trg = raw.prepare("SELECT name, tbl_name FROM sqlite_schema WHERE type = 'trigger'").all().filter(t => oldTables.has(t.tbl_name) && !t.name.startsWith('staff_keep_active_admin'));
  // 019: limite de 40 alunos ativos SÓ no Plano Gratuito (academias existentes não estão nele); 020: aluno com vínculo no Portal não troca de academia.
  ok(trg.map(t => t.name).sort().join() === 'lessons_no_instructor_overlap_ins,lessons_no_instructor_overlap_upd,students_free_limit_activate,students_free_limit_insert,students_keep_link_academy',
    'gatilhos novos em tabela antiga: sobreposição de professor (004), limite do Plano Gratuito (019) e academia do aluno com vínculo (020)');
  ok(raw.prepare('PRAGMA foreign_key_check').all().length === 0 && raw.prepare('PRAGMA quick_check').get().quick_check === 'ok', 'foreign_key_check e quick_check limpos');
  const ref = makeD1(); ref.load(join(ROOT, 'db', 'schema.sql'));
  const objs = d => d.raw.prepare("SELECT type, name FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name").all().map(x => x.type + ':' + x.name).join();
  ok(objs(DB) === objs(ref), 'objetos do banco migrado = db/schema.sql');
  ok(raw.prepare('SELECT count(*) n FROM crm_stages').get().n > 0, 'a 008 semeia as etapas do CRM (único INSERT da cadeia, em tabela nova)');

  console.log('-- (C) código de produção sobre o banco 000..011 (rollback do código) --');
  ok((await oc(adm, 'GET', '/api/state')).status === 200 && (await oc(adm, 'GET', `/api/students/${SID}`)).status === 200 && (await oc(adm, 'GET', '/api/lessons')).status === 200, 'leituras do código antigo funcionam');
  ok((await oc(adm, 'POST', '/api/students', { name: 'Aluno Novo', start_date: '2025-02-01' })).status === 201
    && (await oc(adm, 'POST', '/api/lessons', { date: '2026-01-21', start_time: '19:00', end_time: '20:00', student_ids: [SID] })).status === 201, 'escritas do código antigo funcionam');
  // Limite conhecido do rollback: a exclusão de aluno do código antigo não conhece o Portal (vínculo some em cascata e a conta
  // fica órfã e ativa). Por isso a janela de rollback deve ser curta e sem exclusões de aluno.
  const S2 = (await nc(nadm, 'POST', '/api/students', { name: 'Aluno Do Portal', birth_date: '1990-01-01', start_date: '2025-03-01' })).body.student.id;
  { // Convite por LINK de 72h (o convite por código foi desativado): a equipe emite e a pessoa aceita, criando a conta do Portal.
    const inv = await nc(nadm, 'POST', '/api/admin/invites', { kind: 'entry', target_role: 'student', email: 'portal@x.test', student_id: S2, name: 'Aluno Do Portal' });
    const acc = inv.status === 201 ? await nc('', 'POST', '/api/invites/public/consume', { token: inv.body.token, password: 'portal-senha-boa-2026' }) : { status: 0 };
    ok(inv.status === 201 && acc.status === 200, 'código integrado: convite do Portal (link de 72h) no banco migrado');
  }
  ok((await oc(adm, 'DELETE', `/api/students/${S2}`)).status === 200 && raw.prepare("SELECT count(*) n FROM portal_accounts WHERE email = 'portal@x.test' AND active = 1").get().n === 1,
    'limite do rollback (documentado): o código antigo exclui aluno com Portal e deixa a conta órfã ativa');
  ok(raw.prepare('PRAGMA foreign_key_check').all().length === 0, 'FKs limpas no fim');
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(fails ? `\n${fails} FALHA(S) NA COMPATIBILIDADE DA PRODUÇÃO` : '\nCOMPATIBILIDADE DA PRODUÇÃO OK');
process.exit(fails ? 1 : 0);
