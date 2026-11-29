// E2E que dependem do servidor de demonstração (tools/dev-checkin.mjs): Check-in da equipe, Check-in do Portal e Portal no celular.
// Uso (na raiz do projeto): node tests/with_dev_server.mjs <porta> <teste.mjs> [pasta-das-capturas]
// Sobe um tools/dev-checkin.mjs NOVO (banco em memória) na porta, espera responder, roda o teste e derruba o servidor.
import { spawn } from 'node:child_process';
const [port, test, shots] = process.argv.slice(2);
const srv = spawn(process.execPath, ['tools/dev-checkin.mjs', port], { stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
const up = async () => { for (let i = 0; i < 120; i++) { try { const r = await fetch(`http://localhost:${port}/`); if (r.ok) return true; } catch {} await new Promise(r => setTimeout(r, 500)); } return false; };
if (!(await up())) { console.error('servidor não subiu:\n' + log); srv.kill(); process.exit(2); }
const t = spawn(process.execPath, [test, `http://localhost:${port}`, shots], { stdio: 'inherit' });
t.on('exit', code => { srv.kill(); process.exit(code ?? 1); });
