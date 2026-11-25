// Worker usado pelos E2E da interface. Se o web/_worker.js desta árvore já tem a prévia de exclusão (P3-3), usa ele. Senão
// (branch do frontend antes da integração), lê o worker do backend de referência só pelo git (git show, nenhuma pasta de
// outra worktree é tocada) e o carrega de um arquivo temporário. Ref: TATAME_WORKER_REF (padrão implementacao-p3-3-backend).
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
export async function loadWorker() {
  const local = join(ROOT, 'web', '_worker.js');
  if (readFileSync(local, 'utf8').includes('/delete-preview')) return { W: (await import(pathToFileURL(local).href)).default, source: 'web/_worker.js (local)' };
  const ref = process.env.TATAME_WORKER_REF || 'implementacao-p3-3-backend';
  let src;
  try { src = execFileSync('git', ['-C', ROOT, 'show', `${ref}:web/_worker.js`]); }
  catch { throw new Error(`O worker local não tem a prévia de exclusão e o ref ${ref} não existe neste repositório (defina TATAME_WORKER_REF).`); }
  if (!src.toString('utf8').includes('/delete-preview')) throw new Error(`O worker de ${ref} não tem a rota /delete-preview.`);
  const dir = mkdtempSync(join(tmpdir(), 'tatame-worker-')), f = join(dir, '_worker.mjs');
  writeFileSync(f, src);
  const sha = execFileSync('git', ['-C', ROOT, 'rev-parse', '--short', ref], { encoding: 'utf8' }).trim();
  return { W: (await import(pathToFileURL(f).href)).default, source: `${ref} @ ${sha} (git show)` };
}
