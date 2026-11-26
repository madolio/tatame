// tools/preview-seed.mjs em memória: banco montado SÓ pelas migrações 000..011 (como o D1 do preview, sem schema.sql nem
// técnicas pré-carregadas), academia fictícia criada pela API, contas de equipe e do Portal funcionando, travas de destino
// (nunca produção/staging/domínio principal) e de banco já configurado (segunda execução não altera nada).
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { makeD1 } from './d1shim.mjs';
import { generateCode, buildSetupSql } from '../tools/setup-token.mjs';
import { seed, checkUrl, parseArgs, baseTechniques, ACCOUNTS } from '../tools/preview-seed.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const W = (await import('../web/_worker.js')).default;
let fails = 0; const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

ok(['https://tatame-2rx.pages.dev', 'https://tatame-staging.pages.dev', 'https://tatame.com.br', 'https://www.tatame.com.br', 'http://preview.tatame.com.br',
  'https://preview.tatame.com.br.exemplo.com', 'https://tatame-preview.pages.dev.exemplo.com'].every(u => throws(() => checkUrl(u), /recusado/)),
  'destinos recusados: produção, staging, domínio principal, http e imitações do endereço do preview');
ok(checkUrl('https://preview.tatame.com.br/qualquer') === 'https://preview.tatame.com.br' && checkUrl('https://abc123.tatame-preview.pages.dev') === 'https://abc123.tatame-preview.pages.dev'
  && checkUrl('http://127.0.0.1:8790') === 'http://127.0.0.1:8790', 'destinos aceitos: preview.tatame.com.br, *.tatame-preview.pages.dev e localhost');
ok(throws(() => parseArgs(['--url', 'https://preview.tatame.com.br']), /setup-code/) && throws(() => parseArgs(['--sql', 'x']), /não aceito/), 'sem --setup-code ou com argumento estranho: recusado');
ok(baseTechniques().length >= 50 && baseTechniques().every(t => t.name && t.category && t.min_belt), `currículo base lido de db/seed_tecnicas.sql (${baseTechniques().length} técnicas)`);

// banco como o do preview: só a cadeia de migrações
const DB = makeD1();
for (const f of readdirSync(ROOT + 'db/migrations').filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) DB.raw.exec(readFileSync(ROOT + 'db/migrations/' + f, 'utf8'));
const code = generateCode(); DB.raw.exec(buildSetupSql(code));
const env = { DB, ASSETS: { fetch: () => new Response('x') } };
const fetchImpl = (u, init) => W.fetch(new Request(u, init), env);
const n = t => DB.raw.prepare(`SELECT count(*) n FROM ${t}`).get().n;
const r = await seed({ url: 'http://127.0.0.1:1', code, password: 'senha-ficticia-123', fetchImpl, log: () => {} });
ok(n('staff') === 2 && n('classes') === 4 && n('students') === 12 && n('techniques') === r.summary.techniques && r.summary.techniques >= 50, `equipe, turmas, alunos e técnicas criados (${JSON.stringify(r.summary)})`);
ok(n('lessons') === r.summary.lessons && r.summary.lessons >= 8 && n('attendance') > 0 && n('crm_leads') === 5 && n('crm_tasks') === 2
  && DB.raw.prepare("SELECT count(*) n FROM crm_interactions WHERE kind = 'whatsapp'").get().n === 1 && DB.raw.prepare("SELECT count(*) n FROM crm_interactions WHERE kind = 'sistema'").get().n === 1,
  'aulas com presença e CRM (interação de WhatsApp + o registro automático da mudança de etapa)');
ok(n('stock_products') === 2 && DB.raw.prepare("SELECT count(*) n FROM stock_movements WHERE kind = 'entrega'").get().n === 1 && n('grad_enrollments') === 3 && n('grad_evaluations') === 1 && n('notices') === 1,
  'estoque com uma entrega, graduação (3 trajetórias e 1 avaliação agendada) e um aviso');
ok(DB.raw.prepare("SELECT count(*) n FROM portal_accounts WHERE email = ? AND active = 1 AND activated_at IS NOT NULL").get(ACCOUNTS.aluno).n === 1, 'conta do Portal ativada');
ok(DB.raw.prepare("SELECT count(*) n FROM audit_log WHERE event IN ('student_created', 'staff_created', 'lesson_created')").get().n >= 12, 'tudo passou pela API (eventos de auditoria gravados)');
const login = async (path, email) => (await fetchImpl('http://127.0.0.1:1' + path, { method: 'POST', headers: { 'content-type': 'application/json', 'x-tatame': '1' }, body: JSON.stringify({ email, password: 'senha-ficticia-123' }) })).status;
ok(await login('/api/login', ACCOUNTS.admin) === 200 && await login('/api/login', ACCOUNTS.prof) === 200 && await login('/api/portal/login', ACCOUNTS.aluno) === 200, 'as três contas fictícias entram (equipe e Portal)');
ok(DB.raw.prepare('PRAGMA foreign_key_check').all().length === 0, 'integridade referencial limpa');
const before = n('students'), audits = n('audit_log');
let second = null; try { await seed({ url: 'http://127.0.0.1:1', code, password: 'senha-ficticia-123', fetchImpl, log: () => {} }); } catch (e) { second = e.message; }
ok(/já tem academia configurada/.test(second || '') && n('students') === before && n('audit_log') === audits, 'segunda execução: recusada, nada alterado');
console.log(fails ? `\n${fails} FALHA(S) NO SEMEADOR DO PREVIEW` : '\nSEMEADOR DO PREVIEW OK');
process.exit(fails ? 1 : 0);
