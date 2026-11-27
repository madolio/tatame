#!/usr/bin/env node
// Preflight da homologação em D1 (OFFLINE e SOMENTE LEITURA): confere tudo o que dá para provar neste computador antes de
// pedir qualquer autorização remota, e lista o que ainda falta. Não acessa rede, não chama a Cloudflare, não grava nada e
// NUNCA imprime o valor de variável de ambiente (só se está definida). Roteiro completo: docs/staging-d1-preparacao.md.
//   node tools/homologacao-preflight.mjs            relatório; sai com 1 só se houver ERRO (código ou configuração quebrados)
//   "pendente" = depende de você (variável, chave, autorização); não é erro.
import { readFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { reviewChain, violations, migrationFiles, MIGRATIONS } from './db/migration-review.mjs';
import { expectedAfter, fingerprintHash } from './db/schema.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const rows = [];
const add = (area, status, text, fix = '') => rows.push({ area, status, text, fix });
const git = (...a) => { try { return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return null; } };
const norm = p => path.resolve(p).toLowerCase().replace(/\\/g, '/');
const insideRepo = p => norm(p).startsWith(norm(ROOT).replace(/\/$/, '') + '/') || norm(p) === norm(ROOT).replace(/\/$/, '');
const inOneDrive = p => /\/onedrive[^/]*\//.test(norm(p) + '/');

// ---------- 1. código ----------
const branch = git('branch', '--show-current'), head = git('rev-parse', '--short', 'HEAD'), dirty = git('status', '--porcelain');
add('Código', branch ? 'ok' : 'pendente', `branch ${branch || '(desconhecida)'} em ${head || '?'}`);
add('Código', dirty === '' ? 'ok' : 'pendente', dirty === '' ? 'árvore limpa' : `${(dirty || '').split('\n').filter(Boolean).length} alteração(ões) sem commit`, 'commitar antes de qualquer ensaio remoto (docs/validacao-d1.md §1)');
add('Código', Number(process.versions.node.split('.')[0]) >= 22 ? 'ok' : 'erro', `Node ${process.versions.node} (node:sqlite exige 22+)`);
let wr = null; try { wr = JSON.parse(readFileSync(path.join(ROOT, 'node_modules/wrangler/package.json'), 'utf8')).version; } catch { /* sem wrangler */ }   // só lê a versão instalada; quem executa o wrangler é o wrapper (tools/db.mjs)
add('Código', wr ? 'ok' : 'pendente', wr ? `wrangler ${wr} (binário local; autenticação não verificada aqui: exige rede)` : 'wrangler local não encontrado', 'npm install; o login do wrangler é feito por você, nunca em arquivo do repositório');

// ---------- 2. migrações ----------
const review = reviewChain(), viol = violations(review, { from: 4 });
const files = migrationFiles();
add('Migrações', viol.length ? 'erro' : 'ok', viol.length ? `violações: ${viol.join(' ; ')}` : `${files.length} migrações (${files[0].slice(0, 3)} a ${files.at(-1).slice(0, 3)}), todas com reversão; de 004 a ${files.at(-1).slice(0, 3)} nada destrutivo (só CREATE, ADD COLUMN e sementes na própria migração)`);
let schemaHash = null; try { schemaHash = fingerprintHash(expectedAfter(files)).slice(0, 16); } catch (e) { add('Migrações', 'erro', 'não foi possível calcular o schema esperado: ' + e.message); }
if (schemaHash) add('Migrações', 'ok', `schema esperado depois da cadeia completa: ${schemaHash}… (o "check" do wrapper compara o banco real com este valor)`);

// ---------- 3. ambientes (db/environments.json) ----------
let env = null; try { env = JSON.parse(readFileSync(path.join(ROOT, 'db/environments.json'), 'utf8')); } catch { /* abaixo */ }
if (!env) add('Ambientes', 'erro', 'db/environments.json ilegível');
else {
  const prod = env.production, rt = env['restore-test'], stg = env.staging;
  add('Ambientes', prod && prod.protected && /^[0-9a-f-]{36}$/.test(prod.database_id || '') ? 'ok' : 'erro', 'produção marcada como protegida e com UUID (o wrapper recusa operação remota sem ele)');
  add('Ambientes', rt && rt.disposable === true ? 'ok' : 'erro', `restore-test descartável (${rt ? rt.database_name : '?'}): é o banco indicado para o ensaio, porque os gatilhos de imutabilidade impedem limpar linhas de teste`);
  const ids = [prod && prod.database_id, rt && rt.database_id, stg && stg.database_id].filter(Boolean);
  add('Ambientes', new Set(ids).size === ids.length ? 'ok' : 'erro', 'produção, staging e restore-test têm UUIDs diferentes');
  add('Ambientes', 'pendente', 'ensaio das rotas (HTTP) em D1 real: precisa de um projeto Pages ligado ao banco descartável (hoje só existe tatame-staging, ligado ao banco de staging)', 'decisão e autorização suas; ver docs/staging-d1-preparacao.md §2');
}

// ---------- 4. diretórios, chave e variáveis (só presença; nunca o valor) ----------
const dirCheck = (name, why) => {
  const v = process.env[name];
  if (!v) return add('Variáveis', 'pendente', `${name} não definida (${why})`, `defina um diretório FORA do repositório e do OneDrive`);
  const bad = insideRepo(v) ? 'dentro do repositório' : inOneDrive(v) ? 'dentro do OneDrive' : !existsSync(v) ? 'não existe' : !statSync(v).isDirectory() ? 'não é pasta' : null;
  add('Variáveis', bad ? 'erro' : 'ok', bad ? `${name} ${bad}` : `${name} definida e válida`, bad ? 'escolha outra pasta (fora do repositório e do OneDrive)' : '');
};
dirCheck('TATAME_EVIDENCE_DIR', 'sem ela nenhuma operação remota do wrapper roda');
dirCheck('TATAME_BACKUP_DIR', 'onde ficam os backups sintéticos de ensaio');
{
  const k = process.env.TATAME_BACKUP_KEY_FILE;
  if (!k) add('Variáveis', 'pendente', 'TATAME_BACKUP_KEY_FILE não definida (chave de ensaio dos backups)', 'node tools/db.mjs key-generate --out <caminho absoluto fora do repositório>; use uma chave DE ENSAIO, diferente da de produção');
  else if (/prod/i.test(path.basename(k))) add('Variáveis', 'pendente', 'TATAME_BACKUP_KEY_FILE parece ser a chave de PRODUÇÃO (o nome do arquivo contém "prod"); o ensaio exige uma chave própria', 'gere uma chave de ensaio com key-generate e aponte a variável para ela só nesta sessão (docs/validacao-d1.md §1)');
  else add('Variáveis', existsSync(k) && !insideRepo(k) && !inOneDrive(k) ? 'ok' : 'erro', existsSync(k) ? 'TATAME_BACKUP_KEY_FILE aponta para um arquivo existente (conteúdo não lido)' : 'TATAME_BACKUP_KEY_FILE aponta para arquivo inexistente', 'a chave não pode ficar no repositório nem no OneDrive');
}
for (const n of ['TATAME_CHECK_EMAIL', 'TATAME_CHECK_PASSWORD']) add('Variáveis', process.env[n] ? 'ok' : 'pendente', `${n} ${process.env[n] ? 'definida' : 'não definida (só o "staging-check" precisa; vale apenas para o staging, nunca para produção)'}`, process.env[n] ? '' : 'definir só na sessão do terminal, nunca em arquivo');
for (const n of ['COMM_EMAIL_API_KEY', 'COMM_WHATSAPP_TOKEN', 'COMM_WEBHOOK_SECRET']) add('Segredos do Worker', process.env[n] ? 'erro' : 'ok', process.env[n] ? `${n} está definida neste terminal: NÃO configure provedores externos na homologação (sem envio real)` : `${n}: não configurada (correto: a homologação usa só o canal interno)`);

// ---------- 5. fumaça ----------
const smokeDir = path.join(ROOT, 'db/homologacao');
const smokes = existsSync(smokeDir) ? readdirSync(smokeDir).filter(f => f.endsWith('.sql')) : [];
add('Fumaça', smokes.length ? 'ok' : 'erro', smokes.length ? `${smokes.length} script(s) em db/homologacao: ${smokes.join(', ')}` : 'db/homologacao sem scripts');
try {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON');
  for (const f of files) db.exec(readFileSync(MIGRATIONS + f, 'utf8'));   // a CADEIA real de migrações, não o schema.sql
  const sql = readFileSync(path.join(smokeDir, 'financeiro_d1_smoke.sql'), 'utf8');
  const stm = []; let cur = [];
  for (const line of sql.split(/\r?\n/)) { if (/^\s*--/.test(line)) continue; cur.push(line); if (/;\s*$/.test(line)) { stm.push(cur.join('\n').trim()); cur = []; } }
  let row = null; for (const s of stm) { if (/^select/i.test(s)) row = db.prepare(s).get(); else db.exec(s); }
  add('Fumaça', row && row.ok === 1 ? 'ok' : 'erro', row && row.ok === 1 ? `financeiro_d1_smoke.sql executa sobre a cadeia 000..${files.at(-1).slice(0, 3)} aplicada em SQLite local com ok = 1 (o que falta provar é o motor do D1)` : 'financeiro_d1_smoke.sql não terminou com ok = 1');
  db.close();
} catch (e) { add('Fumaça', 'erro', 'a fumaça falhou sobre a cadeia local: ' + e.message); }

// ---------- relatório ----------
const ICON = { ok: '[ok]      ', pendente: '[pendente]', erro: '[ERRO]    ' };
let area = '';
for (const r of rows) {
  if (r.area !== area) { area = r.area; console.log(`\n== ${area}`); }
  console.log(`  ${ICON[r.status]} ${r.text}${r.fix && r.status !== 'ok' ? `\n             → ${r.fix}` : ''}`);
}
const n = s => rows.filter(r => r.status === s).length;
console.log(`\nResumo: ${n('ok')} ok · ${n('pendente')} pendente(s) · ${n('erro')} erro(s). Nada remoto foi consultado ou alterado.`);
process.exitCode = n('erro') ? 1 : 0;
