// tools/preview-deploy.mjs sem tocar em nada remoto: destino fixo no projeto tatame-preview (nunca "tatame"/produção),
// nenhum argumento muda o destino, pacote montado a partir do COMMIT (não da pasta de trabalho), preview-version.json correto,
// wrangler.toml no pacote é recusado e a simulação (--dry-run) não chama o wrangler.
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs, buildPreview, deployArgs, PREVIEW_PROJECT } from '../tools/preview-deploy.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
let fails = 0; const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };

ok(PREVIEW_PROJECT === 'tatame-preview', 'projeto de destino fixo: tatame-preview');
ok(throws(() => parseArgs(['--project-name', 'tatame']), /não aceito/) && throws(() => parseArgs(['--project', 'tatame']), /não aceito/) && throws(() => parseArgs(['--branch', 'production']), /não aceito/),
  'nenhum argumento troca o projeto ou a branch de destino');
ok(throws(() => parseArgs(['--commit', 'x;rm -rf']), /inválido/), 'commit com caracteres estranhos: recusado');
const head = execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const b = buildPreview('HEAD', { now: new Date('2026-11-25T12:00:00Z') });
try {
  const v = JSON.parse(readFileSync(b.dir + '/preview-version.json', 'utf8'));
  ok(b.sha === head && v.commit === head && v.built_at === '2026-11-25T12:00:00.000Z', 'preview-version.json com o commit publicado e o horário');
  ok(existsSync(b.dir + '/_worker.js') && existsSync(b.dir + '/index.html') && existsSync(b.dir + '/aluno/index.html'), 'pacote com o Worker, a equipe e o Portal');
  ok(!readdirSync(b.dir).some(f => /^wrangler\./i.test(f)), 'sem wrangler.toml/json no pacote (bindings continuam os do painel)');
  const tracked = execFileSync('git', ['-C', ROOT, 'ls-tree', '-r', '--name-only', 'HEAD', 'web'], { encoding: 'utf8' }).trim().split('\n').length;
  const count = d => readdirSync(d, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? count(d + '/' + e.name) : 1), 0);
  ok(count(b.dir) === tracked + 1, `pacote = arquivos versionados de web/ no commit (${tracked}) + preview-version.json (nada da pasta de trabalho)`);
  const a = deployArgs(b.dir, b.sha);
  ok(a[0] === 'pages' && a[1] === 'deploy' && a[a.indexOf('--project-name') + 1] === 'tatame-preview' && a[a.indexOf('--branch') + 1] === 'main' && !a.includes('tatame'),
    'comando: wrangler pages deploy … --project-name tatame-preview --branch main (nunca o projeto "tatame")');
} finally { b.cleanup(); }
ok(!existsSync(b.dir), 'pasta temporária apagada');
const dry = spawnSync(process.execPath, [ROOT + 'tools/preview-deploy.mjs', '--dry-run'], { encoding: 'utf8' });
ok(dry.status === 0 && /simulação: wrangler pages deploy .* --project-name tatame-preview --branch main/.test(dry.stdout), '--dry-run mostra o comando e não chama o wrangler');
// Ambiente "preview" do wrapper (db/environments.json + db/wrangler.migrations.jsonc): banco próprio, nunca o da produção,
// descartável; setup-code/reset-code/migrate/check aceitam, import/restore-test/sql (dados de backup) nunca.
const { loadEnvironments, resolveTarget } = await import('../tools/db/cli.mjs');
const envs = loadEnvironments(), pv = envs.preview, prod = envs.production;
ok(pv && pv.kind === 'remote' && pv.database_name === 'tatame-preview' && pv.disposable === true && pv.app_url === 'https://preview.tatame.com.br' && !pv.protected,
  'ambiente preview declarado: tatame-preview, descartável, https://preview.tatame.com.br');
ok(pv.database_name !== prod.database_name && pv.database_id !== prod.database_id && pv.database_id !== envs.staging.database_id, 'preview nunca é o banco da produção nem o do staging');
const refuses = (op, extra = {}) => { try { resolveTarget(op, { env: 'preview', ...extra }, envs); return false; } catch (e) { return e.name === 'GuardError'; } };
ok(['import', 'restore-test', 'sql', 'timetravel-restore', 'staging-check'].every(op => refuses(op, { 'confirm-destination': 'tatame-preview' })),
  'preview nunca recebe import, restore-test, sql, timetravel-restore nem staging-check (backup algum entra lá)');
if (/^[0-9a-f-]{36}$/.test(pv.database_id)) ok(['check', 'migrate', 'setup-code', 'reset-code'].every(op => !refuses(op)), 'com o ID real: check, migrate, setup-code e reset-code aceitos');
else ok(['check', 'migrate', 'setup-code', 'reset-code', 'identify'].every(op => refuses(op)), 'ID ainda PENDENTE: tudo recusado no preview (nenhuma chamada remota)');
console.log(fails ? `\n${fails} FALHA(S) NA PUBLICAÇÃO DO PREVIEW` : '\nPUBLICAÇÃO DO PREVIEW (SIMULADA) OK');
process.exit(fails ? 1 : 0);
