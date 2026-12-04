// Preparação da homologação em D1 (offline): a revisão estática das migrações 004 a 016 e o preflight de ambiente.
//  - 004 a 016: só aditivas (CREATE, ADD COLUMN, sementes na própria migração), cada uma com reversão que só remove o que criou;
//  - as únicas exceções da cadeia são as já conhecidas e já aplicadas em produção (000 sem reversão; UPDATE de preenchimento da 002);
//  - o revisor DETECTA violações (DROP, falta de reversão, reversão que derruba tabela alheia, semente em tabela de outra migração);
//  - o preflight não imprime segredo, não acessa rede, e só dá erro quando o código ou a configuração estão quebrados;
//  - a fumaça do D1 roda sobre a CADEIA de migrações (não sobre o schema.sql). Nada remoto.
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { reviewChain, violations, KNOWN_APPLIED } from '../tools/db/migration-review.mjs';

const P = p => fileURLToPath(new URL(p, import.meta.url));
let fails = 0;
const ok = (c, m) => { if (c) console.log('ok ', m); else { fails++; console.log('FAIL', m); } };
const review = reviewChain();

console.log('-- migrações 004 a 020 --');
ok(review.length === 21 && review.every((r, i) => Number(r.num) === i), 'cadeia 000 a 020 contígua, sem lacuna nem repetição');
ok(violations(review, { from: 4 }).length === 0, '004 a 020: nenhuma violação, incluindo a reconstrução revisada da 019');
ok(review.slice(4, 19).every(r => r.dangerous.length === 0 && r.seedsOutside.length === 0 && r.hasRollback) && review[19].rebuild, '004 a 018 aditivas e reconstrução da 019 revisada');
const allViol = violations(review, { from: 0 });
ok(allViol.length === 2 && /^000_base\.sql: sem reversão/.test(allViol[0]) && /^002_marcador_de_chamada\.sql: instrução não aditiva: UPDATE lessons SET roll_called/.test(allViol[1]),
  'as únicas exceções da cadeia são as conhecidas e já aplicadas em produção (000 sem reversão; UPDATE de preenchimento da 002)');
ok(Object.keys(KNOWN_APPLIED).join() === '000_base.sql,002_marcador_de_chamada.sql', 'a lista de exceções conhecidas não cresceu');
ok(review.filter(r => r.alters.length && Number(r.num) < 17).map(r => r.num + ':' + r.alters.map(a => a.table + '.' + a.column).join('+')).join() === '002:lessons.roll_called,003:audit_log.actor_id+audit_log.target_type+audit_log.target_id+audit_log.outcome,012:classes.max_capacity'
  && review[17].alters.length === 31 && review[17].alters.every(a => a.column === 'academy_id'),
  'colunas novas em tabelas antigas: 002 (roll_called), 003 (audit_log), 012 (max_capacity) e 017 (31x academy_id)');
ok(review.filter(r => Number(r.num) >= 4 && r.oldTriggers.length).map(r => r.num).join() === '004,019,020', 'gatilhos em tabelas existentes: sobreposição (004) e limite por plano (019)');
const total = review.slice(4).reduce((a, r) => ({ t: a.t + r.tables.length, i: a.i + r.indexes.length, g: a.g + r.triggers.length }), { t: 0, i: 0, g: 0 });
ok(total.t === 52 && total.i === 138 && total.g === 41, `004 a 020 criam ${total.t} tabelas, ${total.i} índices e ${total.g} gatilhos (qualquer mudança neste inventário precisa de revisão)`);

console.log('-- o revisor detecta violações --');
const mut = (i, patch) => { const x = JSON.parse(JSON.stringify(review)); Object.assign(x[i], patch); return violations(x, { from: 4 }); };
ok(mut(10, { dangerous: ['DROP TABLE alunos'] }).length === 1, 'detecta DROP numa migração nova');
ok(mut(12, { hasRollback: false }).length === 1, 'detecta migração sem reversão');
ok(mut(13, { rbStray: ['students'] }).length === 1, 'detecta reversão que derruba tabela de outra migração');
ok(mut(14, { seedsOutside: ['staff'] }).length === 1, 'detecta semente em tabela de outra migração');
ok(mut(4, { dangerous: ['UPDATE lessons SET x = 1'] }).length === 1, 'um UPDATE novo na 004 não passa como exceção');
ok(mut(7, { num: '009' }).length >= 1, 'detecta numeração fora de sequência');
ok(mut(19, { rebuild: false }).some(message => /019_free_plan.*não aditiva/.test(message)), 'a exceção exige os SQLs revisados da migração 019');

console.log('-- preflight: sem rede, sem segredo --');
const tool = P('../tools/homologacao-preflight.mjs');
const run = extra => spawnSync(process.execPath, [tool], { encoding: 'utf8', env: { ...process.env, TATAME_EVIDENCE_DIR: '', TATAME_BACKUP_DIR: '', TATAME_BACKUP_KEY_FILE: '', TATAME_CHECK_EMAIL: '', TATAME_CHECK_PASSWORD: '',
  COMM_EMAIL_API_KEY: '', COMM_WHATSAPP_TOKEN: '', COMM_WEBHOOK_SECRET: '', ...extra }, timeout: 60000 });
const clean = run({});
ok(clean.status === 0 && /Nada remoto foi consultado ou alterado/.test(clean.stdout), 'sem variáveis definidas: exit 0 (o que falta é "pendente", não erro) e a saída diz que nada remoto foi tocado');
ok(/\[pendente\] TATAME_EVIDENCE_DIR não definida/.test(clean.stdout) && /\[pendente\] TATAME_BACKUP_KEY_FILE não definida/.test(clean.stdout), 'lista as variáveis que faltam e como resolver');
ok(/financeiro_d1_smoke\.sql executa sobre a cadeia 000\.\.020 aplicada em SQLite local com ok = 1/.test(clean.stdout), 'a fumaça do financeiro roda sobre a cadeia 000 a 020 e termina com ok = 1');
ok(/\[ok\]\s+21 migrações \(000 a 020\)/.test(clean.stdout) && /schema esperado depois da cadeia completa: [0-9a-f]{16}…/.test(clean.stdout), 'relata 21 migrações e o schema esperado');
const SEG = 'segredo-que-nao-pode-aparecer-9f3a';
const leak = run({ TATAME_CHECK_PASSWORD: SEG, TATAME_CHECK_EMAIL: 'verif-' + SEG + '@x.test' });
ok(leak.status === 0 && !leak.stdout.includes(SEG) && !leak.stderr.includes(SEG) && /TATAME_CHECK_PASSWORD definida/.test(leak.stdout), 'variável com segredo: informa que está definida e NUNCA imprime o valor');
const bad = run({ COMM_EMAIL_API_KEY: SEG });
ok(bad.status === 1 && /\[ERRO\]\s+COMM_EMAIL_API_KEY está definida/.test(bad.stdout) && !bad.stdout.includes(SEG), 'chave de provedor externo definida na sessão: ERRO (sem envio real na homologação), sem imprimir o valor');
const inRepo = run({ TATAME_EVIDENCE_DIR: P('../tests') });
ok(inRepo.status === 1 && /TATAME_EVIDENCE_DIR dentro do repositório/.test(inRepo.stdout), 'diretório de evidências dentro do repositório: ERRO');
const prodKey = run({ TATAME_BACKUP_KEY_FILE: 'C:\\TatameKeys\\tatame-prod.key' });
ok(/\[pendente\] TATAME_BACKUP_KEY_FILE parece ser a chave de PRODUÇÃO/.test(prodKey.stdout), 'chave com "prod" no nome: avisa que o ensaio exige chave própria');
const srcs = ['../tools/homologacao-preflight.mjs', '../tools/db/migration-review.mjs'].map(f => readFileSync(P(f), 'utf8')).join('\n');
ok(!/node:https?|node:net|node:dns|\bfetch\s*\(|XMLHttpRequest|WebSocket/.test(srcs), 'as duas ferramentas não importam nem chamam nada de rede');
ok(!/--remote|d1\s+execute|pages\s+deploy|d1\s+create/.test(srcs.replace(/\/\/[^\n]*/g, '')), 'nenhuma operação remota do wrangler no código das ferramentas');

console.log(fails ? `\n${fails} falha(s)` : '\nPREPARAÇÃO DA HOMOLOGAÇÃO EM D1 OK');
process.exitCode = fails ? 1 : 0;
