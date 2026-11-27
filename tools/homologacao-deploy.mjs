#!/usr/bin/env node
// Pacote e publicação do projeto Pages de HOMOLOGAÇÃO ("tatame-homolog"). Por padrão NÃO publica: monta o pacote a partir de um
// COMMIT (lido do git, não da pasta de trabalho), confere o conteúdo e mostra o comando que seria executado. Sem rede.
//   node tools/homologacao-deploy.mjs [--commit <ref>]                          simulação (padrão): nada sai deste computador
//   node tools/homologacao-deploy.mjs --commit <ref> --publish --confirm-project=tatame-homolog   publica (ALTERA REMOTO)
// O projeto é fixo no código: não aceita outro por argumento ou variável, e recusa os nomes conhecidos de produção, staging e preview.
// Não lê nem envia segredo. Pré-requisitos e roteiro: docs/homologacao-d1-roteiro.md.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, existsSync, rmSync, readdirSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HOMOLOG_PROJECT = 'tatame-homolog';
export const HOMOLOG_BRANCH = 'main';
export const PROTECTED_PROJECTS = ['tatame', 'tatame-2rx', 'tatame-staging', 'tatame-preview'];
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const FORBIDDEN = /^wrangler\.(toml|json|jsonc)$/i;

export function parseArgs(argv) {
  const o = { commit: 'HEAD', publish: false, confirm: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--publish') o.publish = true;
    else if (a === '--commit') o.commit = argv[++i];
    else if (a.startsWith('--commit=')) o.commit = a.slice(9);
    else if (a.startsWith('--confirm-project=')) o.confirm = a.slice(18);
    else throw new Error(`Argumento não aceito: ${a}. O destino é sempre o projeto ${HOMOLOG_PROJECT}.`);
  }
  if (!o.commit || !/^[\w./-]{1,200}$/.test(o.commit)) throw new Error('Commit inválido.');
  if (PROTECTED_PROJECTS.includes(HOMOLOG_PROJECT)) throw new Error('Projeto de homologação igual a um projeto protegido.');
  if (o.publish && o.confirm !== HOMOLOG_PROJECT) throw new Error(`Publicar exige --confirm-project=${HOMOLOG_PROJECT} (nome exato do projeto de destino). Nada foi enviado.`);
  if (!o.publish && o.confirm) throw new Error('--confirm-project só vale junto com --publish.');
  return o;
}

// Monta a pasta a publicar a partir do commit. Devolve { dir, sha, files, cleanup }.
export function buildPackage(commit, { now = new Date() } = {}) {
  const sha = execFileSync('git', ['-C', ROOT, 'rev-parse', '--verify', `${commit}^{commit}`], { encoding: 'utf8' }).trim();
  const tmp = mkdtempSync(join(tmpdir(), 'tatame-homolog-'));
  if (/onedrive/i.test(tmp)) throw new Error('O temporário do sistema não pode estar no OneDrive.');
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
  writeFileSync(join(dir, 'homologacao-version.json'), JSON.stringify({ commit: sha, built_at: now.toISOString(), ambiente: 'homologacao' }) + '\n');
  return { dir, sha, files: files.length, cleanup: () => rmSync(tmp, { recursive: true, force: true }) };
}

export function deployArgs(dir, sha) {
  return ['pages', 'deploy', dir, '--project-name', HOMOLOG_PROJECT, '--branch', HOMOLOG_BRANCH, '--commit-hash', sha, '--commit-message', `homologacao ${sha.slice(0, 7)}`, '--commit-dirty=false'];
}

async function main(argv) {
  const o = parseArgs(argv);
  const b = buildPackage(o.commit);
  try {
    const args = deployArgs(b.dir, b.sha);
    console.log(`[homologacao] commit ${b.sha.slice(0, 7)} · ${b.files} arquivos de web/ · destino ${HOMOLOG_PROJECT} (branch ${HOMOLOG_BRANCH})`);
    if (!o.publish) { console.log('[homologacao] SIMULAÇÃO: nada foi enviado. Comando que seria executado:\n  wrangler ' + args.join(' ')); return 0; }
    const dirty = execFileSync('git', ['-C', ROOT, 'status', '--porcelain'], { encoding: 'utf8' }).trim();
    if (dirty) throw new Error('A árvore tem alterações sem commit. Publique só de árvore limpa.');
    const wr = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
    if (!existsSync(wr)) throw new Error('Wrangler não instalado. Rode `npm ci`.');
    const r = spawnSync(process.execPath, [wr, ...args], { stdio: 'inherit', cwd: b.dir });
    return r.status ?? 1;
  } finally { b.cleanup(); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(c => process.exit(c), e => { console.error('[homologacao] ERRO: ' + e.message); process.exit(3); });
}
