// Publica um commit no ambiente de PREVIEW (projeto Cloudflare Pages "tatame-preview", banco D1 "tatame-preview"). Nunca a
// produção: o projeto é fixo no código e não aceita outro por argumento ou variável. O conteúdo vem do COMMIT (lido do git),
// não da pasta de trabalho, e ganha /preview-version.json (commit e horário), lido pela faixa PREVIEW do app.
//   node tools/preview-deploy.mjs [--commit <ref>] [--dry-run]
// Pré-requisitos (docs/preview.md): projeto Pages "tatame-preview" com o binding DB -> D1 "tatame-preview" configurado no
// painel, migrações aplicadas nesse banco e login do wrangler com permissão de Pages. Não lê nem envia segredo nenhum.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, rmSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PREVIEW_PROJECT = 'tatame-preview';
export const PREVIEW_BRANCH = 'main';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FORBIDDEN = /^wrangler\.(toml|json|jsonc)$/i;

export function parseArgs(argv) {
  const o = { commit: 'HEAD', dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') o.dryRun = true;
    else if (a === '--commit') o.commit = argv[++i];
    else if (a.startsWith('--commit=')) o.commit = a.slice(9);
    else throw new Error(`Argumento não aceito: ${a}. O destino é sempre o projeto ${PREVIEW_PROJECT}.`);
  }
  if (!o.commit || !/^[\w./-]{1,200}$/.test(o.commit)) throw new Error('Commit inválido.');
  return o;
}

// Monta a pasta a publicar a partir do commit. Devolve { dir, sha, cleanup }.
export function buildPreview(commit, { now = new Date() } = {}) {
  const sha = execFileSync('git', ['-C', ROOT, 'rev-parse', '--verify', `${commit}^{commit}`], { encoding: 'utf8' }).trim();
  const tmp = mkdtempSync(join(tmpdir(), 'tatame-preview-'));
  if (/onedrive/i.test(tmp)) throw new Error('O temporário do sistema não pode estar no OneDrive.');
  // Cada arquivo versionado de web/ NO COMMIT, lido do próprio git (sem tar, sem a pasta de trabalho).
  const files = execFileSync('git', ['-C', ROOT, 'ls-tree', '-r', '-z', '--name-only', sha, 'web/'], { encoding: 'utf8' }).split('\0').filter(Boolean);
  if (!files.length) throw new Error('O commit não tem a pasta web/.');
  for (const f of files) {
    if (f.split('/').some(p => p === '..' || p === '')) throw new Error('Caminho inesperado no commit: ' + f);
    const out = join(tmp, ...f.split('/'));
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, execFileSync('git', ['-C', ROOT, 'cat-file', 'blob', `${sha}:${f}`], { maxBuffer: 64 << 20 }));
  }
  const dir = join(tmp, 'web');
  const bad = readdirSync(dir).filter(f => FORBIDDEN.test(f));
  if (bad.length) throw new Error(`O pacote tem ${bad.join(', ')}: isso trocaria os bindings do painel. Publicação recusada.`);
  if (!existsSync(join(dir, '_worker.js')) || !existsSync(join(dir, 'index.html'))) throw new Error('Pacote incompleto (sem _worker.js ou index.html).');
  writeFileSync(join(dir, 'preview-version.json'), JSON.stringify({ commit: sha, built_at: now.toISOString() }) + '\n');
  return { dir, sha, cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
}

export function deployArgs(dir, sha) {
  return ['pages', 'deploy', dir, '--project-name', PREVIEW_PROJECT, '--branch', PREVIEW_BRANCH, '--commit-hash', sha, '--commit-message', `preview ${sha.slice(0, 7)}`, '--commit-dirty=false'];
}

async function main(argv) {
  const o = parseArgs(argv);
  const b = buildPreview(o.commit);
  try {
    const args = deployArgs(b.dir, b.sha);
    console.log(`[preview] commit ${b.sha.slice(0, 7)} -> projeto ${PREVIEW_PROJECT} (branch ${PREVIEW_BRANCH})`);
    if (o.dryRun) { console.log('[preview] simulação: wrangler ' + args.join(' ')); return 0; }
    const wr = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
    if (!existsSync(wr)) throw new Error('Wrangler não instalado. Rode `npm ci`.');
    const r = spawnSync(process.execPath, [wr, ...args], { stdio: 'inherit', cwd: b.dir });
    return r.status ?? 1;
  } finally { b.cleanup(); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(c => process.exit(c), e => { console.error('[preview] ERRO: ' + e.message); process.exit(3); });
}
