// Roteiro da homologação em D1 (docs/homologacao-d1-roteiro.md), conferido SEM rede:
//  - todo comando do roteiro vai pelo wrapper, só para tatame-restore-test, nunca para produção, staging ou preview;
//  - os SQLs do roteiro, executados em SQLite local sobre a cadeia 000..015, dão exatamente o resultado que o roteiro promete
//    (F2.2 = 1, 1, 5000, 0; as cinco falhas do F2.3 com o erro indicado; o lote do F2.4 falha e desfaz o 1º comando);
//  - a ferramenta de pacote do Pages é fixa em tatame-homolog, não publica por padrão e recusa publicar sem confirmação.
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { migrationFiles, MIGRATIONS } from '../tools/db/migration-review.mjs';
import { parseArgs, deployArgs, buildPackage, HOMOLOG_PROJECT, PROTECTED_PROJECTS } from '../tools/homologacao-deploy.mjs';

const P = p => fileURLToPath(new URL(p, import.meta.url));
let fails = 0;
const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
const doc = readFileSync(P('../docs/homologacao-d1-roteiro.md'), 'utf8').replace(/\r\n/g, '\n');
const blocks = [...doc.matchAll(/```powershell\n([\s\S]*?)```/g)].map(m => m[1]);
const lines = blocks.flatMap(b => b.split('\n'));
const cmds = lines.filter(l => /^\s*(node|git)\s/.test(l));

console.log('-- comandos do roteiro --');
const dbCmds = cmds.filter(l => /node tools\\db\.mjs/.test(l));
ok(dbCmds.length >= 15, `${dbCmds.length} comandos do wrapper no roteiro`);
ok(dbCmds.every(l => /--env restore-test\b/.test(l)), 'todo comando do wrapper usa --env restore-test');
ok(!cmds.some(l => /--env\s+(production|staging|preview)\b/.test(l)), 'nenhum comando usa produção, staging ou preview como destino');
ok(dbCmds.filter(l => /\bsql\b/.test(l)).every(l => /--confirm-destination=tatame-restore-test/.test(l)), 'todo "sql" confirma o nome exato do destino');
ok(!cmds.some(l => /--remote|--local|--persist-to|--account-id|d1 create|d1 execute|d1 delete|tatame-db\b|3b3cbeec/.test(l)), 'nenhum comando usa --remote, d1 direto, o nome ou o UUID da produção');
const direct = cmds.filter(l => /wrangler/.test(l));
ok(direct.length === 1 && /pages project create tatame-homolog --production-branch main/.test(direct[0]), 'o único comando direto do wrangler é a criação do projeto tatame-homolog');
ok(!/(secret|\.env|--var\b|COMM_[A-Z_]+\s*=)/i.test(blocks.join('\n').replace(/#.*$/gm, '')), 'nenhum comando cria segredo ou variável');
ok(/Nenhuma implica a outra/.test(doc) && ['A: leitura remota', 'B: banco descartável', 'C: Pages', 'D: HTTP'].every(t => doc.includes(t)), 'as quatro autorizações (A a D) estão separadas');
ok(/F3\.5 Prova de que o binding NÃO é a produção/.test(doc) && /setup-code --env restore-test/.test(doc), 'há prova explícita de que o binding do painel não aponta para a produção');

console.log('-- os SQLs do roteiro, em SQLite local sobre a cadeia 000..015 --');
const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON');
for (const f of migrationFiles()) db.exec(readFileSync(MIGRATIONS + f, 'utf8'));
const split = sql => { const out = []; let cur = []; for (const line of sql.split(/\r?\n/)) { if (/^\s*--/.test(line)) continue; cur.push(line); if (/;\s*$/.test(line)) { out.push(cur.join('\n').trim()); cur = []; } } return out; };
for (const s of split(readFileSync(P('../db/homologacao/financeiro_d1_smoke.sql'), 'utf8'))) { if (/^select/i.test(s)) db.prepare(s).get(); else db.exec(s); }

// os comandos --command do doc, com o que o doc promete logo depois
const cmdSql = [];
for (let i = 0; i < lines.length; i++) {
  const m = lines[i].match(/--command "(.*)"\s*$/);
  if (!m) continue;
  const nxt = lines.slice(i + 1, i + 3).join(' ');
  cmdSql.push({ sql: m[1].replace(/\\"/g, '"'), promise: nxt });
}
const q = cmdSql.find(c => /AS depois_estorno/.test(c.sql));
const row = db.prepare(q.sql).get();
ok(row.c === 1 && row.h === 1 && row.pago === 5000 && row.depois_estorno === 0 && /c = 1, h = 1, pago = 5000, depois_estorno = 0/.test(q.promise), 'F2.2: a conferência dá c = 1, h = 1, pago = 5000, depois_estorno = 0, como o roteiro promete');
const fail = cmdSql.filter(c => /falha com/.test(c.promise));
ok(fail.length === 5, 'o F2.3 tem cinco comandos que devem falhar');
for (const c of fail) {
  const want = c.promise.match(/falha com (pagamento_imutavel|cobranca_imutavel|historico_imutavel|CHECK constraint failed)/)[1];
  let err = null; try { db.exec(c.sql); } catch (e) { err = String(e.message); }
  ok(err && err.includes(want), `F2.3: "${c.sql.slice(0, 60)}…" falha com ${want}`);
}
const before = db.prepare('SELECT count(*) n FROM fin_payments').get().n;
db.exec('BEGIN');
let abortErr = null;
try { for (const s of split(readFileSync(P('../db/homologacao/d1_batch_abort.sql'), 'utf8'))) db.exec(s); } catch (e) { abortErr = String(e.message); }
db.exec('ROLLBACK');
ok(abortErr && abortErr.includes('pagamento_imutavel'), 'F2.4: o arquivo falha no 2º comando com pagamento_imutavel');
ok(db.prepare("SELECT count(*) n FROM settings WHERE key = 'hom_batch_marker'").get().n === 0 && db.prepare('SELECT count(*) n FROM fin_payments').get().n === before, 'F2.4: desfeito o lote, o marcador não sobra (é o que o D1 deve repetir)');
const marker = cmdSql.find(c => /hom_batch_marker/.test(c.sql) && /SELECT count/.test(c.sql));
ok(marker && db.prepare(marker.sql).get().marcador === 0, 'F2.4: a consulta de conferência do roteiro roda e devolve marcador = 0');
const clean = cmdSql.find(c => /DELETE FROM settings WHERE key = 'hom_batch_marker'/.test(c.sql));
ok(clean && (db.exec(clean.sql), true), 'a limpeza do marcador é um comando válido (a tabela settings não é imutável)');
db.close();

console.log('-- pacote do Pages (sem publicar) --');
ok(HOMOLOG_PROJECT === 'tatame-homolog' && !PROTECTED_PROJECTS.includes(HOMOLOG_PROJECT) && ['tatame', 'tatame-staging', 'tatame-preview', 'tatame-2rx'].every(n => PROTECTED_PROJECTS.includes(n)), 'projeto fixo tatame-homolog; produção, staging e preview na lista de recusa');
const refuses = a => { try { parseArgs(a); return false; } catch { return true; } };
ok(refuses(['--project-name', 'tatame']) && refuses(['--project-name=tatame-2rx']) && refuses(['--branch', 'x']) && refuses(['--env', 'production']), 'não aceita escolher outro projeto, branch ou ambiente por argumento');
ok(refuses(['--publish']) && refuses(['--publish', '--confirm-project=tatame']) && refuses(['--confirm-project=tatame-homolog']), 'publicar exige --confirm-project com o nome exato; a confirmação sozinha também é recusada');
ok(!parseArgs([]).publish && parseArgs(['--publish', '--confirm-project=tatame-homolog']).publish === true, 'por padrão não publica');
const a = deployArgs('X', 'abcdef1234567');
ok(a.join(' ').includes('--project-name tatame-homolog') && !a.some(x => /^tatame(-2rx|-staging|-preview)?$/.test(x)), 'o comando de deploy aponta só para tatame-homolog');
const pk = buildPackage('HEAD');
try {
  const f = fileURLToPath(new URL('file:///' + pk.dir.replace(/\\/g, '/') + '/homologacao-version.json'));
  const v = JSON.parse(readFileSync(f, 'utf8'));
  ok(/^[0-9a-f]{40}$/.test(v.commit) && v.ambiente === 'homologacao' && pk.files > 50, `pacote montado do commit ${v.commit.slice(0, 7)} (${pk.files} arquivos de web/), com homologacao-version.json`);
} finally { pk.cleanup(); }
const sim = spawnSync(process.execPath, [P('../tools/homologacao-deploy.mjs'), '--commit', 'HEAD'], { encoding: 'utf8', timeout: 60000 });
ok(sim.status === 0 && /SIMULAÇÃO: nada foi enviado/.test(sim.stdout) && /--project-name tatame-homolog/.test(sim.stdout), 'o comando sem --publish só simula e mostra o que faria');
const noConf = spawnSync(process.execPath, [P('../tools/homologacao-deploy.mjs'), '--publish'], { encoding: 'utf8', timeout: 60000 });
ok(noConf.status === 3 && /exige --confirm-project=tatame-homolog/.test(noConf.stderr), '--publish sem confirmação: recusado, exit 3, nada enviado');

console.log(fails ? `\n${fails} falha(s)` : '\nROTEIRO DA HOMOLOGAÇÃO OK');
process.exitCode = fails ? 1 : 0;
