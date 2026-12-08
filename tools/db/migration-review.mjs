// Revisão ESTÁTICA das migrações (somente leitura, offline): classifica cada instrução e confere as regras que tornam uma migração
// segura para rodar sobre um banco com dados, em D1:
//   - aditiva: só CREATE (tabela, índice, gatilho), ALTER TABLE ... ADD COLUMN e INSERT de sementes em tabela criada na MESMA migração;
//   - sem DROP, DELETE, UPDATE nem recriação de tabela sobre objetos que já existiam;
//   - cada migração tem a sua reversão (db/rollbacks/NNN_nome.down.sql) e a reversão só remove o que a migração criou.
// Não executa SQL e não acessa rede. Usado por tests/staging_preflight.mjs e por tools/homologacao-preflight.mjs.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const MIGRATIONS = ROOT + 'db/migrations/', ROLLBACKS = ROOT + 'db/rollbacks/';

// Tira comentários e corpos de gatilho (BEGIN ... END;), que têm UPDATE/DELETE legítimos dentro do próprio gatilho.
function strip(sql) {
  let s = sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const triggers = [];
  s = s.replace(/CREATE\s+TRIGGER\s+(?:IF\s+NOT\s+EXISTS\s+)?("?[\w]+"?)[\s\S]*?\bON\s+("?[\w]+"?)[\s\S]*?\bEND\s*;/gi, (m, name, table) => { triggers.push({ name: name.replace(/"/g, ''), table: table.replace(/"/g, '') }); return ''; });
  return { text: s, triggers };
}
const stmts = text => text.split(';').map(x => x.trim()).filter(Boolean);
// A 019 amplia um CHECK que o SQLite não permite alterar diretamente.
const reviewedRebuild = {
  file: '019_free_plan.sql',
  schema: '8329b7c611e5705e70e18b13907192ce1ba9a445c8023d73dd07437513a510c9',
  rollback: 'fdf34546bffa5a7e44b727978622fd57912ff838a863f24234c6a450e8f16093'
};
const sqlHash = sql => createHash('sha256').update(sql.replaceAll('\r\n', '\n')).digest('hex');
const id = x => x.replace(/"/g, '').toLowerCase();

export const migrationFiles = () => readdirSync(MIGRATIONS).filter(f => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort();

// Revisa a cadeia inteira em ordem. `known` acumula as tabelas que já existiam antes de cada migração.
export function reviewChain() {
  const known = new Set(), out = [];
  for (const file of migrationFiles()) {
    const num = file.slice(0, 3), sql = readFileSync(MIGRATIONS + file, 'utf8');
    const { text, triggers } = strip(sql);
    const creates = { tables: [], indexes: [], triggers: triggers.map(t => t.name) };
    const alters = [], inserts = [], dangerous = [], oldTriggers = [];
    for (const s of stmts(text)) {
      let m;
      if ((m = s.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?("?\w+"?)/i))) creates.tables.push(id(m[1]));
      else if ((m = s.match(/^CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?("?\w+"?)/i))) creates.indexes.push(id(m[1]));
      else if ((m = s.match(/^ALTER\s+TABLE\s+("?\w+"?)\s+ADD\s+COLUMN\s+("?\w+"?)/i))) alters.push({ table: id(m[1]), column: id(m[2]) });
      else if ((m = s.match(/^INSERT\s+(?:OR\s+\w+\s+)?INTO\s+("?\w+"?)/i))) inserts.push(id(m[1]));
      else if (/^(DROP|DELETE|UPDATE|TRUNCATE|REPLACE|PRAGMA|ALTER\s+TABLE\s+\S+\s+(RENAME|DROP))/i.test(s)) dangerous.push(s.slice(0, 80).replace(/\s+/g, ' '));
    }
    for (const t of triggers) if (known.has(id(t.table))) oldTriggers.push(t.name + ' em ' + t.table);
    const sameMig = new Set(creates.tables);
    const seedsOutside = inserts.filter(t => !sameMig.has(t));
    // Reversão: só pode derrubar o que a migração criou (tabelas, e colunas que ela adicionou).
    const rbFile = ROLLBACKS + file.replace(/\.sql$/, '.down.sql');
    const rbSql = existsSync(rbFile) ? readFileSync(rbFile, 'utf8') : null;
    const rb = rbSql ? strip(rbSql).text : null;
    const rebuild = file === reviewedRebuild.file && sqlHash(sql) === reviewedRebuild.schema
      && rbSql !== null && sqlHash(rbSql) === reviewedRebuild.rollback;
    const rbDrops = rb ? [...rb.matchAll(/DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?("?\w+"?)/gi)].map(m => id(m[1])) : [];
    const rbCols = rb ? [...rb.matchAll(/ALTER\s+TABLE\s+("?\w+"?)\s+DROP\s+COLUMN\s+("?\w+"?)/gi)].map(m => ({ table: id(m[1]), column: id(m[2]) })) : [];
    const rbStray = rbDrops.filter(t => !sameMig.has(t));
    const rbColStray = rbCols.filter(c => !alters.some(a => a.table === c.table && a.column === c.column));
    out.push({ file, num, tables: creates.tables, indexes: creates.indexes, triggers: creates.triggers, oldTriggers, alters, inserts, seedsOutside,
      dangerous, rebuild, hasRollback: !!rb, rbDrops, rbCols, rbStray, rbColStray, bytes: sql.length });
    for (const t of creates.tables) known.add(t);
  }
  return out;
}

// Exceções CONHECIDAS de migrações que já estão aplicadas em produção (000 a 003). Qualquer outra exceção é uma violação.
export const KNOWN_APPLIED = {
  '000_base.sql': ['sem reversão em db/rollbacks/'],   // é a linha de base: não existe versão anterior para voltar
  '002_marcador_de_chamada.sql': ['instrução não aditiva: UPDATE lessons SET roll_called = 1']   // preenchimento único e documentado (aulas que já têm presença)
};

// Violações da regra de segurança (lista vazia = a cadeia é segura para rodar sobre um banco com dados). Migrações antes de `from`
// (já aplicadas em produção) só aceitam as exceções conhecidas acima; de `from` em diante, nenhuma exceção.
export function violations(review = reviewChain(), { from = 4 } = {}) {
  const v = [];
  review.forEach((r, i) => {
    const n = Number(r.num), found = [];
    if (n !== i) found.push('numeração fora de sequência (esperado ' + String(i).padStart(3, '0') + ')');
    if (!r.hasRollback) found.push('sem reversão em db/rollbacks/');
    if (!r.rebuild && r.dangerous.length) found.push('instrução não aditiva: ' + r.dangerous.join(' | '));
    if (!r.rebuild && r.seedsOutside.length) found.push('INSERT em tabela que não é criada nesta migração: ' + r.seedsOutside.join(', '));
    if (!r.rebuild && r.rbStray.length) found.push('a reversão derruba tabela que a migração não criou: ' + r.rbStray.join(', '));
    if (r.rbColStray.length) found.push('a reversão derruba coluna que a migração não adicionou: ' + r.rbColStray.map(c => c.table + '.' + c.column).join(', '));
    const known = KNOWN_APPLIED[r.file] || [];
    for (const f of found) {
      if (n < from && known.some(k => f.startsWith(k))) continue;   // exceção conhecida, já aplicada em produção
      v.push(r.file + ': ' + f);
    }
  });
  return v;
}
