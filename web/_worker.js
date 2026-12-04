// =====================================================================
// TATAME — API da academia (Cloudflare Pages, modo avançado) + banco D1 (binding "DB")
// Toda regra de negócio fica aqui: autenticação, permissões, validação, prontidão para
// graduação, nível de experiência, nível de aprendizado, frequência e indicadores.
// =====================================================================

const BELTS = ['branca', 'cinza', 'amarela', 'laranja', 'verde', 'azul', 'roxa', 'marrom', 'preta'];
const KIDS = ['branca', 'cinza', 'amarela', 'laranja', 'verde'];
const ADULT = ['branca', 'azul', 'roxa', 'marrom', 'preta'];
const CATEGORIES = ['Fundamentos', 'Quedas', 'Guarda', 'Raspagens', 'Passagens', 'Controle', 'Costas', 'Finalizações', 'Defesas e saídas'];
const KID_MIN_AGE = { cinza: 4, amarela: 7, laranja: 10, verde: 13 }; // IBJJF
// Sessão: vale 30 dias e renova sozinha quando faltam menos de 15, até o teto de 90 dias desde o login.
const SESSION_DAYS = 30, SESSION_RENEW_DAYS = 15, SESSION_MAX_DAYS = 90;
const COOKIE = 'tatame_sid';

// Nível de experiência: aulas registradas + experiência anterior (≈ 8 aulas por mês).
const EXPERIENCE = [[0, 'Novato'], [30, 'Iniciante'], [100, 'Intermediário'], [250, 'Avançado'], [500, 'Experiente']];
// Nível de aprendizado: média dos níveis (0–5) no currículo até a faixa atual.
const LEARNING = [[0, 'Inicial'], [20, 'Básico'], [40, 'Intermediário'], [60, 'Avançado'], [80, 'Domínio']];
const SKILL_LABELS = ['Não visto', 'Visto em aula', 'Executa com ajuda', 'Executa sozinho', 'Aplica no rola', 'Domina e ensina'];

// Limites operacionais (V4). Escolhidos acima do uso real, abaixo do que sobrecarrega o D1:
//   BODY_MAX     corpo JSON: o maior pedido legítimo medido (100 avaliações com observação longa multibyte) tem ~63 KB;
//                uma chamada com 300 alunos tem ~12 KB. 256 KB deixa folga de 4x.
//   LESSON_*     uma chamada com mais de 300 presentes ou 40 técnicas não existe na prática de uma academia.
//   SKILLS_MAX   a tela manda 1 avaliação por vez; o lote é só da API (o catálogo inicial tem 70 técnicas).
//   RULES_MAX    uma regra por faixa (9 faixas), sem repetir faixa.
// As listas vão ao banco como UM parâmetro JSON (json_each): o número de comandos e de parâmetros não cresce com a lista
// (o D1 limita parâmetros por consulta; IN (?, ?, …) com 300 itens passaria desse limite).
const AGENDA_MAX_DAYS = 42, AGENDA_AHEAD_DAYS = 366;   // Agenda V1: período máximo de uma consulta e até onde se pode programar uma aula
const BODY_MAX = 256 * 1024, LESSON_STUDENTS_MAX = 300, LESSON_TECHS_MAX = 40, SKILLS_MAX = 100, RULES_MAX = 9;

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'referrer-policy': 'strict-origin-when-cross-origin',
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
};
class HttpError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers }
});
const bad = m => { throw new HttpError(400, m); };

// ---------- utilidades de data (no fuso da academia) ----------
const TZ = 'America/Sao_Paulo';
const localDateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ });
const todayStr = () => localDateFmt.format(new Date());
const isoToLocalDate = s => {
  if (!s) return '';
  const str = String(s);
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const ms = Date.parse(str);
  return Number.isFinite(ms) ? localDateFmt.format(new Date(ms)) : str.slice(0, 10);
};
// Dia que existe no calendário: o Date.parse aceita 2024-02-31 (vira 02/03), por isso a ida e volta.
const isDate = s => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const t = Date.parse(s + 'T00:00:00Z'); return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === s; };
const isTime = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const dnum = s => Date.parse(s + 'T00:00:00Z') / 864e5;
const daysBetween = (a, b) => Math.round(dnum(b) - dnum(a));
// Meses-calendário: meses completos desde `a` (aniversário mensal; 31/01 + 1 mês = 28/02) + fração do mês parcial em dias.
// Ex.: 31/01 → 30/04 = 3,0 meses exatos (a aproximação por 30,44 dias dava 2,97 e reprovava o critério de 3 meses).
const addMonthsClamp = (s, n) => {
  const [y, m, d] = s.split('-').map(Number), t = y * 12 + (m - 1) + n, ny = Math.floor(t / 12), nm = t - ny * 12 + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
};
const monthsBetween = (a, b) => {
  if (dnum(b) < dnum(a)) return -monthsBetween(b, a);
  const [y1, m1] = a.split('-').map(Number), [y2, m2] = b.split('-').map(Number);
  let n = (y2 - y1) * 12 + (m2 - m1);
  while (dnum(addMonthsClamp(a, n)) > dnum(b)) n--;
  while (dnum(addMonthsClamp(a, n + 1)) <= dnum(b)) n++;
  const from = dnum(addMonthsClamp(a, n));
  return n + (dnum(b) - from) / (dnum(addMonthsClamp(a, n + 1)) - from);
};
const ageOn = (birth, on) => {
  if (!birth) return null;
  const [y, m, d] = birth.split('-').map(Number), [Y, M, D] = on.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
};
const addDays = (s, n) => new Date((dnum(s) + n) * 864e5).toISOString().slice(0, 10);
const weekStart = s => { const wd = (new Date(s + 'T00:00:00Z').getUTCDay() + 6) % 7; return addDays(s, -wd); };
const minutes = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);

// ---------- validação ----------
const str = (v, { min = 0, max = 200, field = 'campo', required = false } = {}) => {
  if (v === undefined || v === null || (typeof v === 'string' && v.trim() === '')) { if (required) bad(`${field} é obrigatório.`); return null; }
  if (typeof v !== 'string') bad(`${field} deve ser texto.`);
  const s = v.trim();
  if (s.length < min || s.length > max) bad(`${field} deve ter entre ${min} e ${max} caracteres.`);
  return s;
};
const int = (v, min, max, field, required = false) => {
  if (v === undefined || v === null || v === '') { if (required) bad(`${field} é obrigatório.`); return null; }
  if (typeof v !== 'number' && !(typeof v === 'string' && /^\s*-?\d+(\.0+)?\s*$/.test(v))) bad(`${field} deve ser um número inteiro entre ${min} e ${max}.`);
  const n = Number(v);
  if (!Number.isFinite(n) || Math.round(n) !== n || n < min || n > max) bad(`${field} deve ser um número inteiro entre ${min} e ${max}.`);
  return n;
};
const real = (v, min, max, field) => {
  if (v === undefined || v === null || v === '') return null;
  if (typeof v !== 'number' && !(typeof v === 'string' && /^\s*-?\d+([.,]\d+)?\s*$/.test(v))) bad(`${field} deve estar entre ${min} e ${max}.`);
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n) || n < min || n > max) bad(`${field} deve estar entre ${min} e ${max}.`);
  return n;
};
const date = (v, field, required = false, { future = false } = {}) => {
  if (!v) { if (required) bad(`${field} é obrigatória.`); return null; }
  if (!isDate(v)) bad(`${field} inválida.`);
  if (!future && v > todayStr()) bad(`${field} não pode estar no futuro.`);
  return v;
};
// Identificadores das tabelas com chave texto: sempre crypto.randomUUID() (formato UUID). Técnicas usam inteiro (int()).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const idOf = (v, field, required = false) => {
  if (v === undefined || v === null || v === '') { if (required) bad(`${field} é obrigatório.`); return null; }
  if (typeof v !== 'string' || !UUID_RE.test(v)) bad(`${field} inválido.`);
  return v;
};
// Sim/não: booleano (a tela) ou 0/1. Qualquer outra coisa é erro (antes, "false" em texto virava 1).
const flag = (v, field, def) => { if (v === undefined || v === null) return def; if (v === true || v === 1) return 1; if (v === false || v === 0) return 0; bad(`${field} inválido.`); };
// Lista opcional: ausente/nula = vazia; objeto ou texto no lugar de lista = erro.
const list = (v, field) => { if (v === undefined || v === null) return []; if (!Array.isArray(v)) bad(`${field} deve ser uma lista.`); return v; };
const oneOf = (v, list, field, def) => { if (v === undefined || v === null || v === '') return def; if (!list.includes(v)) bad(`${field} inválido.`); return v; };

// ---------- criptografia ----------
const enc = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function hashPassword(password, saltB64) {
  const salt = saltB64 ? Uint8Array.from(atob(saltB64), c => c.charCodeAt(0)) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256);
  return { hash: b64(bits), salt: b64(salt) };
}
const sha256 = async s => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const safeEqual = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
const uuid = () => crypto.randomUUID();
// Política para senhas NOVAS (criadas ou trocadas). O login não aplica a política: senhas antigas de 8–9 caracteres continuam
// valendo até o dono trocar. Sem exigência artificial de maiúscula/número/símbolo (NIST SP 800-63B): tamanho + recusa do óbvio.
const PASSWORD_MIN = 10, PASSWORD_MAX = 128;
// Senhas comuns (≥ 10 caracteres, as menores já caem pelo tamanho), comparadas em minúsculas. Lista curta e embutida: barra o
// que um ataque de dicionário tenta primeiro, inclusive variações óbvias em português e do contexto (academia, jiu-jitsu).
const COMMON_PASSWORDS = new Set(['1234567890', '12345678910', '0123456789', '0987654321', '9876543210', '1111111111', '1234512345', '1122334455', '1212121212', '1qaz2wsx3edc',
  '1q2w3e4r5t', '1q2w3e4r5t6y', 'q1w2e3r4t5', 'qwertyuiop', 'qwerty1234', 'qwerty12345', 'asdfghjkl1', 'asdfghjklç', 'zxcvbnm123', 'abcdefghij', 'abc1234567', 'a123456789', '123456789a', 'abcd123456',
  'password12', 'password123', 'password1234', 'passw0rd123', 'iloveyou12', 'iloveyou123', 'welcome123', 'letmein123', 'admin12345', 'admin123456', 'administrator', 'administrador', 'changeme123',
  'senha12345', 'senha123456', 'senhasenha', 'minhasenha', 'minhasenha1', 'minhasenha123', 'senhaforte', 'senhaforte1', 'senha@1234', 'mudar12345', 'mudarsenha', 'trocarsenha', 'novasenha1',
  'brasil1234', 'brasil12345', 'flamengo123', 'corinthians', 'corinthians1', 'palmeiras1', 'palmeiras123', 'saopaulo123', 'vasco12345', 'gremio1234', 'cruzeiro123', 'santos1234',
  'jiujitsu123', 'jiu-jitsu123', 'jiujitsu2024', 'jiujitsu2025', 'jiujitsu2026', 'bjj1234567', 'tatame1234', 'tatame12345', 'tatame2024', 'tatame2025', 'tatame2026', 'academia123', 'academia1234',
  'faixapreta', 'faixapreta1', 'faixapreta123', 'oss1234567', 'gracie1234', 'professor1', 'professor123', 'mestre1234']);
function checkPassword(p, { email = null, name = null } = {}) {
  if (typeof p !== 'string' || p.length < PASSWORD_MIN || p.length > PASSWORD_MAX) bad(`A senha deve ter entre ${PASSWORD_MIN} e ${PASSWORD_MAX} caracteres.`);
  const low = p.trim().toLowerCase();
  if (/^(.)\1*$/su.test(p)) bad('A senha não pode ser um único caractere repetido.');
  if (COMMON_PASSWORDS.has(low)) bad('Essa senha é muito comum. Escolha outra (uma frase curta funciona bem).');
  if (email && low === String(email).trim().toLowerCase()) bad('A senha não pode ser igual ao e-mail.');
  if (name && low === String(name).trim().toLowerCase()) bad('A senha não pode ser igual ao nome.');
  return p;
}
const checkEmail = e => { const s = str(e, { max: 120, field: 'E-mail', required: true }).toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) bad('E-mail inválido.'); return s; };

// ---------- banco & isolamento multi-academia (SaaS, migração 017) ----------
const all = (db, sql, ...p) => db.prepare(sql).bind(...p).all().then(r => r.results || []);
const first = (db, sql, ...p) => db.prepare(sql).bind(...p).first();
const run = (db, sql, ...p) => db.prepare(sql).bind(...p).run();

const DEFAULT_ACADEMY_ID = '00000000-0000-4000-8000-000000000001';
const TRIAL_DAYS = 7;
const FREE_PLAN_CODE = 'free';
const FREE_STUDENT_LIMIT = 40;
const PAID_PLAN_CODES = ['essencial', 'pro', 'master'];
const SAAS_PLAN_CODES = [FREE_PLAN_CODE, ...PAID_PLAN_CODES];

const subscriptionSandboxEnabled = env => !billingGatewayStatus(env).configured && env?.TATAME_BILLING_SANDBOX === '1';
const paidFeature = () => new HttpError(403, 'Este recurso está disponível nos planos pagos.', 'PLAN_UPGRADE_REQUIRED');
const freeStaffPath = path => /^\/api\/(?:me(?:\/password)?|logout-all|state|admin\/onboarding(?:\/dismiss)?|admin\/subscription(?:\/(?:checkout|sandbox-activate|abacatepay-dev))?)$/.test(path)
  || /^\/api\/lessons(?:\/[0-9a-f-]{36})?$/.test(path)
  || /^\/api\/students(?:\/[0-9a-f-]{36}(?:\/(?:reactivate|delete-preview))?)?$/.test(path)
  || path.startsWith('/api/superadmin/');
const SAAS_BILLING_CYCLES = ['monthly', 'yearly'];
const ABACATEPAY_CARD_STATUSES = ['APPROVED', 'PAID', 'PENDING', 'PROCESSING', 'AUTHORIZED', 'FAILED', 'DECLINED', 'CANCELED', 'CANCELLED', 'EXPIRED', 'REFUNDED', 'DISPUTED'];
function abacatePayDevEnabled(env, url) {
  return ['localhost', '127.0.0.1'].includes(url.hostname)
    && env?.ABACATEPAY_ENV === 'DEV'
    && /^abc_dev_[A-Za-z0-9]+$/.test(env.ABACATEPAY_API_KEY || '');
}

const SAAS_PLANS = [
  {
    code: FREE_PLAN_CODE,
    name: 'Plano Gratuito',
    tagline: 'Cadastro de alunos e chamada no tatame.',
    max_students: FREE_STUDENT_LIMIT,
    price_monthly_cents: 0,
    price_yearly_cents: 0,
    price_yearly_monthly_cents: 0,
    features: ['Até 40 alunos ativos', 'Chamada avulsa e histórico de presenças']
  },
  {
    code: 'essencial',
    name: 'Essencial',
    tagline: 'Para academias começando a digitalizar o tatame.',
    highlight: false,
    max_students: 80,
    price_monthly_cents: 9900,
    price_yearly_cents: 94800,
    price_yearly_monthly_cents: 7900,
    features: [
      'Até 80 alunos ativos',
      'Agenda semanal, chamada e check-in',
      'Graduação, técnicas e histórico do aluno',
      'Portal do Aluno e da Família (somente leitura no financeiro)'
    ]
  },
  {
    code: 'pro',
    name: 'Pro',
    tagline: 'Gestão completa para academias em crescimento.',
    highlight: true,
    badge: 'Mais escolhido',
    max_students: 250,
    price_monthly_cents: 17900,
    price_yearly_cents: 171600,
    price_yearly_monthly_cents: 14300,
    features: [
      'Até 250 alunos ativos',
      'Tudo do plano Essencial',
      'Financeiro completo, inadimplência e caixa',
      'CRM comercial, retenção, eventos e automações',
      'Diário pedagógico e gestão de convites (72h)'
    ]
  },
  {
    code: 'master',
    name: 'Master',
    tagline: 'Operação avançada com escala e inteligência.',
    highlight: false,
    max_students: null,
    price_monthly_cents: 29900,
    price_yearly_cents: 286800,
    price_yearly_monthly_cents: 23900,
    features: [
      'Alunos ativos ilimitados',
      'Tudo do plano Pro',
      'Dashboard gerencial e Inteligência avançada',
      'Controle completo de estoque e materiais',
      'Exportações ilimitadas e suporte prioritário'
    ]
  }
];

const TENANT_ROOT_TABLES = new Set([
  'staff', 'audit_log', 'students', 'classes', 'lessons', 'agenda_exceptions',
  'portal_accounts', 'checkin_requests', 'crm_leads', 'crm_interactions', 'crm_tasks',
  'stock_categories', 'stock_products', 'stock_movements', 'grad_systems',
  'grad_enrollments', 'grad_records', 'grad_evaluations', 'notices', 'events',
  'comm_campaigns', 'comm_deliveries', 'comm_automation_runs', 'fin_plans',
  'fin_subscriptions', 'fin_charges', 'fin_payments', 'fin_expense_recurrences',
  'fin_expenses', 'fin_history', 'access_invites'
]);

const TENANT_CHILD_PREDICATES = {
  attendance: aid => `lesson_id IN (SELECT id FROM lessons WHERE academy_id = '${aid}')`,
  lesson_techniques: aid => `lesson_id IN (SELECT id FROM lessons WHERE academy_id = '${aid}')`,
  skills: aid => `student_id IN (SELECT id FROM students WHERE academy_id = '${aid}')`,
  skill_history: aid => `student_id IN (SELECT id FROM students WHERE academy_id = '${aid}')`,
  promotions: aid => `student_id IN (SELECT id FROM students WHERE academy_id = '${aid}')`,
  portal_links: aid => `student_id IN (SELECT id FROM students WHERE academy_id = '${aid}')`,
  terms_acceptances: aid => `student_id IN (SELECT id FROM students WHERE academy_id = '${aid}')`,
  portal_invites: aid => `account_id IN (SELECT id FROM portal_accounts WHERE academy_id = '${aid}')`,
  student_instructors: aid => `student_id IN (SELECT id FROM students WHERE academy_id = '${aid}')`,
  lesson_journal: aid => `lesson_id IN (SELECT id FROM lessons WHERE academy_id = '${aid}')`,
  lesson_journal_techniques: aid => `lesson_id IN (SELECT id FROM lessons WHERE academy_id = '${aid}')`,
  class_enrollments: aid => `class_id IN (SELECT id FROM classes WHERE academy_id = '${aid}')`,
  stock_variants: aid => `product_id IN (SELECT id FROM stock_products WHERE academy_id = '${aid}')`,
  grad_levels: aid => `system_id IN (SELECT id FROM grad_systems WHERE academy_id = '${aid}')`,
  grad_criteria: aid => `system_id IN (SELECT id FROM grad_systems WHERE academy_id = '${aid}')`,
  grad_evaluation_scores: aid => `evaluation_id IN (SELECT id FROM grad_evaluations WHERE academy_id = '${aid}')`,
  event_categories: aid => `event_id IN (SELECT id FROM events WHERE academy_id = '${aid}')`,
  event_registrations: aid => `event_id IN (SELECT id FROM events WHERE academy_id = '${aid}')`,
  event_results: aid => `event_id IN (SELECT id FROM events WHERE academy_id = '${aid}')`
};
const TENANT_CHILD_PARENT = {
  attendance: 'lessons', lesson_techniques: 'lessons', skills: 'students', skill_history: 'students',
  promotions: 'students', portal_links: 'students', portal_invites: 'portal_accounts',
  student_instructors: 'students', lesson_journal: 'lessons', lesson_journal_techniques: 'lessons',
  class_enrollments: 'classes', stock_variants: 'stock_products', grad_levels: 'grad_systems',
  grad_criteria: 'grad_systems', grad_evaluation_scores: 'grad_evaluations',
  event_categories: 'events', event_registrations: 'events', event_results: 'events'
};

const SQL_NO_ALIAS_KW = new Set([
  'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'CROSS', 'NATURAL', 'FULL',
  'ON', 'USING', 'GROUP', 'ORDER', 'LIMIT', 'OFFSET', 'HAVING', 'UNION',
  'INTERSECT', 'EXCEPT', 'SET', 'VALUES', 'SELECT', 'AND', 'OR', 'END',
  'ELSE', 'THEN', 'WHEN', 'CASE', 'RETURNING', 'WINDOW'
]);

function tokenizeSql(sql) {
  const toks = [];
  let i = 0, n = sql.length;
  while (i < n) {
    const ch = sql[i];
    if (/\s/.test(ch)) {
      let j = i + 1; while (j < n && /\s/.test(sql[j])) j++;
      toks.push({ t: 'ws', v: sql.slice(i, j) }); i = j;
    } else if (ch === "'") {
      let j = i + 1;
      while (j < n) { if (sql[j] === "'" && sql[j + 1] === "'") { j += 2; continue; } if (sql[j] === "'") { j++; break; } j++; }
      toks.push({ t: 'str', v: sql.slice(i, j) }); i = j;
    } else if (ch === '"') {
      let j = i + 1;
      while (j < n) { if (sql[j] === '"' && sql[j + 1] === '"') { j += 2; continue; } if (sql[j] === '"') { j++; break; } j++; }
      toks.push({ t: 'id', v: sql.slice(i, j) }); i = j;
    } else if (ch === '-' && sql[i + 1] === '-') {
      let j = i + 2; while (j < n && sql[j] !== '\n') j++;
      toks.push({ t: 'cmt', v: sql.slice(i, j) }); i = j;
    } else if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      const j = end < 0 ? n : end + 2;
      toks.push({ t: 'cmt', v: sql.slice(i, j) }); i = j;
    } else if (/[A-Za-z_]/.test(ch)) {
      let j = i + 1; while (j < n && /[A-Za-z0-9_]/.test(sql[j])) j++;
      toks.push({ t: 'word', v: sql.slice(i, j) }); i = j;
    } else {
      toks.push({ t: 'sym', v: ch }); i++;
    }
  }
  return toks;
}

function nextSig(toks, idx) {
  for (let i = idx + 1; i < toks.length; i++) if (toks[i].t !== 'ws' && toks[i].t !== 'cmt') return i;
  return -1;
}
function prevSig(toks, idx) {
  for (let i = idx - 1; i >= 0; i--) if (toks[i].t !== 'ws' && toks[i].t !== 'cmt') return i;
  return -1;
}
function hasGlobalHint(toks, fromIdx, toIdx) {
  for (let i = fromIdx + 1; i < toIdx; i++) if (toks[i].t === 'cmt' && /\/\*\s*global\s*\*\//i.test(toks[i].v)) return true;
  return false;
}
function scopePredicateFor(tbl, aid, scopedTables) {
  if (TENANT_ROOT_TABLES.has(tbl) && (!scopedTables || scopedTables.has(tbl))) return `academy_id = '${aid}'`;
  if (TENANT_CHILD_PREDICATES[tbl]) {
    const parent = TENANT_CHILD_PARENT[tbl];
    if (!scopedTables || !parent || scopedTables.has(parent)) return TENANT_CHILD_PREDICATES[tbl](aid);
  }
  return null;
}

// Reescrita determinística por tokens SQL para isolamento estrito por academy_id em toda leitura e escrita.
function scopeSqlForAcademy(sql, academyId, scopedTables = null) {
  if (!UUID_RE.test(academyId)) throw new Error('academy_id inválido no escopo do banco.');
  const toks = tokenizeSql(sql);
  const nonDefault = academyId !== DEFAULT_ACADEMY_ID;

  // 1) Identifica o tipo do comando de topo (INSERT / UPDATE / DELETE / SELECT)
  const firstIdx = nextSig(toks, -1);
  if (firstIdx < 0) return sql;
  const firstKw = toks[firstIdx].t === 'word' ? toks[firstIdx].v.toUpperCase() : '';

  const skipFromIdx = new Set();
  const out = toks.map(tk => tk.v);

  // Auxiliar para injetar/envolver WHERE no nível 0 de UPDATE ou DELETE
  const scopeTopWhere = (startIdx, pred) => {
    let depth = 0, whereIdx = -1, endIdx = toks.length;
    for (let i = startIdx; i < toks.length; i++) {
      const tk = toks[i];
      if (tk.t === 'sym' && tk.v === '(') depth++;
      else if (tk.t === 'sym' && tk.v === ')') depth--;
      else if (depth === 0 && tk.t === 'word') {
        const up = tk.v.toUpperCase();
        if (up === 'WHERE' && whereIdx < 0) whereIdx = i;
        else if (up === 'ORDER' || up === 'LIMIT' || up === 'RETURNING') { endIdx = i; break; }
      } else if (depth === 0 && tk.t === 'sym' && tk.v === ';') { endIdx = i; break; }
    }
    if (whereIdx >= 0) {
      out[whereIdx] = `WHERE (${pred}) AND (`;
      // Fecha parêntese antes do fim (ORDER/LIMIT/; ou final)
      let lastContent = endIdx - 1;
      while (lastContent > whereIdx && (toks[lastContent].t === 'ws' || toks[lastContent].t === 'cmt')) lastContent--;
      out[lastContent] = out[lastContent] + ')';
    } else {
      let lastContent = endIdx - 1;
      while (lastContent >= startIdx && (toks[lastContent].t === 'ws' || toks[lastContent].t === 'cmt')) lastContent--;
      out[lastContent] = out[lastContent] + ` WHERE (${pred})`;
    }
  };

  if (firstKw === 'INSERT') {
    let i = firstIdx;
    while (i >= 0 && !(toks[i].t === 'word' && toks[i].v.toUpperCase() === 'INTO')) i = nextSig(toks, i);
    const tblIdx = i >= 0 ? nextSig(toks, i) : -1;
    if (tblIdx >= 0 && toks[tblIdx].t === 'word' && !hasGlobalHint(toks, i, tblIdx)) {
      const tbl = toks[tblIdx].v.toLowerCase();
      const isSettingsSwap = nonDefault && tbl === 'settings';
      if ((TENANT_ROOT_TABLES.has(tbl) && (!scopedTables || scopedTables.has(tbl))) || isSettingsSwap) {
        if (isSettingsSwap) out[tblIdx] = 'academy_settings';
        const openCol = nextSig(toks, tblIdx);
        if (openCol >= 0 && toks[openCol].t === 'sym' && toks[openCol].v === '(') {
          let depth = 0, closeCol = -1, hasCol = false;
          for (let j = openCol; j < toks.length; j++) {
            if (toks[j].t === 'sym' && toks[j].v === '(') depth++;
            else if (toks[j].t === 'sym' && toks[j].v === ')') { depth--; if (depth === 0) { closeCol = j; break; } }
            else if (depth === 1 && toks[j].t === 'word' && toks[j].v.toLowerCase() === 'academy_id') hasCol = true;
          }
          if (!hasCol && closeCol > openCol) {
            out[openCol] = '(academy_id, ';
            const afterCol = nextSig(toks, closeCol);
            const kw = afterCol >= 0 && toks[afterCol].t === 'word' ? toks[afterCol].v.toUpperCase() : '';
            if (kw === 'VALUES') {
              let d = 0;
              for (let j = afterCol + 1; j < toks.length; j++) {
                const tk = toks[j];
                if (tk.t === 'sym' && tk.v === '(') { if (d === 0) out[j] = `('${academyId}', `; d++; }
                else if (tk.t === 'sym' && tk.v === ')') d--;
                else if (d === 0 && tk.t === 'word' && tk.v.toUpperCase() === 'ON') break;
                else if (d === 0 && tk.t === 'sym' && tk.v === ';') break;
              }
            } else if (kw === 'SELECT') {
              const afterSel = nextSig(toks, afterCol);
              if (afterSel >= 0 && toks[afterSel].t === 'word' && toks[afterSel].v.toUpperCase() === 'DISTINCT') {
                out[afterSel] = `${out[afterSel]} '${academyId}',`;
              } else {
                out[afterCol] = `${out[afterCol]} '${academyId}',`;
              }
            }
          }
          if (isSettingsSwap) {
            // ON CONFLICT (key) -> ON CONFLICT (academy_id, key)
            for (let j = closeCol + 1; j < toks.length; j++) {
              if (toks[j].t === 'word' && toks[j].v.toUpperCase() === 'CONFLICT') {
                const oc = nextSig(toks, j);
                if (oc >= 0 && toks[oc].t === 'sym' && toks[oc].v === '(') out[oc] = '(academy_id, ';
                break;
              }
            }
          }
        }
      }
    }
  } else if (firstKw === 'UPDATE') {
    let i = nextSig(toks, firstIdx);
    if (i >= 0 && toks[i].t === 'word' && toks[i].v.toUpperCase() === 'OR') { i = nextSig(toks, i); i = nextSig(toks, i); }
    if (i >= 0 && toks[i].t === 'word' && !hasGlobalHint(toks, firstIdx, i)) {
      const tbl = toks[i].v.toLowerCase();
      const pred = scopePredicateFor(tbl, academyId, scopedTables);
      if (pred) scopeTopWhere(i + 1, pred);
    }
  } else if (firstKw === 'DELETE') {
    const fromIdx = nextSig(toks, firstIdx);
    if (fromIdx >= 0 && toks[fromIdx].t === 'word' && toks[fromIdx].v.toUpperCase() === 'FROM') {
      skipFromIdx.add(fromIdx);
      const tblIdx = nextSig(toks, fromIdx);
      if (tblIdx >= 0 && toks[tblIdx].t === 'word' && !hasGlobalHint(toks, fromIdx, tblIdx)) {
        const tbl = toks[tblIdx].v.toLowerCase();
        if (nonDefault && tbl === 'settings') {
          out[tblIdx] = 'academy_settings';
          scopeTopWhere(tblIdx + 1, `academy_id = '${academyId}'`);
        } else {
          const pred = scopePredicateFor(tbl, academyId, scopedTables);
          if (pred) scopeTopWhere(tblIdx + 1, pred);
        }
      }
    }
  }

  // 2) Reescreve TODA referência de tabela em FROM / JOIN (incluindo subqueries, EXISTS, JOINs e INSERT..SELECT)
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].t !== 'word') continue;
    const up = toks[i].v.toUpperCase();
    if (up !== 'FROM' && up !== 'JOIN') continue;
    if (skipFromIdx.has(i)) continue;
    const pIdx = prevSig(toks, i);
    if (up === 'FROM' && pIdx >= 0 && toks[pIdx].t === 'word' && toks[pIdx].v.toUpperCase() === 'DELETE') continue;
    const tblIdx = nextSig(toks, i);
    if (tblIdx < 0 || toks[tblIdx].t !== 'word') continue;
    if (hasGlobalHint(toks, i, tblIdx)) continue;
    const tbl = toks[tblIdx].v.toLowerCase();
    let subq = null;
    if (nonDefault && tbl === 'settings') {
      subq = `(SELECT key, value FROM academy_settings WHERE academy_id = '${academyId}')`;
    } else {
      const pred = scopePredicateFor(tbl, academyId, scopedTables);
      if (pred) subq = `(SELECT * FROM ${tbl} WHERE ${pred})`;
    }
    if (!subq) continue;
    const afterIdx = nextSig(toks, tblIdx);
    const hasAlias = afterIdx >= 0 && toks[afterIdx].t === 'word' && !SQL_NO_ALIAS_KW.has(toks[afterIdx].v.toUpperCase());
    out[tblIdx] = hasAlias ? subq : `${subq} AS ${tbl}`;
  }

  return out.join('');
}

async function getScopedTables(db) {
  const raw = db._raw || db;
  const rows = await all(raw, "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND (name = 'academies' OR sql LIKE '%academy_id%')");
  if (!rows.some(r => r.name === 'academies')) return null;
  return new Set(rows.filter(r => r.name !== 'academies' && /\bacademy_id\b/i.test(r.sql || '')).map(r => r.name.toLowerCase()));
}

function tenantDb(rawDb, academyId, scopedTables = null) {
  const base = rawDb._raw || rawDb;
  const wrapStmt = stmt => ({
    _rawStmt: stmt,
    bind(...args) { return wrapStmt(stmt.bind(...args)); },
    all() { return stmt.all(); },
    first(...args) { return stmt.first(...args); },
    run() { return stmt.run(); }
  });
  return {
    _raw: base,
    _academyId: academyId,
    _scopedTables: scopedTables,
    prepare(sql) { return wrapStmt(base.prepare(scopeSqlForAcademy(sql, academyId, scopedTables))); },
    batch(stmts) { return base.batch(stmts.map(s => (s && s._rawStmt) ? s._rawStmt : s)); }
  };
}

// Prefixos de URL do próprio app: nenhuma academia pode ter um deles como slug (a página pública é /<slug>/experimental).
const RESERVED_SLUGS = new Set(['api', 'aluno', 'fonts', 'icons', 'site', 'apresentacao', 'privacidade', 'termos', 'suporte', 'superadmin', 'experimental', 'offline', 'assets', 'admin']);
function slugifyAcademy(name) {
  const s = String(name || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return s.length >= 2 ? s : 'academia';
}

function billingGatewayStatus(env) {
  const provider = String((env && env.BILLING_PROVIDER) || '').trim().toLowerCase();
  const hasKey = !!(env && ((env.BILLING_API_KEY && String(env.BILLING_API_KEY).trim()) || (env.BILLING_SECRET_KEY && String(env.BILLING_SECRET_KEY).trim())));
  const configured = hasKey || (!!provider && provider !== 'none');
  if (!configured) {
    return {
      configured: false,
      mode: 'demo',
      provider: 'none',
      status_label: 'Gateway em modo demonstração / aguardando configuração',
      message: 'Nenhuma credencial de cobrança (BILLING_*) está configurada neste ambiente. A intenção de plano é registrada sem realizar cobrança real.'
    };
  }
  return {
    configured: true,
    mode: 'live',
    provider: provider || 'configured',
    status_label: 'Gateway configurado',
    message: 'Gateway de cobrança pronto para iniciar checkout.'
  };
}

function academyTrialMetrics(acad, nowMs = Date.now()) {
  const status = acad?.subscription_status || 'active';
  const endsAt = acad?.trial_ends_at || null;
  const msLeft = endsAt ? Math.max(0, Date.parse(endsAt) - nowMs) : 0;
  const daysLeft = status === 'trialing' && endsAt ? Math.max(0, Math.ceil(msLeft / 864e5)) : 0;
  const expired = status === 'trialing' && !!endsAt && Date.parse(endsAt) <= nowMs;
  return {
    id: acad?.id || DEFAULT_ACADEMY_ID,
    name: acad?.name || 'Academia',
    slug: acad?.slug || 'academia-padrao',
    primary_modality: acad?.primary_modality || 'Jiu-Jitsu',
    plan_code: acad?.plan_code || 'pro',
    subscription_status: status,
    billing_cycle: acad?.billing_cycle || 'monthly',
    trial_ends_at: endsAt,
    trial_days_left: daysLeft,
    trial_expired: expired,
    is_trialing: status === 'trialing' && !expired,
    pending_intent: acad?.pending_plan_code ? {
      plan_code: acad.pending_plan_code,
      billing_cycle: acad.pending_billing_cycle || 'monthly',
      requested_at: acad.pending_requested_at || null
    } : null,
    created_at: acad?.created_at || null
  };
}

async function getAcademyRow(rawDb, academyId, fallbackName = null) {
  const base = rawDb._raw || rawDb;
  const row = await first(base, 'SELECT * FROM academies WHERE id = ?', academyId);
  if (!row) return null;
  if (academyId === DEFAULT_ACADEMY_ID && fallbackName) return { ...row, name: fallbackName };
  return row;
}

function staffAcademySummary(row, settings, role) {
  if (!row) return null;
  const name = row.id === DEFAULT_ACADEMY_ID ? settings.academy_name || row.name : row.name;
  if (role === 'admin') return academyTrialMetrics({ ...row, name });
  return { id: row.id, name, primary_modality: row.primary_modality, plan_code: row.plan_code };
}

async function buildSubscriptionPayload(rawDb, scopedDb, academyId, env) {
  const settings = await getSettings(scopedDb);
  const acad = await getAcademyRow(rawDb, academyId, settings.academy_name || null);
  const summary = academyTrialMetrics(acad);
  const [stuCount, staffCount, clsCount] = await Promise.all([
    first(scopedDb, "SELECT count(*) n FROM students WHERE status = 'ativo'"),
    first(scopedDb, 'SELECT count(*) n FROM staff WHERE active = 1'),
    first(scopedDb, 'SELECT count(*) n FROM classes WHERE active = 1')
  ]);
  const currentPlan = SAAS_PLANS.find(p => p.code === summary.plan_code) || SAAS_PLANS.find(p => p.code === 'pro');
  let history = [];
  try {
    const hRows = await all(rawDb, `SELECT id, event, at, detail FROM audit_log
      WHERE academy_id = ? AND event IN ('academy_registered', 'subscription_checkout_intent', 'subscription_activated', 'superadmin_activate', 'superadmin_extend_trial', 'superadmin_suspend')
      ORDER BY at DESC LIMIT 12`, academyId);
    history = hRows.map(r => {
      let d = null; try { d = r.detail ? JSON.parse(r.detail) : null; } catch {}
      return { id: r.id, event: r.event, at: r.at, detail: d };
    });
  } catch {}
  return {
    academy: summary,
    current_plan: currentPlan,
    usage: {
      active_students: stuCount?.n || 0,
      active_staff: staffCount?.n || 0,
      active_classes: clsCount?.n || 0
    },
    plans: SAAS_PLANS,
    gateway: { ...billingGatewayStatus(env), sandbox_enabled: subscriptionSandboxEnabled(env) },
    history
  };
}

// ---------- Pix (Provedor plugável Asaas/Mercado Pago + Sandbox local) ----------
const PIX_SANDBOX_HOSTS = new Set(['localhost', '127.0.0.1', '::1', 'tatame-homolog.pages.dev']);
const PIX_SIM_PREFIX = 'SIMULACAO-';
const PIX_SIM_KEY = 'pix-simulado@tatame.invalid';
const PIX_SIM_NOTE = 'SIMULAÇÃO de Pix (demonstração, sem pagamento real)';
const PIX_UNAVAILABLE = 'Pix indisponível no momento. A academia pode registrar o pagamento por outro meio.';
const pixSimRef = chargeId => PIX_SIM_PREFIX + chargeId;
const pixIsSimulated = ref => String(ref || '').startsWith(PIX_SIM_PREFIX);
function pixSandboxEnabled(env, requestUrl) {
  let host = '';
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch {}
  return String(env?.TATAME_PIX_SANDBOX || '').trim() === '1'
    && !['PIX_API_KEY', 'BILLING_API_KEY', 'BILLING_SECRET_KEY'].some(k => String(env?.[k] || '').trim())
    && PIX_SANDBOX_HOSTS.has(host);
}
function pixGatewayStatus(env, requestUrl) {
  const provider = String(env?.PIX_PROVIDER || env?.BILLING_PROVIDER || '').trim().toLowerCase();
  const apiKey = String(env?.PIX_API_KEY || env?.BILLING_API_KEY || '').trim();
  const configured = Boolean(provider && apiKey);
  const sandboxEnabled = !configured && pixSandboxEnabled(env, requestUrl);
  return {
    configured,
    sandbox_enabled: sandboxEnabled,
    mode: sandboxEnabled ? 'sandbox' : 'manual',
    provider: sandboxEnabled ? 'simulacao' : null
  };
}

function pixEmvField(id, val) {
  const s = String(val || '');
  return id + String(s.length).padStart(2, '0') + s;
}

function pixCrc16(payload) {
  let crc = 0xFFFF;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xFFFF : (crc << 1) & 0xFFFF;
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function buildPixBrCode({ txid, amountCents, merchantName = 'TATAME ACADEMIA', city = 'SAO PAULO', key }) {
  if (!String(key || '').trim()) throw new HttpError(503, 'Chave Pix não configurada.');
  const clean = (s, max) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9 .@-]/g, '').trim().slice(0, max) || 'TATAME';
  const gui = pixEmvField('00', 'br.gov.bcb.pix') + pixEmvField('01', clean(key, 72));
  const amt = (Number(amountCents || 0) / 100).toFixed(2);
  const body = pixEmvField('00', '01')
    + pixEmvField('26', gui)
    + pixEmvField('52', '0000')
    + pixEmvField('53', '986')
    + pixEmvField('54', amt)
    + pixEmvField('58', 'BR')
    + pixEmvField('59', clean(merchantName, 25))
    + pixEmvField('60', clean(city, 15))
    + pixEmvField('62', pixEmvField('05', clean(txid, 25)))
    + '6304';
  return body + pixCrc16(body);
}

async function settlePixCharge(rawDb, { chargeId, txid, amountCents = null, paidAt = null, simulated = false, academyId = null }) {
  const ch = await first(rawDb, 'SELECT * FROM fin_charges WHERE id = ?', chargeId);
  if (!ch) throw new HttpError(404, 'Cobrança não encontrada.');
  if (academyId && (ch.academy_id || DEFAULT_ACADEMY_ID) !== academyId) throw new HttpError(404, 'Cobrança não encontrada.');
  if (ch.cancelled_at) throw new HttpError(409, 'Cobrança cancelada não recebe pagamento.');
  const extRef = simulated ? pixSimRef(ch.id) : String(txid || `pix-${chargeId.slice(0, 12)}`).slice(0, 120);
  if (!simulated && pixIsSimulated(extRef)) throw new HttpError(400, 'Referência de pagamento inválida.');
  const reqId = ('pix-' + extRef).slice(0, 64);
  const existing = await first(rawDb, 'SELECT id, receipt_no, amount_cents, paid_at FROM fin_payments WHERE external_ref = ? OR request_id = ?', extRef, reqId);
  if (existing) return { repeated: true, simulated, payment_id: existing.id, receipt_no: existing.receipt_no, amount_cents: existing.amount_cents, paid_at: existing.paid_at };

  const total = ch.amount_cents - ch.discount_cents + ch.surcharge_cents;
  const open = total - ch.paid_cents;
  if (open <= 0) throw new HttpError(409, 'Esta cobrança já está quitada.');
  const amount = amountCents != null ? Math.min(open, Math.max(1, Number(amountCents))) : open;
  const pDate = paidAt && isDate(paidAt) ? paidAt : todayStr();
  const payId = uuid();
  const note = simulated ? PIX_SIM_NOTE : `Pix automático (${extRef.slice(0, 40)})`;
  const scoped = tenantDb(rawDb, ch.academy_id || DEFAULT_ACADEMY_ID);

  for (let attempt = 0; ; attempt++) {
    try {
      await scoped.batch([
        scoped.prepare(`INSERT INTO fin_payments (id, charge_id, student_id, amount_cents, method, paid_at, note, receipt_no, source, external_ref, request_id, staff_id)
          SELECT ?, c.id, c.student_id, ?, 'pix', ?, ?, (SELECT coalesce(max(receipt_no), 0) + 1 FROM /*global*/ fin_payments), 'gateway', ?, ?, NULL
          FROM fin_charges c WHERE c.id = ? AND c.cancelled_at IS NULL AND c.paid_cents + ? <= (c.amount_cents - c.discount_cents + c.surcharge_cents)`)
          .bind(payId, amount, pDate, note, extRef, reqId, ch.id, amount),
        audit(scoped, 'pix_payment_settled', { actor: null, target: ['student', ch.student_id], detail: { cobranca: ch.id, valor: amount, ...(simulated ? { simulado: true } : {}) } })
      ]);
      break;
    } catch (e) {
      const msg = String(e?.message || e);
      if (/receipt_no/i.test(msg) && attempt < 3) continue;
      if (/external_ref|request_id/i.test(msg)) {
        const dup = await first(rawDb, 'SELECT id, receipt_no, amount_cents, paid_at FROM fin_payments WHERE external_ref = ? OR request_id = ?', extRef, reqId);
        if (dup) return { repeated: true, simulated, payment_id: dup.id, receipt_no: dup.receipt_no, amount_cents: dup.amount_cents, paid_at: dup.paid_at };
      }
      throw e;
    }
  }
  const created = await first(rawDb, 'SELECT id, receipt_no, amount_cents, paid_at FROM fin_payments WHERE id = ?', payId);
  if (!created) throw new HttpError(409, 'Não foi possível liquidar a cobrança (saldo alterado).');
  return { repeated: false, simulated, payment_id: created.id, receipt_no: created.receipt_no, amount_cents: created.amount_cents, paid_at: created.paid_at };
}

async function getSettings(db) {
  const rows = await all(db, "SELECT key, value FROM settings WHERE key NOT LIKE 'setup\\_token%' ESCAPE '\\'");
  const obj = Object.fromEntries(rows.map(r => [r.key, r.value]));
  if (db._academyId && db._raw && !obj.academy_name) {
    const a = await first(db._raw, 'SELECT name FROM academies WHERE id = ?', db._academyId);
    if (a?.name) obj.academy_name = a.name;
  }
  return obj;
}

// ---------- sessão ----------
function cookieOf(req, name) {
  const c = req.headers.get('cookie') || '';
  const m = c.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)'));
  if (m) return m[1];
  if (name === COOKIE || name === 'tatame_pid') {
    const hTok = req.headers.get('x-tatame-token');
    if (hTok && /^[a-f0-9]{64}$/i.test(hTok.trim())) return hTok.trim();
  }
  return null;
}
const sessionCookie = (token, maxAge) => `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

async function createSession(db, staffId) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const exp = new Date(Date.now() + SESSION_DAYS * 864e5).toISOString();
  await run(db, 'INSERT INTO auth_sessions (token_hash, staff_id, expires_at) VALUES (?, ?, ?)', await sha256(token), staffId, exp);
  await run(db, "DELETE FROM auth_sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')");
  return sessionCookie(token, SESSION_DAYS * 86400);
}

// Devolve a pessoa logada e, quando a sessão está perto de vencer, o cookie renovado (ctx.cookie).
async function currentStaff(req, db, ctx = {}, hasAcad = false) {
  const raw = db._raw || db;
  const token = cookieOf(req, COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const th = await sha256(token);
  const cols = hasAcad ? `s.id, s.name, s.email, s.role, s.belt, s.academy_id, a.expires_at, a.created_at,
    (SELECT plan_code FROM academies WHERE id = s.academy_id) AS academy_plan_code` : 's.id, s.name, s.email, s.role, s.belt, a.expires_at, a.created_at';
  const row = await first(raw, `SELECT ${cols} FROM auth_sessions a JOIN staff s ON s.id = a.staff_id
    WHERE a.token_hash = ? AND a.expires_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now') AND s.active = 1`, th);
  if (!row) return null;
  const { expires_at, created_at, academy_plan_code, ...me } = row;
  ctx.planCode = academy_plan_code;
  if (!me.academy_id) me.academy_id = DEFAULT_ACADEMY_ID;
  const now = Date.now(), cap = Date.parse(created_at) + SESSION_MAX_DAYS * 864e5;
  if (now >= cap) { await run(raw, 'DELETE FROM auth_sessions WHERE token_hash = ?', th); return null; }
  if (Date.parse(expires_at) - now < SESSION_RENEW_DAYS * 864e5) {
    const exp = Math.min(now + SESSION_DAYS * 864e5, cap);
    await run(raw, 'UPDATE auth_sessions SET expires_at = ? WHERE token_hash = ?', new Date(exp).toISOString(), th);
    ctx.cookie = sessionCookie(token, Math.floor((exp - now) / 1000));
  }
  return me;
}

// Limite de tentativas (V2), três contadores na mesma tabela login_attempts (janela de 15 min):
//   pair     (e-mail, rede): quem erra a própria senha                         8
//   ip       (rede): quem varre vários e-mails a partir do mesmo lugar         30
//   account  (e-mail, de qualquer rede): força bruta distribuída               20 — vale SÓ para aparelho desconhecido
// O contador da conta é a soma das linhas "pair" do e-mail (sem linha extra por tentativa). Conta inexistente conta igual
// (a resposta não pode revelar se o e-mail existe). Para não deixar um estranho trancar o dono, quem apresenta o cookie de
// aparelho conhecido daquela conta não passa pelo limite da conta (os limites por par e por rede continuam valendo).
const LOGIN_LIMITS = { pair: 8, ip: 30, account: 20 };
const PW_CHANGE_MAX = 5;   // V9: conferências da senha atual em /api/me/password por conta em 15 min
// Rede da origem: IPv4 = endereço inteiro; IPv6 = prefixo /64 (um cliente costuma receber a /64 inteira e trocar de endereço
// à vontade dentro dela); IPv4 mapeado em IPv6 (::ffff:a.b.c.d) = IPv4. Sem cabeçalho ou com valor inválido: uma chave única
// compartilhada por todos nessa condição (falha fechada: não vira "sem limite"). O cf-connecting-ip é definido pela Cloudflare.
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
function networkOf(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (IPV4.test(s)) return s;
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped && IPV4.test(mapped[1])) return mapped[1];
  if (!/^[0-9a-f:]{2,39}$/.test(s) || (s.match(/::/g) || []).length > 1) return 'desconhecido';
  const [head, tail] = s.includes('::') ? s.split('::') : [s, null];
  const h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
  if ([...h, ...t].some(x => !/^[0-9a-f]{1,4}$/.test(x))) return 'desconhecido';
  const groups = tail === null ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
  if (groups.length !== 8) return 'desconhecido';
  return groups.slice(0, 4).map(g => parseInt(g, 16).toString(16)).join(':') + '::/64';
}

// Cookie de aparelho conhecido (só para a política de bloqueio; NÃO autentica nada). Um por conta no mesmo navegador:
//   nome  tatame_dev_<12 hex de SHA-256(id da conta)>      valor  v1.<id da conta>.<emitido em, segundos>.<HMAC, hex>
//   chave HKDF-SHA256(ikm = hash da senha guardado no banco, salt = id da conta, info = "tatame:aparelho-conhecido:v1")
//         -> chave HMAC-SHA256 só desta finalidade (separação de domínio). O cookie não contém senha nem hash.
// Trocar a senha muda o hash e, portanto, a chave: todo cookie anterior deixa de valer sozinho. 90 dias, renovado a cada login.
// Sem estado no banco: logins simultâneos emitem cookies independentes e igualmente válidos (não há o que disputar).
const DEVICE_DAYS = 90, DEVICE_PREFIX = 'tatame_dev_';
const deviceCookieName = async staffId => DEVICE_PREFIX + (await sha256('tatame-dev-name:' + staffId)).slice(0, 12);
async function deviceMac(staff, issued) {
  const ikm = await crypto.subtle.importKey('raw', Uint8Array.from(atob(staff.pass_hash), c => c.charCodeAt(0)), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode(staff.id), info: enc.encode('tatame:aparelho-conhecido:v1') }, ikm, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(`v1|${staff.id}|${issued}`)));
}
async function deviceCookie(staff) {
  const issued = Math.floor(Date.now() / 1000);
  return `${await deviceCookieName(staff.id)}=v1.${staff.id}.${issued}.${await deviceMac(staff, issued)}; Path=/api/login; HttpOnly; Secure; SameSite=Strict; Max-Age=${DEVICE_DAYS * 86400}`;
}
async function knownDevice(req, staff) {
  if (!staff) return false;
  const v = cookieOf(req, await deviceCookieName(staff.id));
  const m = v && /^v1\.([0-9a-f-]{36})\.(\d{9,11})\.([0-9a-f]{64})$/.exec(v);
  if (!m || m[1] !== staff.id) return false;
  const issued = Number(m[2]), now = Date.now() / 1000;
  if (issued > now + 300 || now - issued >= DEVICE_DAYS * 86400) return false;
  return safeEqual(await deviceMac(staff, issued), m[3]);
}
async function rateLimited(db, pairs) {
  for (const [k, max] of pairs) {
    const r = await first(db, "SELECT count(*) n FROM login_attempts WHERE key = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')", k);
    if (r.n >= max) return true;
  }
  return false;
}
// Erros recentes de um e-mail somando todas as redes (faixa de chaves "email:<e-mail>|ip:", usa o índice (key, at)).
const accountFailures = async (db, email) => (await first(db, "SELECT count(*) n FROM login_attempts WHERE key >= ? AND key < ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')", `email:${email}|ip:`, `email:${email}|ip;`)).n;
// Sal fixo para conferir uma senha contra uma conta que não existe: o tempo de resposta fica igual ao de uma conta real.
const GHOST_SALT = 'dGF0YW1lLWdob3N0LXNhbHQ=';
// ---------- recuperação de senha por código ----------
// Duas responsabilidades separadas: (1) VALIDAR um código de uso único (aqui) e (2) ENTREGÁ-LO. Hoje a entrega é manual
// (tools/reset-code.mjs gera o código, grava só o hash e o operador o repassa). Um envio por e-mail futuro troca apenas a entrega.
// V11: erros de terceiros NÃO mexem no código (antes, 5 erros o invalidavam: quem só sabia o e-mail queimava o código do
// dono). Adivinhar 130 bits é inviável; quem limita tentativas são os contadores por (e-mail, rede) e por rede.
const normalizeResetCode = c => String(c || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, '');
const resetCodeHash = (staffId, code) => sha256('tatame-reset:' + staffId + ':' + normalizeResetCode(code));
// ---------- auditoria (V6) ----------
// Catálogo FECHADO: só entra em audit_log evento listado aqui, com alvo do tipo previsto, resultado previsto e `detail` montado
// SÓ com as chaves listadas, cada valor conferido (ids, números, datas, listas fechadas). Nada de texto livre: nome, e-mail,
// telefone, observações, senha, hash, token, cookie ou código não têm chave que os aceite. Violação = erro de programação
// (exceção antes do batch: a operação não acontece), apanhado pelos testes.
// staff_id: só os eventos anteriores à 6.4-C o preenchem, com o significado histórico de cada um (`legacy`: 'actor' = quem fez,
// 'target' = a conta afetada). Eventos novos deixam staff_id NULL e usam só actor_id / target_type / target_id.
const AUD_ID = v => typeof v === 'string' && UUID_RE.test(v);
const AUD_INT = (lo, hi) => v => Number.isInteger(v) && v >= lo && v <= hi;
const AUD_BOOL = v => typeof v === 'boolean';
const AUD_ONE = (...vals) => v => vals.includes(v);
const AUD_NULL = f => v => v === null || f(v);
const AUD_LIST = (f, max) => v => Array.isArray(v) && v.length <= max && v.every(f);
const AUD_NET = v => typeof v === 'string' && v.length <= 45 && (v === 'desconhecido' || /^[0-9a-f.:/]+$/.test(v));
const AUD_OBJ = shape => v => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every(k => k in shape && shape[k](v[k]));
const AUD_TXT = max => v => typeof v === 'string' && v.length <= max;
const ROLES = ['admin', 'professor'], STATUSES = ['ativo', 'trancado', 'inativo'];
// Retrato de aula (lesson_updated/lesson_deleted): ids, data, horários, modalidade, marcador e as listas de presença e técnicas,
// para reconstruir a chamada. SEM texto livre: tema (title) e observações (notes) da aula NÃO entram (podem conter dados
// pessoais); não há chave para eles, então o helper recusa se voltarem. Registros gravados antes deste ajuste podem tê-los e
// continuam como estão (nada é reescrito). O "antes" vem do BANCO: conferido por chave e tipo/tamanho, sem exigir o formato
// atual da API (uma aula antiga fora do formato não pode ficar impossível de corrigir ou excluir).
const AUD_KEY = v => typeof v === 'string' && /^[\w-]{1,64}$/.test(v);
const AUD_LESSON = AUD_OBJ({ id: AUD_KEY, class_id: AUD_NULL(AUD_KEY), date: AUD_TXT(10), start_time: AUD_TXT(5), end_time: AUD_TXT(5), modality: AUD_NULL(AUD_TXT(10)),
  instructor_id: AUD_NULL(AUD_KEY), created_by: AUD_NULL(AUD_KEY), created_at: AUD_NULL(AUD_TXT(30)),
  roll_called: AUD_NULL(AUD_ONE(0, 1)), student_ids: AUD_LIST(AUD_KEY, 5000), technique_ids: AUD_LIST(AUD_INT(1, 1e9), 1000) });
const lessonForAudit = ({ title, notes, academy_id, ...meta }) => meta;   // retira o texto livre da aula antes de auditar
const AUD_GRAD = AUD_OBJ({ belt_since: AUD_NULL(AUD_TXT(10)), degree_since: AUD_NULL(AUD_TXT(10)), imported_classes_belt: AUD_NULL(AUD_INT(0, 1e6)), imported_classes_degree: AUD_NULL(AUD_INT(0, 1e6)) });
const STUDENT_EDIT_FIELDS = ['name', 'nickname', 'birth_date', 'sex', 'phone', 'email', 'start_date', 'prior_months', 'weight_kg', 'goals', 'notes'];
const CLASS_EDIT_FIELDS = ['name', 'weekday', 'start_time', 'end_time', 'level', 'modality', 'instructor_id', 'active', 'max_capacity'];
const TECH_EDIT_FIELDS = ['name', 'category', 'min_belt', 'difficulty', 'description', 'active'];
// CRM (CRM-02): domínios fechados, usados na validação e no catálogo de auditoria.
const CRM_SOURCES = ['indicacao', 'instagram', 'whatsapp', 'site', 'passou_na_porta', 'evento', 'ex_aluno', 'outro'];
const CRM_RELATIONS = ['proprio', 'pai_mae', 'outro'];
const CRM_LEAD_FIELDS = ['name', 'birth_date', 'phone', 'email', 'interest', 'contact_name', 'contact_relation', 'source', 'source_detail', 'referred_student_id', 'stage_id', 'owner_id'];
// CRM-04: tipos de interação que a equipe registra ('sistema' é só do servidor: movimentações no funil) e motivos de perda.
const CRM_KINDS = ['ligacao', 'whatsapp', 'email', 'visita', 'aula_experimental', 'nota'];
const CRM_INTERACTION_FIELDS = ['kind', 'body', 'occurred_at', 'lesson_id', 'outcome'];
// CRM-05: campos editáveis de uma tarefa (a auditoria registra quais mudaram) e situações da central de acompanhamento.
const CRM_TASK_FIELDS = ['title', 'notes', 'due_date', 'due_time', 'assignee_id'];
const CRM_TASK_STATUS = ['pendentes', 'atrasadas', 'hoje', 'proximas', 'concluidas', 'todas'];
// CRM-07: retenção. Com o aluno a equipe registra contato (ligação, WhatsApp, e-mail, visita) ou nota; aula experimental é só
// de interessado. O resultado vale para contato. Limite de risco configurável (padrão 14, o mesmo at_risk de sempre).
const CRM_STUDENT_KINDS = ['ligacao', 'whatsapp', 'email', 'visita', 'nota'];
const CRM_CONTACT_KINDS = ['ligacao', 'whatsapp', 'email', 'visita'];
const CRM_OUTCOMES = ['sem_resposta', 'conversou', 'quer_voltar', 'nao_volta'];
const RET_SITUATIONS = ['sem_contato', 'contatado', 'quer_voltar', 'nao_volta'];
const RISK_DAYS_DEFAULT = 14, RISK_DAYS_MIN = 7, RISK_DAYS_MAX = 60, RET_MIN_DAYS = 7;
const riskDaysOf = v => { const n = Number(v); return Number.isInteger(n) && n >= RISK_DAYS_MIN && n <= RISK_DAYS_MAX ? n : RISK_DAYS_DEFAULT; };
const CRM_STATUS_LABEL = { aberto: 'Em aberto', convertido: 'Convertido', perdido: 'Perdido' };
const CRM_LOST = { preco: 'Preço', horario: 'Horário das aulas', distancia: 'Distância', sem_resposta: 'Parou de responder',
  outra_academia: 'Escolheu outra academia', desistiu: 'Desistiu de treinar', outro: 'Outro motivo' };
const EVENT_KINDS = ['campeonato', 'seminario', 'exame', 'festival', 'treino_especial', 'outro'];
const EVENT_STATUSES = ['draft', 'published', 'closed', 'cancelled'];
const EVENT_OUTCOMES = ['podium', 'participated', 'disqualified', 'walkover'];
const EVENT_EDIT_FIELDS = ['name', 'kind', 'description', 'modality', 'location', 'event_date', 'start_time', 'end_time', 'responsible_id', 'max_participants'];
const EVENT_CAT_FIELDS = ['name', 'modality', 'belt_filter', 'grad_system_id', 'min_age', 'max_age', 'min_weight_kg', 'max_weight_kg', 'sex', 'max_participants', 'position'];
const COMM_KINDS = ['geral', 'segmentado', 'individual', 'agendado', 'automacao'];
const COMM_CATEGORIES = ['aviso', 'aula', 'frequencia', 'retencao', 'evento', 'horario', 'financeiro', 'boas_vindas', 'aniversario', 'equipe', 'geral'];
const COMM_CHANNELS = ['internal', 'email', 'whatsapp'];
const COMM_PROVIDERS = ['tatame', 'none', 'resend', 'smtp_relay', 'whatsapp_cloud', 'webhook_https'];
const COMM_AUDIENCES = ['students', 'guardians', 'students_and_guardians', 'staff', 'individual'];
const COMM_TRIGGERS = ['proxima_aula', 'faltas_consecutivas', 'sem_frequencia', 'evento_lembrete', 'mudanca_horario', 'mensalidade_vencida', 'boas_vindas', 'aniversario'];
const COMM_AUTO_FIELDS = ['enabled', 'channels', 'audience_type', 'threshold_days', 'threshold_count', 'cooldown_days', 'daily_limit', 'log_crm', 'create_crm_task', 'template_title', 'template_body'];
const DENY_ACTIONS = ['student_delete', 'student_graduation_fix', 'promotion_undo', 'lesson_update', 'lesson_delete', 'class_delete',
  'technique_create', 'technique_update', 'technique_delete', 'rules_update', 'settings_update', 'staff_create', 'staff_update', 'students_export',
  'lesson_cancel', 'agenda_holiday', 'portal_link_revoke', 'portal_account_revoke', 'journal_save', 'checkin_decide', 'crm_lead_delete', 'crm_interaction_update', 'crm_interaction_delete',
  'crm_task_update', 'crm_task_delete', 'crm_task_done', 'crm_reports', 'crm_reports_export', 'stock_admin', 'stock_adjust',
  'grad_admin', 'grad_correct', 'grad_evaluation_annul', 'notice_update', 'notice_delete',
  'event_cancel', 'event_reopen', 'event_category_delete', 'event_result_delete',
  'intelligence_view', 'intelligence_export',
  'comm_provider_update', 'comm_automation_update', 'comm_automation_run', 'comm_campaign_cancel', 'comm_delivery_retry', 'fin_admin',
  'invites_list', 'invites_create', 'invites_revoke', 'invites_reissue', 'subscription_manage'];
const INTEL_REPORT_TYPES = ['operacional', 'retencao', 'frequencia', 'turmas', 'comercial', 'eventos', 'financeiro', 'radar'];
const TARGET_ID = { staff: AUD_ID, student: AUD_ID, lesson: AUD_ID, promotion: AUD_ID, class: AUD_ID, technique: v => typeof v === 'string' && /^\d{1,10}$/.test(v),
  rules: v => v === null, settings: AUD_ONE('academy_name', 'risk_days', 'portal_terms_required'), export: AUD_ONE('alunos.csv', 'crm_relatorio.csv', 'inteligencia.csv', 'financeiro.csv') };
const PROMO = { aluno: AUD_ID, tipo: AUD_ONE('grau', 'faixa'), de_faixa: AUD_ONE(...BELTS), de_graus: AUD_INT(0, 6), para_faixa: AUD_ONE(...BELTS), para_graus: AUD_INT(0, 6) };
//  target: tipos de alvo aceitos (null = sem alvo); outcomes: resultados aceitos; anon: aceita ator nulo; detail: allowlist;
//  text: texto fixo do formato anterior (sem detail); max: tamanho máximo do JSON (padrão 1024 bytes).
const AUDIT_EVENTS = {
  // ----- anteriores à 6.4-C (mesmo event, mesmo staff_id, mesmo detail; agora também com as colunas estruturadas) -----
  login_ok: { target: ['staff'], outcomes: ['ok'], legacy: 'actor', detail: { rede: AUD_NET, aparelho_conhecido: AUD_BOOL } },
  login_locked: { target: ['staff', null], outcomes: ['limit'], anon: true, legacy: 'target', detail: { limites: AUD_LIST(AUD_ONE('par', 'rede', 'conta'), 3), rede: AUD_NET, conta_existe: AUD_BOOL } },
  reset_failed: { target: ['staff', null], outcomes: ['limit'], anon: true, legacy: 'target', detail: { limites: AUD_LIST(AUD_ONE('par', 'rede'), 2), rede: AUD_NET } },
  reset_used: { target: ['staff'], outcomes: ['ok'], legacy: 'actor', text: 'senha redefinida; sessões encerradas' },
  password_changed: { target: ['staff'], outcomes: ['ok'], legacy: 'actor', detail: { por: AUD_ONE('propria_conta'), sessoes_encerradas: AUD_BOOL, codigos_de_recuperacao_invalidados: AUD_BOOL } },
  password_change_failed: { target: ['staff'], outcomes: ['limit'], legacy: 'actor', detail: { tentativas: AUD_INT(0, 100), janela_min: AUD_INT(1, 1440) } },
  staff_password_reset: { target: ['staff'], outcomes: ['ok'], legacy: 'actor', detail: { conta: AUD_ID, sessoes_encerradas: AUD_BOOL, codigos_de_recuperacao_invalidados: AUD_BOOL } },
  lesson_updated: { target: ['lesson'], outcomes: ['ok'], legacy: 'actor', max: 400000, detail: { lesson_id: AUD_ID, before: AUD_LESSON, after: AUD_OBJ({ class_id: AUD_NULL(AUD_ID), date: isDate, start_time: isTime, end_time: isTime,
    modality: AUD_ONE('gi', 'nogi', 'livre'), instructor_id: AUD_NULL(AUD_ID), roll_called: AUD_NULL(AUD_ONE(0, 1)),
    student_ids: AUD_LIST(AUD_ID, LESSON_STUDENTS_MAX), technique_ids: AUD_LIST(AUD_INT(1, 1e9), LESSON_TECHS_MAX) }) } },
  lesson_deleted: { target: ['lesson'], outcomes: ['ok'], legacy: 'actor', max: 300000, detail: { lesson_id: AUD_ID, before: AUD_LESSON } },
  // ----- Agenda V1: cancelamento/feriado e restauração. SEM o motivo (texto livre fica só em agenda_exceptions). -----
  lesson_cancelled: { target: ['lesson', 'class', null], outcomes: ['ok'], detail: { excecao: AUD_ID, tipo: AUD_ONE('cancel', 'holiday'), data: isDate, turma: AUD_NULL(AUD_ID), aula: AUD_NULL(AUD_ID) } },
  lesson_restored: { target: ['lesson', 'class', null], outcomes: ['ok'], detail: { excecao: AUD_ID, tipo: AUD_ONE('cancel', 'holiday'), data: isDate, turma: AUD_NULL(AUD_ID), aula: AUD_NULL(AUD_ID) } },
  // ----- novos (6.4-C): staff_id NULL -----
  setup_completed: { target: ['staff'], outcomes: ['ok'], detail: { papel: AUD_ONE('admin') } },
  logout: { target: ['staff'], outcomes: ['ok'] },
  staff_sessions_revoked: { target: ['staff'], outcomes: ['ok'] },
  // ator_papel: o papel de quem cadastrou, conferido no banco no mesmo comando do INSERT (professor cadastra professor).
  staff_created: { target: ['staff'], outcomes: ['ok'], detail: { papel: AUD_ONE(...ROLES), ator_papel: AUD_ONE(...ROLES) } },
  staff_updated: { target: ['staff'], outcomes: ['ok'], detail: { campos: AUD_LIST(AUD_ONE('name', 'belt'), 2) } },
  staff_role_changed: { target: ['staff'], outcomes: ['ok'], detail: { de: AUD_ONE(...ROLES), para: AUD_ONE(...ROLES) } },
  staff_deactivated: { target: ['staff'], outcomes: ['ok'], detail: { sessoes_encerradas: AUD_BOOL, codigos_de_recuperacao_invalidados: AUD_BOOL } },
  staff_reactivated: { target: ['staff'], outcomes: ['ok'] },
  student_created: { target: ['student'], outcomes: ['ok'], detail: { situacao: AUD_ONE(...STATUSES), faixa: AUD_ONE(...BELTS), graus: AUD_INT(0, 6) } },
  student_updated: { target: ['student'], outcomes: ['ok'], detail: { campos: AUD_LIST(AUD_ONE(...STUDENT_EDIT_FIELDS), STUDENT_EDIT_FIELDS.length) } },
  student_status_changed: { target: ['student'], outcomes: ['ok'], detail: { de: AUD_ONE(...STATUSES), para: AUD_ONE(...STATUSES) } },
  student_graduation_corrected: { target: ['student'], outcomes: ['ok'], detail: { antes: AUD_GRAD, depois: AUD_GRAD } },
  student_deleted: { target: ['student'], outcomes: ['ok'], detail: {
    presencas: AUD_INT(0, 1e7), graduacoes: AUD_INT(0, 1e5), avaliacoes: AUD_INT(0, 1e7),
    checkins: AUD_INT(0, 1e7), interacoes: AUD_INT(0, 1e7), tarefas_abertas: AUD_INT(0, 1e7), tarefas_concluidas: AUD_INT(0, 1e7),
    portal_vinculos: AUD_INT(0, 1e5), portal_contas: AUD_INT(0, 1e5), portal_sessoes: AUD_INT(0, 1e6), portal_convites: AUD_INT(0, 1e6),
    indicacoes: AUD_INT(0, 1e6), professores: AUD_INT(0, 1e5)
  } },
  promotion_created: { target: ['promotion'], outcomes: ['ok'], detail: { ...PROMO, data: isDate, criterios_cumpridos: AUD_BOOL } },
  promotion_undone: { target: ['promotion'], outcomes: ['ok'], detail: PROMO },
  lesson_created: { target: ['lesson'], outcomes: ['ok'], detail: { turma: AUD_NULL(AUD_ID), data: isDate, alunos: AUD_INT(0, LESSON_STUDENTS_MAX), tecnicas: AUD_INT(0, LESSON_TECHS_MAX), chamada: AUD_ONE(0, 1) } },
  class_created: { target: ['class'], outcomes: ['ok'], detail: { dia: AUD_INT(0, 6), inicio: isTime, fim: isTime, nivel: AUD_ONE('todos', 'iniciante', 'intermediario', 'avancado', 'kids', 'competicao'),
    modalidade: AUD_ONE('gi', 'nogi', 'livre'), ativa: AUD_ONE(0, 1), instrutor: AUD_NULL(AUD_ID) } },
  class_updated: { target: ['class'], outcomes: ['ok'], detail: { campos: AUD_LIST(AUD_ONE(...CLASS_EDIT_FIELDS), CLASS_EDIT_FIELDS.length) } },
  class_deleted: { target: ['class'], outcomes: ['ok'] },
  // ----- Turmas e matrículas (migração 012). Só ids, estado e posição: sem nome do aluno nem observações livres. -----
  class_enrollment_created: { target: ['class'], outcomes: ['ok'], detail: { matricula: AUD_ID, aluno: AUD_ID } },
  class_enrollment_waitlisted: { target: ['class'], outcomes: ['ok'], detail: { matricula: AUD_ID, aluno: AUD_ID, posicao: AUD_INT(1, 10000) } },
  class_enrollment_promoted: { target: ['class'], outcomes: ['ok'], detail: { matricula: AUD_ID, aluno: AUD_ID, automatica: AUD_BOOL } },
  class_enrollment_cancelled: { target: ['class'], outcomes: ['ok'], detail: { matricula: AUD_ID, aluno: AUD_ID, de: AUD_ONE('enrolled', 'waitlist') } },
  technique_created: { target: ['technique'], outcomes: ['ok'], detail: { categoria: AUD_ONE(...CATEGORIES), faixa_minima: AUD_ONE(...ADULT), ativa: AUD_ONE(0, 1) } },
  technique_updated: { target: ['technique'], outcomes: ['ok'], detail: { campos: AUD_LIST(AUD_ONE(...TECH_EDIT_FIELDS), TECH_EDIT_FIELDS.length) } },
  technique_deleted: { target: ['technique'], outcomes: ['ok'] },
  rules_updated: { target: ['rules'], outcomes: ['ok'], detail: { faixas: AUD_LIST(AUD_ONE(...BELTS), BELTS.length) } },
  settings_updated: { target: ['settings'], outcomes: ['ok'], detail: { de: AUD_INT(RISK_DAYS_MIN, RISK_DAYS_MAX), para: AUD_INT(RISK_DAYS_MIN, RISK_DAYS_MAX) } },
  students_exported: { target: ['export'], outcomes: ['ok'], detail: { linhas: AUD_INT(0, 1e6) } },
  action_denied: { target: [...Object.keys(TARGET_ID), null], outcomes: ['denied'], detail: { acao: AUD_ONE(...DENY_ACTIONS), motivo: AUD_ONE('requer_admin', 'autoria_ou_prazo', 'ultimo_admin') } },
  // ----- Portal do Aluno (P2). actor_id fica NULL (actor_id é sempre da equipe); a conta do portal vai em detail.conta.
  //       Sem e-mail, nome, código, senha ou token: só ids, domínios fechados e a rede (mesma regra do login da equipe). -----
  portal_activated: { target: [null], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, tipo: AUD_ONE('student', 'guardian'), recuperacao: AUD_BOOL, rede: AUD_NET } },
  portal_activation_failed: { target: [null], outcomes: ['limit'], anon: true, detail: { limites: AUD_LIST(AUD_ONE('par', 'rede', 'convite'), 3), rede: AUD_NET, conta: AUD_NULL(AUD_ID) } },
  portal_login_ok: { target: [null], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, rede: AUD_NET } },
  portal_login_failed: { target: [null], outcomes: ['limit'], anon: true, detail: { limites: AUD_LIST(AUD_ONE('par', 'rede', 'conta'), 3), rede: AUD_NET, conta_existe: AUD_BOOL } },
  portal_password_changed: { target: [null], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, sessoes_encerradas: AUD_BOOL, convites_invalidados: AUD_BOOL } },
  portal_password_change_failed: { target: [null], outcomes: ['limit'], anon: true, detail: { conta: AUD_ID, tentativas: AUD_INT(0, 100), janela_min: AUD_INT(1, 1440) } },
  portal_sessions_revoked: { target: [null], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, por: AUD_ONE('propria_conta') } },
  portal_access_denied: { target: [null], outcomes: ['denied'], anon: true, detail: { conta: AUD_ID, etapa: AUD_ONE('ativacao', 'login'),
    motivo: AUD_ONE('conta_inativa', 'sem_vinculo', 'aluno_inativo', 'idade_desconhecida', 'politica_etaria_pendente') } },
  // ----- Portal do Aluno (P3): administração pela equipe. actor_id = quem da equipe fez. NUNCA o código do convite, e-mail ou nome. -----
  portal_invite_created: { target: ['student'], outcomes: ['ok'], detail: { conta: AUD_ID, aluno: AUD_ID, convite: AUD_ID, tipo: AUD_ONE('student', 'guardian'),
    motivo: AUD_ONE('primeiro_acesso', 'recuperacao'), anterior_revogado: AUD_BOOL } },
  terms_accepted: { target: ['student'], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, versao: AUD_TXT(20), papel: AUD_ONE('aluno', 'responsavel'), saude: AUD_ONE('sem_restricao', 'com_restricao') } },
  crm_lead_public: { target: [null], outcomes: ['ok'], anon: true, detail: { lead: AUD_ID, origem: AUD_ONE('site') } },   // pedido da página pública de Aula Experimental (sem equipe logada)
  terms_setting_updated: { target: ['settings'], outcomes: ['ok'], detail: { ativo: AUD_BOOL } },
  portal_link_created: { target: ['student'], outcomes: ['ok'], detail: { conta: AUD_ID, aluno: AUD_ID, vinculo: AUD_ID, relacao: AUD_ONE('self', 'guardian'), conta_nova: AUD_BOOL } },
  portal_link_revoked: { target: ['student'], outcomes: ['ok'], detail: { conta: AUD_ID, aluno: AUD_ID, vinculo: AUD_ID, relacao: AUD_ONE('self', 'guardian'),
    sessoes_encerradas: AUD_BOOL, convites_invalidados: AUD_BOOL } },
  portal_account_revoked: { target: [null], outcomes: ['ok'], detail: { conta: AUD_ID, tipo: AUD_ONE('student', 'guardian'), vinculos_revogados: AUD_INT(0, 1000),
    sessoes_encerradas: AUD_BOOL, convites_invalidados: AUD_BOOL } },
  // ----- Diário de Aulas (migração 006). SEM o texto do diário (conteúdo, objetivo, orientações, movimentos): só contagens. -----
  journal_saved: { target: ['lesson'], outcomes: ['ok'], detail: { aula: AUD_ID, novo: AUD_BOOL, publicado: AUD_BOOL, tecnicas: AUD_INT(0, 40), movimentos: AUD_INT(0, 20) } },
  // ----- Check-in pelo Portal (migração 007). Pedido e cancelamento: conta do portal em detail.conta (actor_id NULL, como no P2).
  //       Confirmação e recusa: actor_id = quem da equipe decidiu; alvo = o aluno. Só ids. -----
  checkin_requested: { target: ['student'], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, solicitacao: AUD_ID } },
  checkin_cancelled: { target: ['student'], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, solicitacao: AUD_ID } },
  checkin_confirmed: { target: ['student'], outcomes: ['ok'], detail: { solicitacao: AUD_ID, aula: AUD_ID } },
  checkin_rejected: { target: ['student'], outcomes: ['ok'], detail: { solicitacao: AUD_ID, aula: AUD_NULL(AUD_ID) } },
  // ----- Autosserviço do Portal (Turmas e Eventos): conta do portal em detail.conta (actor_id NULL), reutilizando tabelas 012 e 013. -----
  portal_class_enrolled: { target: ['class'], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, aluno: AUD_ID, matricula: AUD_ID, espera: AUD_BOOL } },
  portal_class_cancelled: { target: ['class'], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, aluno: AUD_ID, matricula: AUD_ID, de: AUD_ONE('enrolled', 'waitlist') } },
  portal_class_promoted: { target: ['class'], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, aluno: AUD_ID, matricula: AUD_ID } },
  portal_event_registered: { target: ['student'], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, evento: AUD_ID, categoria: AUD_NULL(AUD_ID), inscricao: AUD_ID, espera: AUD_BOOL } },
  portal_event_cancelled: { target: ['student'], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, evento: AUD_ID, inscricao: AUD_ID, de: AUD_ONE('registered', 'waitlist') } },
  portal_event_promoted: { target: ['student'], outcomes: ['ok'], anon: true, detail: { conta: AUD_ID, evento: AUD_ID, inscricao: AUD_ID } },
  // ----- CRM (CRM-02, migração 008). O interessado não é tipo de alvo do audit_log (o CHECK da 003 é fechado e só se
  //       amplia reconstruindo a tabela): alvo nulo e o UUID em `lead` (decisão D1). NUNCA nome, telefone, e-mail ou texto livre. -----
  crm_lead_created: { target: [null], outcomes: ['ok'], detail: { lead: AUD_ID, origem: AUD_ONE(...CRM_SOURCES), duplicatas: AUD_INT(0, 100) } },
  crm_lead_updated: { target: [null], outcomes: ['ok'], detail: { lead: AUD_ID, campos: AUD_LIST(AUD_ONE(...CRM_LEAD_FIELDS), CRM_LEAD_FIELDS.length) } },
  crm_lead_archived: { target: [null], outcomes: ['ok'], detail: { lead: AUD_ID, arquivado: AUD_BOOL } },
  crm_lead_deleted: { target: [null], outcomes: ['ok'], detail: { lead: AUD_ID, interacoes: AUD_INT(0, 100000), tarefas: AUD_INT(0, 100000) } },
  // CRM-04: movimentação no funil, perda e interações. Ids e domínios fechados; o texto da interação e o detalhe da perda nunca entram.
  crm_lead_stage_moved: { target: [null], outcomes: ['ok'], detail: { lead: AUD_ID, de: AUD_ID, para: AUD_ID, reaberto: AUD_BOOL } },
  crm_lead_lost: { target: [null], outcomes: ['ok'], detail: { lead: AUD_ID, motivo: AUD_ONE(...Object.keys(CRM_LOST)), etapa: AUD_ID } },
  crm_interaction_created: { target: [null], outcomes: ['ok'], detail: { lead: AUD_ID, aluno: AUD_ID, interacao: AUD_ID, tipo: AUD_ONE(...CRM_KINDS), aula: AUD_BOOL, resultado: AUD_ONE(...CRM_OUTCOMES), tarefa: AUD_ID } },
  crm_interaction_updated: { target: [null], outcomes: ['ok'], detail: { lead: AUD_ID, aluno: AUD_ID, interacao: AUD_ID, campos: AUD_LIST(AUD_ONE(...CRM_INTERACTION_FIELDS), CRM_INTERACTION_FIELDS.length) } },
  crm_interaction_deleted: { target: [null], outcomes: ['ok'], detail: { lead: AUD_ID, aluno: AUD_ID, interacao: AUD_ID, tipo: AUD_ONE(...CRM_KINDS) } },
  // CRM-05: tarefas. Ids, a ficha (interessado OU aluno), o responsável e marcadores; título e descrição nunca entram.
  crm_task_created: { target: [null], outcomes: ['ok'], detail: { tarefa: AUD_ID, lead: AUD_ID, aluno: AUD_ID, responsavel: AUD_ID, horario: AUD_BOOL } },
  crm_task_updated: { target: [null], outcomes: ['ok'], detail: { tarefa: AUD_ID, campos: AUD_LIST(AUD_ONE(...CRM_TASK_FIELDS), CRM_TASK_FIELDS.length) } },
  crm_task_done: { target: [null], outcomes: ['ok'], detail: { tarefa: AUD_ID, concluida: AUD_BOOL } },
  crm_task_deleted: { target: [null], outcomes: ['ok'], detail: { tarefa: AUD_ID, concluida: AUD_BOOL } },
  // CRM-06: conversão. Ids, o modo (aluno novo ou já cadastrado), a etapa de onde saiu e se estava perdido; nenhum dado pessoal.
  crm_lead_converted: { target: [null], outcomes: ['ok'], detail: { lead: AUD_ID, aluno: AUD_ID, modo: AUD_ONE('novo', 'vincular'), etapa: AUD_ID, perdido: AUD_BOOL } },
  // CRM-08: exportação do relatório do CRM. Só o número de linhas e QUAIS filtros (nunca nomes, ids escolhidos ou valores).
  crm_report_exported: { target: ['export'], outcomes: ['ok'], detail: { linhas: AUD_INT(0, 100000), todo_periodo: AUD_BOOL, filtros: AUD_LIST(AUD_ONE('responsavel', 'etapa', 'situacao'), 3) } },
  // EST-01 (migração 009): catálogo, ajustes e correções. Alvo nulo (o CHECK de target_type é fechado), ids e campos; nunca nomes
  // de produto, observações ou dados do aluno. Entradas, saídas e entregas comuns já ficam registradas em stock_movements (imutável).
  stock_category_created: { target: [null], outcomes: ['ok'], detail: { categoria: AUD_ID } },
  stock_category_updated: { target: [null], outcomes: ['ok'], detail: { categoria: AUD_ID, campos: AUD_LIST(AUD_ONE('name', 'active'), 2) } },
  stock_product_created: { target: [null], outcomes: ['ok'], detail: { produto: AUD_ID, variacoes: AUD_INT(1, 60), categoria: AUD_NULL(AUD_ID) } },
  stock_product_updated: { target: [null], outcomes: ['ok'], detail: { produto: AUD_ID, campos: AUD_LIST(AUD_ONE('name', 'description', 'category_id', 'active'), 4) } },
  stock_variant_created: { target: [null], outcomes: ['ok'], detail: { produto: AUD_ID, variacao: AUD_ID, saldo_inicial: AUD_INT(0, 1000000) } },
  stock_variant_updated: { target: [null], outcomes: ['ok'], detail: { produto: AUD_ID, variacao: AUD_ID, campos: AUD_LIST(AUD_ONE('name', 'size', 'color', 'sku', 'min_qty', 'active'), 6) } },
  stock_adjusted: { target: [null], outcomes: ['ok'], detail: { movimento: AUD_ID, variacao: AUD_ID, motivo: AUD_ONE('ajuste_entrada', 'ajuste_saida', 'correcao'), quantidade: AUD_INT(1, 100000), corrige: AUD_ID } },
  // ----- FIN-01: financeiro. Só ids, ação e contagens; nunca nomes, valores digitados, motivos ou observações (ficam em fin_history). -----
  fin_plan_saved: { target: [null], outcomes: ['ok'], detail: { plano: AUD_ID, acao: AUD_ONE('criado', 'alterado') } },
  fin_subscription_saved: { target: ['student'], outcomes: ['ok'], detail: { assinatura: AUD_ID, acao: AUD_ONE('criada', 'alterada', 'encerrada') } },
  fin_charge_saved: { target: ['student'], outcomes: ['ok'], detail: { cobranca: AUD_ID, acao: AUD_ONE('criada', 'ajustada', 'cancelada') } },
  fin_generated: { target: [null], outcomes: ['ok'], detail: { competencia: v => isComp(v), cobrancas: AUD_INT(0, 100000), despesas: AUD_INT(0, 100000) } },
  fin_payment_saved: { target: ['student'], outcomes: ['ok'], detail: { pagamento: AUD_ID, cobranca: AUD_ID, acao: AUD_ONE('registrado', 'estornado') } },
  fin_expense_saved: { target: [null], outcomes: ['ok'], detail: { registro: AUD_ID, tipo: AUD_ONE('despesa', 'categoria', 'recorrencia'), acao: AUD_ONE('criada', 'alterada', 'paga', 'estornada', 'cancelada') } },
  fin_portal_visibility: { target: [null], outcomes: ['ok'], detail: { ativo: AUD_BOOL } },
  fin_exported: { target: ['export'], outcomes: ['ok'], detail: { linhas: AUD_INT(0, 100000) } },
  // GRD-01 (docs/graduacao.md): ids, quantidades, campos alterados, número de etapas, resultado. Nunca nomes de faixa, de
  // sistema ou de aluno, observações, justificativas ou comentários. Registros e avaliações ficam nas próprias tabelas (imutáveis).
  grad_system_created: { target: [null], outcomes: ['ok'], detail: { sistema: AUD_ID, faixas: AUD_INT(1, 60), criterios: AUD_INT(0, 30) } },
  grad_system_updated: { target: [null], outcomes: ['ok'], detail: { sistema: AUD_ID, campos: AUD_LIST(AUD_ONE('modality', 'name', 'description', 'active'), 4) } },
  grad_level_created: { target: [null], outcomes: ['ok'], detail: { sistema: AUD_ID, faixa: AUD_ID } },
  grad_level_updated: { target: [null], outcomes: ['ok'], detail: { sistema: AUD_ID, faixa: AUD_ID, campos: AUD_LIST(AUD_ONE('name', 'degrees', 'color', 'color2', 'active'), 5) } },
  grad_level_deleted: { target: [null], outcomes: ['ok'], detail: { sistema: AUD_ID, faixa: AUD_ID } },
  grad_levels_reordered: { target: [null], outcomes: ['ok'], detail: { sistema: AUD_ID, faixas: AUD_INT(1, 60) } },
  grad_criterion_created: { target: [null], outcomes: ['ok'], detail: { sistema: AUD_ID, criterio: AUD_ID } },
  grad_criterion_updated: { target: [null], outcomes: ['ok'], detail: { sistema: AUD_ID, criterio: AUD_ID, campos: AUD_LIST(AUD_ONE('name', 'description', 'active'), 3) } },
  grad_enrolled: { target: ['student'], outcomes: ['ok'], detail: { sistema: AUD_ID, trajetoria: AUD_ID, registro: AUD_ID } },
  grad_promoted: { target: ['student'], outcomes: ['ok'], detail: { sistema: AUD_ID, trajetoria: AUD_ID, registro: AUD_ID, etapas: AUD_INT(1, 1000), salto: AUD_BOOL } },
  grad_corrected: { target: ['student'], outcomes: ['ok'], detail: { sistema: AUD_ID, trajetoria: AUD_ID, registro: AUD_ID, corrige: AUD_ID } },
  grad_notes_updated: { target: ['student'], outcomes: ['ok'], detail: { sistema: AUD_ID, trajetoria: AUD_ID } },
  grad_evaluation_saved: { target: ['student'], outcomes: ['ok'], detail: { sistema: AUD_ID, avaliacao: AUD_ID, situacao: AUD_ONE('agendada', 'realizada'),
    resultado: AUD_NULL(AUD_ONE('aprovado', 'em_desenvolvimento', 'reprovado', 'inconclusiva')), criterios: AUD_INT(0, 60) } },
  grad_evaluation_cancelled: { target: ['student'], outcomes: ['ok'], detail: { sistema: AUD_ID, avaliacao: AUD_ID, de: AUD_ONE('agendada', 'realizada') } },
  // ----- Mural de avisos (migração 011). Alvo nulo (o CHECK de target_type da 003 é fechado) e o UUID em `aviso`. Título e texto nunca entram. -----
  notice_created: { target: [null], outcomes: ['ok'], detail: { aviso: AUD_ID, publico: AUD_ONE('todos', 'alunos', 'responsaveis'), turma: AUD_BOOL, fixado: AUD_BOOL } },
  notice_updated: { target: [null], outcomes: ['ok'], detail: { aviso: AUD_ID, campos: AUD_LIST(AUD_ONE('title', 'body', 'audience', 'class_id', 'pinned', 'starts_on', 'ends_on'), 7) } },
  notice_deleted: { target: [null], outcomes: ['ok'], detail: { aviso: AUD_ID, estava: AUD_ONE('agendado', 'no_ar', 'encerrado') } },
  // ----- Eventos e campeonatos (migração 013). Só ids, domínios fechados, campos e números: sem nomes, descrições ou motivos livres. -----
  event_created: { target: [null], outcomes: ['ok'], detail: { evento: AUD_ID, tipo: AUD_ONE(...EVENT_KINDS), data: isDate } },
  event_updated: { target: [null], outcomes: ['ok'], detail: { evento: AUD_ID, campos: AUD_LIST(AUD_ONE(...EVENT_EDIT_FIELDS), EVENT_EDIT_FIELDS.length) } },
  event_status_changed: { target: [null], outcomes: ['ok'], detail: { evento: AUD_ID, de: AUD_ONE(...EVENT_STATUSES), para: AUD_ONE(...EVENT_STATUSES) } },
  event_category_created: { target: [null], outcomes: ['ok'], detail: { evento: AUD_ID, categoria: AUD_ID } },
  event_category_updated: { target: [null], outcomes: ['ok'], detail: { evento: AUD_ID, categoria: AUD_ID, campos: AUD_LIST(AUD_ONE(...EVENT_CAT_FIELDS), EVENT_CAT_FIELDS.length) } },
  event_category_deleted: { target: [null], outcomes: ['ok'], detail: { evento: AUD_ID, categoria: AUD_ID } },
  event_registered: { target: ['student'], outcomes: ['ok'], detail: { evento: AUD_ID, categoria: AUD_NULL(AUD_ID), inscricao: AUD_ID } },
  event_waitlisted: { target: ['student'], outcomes: ['ok'], detail: { evento: AUD_ID, categoria: AUD_NULL(AUD_ID), inscricao: AUD_ID, posicao: AUD_INT(1, 10000) } },
  event_registration_updated: { target: ['student'], outcomes: ['ok'], detail: { evento: AUD_ID, inscricao: AUD_ID, campos: AUD_LIST(AUD_ONE('category_id', 'weight_kg', 'seed', 'notes'), 4) } },
  event_registration_promoted: { target: ['student'], outcomes: ['ok'], detail: { evento: AUD_ID, inscricao: AUD_ID, automatica: AUD_BOOL } },
  event_registration_cancelled: { target: ['student'], outcomes: ['ok'], detail: { evento: AUD_ID, inscricao: AUD_ID, de: AUD_ONE('registered', 'waitlist') } },
  event_checkin_updated: { target: ['student'], outcomes: ['ok'], detail: { evento: AUD_ID, inscricao: AUD_ID, presente: AUD_BOOL } },
  event_result_recorded: { target: ['student'], outcomes: ['ok'], detail: { evento: AUD_ID, categoria: AUD_NULL(AUD_ID), inscricao: AUD_ID, resultado: AUD_ID, tipo: AUD_ONE(...EVENT_OUTCOMES), colocacao: AUD_NULL(AUD_INT(1, 3)) } },
  event_result_deleted: { target: ['student'], outcomes: ['ok'], detail: { evento: AUD_ID, resultado: AUD_ID } },
  // ----- Dashboard Gerencial e Inteligência: exportação de relatórios CSV (só contagens e quais filtros foram aplicados; zero PII). -----
  intelligence_exported: { target: ['export'], outcomes: ['ok'], detail: { relatorio: AUD_ONE(...INTEL_REPORT_TYPES), linhas: AUD_INT(0, 100000), filtros: AUD_LIST(AUD_ONE('periodo', 'modalidade', 'turma', 'professor'), 4) } },
  // ----- Central de Comunicação e Automações (migração 015). Só ids, domínios fechados e contagens: nunca textos, nomes, e-mails ou telefones. -----
  comm_campaign_created: { target: [null], outcomes: ['ok'], anon: true, detail: { campanha: AUD_ID, tipo: AUD_ONE(...COMM_KINDS), categoria: AUD_ONE(...COMM_CATEGORIES), publico: AUD_ONE(...COMM_AUDIENCES), canais: AUD_LIST(AUD_ONE(...COMM_CHANNELS), 3), agendada: AUD_BOOL, destinatarios: AUD_INT(0, 5000) } },
  comm_campaign_dispatched: { target: [null], outcomes: ['ok'], anon: true, detail: { campanha: AUD_ID, enviados: AUD_INT(0, 5000), falhas: AUD_INT(0, 5000), bloqueados: AUD_INT(0, 5000) } },
  comm_campaign_cancelled: { target: [null], outcomes: ['ok'], detail: { campanha: AUD_ID } },
  comm_delivery_retried: { target: [null], outcomes: ['ok'], detail: { entrega: AUD_ID, canal: AUD_ONE(...COMM_CHANNELS), enviado: AUD_BOOL } },
  comm_provider_updated: { target: [null], outcomes: ['ok'], detail: { canal: AUD_ONE('email', 'whatsapp'), provedor: AUD_ONE(...COMM_PROVIDERS), ativo: AUD_BOOL } },
  comm_automation_updated: { target: [null], outcomes: ['ok'], detail: { regra: AUD_ID, gatilho: AUD_ONE(...COMM_TRIGGERS), campos: AUD_LIST(AUD_ONE(...COMM_AUTO_FIELDS), COMM_AUTO_FIELDS.length) } },
  comm_automation_ran: { target: [null], outcomes: ['ok'], anon: true, detail: { execucao: AUD_ID, gatilho: AUD_ONE(...COMM_TRIGGERS, 'agendamento'), enviados: AUD_INT(0, 5000), ignorados: AUD_INT(0, 5000), falhas: AUD_INT(0, 5000) } },
  comm_message_read: { target: [null], outcomes: ['ok'], anon: true, detail: { entrega: AUD_ID, perfil: AUD_ONE('staff', 'portal') } },
  // ----- Gestão de Convites e Recuperação de Acesso 72h (migração 016). Só ids e domínios fechados: zero PII ou token. -----
  invite_created: { target: [null], outcomes: ['ok'], detail: { convite: AUD_ID, tipo: AUD_ONE('entry', 'recovery'), perfil: AUD_ONE('admin', 'professor', 'student', 'guardian') } },
  invite_revoked: { target: [null], outcomes: ['ok'], detail: { convite: AUD_ID } },
  invite_reissued: { target: [null], outcomes: ['ok'], detail: { anterior: AUD_ID, novo: AUD_ID } },
  invite_entry_consumed: { target: [null], outcomes: ['ok'], anon: true, detail: { convite: AUD_ID, perfil: AUD_ONE('admin', 'professor', 'student', 'guardian') } },
  invite_recovery_consumed: { target: [null, 'staff'], outcomes: ['ok'], anon: true, detail: { convite: AUD_ID, perfil: AUD_ONE('admin', 'professor', 'student', 'guardian') } },
  // ----- SaaS Multi-Academia e Assinatura (migração 017). Sem dados pessoais: só plano, ciclo, dias de teste e modo do gateway. -----
  academy_registered: { target: ['staff'], outcomes: ['ok'], detail: { plano: AUD_ONE(...SAAS_PLAN_CODES), dias_teste: AUD_INT(0, 30) } },
  subscription_checkout_intent: { target: [null], outcomes: ['ok'], detail: { plano: AUD_ONE(...SAAS_PLAN_CODES), ciclo: AUD_ONE(...SAAS_BILLING_CYCLES), modo: AUD_ONE('demo', 'live') } },
  subscription_abacatepay_dev: { target: [null], outcomes: ['ok'], detail: {
    plano: AUD_ONE(...PAID_PLAN_CODES), ciclo: AUD_ONE(...SAAS_BILLING_CYCLES),
    centavos: AUD_INT(100, 1000000), status: AUD_ONE(...ABACATEPAY_CARD_STATUSES, 'GATEWAY_AUTH', 'TOKEN_INVALID', 'TOKEN_AMOUNT', 'REJECTED', 'UNKNOWN')
  } },
  subscription_activated: { target: [null], outcomes: ['ok'], anon: true, detail: { plano: AUD_ONE(...SAAS_PLAN_CODES), ciclo: AUD_ONE(...SAAS_BILLING_CYCLES), modo: AUD_ONE('sandbox', 'live') } },
  pix_payment_settled: { target: ['student'], outcomes: ['ok'], anon: true, detail: { cobranca: AUD_ID, valor: AUD_INT(1, 100000000), simulado: AUD_BOOL } },
  superadmin_extend_trial: { target: [null], outcomes: ['ok'], detail: { dias: AUD_INT(1, 90) } },
  superadmin_activate: { target: [null], outcomes: ['ok'], detail: { plano: AUD_ONE(...SAAS_PLAN_CODES) } },
  superadmin_suspend: { target: [null], outcomes: ['ok'], detail: {} },
  superadmin_academy_viewed: { target: [null], outcomes: ['ok'], detail: {} },
  superadmin_config_saved: { target: [null], outcomes: ['ok'], detail: { secao: AUD_ONE('style', 'domains', 'scripts', 'plans', 'offers', 'all') } }
};
// Valores da linha, já conferidos. target = [tipo, id] ou null. targetSql: id do alvo calculado no banco (técnica recém-criada).
function auditValues(event, { actor = null, target = null, outcome = 'ok', detail = null } = {}, targetSql = false) {
  const spec = Object.prototype.hasOwnProperty.call(AUDIT_EVENTS, event) ? AUDIT_EVENTS[event] : null;
  const fail = why => { throw new Error(`auditoria: ${event}: ${why}`); };
  if (!spec) fail('evento fora do catálogo');
  if (!spec.outcomes.includes(outcome)) fail('resultado não previsto');
  if (actor === null ? !spec.anon : !AUD_ID(actor)) fail('ator inválido');
  if (target !== null && (!Array.isArray(target) || target.length !== 2)) fail('alvo inválido');
  const [tt, tid] = target || [null, null];
  if (!spec.target.includes(tt)) fail('tipo de alvo não previsto');
  if (tt === null ? tid !== null : targetSql ? tid !== null : !TARGET_ID[tt](tid)) fail('id do alvo inválido');
  let text = null;
  if (spec.text) { if (detail !== null) fail('detail não previsto'); text = spec.text; }
  else if (detail !== null) {
    if (!spec.detail || typeof detail !== 'object' || Array.isArray(detail)) fail('detail não previsto');
    for (const k of Object.keys(detail)) if (!Object.prototype.hasOwnProperty.call(spec.detail, k) || !spec.detail[k](detail[k])) fail('chave ou valor fora da lista: ' + k);
    text = JSON.stringify(detail);
    if (enc.encode(text).length > (spec.max || 1024)) fail('detail grande demais');
  }
  const staffId = spec.legacy === 'actor' ? actor : spec.legacy === 'target' ? tid : null;
  return [event, staffId, text, actor, tt, tid, outcome];
}
// Comando de auditoria para entrar NO MESMO batch da escrita. `cond.where`/`cond.params`: a mesma condição da escrita principal
// (o evento só é gravado se a escrita acontece). `cond.targetSql`/`cond.targetParams`: expressão SQL do id do alvo.
// `cond.detailSql`/`cond.detailParams`: expressão SQL do detail (ex.: contagens calculadas dentro da transação).
function audit(db, event, fields, cond = {}) {
  const [ev, staffId, text, actor, tt, tid, outcome] = auditValues(event, fields, !!cond.targetSql);
  const cols = 'INSERT INTO audit_log (event, staff_id, detail, actor_id, target_type, target_id, outcome)';
  if (!cond.where && !cond.targetSql && !cond.detailSql) return db.prepare(`${cols} VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(ev, staffId, text, actor, tt, tid, outcome);
  const dExpr = cond.detailSql ? `(${cond.detailSql})` : '?', dParams = cond.detailSql ? (cond.detailParams || []) : [text];
  const tExpr = cond.targetSql ? `(${cond.targetSql})` : '?', tParams = cond.targetSql ? (cond.targetParams || []) : [tid];
  return db.prepare(`${cols} SELECT ?, ?, ${dExpr}, ?, ?, ${tExpr}, ? WHERE ${cond.where || '1'}`).bind(ev, staffId, ...dParams, actor, tt, ...tParams, outcome, ...(cond.params || []));
}
// Negação com identidade (V6): no máximo UM action_denied por (ator, ação) a cada 15 min (uma conta logada não enche a tabela
// repetindo a mesma tentativa). Melhor esforço: se a gravação falhar, a resposta de negação é a mesma (a auditoria não muda
// o comportamento de segurança da operação).
async function auditDenied(db, actor, acao, motivo, target) {
  try {
    await audit(db, 'action_denied', { actor, target, outcome: 'denied', detail: { acao, motivo } }, { where: `NOT EXISTS (SELECT 1 FROM audit_log WHERE event = 'action_denied'
      AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes') AND actor_id = ? AND json_extract(detail, '$.acao') = ?)`, params: [actor, acao] }).run();
  } catch { /* a negação continua valendo */ }
}
const RESET_BAD = 'Código inválido. Confira o código e o e-mail; se o erro continuar, peça um novo código.';
// ---------- código de ativação (primeiro acesso de uma instalação nova) ----------
// Gerado pelo operador (tools/setup-code.mjs): 26 caracteres Crockford (130 bits), validade limitada. No banco ficam só o
// hash (settings.setup_token_hash) e a validade (settings.setup_token_expires). Sem esses dois, o setup fica FECHADO.
// Mesmo prefixo/normalização do lado da ferramenta (um teste confere os dois lados). Processo separado da recuperação de senha.
const SETUP_HASH_KEY = 'setup_token_hash', SETUP_EXP_KEY = 'setup_token_expires';
const setupCodeHash = code => sha256('tatame-setup:' + normalizeResetCode(code));
const SETUP_DENIED = 'Código de ativação inválido ou expirado. Peça um código novo a quem preparou a instalação.';

// =====================================================================
// PORTAL DO ALUNO (P2): contas, convites, sessões. Separado da equipe em tudo: tabela, cookie, caminho e limites.
// Não existe cadastro público: a conta só nasce de um convite emitido pela equipe (P3). O convite também serve para recuperar a
// senha (decisão aprovada: a equipe emite um novo convite; sem e-mail automático nesta versão).
// =====================================================================
const PORTAL_COOKIE = 'tatame_pid';
const PORTAL_IDLE_DAYS = 14, PORTAL_RENEW_DAYS = 7, PORTAL_MAX_DAYS = 60;
const PORTAL_INVITE_HOURS = 72, PORTAL_INVITE_MAX_ATTEMPTS = 5;
// P10: sessões simultâneas por conta. Cada login cria uma; acima do teto, as mais antigas são encerradas no mesmo lote.
const PORTAL_MAX_SESSIONS = 10;
// Política etária: contas individuais de menores de 18 anos foram aprovadas, MAS a divisão de idades e a autorização do
// responsável ainda não foram definidas. Até lá a regra é FECHADA: conta 'student' de aluno com menos de 18 anos, ou sem data
// de nascimento, não ativa nem entra. Para liberar, preencher PORTAL_MINOR_POLICY (e testes) quando a política for aprovada.
const PORTAL_ADULT_AGE = 18;
const PORTAL_MINOR_POLICY = null;
// O cookie só viaja para /api/portal: as rotas da equipe nunca o recebem, e o cookie da equipe nunca autentica aqui.
const portalCookie = (token, maxAge) => `${PORTAL_COOKIE}=${token}; Path=/api/portal; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
const portalInviteHash = code => sha256('tatame-portal-invite:' + normalizeResetCode(code));
const PORTAL_INVITE_BAD = 'Convite inválido ou expirado. Peça um novo convite à academia.';
const PORTAL_LOGIN_BAD = 'E-mail ou senha incorretos.';
const PORTAL_BLOCKED = 'O acesso ao portal não está disponível para esta conta. Fale com a academia.';
const PORTAL_LOCKED = 'Muitas tentativas. Aguarde 15 minutos e tente de novo.';
const nowIsoSql = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const attemptsIn15 = (db, key) => first(db, `SELECT count(*) n FROM login_attempts WHERE key = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')`, key).then(r => r.n);
const portalAccountFailures = async (db, email) => (await first(db, "SELECT count(*) n FROM login_attempts WHERE key >= ? AND key < ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')", `portal:email:${email}|ip:`, `portal:email:${email}|ip;`)).n;

// Quem a conta pode ver agora. Vale para ativar, entrar e para CADA requisição com sessão (um vínculo revogado, um aluno
// inativado ou uma data de nascimento corrigida tiram o acesso na hora). Devolve { ok, motivo, students }.
async function portalEligibility(db, account, today = todayStr()) {
  if (!account || account.active !== 1) return { ok: false, motivo: 'conta_inativa', students: [] };
  const rows = await all(db, `SELECT s.id, s.name, s.status, s.birth_date, l.relation FROM portal_links l JOIN students s ON s.id = l.student_id
    WHERE l.account_id = ? AND l.revoked_at IS NULL ORDER BY s.name COLLATE NOCASE`, account.id);
  if (!rows.length) return { ok: false, motivo: 'sem_vinculo', students: [] };
  const visible = rows.filter(r => r.status !== 'inativo');
  if (!visible.length) return { ok: false, motivo: 'aluno_inativo', students: [] };
  if (account.kind === 'student') {
    const motivo = portalAgeBlock(visible[0].birth_date, today);
    if (motivo) return { ok: false, motivo, students: [] };
  }
  return { ok: true, motivo: null, students: visible.map(({ id, name, status }) => ({ id, name, status })) };
}
// Política etária da conta PRÓPRIA do aluno (ponto único: ativação, login, cada requisição e a emissão de convite pela equipe).
// Devolve o motivo do bloqueio ou null. A conta de responsável não passa por aqui.
function portalAgeBlock(birthDate, today = todayStr()) {
  const age = birthDate && isDate(birthDate) ? ageOn(birthDate, today) : null;
  if (age === null) return 'idade_desconhecida';
  if (age < PORTAL_ADULT_AGE && !PORTAL_MINOR_POLICY) return 'politica_etaria_pendente';
  return null;
}
// Código de convite: 26 caracteres Crockford (130 bits, sem viés: 256 é múltiplo de 32), em grupos de 5. Só o hash é gravado.
function portalNewCode() {
  const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  return Array.from(crypto.getRandomValues(new Uint8Array(26)), x => A[x & 31]).join('').match(/.{1,5}/g).join('-');
}
// Situação do acesso ao portal de um aluno, para a equipe. Nunca inclui código, hash, senha ou token.
//   sem_acesso: nenhuma conta liberada nem convite válido; convite_pendente: há convite válido e a conta ainda não foi ativada;
//   ativo: conta ativada e liberada; bloqueado: conta barrada pela regra de acesso (motivo).
async function portalStaffView(db, student, me) {
  const rows = await all(db, `SELECT a.id, a.kind, a.name, a.email, a.active, a.activated_at, a.last_login_at, a.created_by a_by, a.created_at a_at,
      l.id link_id, l.relation, l.created_by l_by, l.created_at l_at,
      (SELECT expires_at FROM portal_invites i WHERE i.account_id = a.id AND i.used_at IS NULL AND i.revoked_at IS NULL AND i.attempts < ${PORTAL_INVITE_MAX_ATTEMPTS} AND i.expires_at > ${nowIsoSql}) inv_exp
    FROM portal_links l JOIN portal_accounts a ON a.id = l.account_id WHERE l.student_id = ? AND l.revoked_at IS NULL ORDER BY l.relation DESC, a.name COLLATE NOCASE`, student.id);
  const canRevoke = me.role === 'admin';
  const accounts = [];
  for (const r of rows) {
    const elig = await portalEligibility(db, r);
    const state = r.active !== 1 ? 'bloqueado' : r.activated_at ? (elig.ok ? 'ativo' : 'bloqueado') : r.inv_exp ? 'convite_pendente' : 'sem_acesso';
    accounts.push({ account_id: r.id, link_id: r.link_id, kind: r.kind, relation: r.relation, name: r.name, email: r.email, state,
      motivo: elig.ok ? null : elig.motivo, activated_at: r.activated_at, last_login_at: r.last_login_at, invite_expires_at: r.inv_exp,
      can_revoke_link: canRevoke, can_revoke_account: canRevoke });
  }
  const selfBlock = student.status === 'inativo' ? 'aluno_inativo' : portalAgeBlock(student.birth_date);
  // Convites por link (72h) ainda pendentes para este aluno, da Gestão de Convites. Nunca inclui token nem hash.
  const link_invites = (await hasAccessInvites(db)) ? await all(db, `SELECT id, target_role, email, name, expires_at FROM access_invites
    WHERE student_id = ? AND kind = 'entry' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ${nowIsoSql} ORDER BY created_at DESC LIMIT 20`, student.id) : [];
  const any = st => accounts.some(a => a.state === st);
  return { state: any('ativo') ? 'ativo' : (any('convite_pendente') || link_invites.length) ? 'convite_pendente' : any('bloqueado') ? 'bloqueado' : 'sem_acesso', link_invites,
    self_invite: { allowed: !selfBlock && !rows.some(r => r.relation === 'self'), motivo: selfBlock }, guardian_invite: { allowed: student.status !== 'inativo' },
    invite_hours: PORTAL_INVITE_HOURS, accounts };
}
const PORTAL_STAFF_AGE_MSG = {
  idade_desconhecida: 'Cadastre a data de nascimento do aluno antes de emitir o convite da conta própria.',
  politica_etaria_pendente: 'Conta própria para menores de 18 anos ainda não está liberada. Use uma conta de responsável.',
  aluno_inativo: 'Aluno inativo não recebe convite do portal.'
};
// Negação de acesso (só acontece com credencial válida). P10: no máximo UM evento por (conta, etapa, motivo) a cada 15 min, como o
// action_denied da equipe: quem tem a senha de uma conta barrada não enche a auditoria repetindo a tentativa.
const portalDenied = (db, account, etapa, motivo) => audit(db, 'portal_access_denied', { outcome: 'denied', detail: { conta: account.id, etapa, motivo } }, {
  where: `NOT EXISTS (SELECT 1 FROM audit_log WHERE event = 'portal_access_denied' AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')
    AND json_extract(detail, '$.conta') = ? AND json_extract(detail, '$.etapa') = ? AND json_extract(detail, '$.motivo') = ?)`, params: [account.id, etapa, motivo] }).run().catch(() => {});

async function newPortalSession(db, accountId) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const exp = new Date(Date.now() + PORTAL_IDLE_DAYS * 864e5).toISOString();
  return { token, th: await sha256(token), exp, cookie: portalCookie(token, PORTAL_IDLE_DAYS * 86400) };
}
// Conta da sessão do portal (ou null). Inatividade de 14 dias, renovação quando faltam menos de 7, teto de 60 dias desde o login.
async function currentPortal(req, db, ctx = {}, scopedTables = null) {
  const hasAcad = !!scopedTables;
  const raw = db._raw || db;
  const token = cookieOf(req, PORTAL_COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const th = await sha256(token);
  const cols = hasAcad ? 'a.id, a.kind, a.name, a.active, a.academy_id, p.expires_at, p.created_at' : 'a.id, a.kind, a.name, a.active, p.expires_at, p.created_at';
  const row = await first(raw, `SELECT ${cols} FROM portal_sessions p JOIN portal_accounts a ON a.id = p.account_id
    WHERE p.token_hash = ? AND p.expires_at > ${nowIsoSql} AND a.active = 1`, th);
  if (!row) return null;
  const academyId = row.academy_id || DEFAULT_ACADEMY_ID;
  const scoped = hasAcad ? tenantDb(raw, academyId, scopedTables) : raw;
  const now = Date.now(), cap = Date.parse(row.created_at) + PORTAL_MAX_DAYS * 864e5;
  if (now >= cap) { await run(raw, 'DELETE FROM portal_sessions WHERE token_hash = ?', th); return null; }
  const elig = await portalEligibility(scoped, row);
  if (!elig.ok) return null;
  if (Date.parse(row.expires_at) - now < PORTAL_RENEW_DAYS * 864e5) {
    const exp = Math.min(now + PORTAL_IDLE_DAYS * 864e5, cap);
    await run(raw, 'UPDATE portal_sessions SET expires_at = ?, last_seen_at = ? WHERE token_hash = ?', new Date(exp).toISOString(), new Date(now).toISOString(), th);
    ctx.cookie = portalCookie(token, Math.floor((exp - now) / 1000));
  }
  return { id: row.id, kind: row.kind, name: row.name, academy_id: academyId, th, students: elig.students };
}
const portalJson = (data, status, cookie) => json(data, status, cookie ? { 'set-cookie': cookie } : {});

// Rotas do portal com sessão PRÓPRIA. As rotas da equipe que administram o portal (/api/portal/accounts/…, /api/portal/links/…)
// NÃO passam por aqui: seguem o fluxo normal da equipe. Qualquer outro /api/portal/* desconhecido = 404, nunca cai na equipe.
const isPortalSelfPath = p => p.startsWith('/api/portal/') && !p.startsWith('/api/portal/accounts/') && !p.startsWith('/api/portal/links/');
async function portalRoute(req, rawDb, path, method, body, ctx, scopedTables = null, env = {}) {
  const hasAcad = !!scopedTables;
  let db = rawDb;
  const net = networkOf(req.headers.get('cf-connecting-ip'));
  let m;

  // ----- ativar (primeiro acesso ou nova senha com convite reemitido) -----
  // Ativação por CÓDIGO (fluxo antigo): desativada. O acesso nasce só do convite por link de 72h (/api/invites/public/consume).
  if (path === '/api/portal/activate' && method === 'POST') throw new HttpError(410, 'O convite por código foi desativado. A academia envia um link de convite (válido por 72 horas): abra o link para ativar o acesso.');

  // ----- entrar -----
  if (path === '/api/portal/login' && method === 'POST') {
    const b = await body();
    const email = String(b.email || '').trim().toLowerCase().slice(0, 120), pw = String(b.password || '');
    const pairKey = 'portal:email:' + email + '|ip:' + net, ipKey = 'portal:ip:' + net;
    if (await rateLimited(rawDb, [[pairKey, LOGIN_LIMITS.pair], [ipKey, LOGIN_LIMITS.ip]])) throw new HttpError(429, PORTAL_LOCKED);
    const acct = await portalAccountFailures(rawDb, email);
    if (acct >= LOGIN_LIMITS.account) throw new HttpError(429, PORTAL_LOCKED);
    const a = await first(rawDb, 'SELECT * FROM portal_accounts WHERE email = ? AND active = 1 AND pass_hash IS NOT NULL', email);
    const accDb = (hasAcad && a && a.academy_id) ? tenantDb(rawDb, a.academy_id) : rawDb;
    // Sempre calcula o hash (sal real ou fantasma): a resposta e o tempo não revelam se o e-mail existe ou se a conta foi ativada.
    const computed = (await hashPassword(pw, a ? a.pass_salt : GHOST_SALT)).hash;
    if (!(a && safeEqual(computed, a.pass_hash))) {
      const counts = await first(rawDb, "SELECT (SELECT count(*) FROM login_attempts WHERE key = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')) p, (SELECT count(*) FROM login_attempts WHERE key = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')) i", pairKey, ipKey);
      const reached = [...(counts.p + 1 === LOGIN_LIMITS.pair ? ['par'] : []), ...(counts.i + 1 === LOGIN_LIMITS.ip ? ['rede'] : []), ...(acct + 1 === LOGIN_LIMITS.account ? ['conta'] : [])];
      await accDb.batch([
        accDb.prepare('INSERT INTO login_attempts (key) VALUES (?)').bind(pairKey), accDb.prepare('INSERT INTO login_attempts (key) VALUES (?)').bind(ipKey),
        accDb.prepare("DELETE FROM login_attempts WHERE at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')"),
        ...(reached.length ? [audit(accDb, 'portal_login_failed', { outcome: 'limit', detail: { limites: reached, rede: net, conta_existe: !!a } })] : [])
      ]);
      throw new HttpError(401, PORTAL_LOGIN_BAD);
    }
    if (hasAcad && (await getAcademyRow(rawDb, a.academy_id))?.plan_code === FREE_PLAN_CODE) throw paidFeature();
    const elig = await portalEligibility(accDb, a);
    if (!elig.ok) { await portalDenied(accDb, a, 'login', elig.motivo); throw new HttpError(403, PORTAL_BLOCKED); }
    const s = await newPortalSession(accDb, a.id);
    await accDb.batch([
      accDb.prepare('INSERT INTO portal_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)').bind(s.th, a.id, s.exp),
      accDb.prepare(`DELETE FROM portal_sessions WHERE expires_at < ${nowIsoSql}`),
      accDb.prepare('DELETE FROM portal_sessions WHERE account_id = ? AND token_hash NOT IN (SELECT token_hash FROM portal_sessions WHERE account_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)').bind(a.id, a.id, PORTAL_MAX_SESSIONS),
      accDb.prepare('DELETE FROM login_attempts WHERE key = ?').bind(pairKey),
      accDb.prepare(`UPDATE portal_accounts SET last_login_at = ${nowIsoSql} WHERE id = ?`).bind(a.id),
      audit(accDb, 'portal_login_ok', { detail: { conta: a.id, rede: net } })
    ]);
    return portalJson({ ok: true }, 200, s.cookie);
  }

  // ----- sair (só esta sessão). Sempre limpa o cookie, com ou sem sessão válida. -----
  if (path === '/api/portal/logout' && method === 'POST') {
    const t = cookieOf(req, PORTAL_COOKIE);
    if (t && /^[0-9a-f]{64}$/.test(t)) await run(rawDb, 'DELETE FROM portal_sessions WHERE token_hash = ?', await sha256(t));
    return portalJson({ ok: true }, 200, portalCookie('', 0));
  }

  // ----- daqui em diante: só conta do portal com sessão válida e acesso liberado (isolada por academy_id) -----
  const me = await currentPortal(req, rawDb, ctx, scopedTables);
  if (!me) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
  if (hasAcad && (await getAcademyRow(rawDb, me.academy_id))?.plan_code === FREE_PLAN_CODE) throw paidFeature();
  db = hasAcad ? tenantDb(rawDb, me.academy_id, scopedTables) : rawDb;

  if (path === '/api/portal/me' && method === 'GET') {
    // Projeção fechada: nome e tipo da conta; dos alunos, só id e nome. Nada de e-mail, contato, observações ou dados de equipe.
    return json({ account: { name: me.name, kind: me.kind }, students: me.students.map(({ id, name }) => ({ id, name })), finance: await finPortalEnabled(db), terms: await portalTermsView(db, me).then(v => ({ required: v.required, pending: v.pending })) });   // finance: só o interruptor da academia (o Portal não pede as mensalidades se estiver desligado)
  }

  if (path === '/api/portal/terms' && method === 'GET') return json(await portalTermsView(db, me));
  if (path === '/api/portal/terms/accept' && method === 'POST') {
    if (!(await hasTerms(db))) throw new HttpError(501, 'O termo digital ainda não está disponível nesta academia.');
    const b = await body();
    if (b.agree !== true) bad('Marque que você leu e concorda com o termo.');
    if (b.version !== TERMS_VERSION) throw new HttpError(409, 'O termo foi atualizado. Recarregue a página e leia a versão atual.');
    if (!Array.isArray(b.answers) || b.answers.length !== TERMS_DOC.parq.length || !b.answers.every(x => typeof x === 'boolean')) bad('Responda todas as perguntas de saúde (sim ou não).');
    const notes = str(b.notes, { max: 500, field: 'Observações de saúde' });
    const any = b.answers.some(Boolean);
    if (any && (!notes || notes.length < 3)) bad('Você respondeu "sim" a alguma pergunta: descreva em Observações para a equipe saber como cuidar do treino.');
    const ids = Array.isArray(b.student_ids) ? [...new Set(b.student_ids)] : [];
    if (!ids.length || ids.length > 20 || !ids.every(i => typeof i === 'string')) bad('Escolha quem está sendo cadastrado no termo.');
    const mine = new Set(me.students.map(s => s.id));
    if (!ids.every(i => mine.has(i))) throw new HttpError(404, 'Aluno não encontrado.');
    const view = await portalTermsView(db, me), pend = new Set(view.items.filter(i => !i.accepted).map(i => i.student_id));
    const todo = ids.filter(i => pend.has(i));
    if (!todo.length) throw new HttpError(409, 'O termo já foi aceito para este aluno.');
    const papel = me.kind === 'guardian' ? 'responsavel' : 'aluno', saude = any ? 'com_restricao' : 'sem_restricao';
    const stmts = [];
    for (const sid of todo) stmts.push(
      db.prepare('INSERT INTO terms_acceptances (id, student_id, account_id, accepted_name, accepted_role, terms_version, parq_answers, health_status, health_notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(uuid(), sid, me.id, String(me.name).slice(0, 80), papel, TERMS_VERSION, JSON.stringify(b.answers), saude, any ? notes : null),
      audit(db, 'terms_accepted', { target: ['student', sid], detail: { conta: me.id, versao: TERMS_VERSION, papel, saude } }));
    await db.batch(stmts);
    return json(await portalTermsView(db, me), 201);
  }

  if (path === '/api/portal/password' && method === 'POST') {
    const b = await body();
    const a = await first(db, 'SELECT * FROM portal_accounts WHERE id = ?', me.id);
    const newPw = checkPassword(b.password, { email: a.email, name: a.name });
    const pwKey = 'portal:pwchange:' + me.id;
    const slot = await run(db, `INSERT INTO login_attempts (key) SELECT ? WHERE (SELECT count(*) FROM login_attempts WHERE key = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')) < ?`, pwKey, pwKey, PW_CHANGE_MAX);
    if (slot.meta?.changes !== 1) throw new HttpError(429, 'Muitas tentativas de troca de senha. Aguarde 15 minutos e tente de novo.');
    if (!safeEqual((await hashPassword(typeof b.current === 'string' ? b.current : '', a.pass_salt)).hash, a.pass_hash)) {
      const used = await attemptsIn15(db, pwKey);
      if (used === PW_CHANGE_MAX) await audit(db, 'portal_password_change_failed', { outcome: 'limit', detail: { conta: me.id, tentativas: used, janela_min: 15 } }).run();
      bad('Senha atual incorreta.');
    }
    await run(db, 'DELETE FROM login_attempts WHERE key = ?', pwKey);
    if (safeEqual((await hashPassword(newPw, a.pass_salt)).hash, a.pass_hash)) bad('A senha nova precisa ser diferente da atual.');
    const { hash, salt } = await hashPassword(newPw);
    const s = await newPortalSession(db, me.id);
    // Tudo ou nada: senha, fim de TODAS as sessões (esta inclusive, trocada por uma nova), convites pendentes invalidados.
    await db.batch([
      db.prepare('UPDATE portal_accounts SET pass_hash = ?, pass_salt = ? WHERE id = ?').bind(hash, salt, me.id),
      db.prepare('DELETE FROM portal_sessions WHERE account_id = ?').bind(me.id),
      db.prepare(`UPDATE portal_invites SET revoked_at = ${nowIsoSql} WHERE account_id = ? AND used_at IS NULL AND revoked_at IS NULL`).bind(me.id),
      // Link de recuperação (72h) ainda pendente desta conta também perde a validade: senão trocaria de novo a senha que a pessoa acabou de definir.
      ...((await hasAccessInvites(db)) ? [db.prepare(`UPDATE access_invites SET revoked_at = ${nowIsoSql} WHERE kind = 'recovery' AND used_at IS NULL AND revoked_at IS NULL AND (portal_account_id = ? OR lower(email) = lower(?))`).bind(me.id, a.email)] : []),
      db.prepare('DELETE FROM login_attempts WHERE key = ?').bind(pwKey),
      audit(db, 'portal_password_changed', { detail: { conta: me.id, sessoes_encerradas: true, convites_invalidados: true } }),
      db.prepare('INSERT INTO portal_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)').bind(s.th, me.id, s.exp)
    ]);
    return portalJson({ ok: true }, 200, s.cookie);
  }

  if (path === '/api/portal/logout-all' && method === 'POST') {
    await db.batch([
      db.prepare('DELETE FROM portal_sessions WHERE account_id = ?').bind(me.id),
      audit(db, 'portal_sessions_revoked', { detail: { conta: me.id, por: 'propria_conta' } })
    ]);
    return portalJson({ ok: true }, 200, portalCookie('', 0));
  }

  // ----- Mural de avisos (migração 011): só os no ar hoje, para o tipo desta conta. Projeção fechada: sem autor nem dados de equipe. -----
  if (path === '/api/portal/notices' && method === 'GET') {
    if (!(await hasNotices(db))) throw new HttpError(501, 'O mural de avisos ainda não está disponível nesta academia.');
    const today = todayStr(), aud = me.kind === 'guardian' ? 'responsaveis' : 'alunos';
    const rows = await all(db, `${NOTICE_SELECT} WHERE n.starts_on <= ? AND (n.ends_on IS NULL OR n.ends_on >= ?) AND n.audience IN ('todos', ?)
      ORDER BY n.pinned DESC, n.starts_on DESC, n.created_at DESC LIMIT ${NOTICE_PORTAL_MAX}`, today, today, aud);
    return json({ notices: rows.map(n => ({ id: n.id, title: n.title, body: n.body, class: noticeClass(n), pinned: !!n.pinned, starts_on: n.starts_on, ends_on: n.ends_on })) });
  }

  // ----- Check-in (migração 007): o aluno SOLICITA; a presença só existe depois que a equipe confirma. -----
  // O aluno da URL é conferido contra a lista da sessão (conta própria ou responsável com vínculo ativo); outro aluno = 404.
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/checkin(?:\/([0-9a-f-]{36})\/cancel)?$/))) {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    if (!(await hasCheckin(db))) throw new HttpError(501, 'O check-in pelo portal ainda não está disponível nesta academia.');
    if (!m[2] && method === 'GET') return json(await checkinPortalView(db, sid));
    if (!m[2] && method === 'POST') return checkinRequest(db, me, sid, await body());
    if (m[2] && method === 'POST') {
      const r = await first(db, 'SELECT id, status FROM checkin_requests WHERE id = ? AND student_id = ?', m[2], sid);
      if (!r) throw new HttpError(404, 'Solicitação não encontrada.');
      if (r.status !== 'pending') throw new HttpError(409, r.status === 'confirmed' ? 'O professor já confirmou esta presença.' : 'Esta solicitação não está mais pendente.');
      const at = checkinStamp();
      const res = await db.batch([
        db.prepare("UPDATE checkin_requests SET status = 'cancelled', decided_at = ? WHERE id = ? AND status = 'pending'").bind(at, r.id),
        audit(db, 'checkin_cancelled', { target: ['student', sid], detail: { conta: me.id, solicitacao: r.id } },
          { where: "EXISTS (SELECT 1 FROM checkin_requests WHERE id = ? AND status = 'cancelled' AND decided_at = ?)", params: [r.id, at] })
      ]);
      if (!res[0].meta.changes) throw new HttpError(409, 'O professor acabou de decidir esta solicitação. Atualize a tela.');
      return json(await checkinPortalView(db, sid));
    }
    throw new HttpError(405, 'Método não permitido.');
  }

  // ----- Perfil e personalização do aluno no Portal (nome + foto + tema/visibilidade da academia; NUNCA expõe notas internas) -----
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/profile$/)) && (method === 'GET' || method === 'PUT')) {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    const acadId = me.academy_id || DEFAULT_ACADEMY_ID;
    const hasAcadP = Boolean(scopedTables);
    const getPSet = async k => {
      const r = hasAcadP
        ? await first(rawDb, 'SELECT value FROM academy_settings WHERE academy_id = ? AND key = ?', acadId, k)
        : await first(rawDb, 'SELECT value FROM settings WHERE key = ?', k);
      return r ? r.value : null;
    };
    const setPSet = async (k, v) => {
      const nowIso = new Date().toISOString();
      if (hasAcadP) {
        await rawDb.prepare(`INSERT INTO academy_settings (academy_id, key, value, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(academy_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(acadId, k, v, nowIso).run();
      } else {
        await rawDb.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(k, v).run();
      }
    };
    const defaultVis = { show_attendance: true, show_progress: true, show_graduation: true, show_journal: true, show_events: true, show_notices: true, show_finance: true };
    const defaultTheme = { accent_color: '#ef4444', logo_url: '' };
    const AVATAR_PRESETS = ['kimono', 'belt', 'medal', 'shield', 'fire', 'star', 'trophy', 'fist'];
    if (method === 'PUT') {
      const b = await body();
      if (b.name !== undefined) {
        const nextName = str(b.name, { min: 2, max: 80, field: 'Nome', required: true });
        await db.prepare('UPDATE students SET name = ? WHERE id = ?').bind(nextName, sid).run();
      }
      if (b.phone !== undefined) {
        const nextPhone = str(b.phone ?? '', { min: 0, max: 30, field: 'Telefone', required: false });
        try { await db.prepare('UPDATE students SET phone = ? WHERE id = ?').bind(nextPhone, sid).run(); } catch {}
      }
      if (b.guardian_name !== undefined || b.guardian_phone !== undefined) {
        let contact = { guardian_name: '', guardian_phone: '' };
        try { const c0 = await getPSet(`portal_student_contact:${sid}`); if (c0) contact = { ...contact, ...JSON.parse(c0) }; } catch {}
        if (b.guardian_name !== undefined) contact.guardian_name = str(b.guardian_name ?? '', { min: 0, max: 80, field: 'Responsável', required: false });
        if (b.guardian_phone !== undefined) contact.guardian_phone = str(b.guardian_phone ?? '', { min: 0, max: 30, field: 'Telefone do responsável', required: false });
        await setPSet(`portal_student_contact:${sid}`, JSON.stringify(contact));
      }
      if (b.training_goal !== undefined) {
        const goal = str(b.training_goal ?? '', { min: 0, max: 240, field: 'Meta de treino', required: false });
        await setPSet(`portal_student_goal:${sid}`, goal);
      }
      if (b.avatar_preset !== undefined) {
        const pr = b.avatar_preset === null || b.avatar_preset === '' ? '' : oneOf(b.avatar_preset, AVATAR_PRESETS, 'Avatar', null);
        if (b.avatar_preset && !pr) bad('Preset de avatar inválido.');
        await setPSet(`portal_student_preset:${sid}`, pr || '');
        if (pr) await setPSet(`portal_student_avatar:${sid}`, '');
      }
      if (b.avatar_url !== undefined) {
        const av = b.avatar_url === null || b.avatar_url === '' ? '' : String(b.avatar_url).trim();
        if (av && (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(av) || av.length > 120000)) {
          bad('Foto inválida. Envie PNG, JPEG ou WebP (até ~90 KB).');
        }
        await setPSet(`portal_student_avatar:${sid}`, av);
        if (av) await setPSet(`portal_student_preset:${sid}`, '');
      }
    }
    const stu = await first(db, 'SELECT id, name, belt, degrees, phone FROM students WHERE id = ?', sid);
    const avVal = (await getPSet(`portal_student_avatar:${sid}`)) || null;
    const presetVal = (await getPSet(`portal_student_preset:${sid}`)) || '';
    const goalVal = (await getPSet(`portal_student_goal:${sid}`)) || '';
    let contact = { guardian_name: '', guardian_phone: '' };
    try { const c0 = await getPSet(`portal_student_contact:${sid}`); if (c0) contact = { ...contact, ...JSON.parse(c0) }; } catch {}
    let graduations = [];
    try {
      graduations = await all(db, 'SELECT promoted_at, to_belt, to_degrees AS to_stripes FROM promotions WHERE student_id = ? ORDER BY promoted_at DESC LIMIT 8', sid);
    } catch {}
    let attendance30d = 0;
    try {
      const since30 = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
      const rAtt = await first(db, `SELECT COUNT(*) n FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = ? AND l.date >= ?`, sid, since30);
      attendance30d = Number(rAtt?.n || 0);
    } catch {}
    let academyName = 'Tatame';
    try {
      const ac = hasAcadP
        ? await first(rawDb, 'SELECT name FROM academies WHERE id = ?', acadId)
        : await first(rawDb, "SELECT value AS name FROM settings WHERE key = 'academy_name'");
      if (ac && ac.name) academyName = ac.name;
    } catch {}
    let theme = defaultTheme, visibility = defaultVis;
    try { const t = await getPSet('academy_theme'); if (t) theme = { ...defaultTheme, ...JSON.parse(t) }; } catch {}
    try { const v = await getPSet('portal_visibility'); if (v) visibility = { ...defaultVis, ...JSON.parse(v) }; } catch {}
    let financeStatus = null;
    if (visibility.show_finance !== false) {
      try {
        const ch = await first(db, `SELECT COUNT(*) total, SUM(CASE WHEN (amount_cents - discount_cents + surcharge_cents) > paid_cents THEN 1 ELSE 0 END) open_n FROM fin_charges WHERE student_id = ? AND cancelled_at IS NULL`, sid);
        if (!ch || !ch.total) financeStatus = 'sem_cobrancas';
        else financeStatus = Number(ch.open_n || 0) > 0 ? 'pendente' : 'em_dia';
      } catch {}
    }
    let trainingLogs = [];
    if (visibility.show_journal !== false) {
      try { const rawL = await getPSet(`portal_student_logs:${sid}`); if (rawL) trainingLogs = JSON.parse(rawL).slice(0, 10); } catch {}
    }
    return json({
      ok: true,
      academy_name: academyName,
      student: {
        id: stu.id,
        name: stu.name,
        belt: stu.belt || '',
        stripes: Number(stu.degrees || 0),
        phone: stu.phone || '',
        guardian_name: contact.guardian_name || '',
        guardian_phone: contact.guardian_phone || '',
        avatar_url: avVal,
        avatar_preset: presetVal,
        training_goal: goalVal,
        attendance_30d: visibility.show_attendance === false ? null : attendance30d,
        finance_status: financeStatus,
        graduations: visibility.show_graduation === false ? [] : graduations,
        training_logs: trainingLogs
      },
      theme,
      visibility
    });
  }

  // ----- Diário rápido de treino do aluno no Portal (pessoal, vinculado à meta; NUNCA expõe students.notes) -----
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/training-log$/)) && method === 'POST') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    const acadId = me.academy_id || DEFAULT_ACADEMY_ID;
    const hasAcadP = Boolean(scopedTables);
    const getPSet = async k => {
      const r = hasAcadP
        ? await first(rawDb, 'SELECT value FROM academy_settings WHERE academy_id = ? AND key = ?', acadId, k)
        : await first(rawDb, 'SELECT value FROM settings WHERE key = ?', k);
      return r ? r.value : null;
    };
    const setPSet = async (k, v) => {
      const nowIso = new Date().toISOString();
      if (hasAcadP) {
        await rawDb.prepare(`INSERT INTO academy_settings (academy_id, key, value, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT(academy_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(acadId, k, v, nowIso).run();
      } else {
        await rawDb.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(k, v).run();
      }
    };
    const b = await body();
    const focus = oneOf(b.focus || 'tecnica', ['tecnica', 'sparring', 'preparo', 'geral'], 'Foco do treino', 'tecnica');
    const durationMin = Math.max(10, Math.min(240, Math.round(Number(b.duration_min || 60) || 60)));
    const note = str(b.note ?? '', { min: 0, max: 280, field: 'Observação do treino', required: false });
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || '')) ? String(b.date) : new Date().toISOString().slice(0, 10);
    let logs = [];
    try { const rawL = await getPSet(`portal_student_logs:${sid}`); if (rawL) logs = JSON.parse(rawL); } catch {}
    const entry = { id: crypto.randomUUID(), date, focus, duration_min: durationMin, note, created_at: new Date().toISOString() };
    logs = [entry, ...logs].slice(0, 30);
    await setPSet(`portal_student_logs:${sid}`, JSON.stringify(logs));
    return json({ ok: true, entry, training_logs: logs.slice(0, 10) });
  }

  // ----- Mensalidades e recibos no Portal (somente leitura; ver finPortalView) -----
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/finance(?:\/receipts\/([0-9a-f-]{36}))?$/)) && method === 'GET') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    await finPortalGuard(db);
    if (m[2]) return json(await finPortalReceipt(db, sid, m[2]));
    const settings = await getSettings(db), gw = pixGatewayStatus(env, req.url);
    return json({ ...(await finPortalView(db, sid)), pix: { available: gw.mode === 'sandbox' || Boolean(String(settings.pix_key || '').trim()), simulated: gw.mode === 'sandbox' } });
  }

  // ----- Pix no Portal (geração de cobrança + confirmação sandbox) -----
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/finance\/charges\/([0-9a-f-]{36})\/pix$/)) && method === 'POST') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    await finPortalGuard(db);
    const ch = await first(db, 'SELECT * FROM fin_charges WHERE id = ? AND student_id = ?', m[2], sid);
    if (!ch || ch.cancelled_at) throw new HttpError(404, 'Cobrança não encontrada.');
    const open = (ch.amount_cents - ch.discount_cents + ch.surcharge_cents) - ch.paid_cents;
    if (open <= 0) throw new HttpError(409, 'Esta cobrança já está quitada.');
    const gw = pixGatewayStatus(env, req.url);
    const settings = await getSettings(db);
    const pixKey = String(settings.pix_key || '').trim();
    if (gw.mode !== 'sandbox' && !pixKey) throw new HttpError(503, PIX_UNAVAILABLE, 'PIX_UNAVAILABLE');
    const txid = gw.mode === 'sandbox'
      ? `TTPIX${ch.id.replace(/-/g, '').slice(0, 14).toUpperCase()}DEMO`
      : `TTPIX${ch.id.replace(/-/g, '').slice(0, 14).toUpperCase()}${String(open).slice(0, 6)}`;
    const brCode = buildPixBrCode({ txid, amountCents: open, merchantName: gw.mode === 'sandbox' ? 'TATAME SIMULACAO' : settings.academy_name || 'TATAME ACADEMIA', key: gw.mode === 'sandbox' ? PIX_SIM_KEY : pixKey });
    const expiresAt = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    return json({
      ok: true,
      pix: {
        txid,
        charge_id: ch.id,
        student_id: sid,
        description: ch.description,
        amount_cents: open,
        br_code: brCode,
        expires_at: expiresAt,
        mode: gw.mode,
        provider: gw.provider,
        simulated: gw.mode === 'sandbox',
        ...(gw.mode === 'sandbox' ? { notice: 'Simulação de demonstração: QR e código copia-e-cola são ilustrativos e não transferem dinheiro. Use apenas “Simular pagamento”.' } : {})
      }
    });
  }

  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/finance\/charges\/([0-9a-f-]{36})\/pix\/sandbox-confirm$/)) && method === 'POST') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    await finPortalGuard(db);
    const gw = pixGatewayStatus(env, req.url);
    if (!gw.sandbox_enabled) throw new HttpError(403, 'Simulação de pagamento indisponível neste ambiente.', 'PIX_SIMULATION_DISABLED');
    const ch = await first(db, 'SELECT * FROM fin_charges WHERE id = ? AND student_id = ?', m[2], sid);
    if (!ch || ch.cancelled_at) throw new HttpError(404, 'Cobrança não encontrada.');
    const settled = await settlePixCharge(rawDb, { chargeId: ch.id, simulated: true, academyId: db._academyId || null });
    return json({ ok: true, ...settled });
  }

  // ----- Diário de Aulas: só registros PUBLICADOS de aulas em que ESTE aluno tem presença registrada -----
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/journal(?:\/([^/]+))?$/)) && method === 'GET') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    if (m[2]) {
      const [e] = await portalJournal(db, sid, { lessonId: m[2] });
      if (!e) throw new HttpError(404, 'Registro não encontrado.');
      return json(e);
    }
    const q = new URL(req.url).searchParams, today = todayStr();
    const from = q.get('from') || addDays(today, -180), to = q.get('to') || today;
    if (!isDate(from) || !isDate(to) || to < from) bad('Período inválido.');
    if (dnum(to) - dnum(from) >= 366) bad('Consulte no máximo 366 dias por vez.');
    return json({ from, to, items: await portalJournal(db, sid, { from, to }) });
  }

  // ----- leituras (P4): só alunos vinculados e liberados AGORA (currentPortal acabou de reconferir conta, vínculos e regra) -----
  // O id da URL é conferido contra a lista da sessão, nunca contra o banco inteiro: aluno de outra conta e aluno inexistente
  // recebem o mesmo 404. Toda resposta é uma projeção fechada (portalPick), montada campo a campo.
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)(?:\/(agenda|attendance|progress))?$/)) && method === 'GET') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    const q = new URL(req.url).searchParams;
    if (!m[2]) return json(await portalHome(db, sid));
    if (m[2] === 'progress') return json(await portalProgress(db, sid));
    const today = todayStr(), maxDays = m[2] === 'agenda' ? AGENDA_MAX_DAYS : 366;
    const from = q.get('from') || (m[2] === 'agenda' ? today : addDays(today, -90)), to = q.get('to') || (m[2] === 'agenda' ? addDays(today, 13) : today);
    if (!isDate(from) || !isDate(to) || to < from) bad('Período inválido.');
    if (dnum(to) - dnum(from) >= maxDays) bad(`Consulte no máximo ${maxDays} dias por vez.`);
    return json(m[2] === 'agenda' ? await portalAgenda(db, sid, from, to) : await portalAttendance(db, sid, from, to));
  }

  // ----- Autosserviço do Portal: Turmas e Matrículas (reutiliza classes e class_enrollments da 012) -----
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/classes$/)) && method === 'GET') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    if (!(await hasEnrollments(db))) throw new HttpError(501, 'Matrículas em turmas ainda não estão disponíveis nesta academia.');
    return json(await portalClassesView(db, sid));
  }
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/classes\/([0-9a-f-]{36})\/enroll$/)) && method === 'POST') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    if (!(await hasEnrollments(db))) throw new HttpError(501, 'Matrículas em turmas ainda não estão disponíveis nesta academia.');
    const classId = m[2];
    let b = {}; try { b = await body(); } catch { b = {}; }
    const allowWaitlist = flag(b.allow_waitlist, 'Lista de espera', 0) === 1;
    const [cls, stu, existing] = await Promise.all([
      first(db, 'SELECT * FROM classes WHERE id = ?', classId),
      first(db, 'SELECT id, status FROM students WHERE id = ?', sid),
      first(db, "SELECT id, status FROM class_enrollments WHERE class_id = ? AND student_id = ? AND status IN ('enrolled', 'waitlist')", classId, sid)
    ]);
    if (!cls || !cls.active) throw new HttpError(404, 'Turma não encontrada ou indisponível.');
    if (!stu || stu.status !== 'ativo') throw new HttpError(409, 'Apenas alunos com matrícula ativa podem se inscrever em turmas.');
    if (existing) throw new HttpError(409, existing.status === 'enrolled' ? 'Você já está matriculado nesta turma.' : 'Você já está na lista de espera desta turma.');
    const clash = await first(db, `SELECT c2.name, c2.start_time, c2.end_time FROM class_enrollments e2 JOIN classes c2 ON c2.id = e2.class_id
      WHERE e2.student_id = ? AND e2.status = 'enrolled' AND c2.active = 1 AND c2.id <> ? AND c2.weekday = ? AND c2.start_time < ? AND c2.end_time > ? LIMIT 1`,
      sid, classId, cls.weekday, cls.end_time, cls.start_time);
    if (clash) throw new HttpError(409, `Conflito de horário: você já tem matrícula em ${clash.name} (${clash.start_time}–${clash.end_time}).`);
    const eid = uuid();
    const validRefs = "EXISTS (SELECT 1 FROM classes WHERE id = ? AND active = 1) AND EXISTS (SELECT 1 FROM students WHERE id = ? AND status = 'ativo')";
    const noConflict = `NOT EXISTS (SELECT 1 FROM class_enrollments e2 JOIN classes c2 ON c2.id = e2.class_id
      WHERE e2.student_id = ? AND e2.status = 'enrolled' AND c2.active = 1 AND c2.id <> ? AND c2.weekday = ? AND c2.start_time < ? AND c2.end_time > ?)`;
    const hasSlot = "((SELECT max_capacity FROM classes WHERE id = ?) IS NULL OR (SELECT count(*) FROM class_enrollments WHERE class_id = ? AND status = 'enrolled') < (SELECT max_capacity FROM classes WHERE id = ?))";
    let res;
    try {
      res = await db.batch([
        db.prepare(`INSERT INTO class_enrollments (id, class_id, student_id, status, waitlist_pos)
          SELECT ?, ?, ?, 'enrolled', NULL WHERE ${validRefs} AND ${noConflict} AND ${hasSlot}`).bind(
          eid, classId, sid, classId, sid, sid, classId, cls.weekday, cls.end_time, cls.start_time, classId, classId, classId
        ),
        audit(db, 'portal_class_enrolled', { target: ['class', classId], detail: { conta: me.id, aluno: sid, matricula: eid, espera: false } }, { where: 'EXISTS (SELECT 1 FROM class_enrollments WHERE id = ?)', params: [eid] })
      ]);
    } catch (e) {
      if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, 'Você já possui vínculo ativo nesta turma.');
      throw e;
    }
    if (res?.[0]?.meta?.changes === 1) return json({ ...(await portalClassesView(db, sid)), action: 'enrolled' }, 201);
    const clashNow = await first(db, `SELECT c2.name, c2.start_time, c2.end_time FROM class_enrollments e2 JOIN classes c2 ON c2.id = e2.class_id
      WHERE e2.student_id = ? AND e2.status = 'enrolled' AND c2.active = 1 AND c2.id <> ? AND c2.weekday = ? AND c2.start_time < ? AND c2.end_time > ? LIMIT 1`,
      sid, classId, cls.weekday, cls.end_time, cls.start_time);
    if (clashNow) throw new HttpError(409, `Conflito de horário: você já tem matrícula em ${clashNow.name} (${clashNow.start_time}–${clashNow.end_time}).`);
    if (!allowWaitlist) return json({ error: 'Turma lotada no momento. Você pode entrar na lista de espera.', code: 'class_full', waitlist_available: true }, 409);
    const wid = uuid();
    try {
      const wres = await db.batch([
        db.prepare(`INSERT INTO class_enrollments (id, class_id, student_id, status, waitlist_pos)
          SELECT ?, ?, ?, 'waitlist', COALESCE((SELECT max(waitlist_pos) FROM class_enrollments WHERE class_id = ? AND status = 'waitlist'), 0) + 1
          WHERE ${validRefs} AND ${noConflict}`).bind(wid, classId, sid, classId, classId, sid, sid, classId, cls.weekday, cls.end_time, cls.start_time),
        audit(db, 'portal_class_enrolled', { target: ['class', classId], detail: { conta: me.id, aluno: sid, matricula: wid, espera: true } }, { where: 'EXISTS (SELECT 1 FROM class_enrollments WHERE id = ?)', params: [wid] })
      ]);
      if (wres?.[0]?.meta?.changes !== 1) throw new HttpError(409, 'Não foi possível entrar na lista de espera. Atualize e tente novamente.');
    } catch (e) {
      if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, 'Você já possui vínculo ativo nesta turma.');
      throw e;
    }
    return json({ ...(await portalClassesView(db, sid)), action: 'waitlist' }, 201);
  }
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/classes\/([0-9a-f-]{36})\/cancel$/)) && method === 'POST') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    if (!(await hasEnrollments(db))) throw new HttpError(501, 'Matrículas em turmas ainda não estão disponíveis nesta academia.');
    const eid = m[2];
    const enr = await first(db, 'SELECT * FROM class_enrollments WHERE id = ? AND student_id = ?', eid, sid);
    if (!enr) throw new HttpError(404, 'Matrícula não encontrada.');
    if (enr.status === 'cancelled') throw new HttpError(409, 'Esta matrícula já foi cancelada.');
    const cls = await first(db, 'SELECT * FROM classes WHERE id = ?', enr.class_id);
    const activeCond = "EXISTS (SELECT 1 FROM class_enrollments WHERE id = ? AND student_id = ? AND status IN ('enrolled', 'waitlist'))";
    const cres = await db.batch([
      audit(db, 'portal_class_cancelled', { target: ['class', enr.class_id], detail: { conta: me.id, aluno: sid, matricula: enr.id, de: enr.status } }, { where: activeCond, params: [enr.id, sid] }),
      db.prepare("UPDATE class_enrollments SET status = 'cancelled', waitlist_pos = NULL, cancelled_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND student_id = ? AND status IN ('enrolled', 'waitlist')").bind(enr.id, sid)
    ]);
    if (cres?.[1]?.meta?.changes !== 1) throw new HttpError(409, 'Esta matrícula foi alterada. Atualize a tela.');
    if (enr.status === 'enrolled' && cls && cls.active) {
      const cands = await all(db, `SELECT e.id, e.student_id FROM class_enrollments e JOIN students s ON s.id = e.student_id
        WHERE e.class_id = ? AND e.status = 'waitlist' AND s.status = 'ativo' ORDER BY e.waitlist_pos ASC, e.enrolled_at ASC LIMIT 20`, cls.id);
      for (const cand of cands) {
        const hasSlot = "((SELECT max_capacity FROM classes WHERE id = ?) IS NULL OR (SELECT count(*) FROM class_enrollments WHERE class_id = ? AND status = 'enrolled') < (SELECT max_capacity FROM classes WHERE id = ?))";
        const noConflict = `NOT EXISTS (SELECT 1 FROM class_enrollments e2 JOIN classes c2 ON c2.id = e2.class_id
          WHERE e2.student_id = ? AND e2.status = 'enrolled' AND c2.active = 1 AND c2.id <> ? AND c2.weekday = ? AND c2.start_time < ? AND c2.end_time > ?)`;
        const pres = await db.batch([
          db.prepare(`UPDATE class_enrollments SET status = 'enrolled', waitlist_pos = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
            WHERE id = ? AND class_id = ? AND status = 'waitlist' AND ${hasSlot} AND ${noConflict}`)
            .bind(cand.id, cls.id, cls.id, cls.id, cls.id, cand.student_id, cls.id, cls.weekday, cls.end_time, cls.start_time),
          audit(db, 'portal_class_promoted', { target: ['class', cls.id], detail: { conta: me.id, aluno: cand.student_id, matricula: cand.id } }, { where: "EXISTS (SELECT 1 FROM class_enrollments WHERE id = ? AND status = 'enrolled')", params: [cand.id] })
        ]);
        if (pres?.[0]?.meta?.changes === 1) break;
      }
    }
    return json({ ...(await portalClassesView(db, sid)), action: 'cancelled' });
  }

  // ----- Autosserviço do Portal: Eventos e Campeonatos (reutiliza tabelas 013; projeção fechada) -----
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/events$/)) && method === 'GET') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    if (!(await hasEvents(db))) throw new HttpError(501, 'Eventos e campeonatos ainda não estão disponíveis nesta academia.');
    return json(await portalEventsView(db, sid));
  }
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/events\/([0-9a-f-]{36})\/register$/)) && method === 'POST') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    if (!(await hasEvents(db))) throw new HttpError(501, 'Eventos e campeonatos ainda não estão disponíveis nesta academia.');
    const eid = m[2];
    let b = {}; try { b = await body(); } catch { b = {}; }
    const categoryId = idOf(b.category_id, 'Categoria');
    const allowWaitlist = flag(b.allow_waitlist, 'Lista de espera', 0) === 1;
    const weightKg = b.weight_kg === undefined || b.weight_kg === null || b.weight_kg === '' ? null : real(b.weight_kg, 10, 250, 'Peso');
    const [ev, stu, existing, catCount, cat] = await Promise.all([
      first(db, "SELECT * FROM events WHERE id = ? AND status = 'published'", eid),
      first(db, 'SELECT * FROM students WHERE id = ?', sid),
      first(db, "SELECT id, status FROM event_registrations WHERE event_id = ? AND student_id = ? AND status IN ('registered', 'waitlist')", eid, sid),
      first(db, 'SELECT count(*) n FROM event_categories WHERE event_id = ?', eid),
      categoryId ? first(db, 'SELECT * FROM event_categories WHERE id = ? AND event_id = ?', categoryId, eid) : Promise.resolve(null)
    ]);
    if (!ev) throw new HttpError(404, 'Evento não encontrado ou não está aberto para inscrições.');
    if (!stu || stu.status !== 'ativo') throw new HttpError(409, 'Apenas alunos com matrícula ativa podem se inscrever em eventos.');
    if (existing) throw new HttpError(409, existing.status === 'registered' ? 'Você já está inscrito neste evento.' : 'Você já está na lista de espera deste evento.');
    if (categoryId && !cat) bad('Categoria não encontrada neste evento.');
    if (!categoryId && catCount.n > 0) bad('Escolha uma categoria para se inscrever.');
    await validateStudentForCategory(db, ev, cat, stu, weightKg);

    const rid = uuid();
    const validRefs = "EXISTS (SELECT 1 FROM events WHERE id = ? AND status = 'published') AND EXISTS (SELECT 1 FROM students WHERE id = ? AND status = 'ativo')";
    const hasEventSlot = "((SELECT max_participants FROM events WHERE id = ?) IS NULL OR (SELECT count(*) FROM event_registrations WHERE event_id = ? AND status = 'registered') < (SELECT max_participants FROM events WHERE id = ?))";
    const hasCatSlot = cat
      ? " AND ((SELECT max_participants FROM event_categories WHERE id = ?) IS NULL OR (SELECT count(*) FROM event_registrations WHERE category_id = ? AND status = 'registered') < (SELECT max_participants FROM event_categories WHERE id = ?))"
      : '';
    let res;
    try {
      res = await db.batch([
        db.prepare(`INSERT INTO event_registrations (id, event_id, category_id, student_id, status, waitlist_pos, weight_kg)
          SELECT ?, ?, ?, ?, 'registered', NULL, ? WHERE ${validRefs} AND ${hasEventSlot}${hasCatSlot}`).bind(
          rid, eid, categoryId, sid, weightKg, eid, sid, eid, eid, eid, ...(cat ? [cat.id, cat.id, cat.id] : [])
        ),
        audit(db, 'portal_event_registered', { target: ['student', sid], detail: { conta: me.id, evento: eid, categoria: categoryId, inscricao: rid, espera: false } }, { where: 'EXISTS (SELECT 1 FROM event_registrations WHERE id = ?)', params: [rid] })
      ]);
    } catch (e) {
      if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, 'Você já possui inscrição ativa neste evento.');
      throw e;
    }
    if (res?.[0]?.meta?.changes === 1) return json({ ...(await portalEventsView(db, sid)), action: 'registered' }, 201);
    if (!allowWaitlist) return json({ error: 'Sem vagas disponíveis no momento. Você pode entrar na lista de espera.', code: 'event_full', waitlist_available: true }, 409);
    const wid = uuid();
    try {
      const wres = await db.batch([
        db.prepare(`INSERT INTO event_registrations (id, event_id, category_id, student_id, status, waitlist_pos, weight_kg)
          SELECT ?, ?, ?, ?, 'waitlist', COALESCE((SELECT max(waitlist_pos) FROM event_registrations WHERE event_id = ? AND status = 'waitlist'), 0) + 1, ?
          WHERE ${validRefs}`).bind(wid, eid, categoryId, sid, eid, weightKg, eid, sid),
        audit(db, 'portal_event_registered', { target: ['student', sid], detail: { conta: me.id, evento: eid, categoria: categoryId, inscricao: wid, espera: true } }, { where: 'EXISTS (SELECT 1 FROM event_registrations WHERE id = ?)', params: [wid] })
      ]);
      if (wres?.[0]?.meta?.changes !== 1) throw new HttpError(409, 'Não foi possível entrar na lista de espera. Atualize e tente novamente.');
    } catch (e) {
      if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, 'Você já possui inscrição ativa neste evento.');
      throw e;
    }
    return json({ ...(await portalEventsView(db, sid)), action: 'waitlist' }, 201);
  }
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/events\/([0-9a-f-]{36})\/cancel$/)) && method === 'POST') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    if (!(await hasEvents(db))) throw new HttpError(501, 'Eventos e campeonatos ainda não estão disponíveis nesta academia.');
    const rid = m[2];
    const reg = await first(db, 'SELECT * FROM event_registrations WHERE id = ? AND student_id = ?', rid, sid);
    if (!reg) throw new HttpError(404, 'Inscrição não encontrada.');
    if (reg.status === 'cancelled') throw new HttpError(409, 'Esta inscrição já foi cancelada.');
    const ev = await first(db, 'SELECT * FROM events WHERE id = ?', reg.event_id);
    if (!ev || ev.status !== 'published') throw new HttpError(409, 'O cancelamento só é permitido enquanto o evento estiver aberto (publicado).');
    if (reg.checked_in) throw new HttpError(409, 'Sua presença neste evento já foi confirmada pela equipe. Fale com a academia.');
    if (await first(db, 'SELECT 1 x FROM event_results WHERE registration_id = ?', rid)) {
      throw new HttpError(409, 'Já existe resultado registrado para esta inscrição.');
    }
    const cond = "id = ? AND student_id = ? AND status IN ('registered', 'waitlist') AND checked_in = 0 AND NOT EXISTS (SELECT 1 FROM event_results WHERE registration_id = ?) AND EXISTS (SELECT 1 FROM events WHERE id = ? AND status = 'published')";
    const cp = [rid, sid, rid, ev.id];
    const cres = await db.batch([
      audit(db, 'portal_event_cancelled', { target: ['student', sid], detail: { conta: me.id, evento: ev.id, inscricao: rid, de: reg.status } }, { where: `EXISTS (SELECT 1 FROM event_registrations WHERE ${cond})`, params: cp }),
      db.prepare(`UPDATE event_registrations SET status = 'cancelled', waitlist_pos = NULL, cancelled_at = ${EVENT_NOW}, updated_at = ${EVENT_NOW} WHERE ${cond}`).bind(...cp)
    ]);
    if (cres?.[1]?.meta?.changes !== 1) throw new HttpError(409, 'Esta inscrição não pode mais ser cancelada. Atualize a tela.');
    if (reg.status === 'registered') {
      const cands = await all(db, `SELECT r.id, r.student_id, r.category_id FROM event_registrations r JOIN students s ON s.id = r.student_id
        WHERE r.event_id = ? AND r.status = 'waitlist' AND s.status = 'ativo' ORDER BY r.waitlist_pos ASC, r.registered_at ASC LIMIT 30`, ev.id);
      for (const cand of cands) {
        const hasEvSlot = "((SELECT max_participants FROM events WHERE id = ?) IS NULL OR (SELECT count(*) FROM event_registrations WHERE event_id = ? AND status = 'registered') < (SELECT max_participants FROM events WHERE id = ?))";
        const hasCSlot = cand.category_id
          ? " AND ((SELECT max_participants FROM event_categories WHERE id = ?) IS NULL OR (SELECT count(*) FROM event_registrations WHERE category_id = ? AND status = 'registered') < (SELECT max_participants FROM event_categories WHERE id = ?))"
          : '';
        const pres = await db.batch([
          db.prepare(`UPDATE event_registrations SET status = 'registered', waitlist_pos = NULL, updated_at = ${EVENT_NOW}
            WHERE id = ? AND event_id = ? AND status = 'waitlist' AND ${hasEvSlot}${hasCSlot}`)
            .bind(cand.id, ev.id, ev.id, ev.id, ev.id, ...(cand.category_id ? [cand.category_id, cand.category_id, cand.category_id] : [])),
          audit(db, 'portal_event_promoted', { target: ['student', cand.student_id], detail: { conta: me.id, evento: ev.id, inscricao: cand.id } }, { where: "EXISTS (SELECT 1 FROM event_registrations WHERE id = ? AND status = 'registered')", params: [cand.id] })
        ]);
        if (pres?.[0]?.meta?.changes === 1) break;
      }
    }
    return json({ ...(await portalEventsView(db, sid)), action: 'cancelled' });
  }

  // ----- Evolução por modalidade no Portal (reutiliza grad_enrollments / grad_records / grad_evaluations; projeção fechada) -----
  if ((m = path.match(/^\/api\/portal\/students\/([^/]+)\/evolution$/)) && method === 'GET') {
    const sid = me.students.some(s => s.id === m[1]) ? m[1] : null;
    if (!sid) throw new HttpError(404, 'Aluno não encontrado.');
    return json(await portalEvolutionView(db, sid));
  }

  // ----- Caixa de mensagens internas no Portal (migração 015; projeção fechada para conta/alunos vinculados) -----
  if (path === '/api/portal/messages' && method === 'GET') {
    if (!(await hasComm(db))) throw new HttpError(501, 'A central de mensagens ainda não está disponível nesta academia.');
    return json(await portalMessagesView(db, me));
  }
  if ((m = path.match(/^\/api\/portal\/messages\/([0-9a-f-]{36})\/read$/)) && method === 'POST') {
    if (!(await hasComm(db))) throw new HttpError(501, 'A central de mensagens ainda não está disponível nesta academia.');
    return json(await portalMarkMessageRead(db, me, m[1]));
  }

  throw new HttpError(404, 'Rota não encontrada.');
}

// ---------- Mural de avisos (migração 011, docs/avisos.md) ----------
// A equipe publica; o Portal mostra os avisos no ar para o TIPO de conta (aluno ou responsável). Não existe matrícula em turma: a
// turma do aviso é só referência ("sobre a turma X"), nunca um filtro de quem vê. Sem a tabela, rotas 501 e telas sem o mural.
const NOTICE_AUDIENCES = ['todos', 'alunos', 'responsaveis'], NOTICE_LIST_MAX = 200, NOTICE_PORTAL_MAX = 20;
const NOTICE_FIELDS = ['title', 'body', 'audience', 'class_id', 'pinned', 'starts_on', 'ends_on'];
const noticesSeen = new WeakSet();
async function hasNotices(db) {
  if (noticesSeen.has(db)) return true;
  const r = await first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'notices'");
  if (r) noticesSeen.add(db);
  return !!r;
}
const NOTICE_SELECT = `SELECT n.*, c.name class_name, c.weekday class_weekday, c.start_time class_start, s.name author_name
  FROM notices n LEFT JOIN classes c ON c.id = n.class_id LEFT JOIN staff s ON s.id = n.created_by`;
// Campo ausente no PUT = mantém o atual. Datas são dias locais da academia; sem início = hoje; fim opcional, nunca antes do início.
async function noticeFields(db, b, ex = null) {
  const has = k => Object.prototype.hasOwnProperty.call(b, k), pick = k => has(k) ? b[k] : ex ? ex[k] : undefined;
  const title = str(pick('title'), { min: 2, max: 80, field: 'Título', required: true });
  const text = str(pick('body'), { min: 1, max: 2000, field: 'Texto', required: true });
  const audience = oneOf(pick('audience'), NOTICE_AUDIENCES, 'Público', 'todos');
  const class_id = idOf(pick('class_id'), 'Turma');
  if (class_id && (!ex || class_id !== ex.class_id) && !(await first(db, 'SELECT 1 x FROM classes WHERE id = ? AND active = 1', class_id))) throw new HttpError(404, 'Turma não encontrada.');
  const pinned = flag(pick('pinned'), 'Fixar no topo', 0);
  const starts_on = date(pick('starts_on'), 'Data de início', false, { future: true }) || (ex ? ex.starts_on : todayStr());
  const ends_on = date(pick('ends_on'), 'Data de fim', false, { future: true });
  if (ends_on && ends_on < starts_on) bad('A data de fim não pode ser antes da data de início.');
  if (starts_on > addDays(todayStr(), 366) || (ends_on && ends_on > addDays(todayStr(), 366 * 2))) bad('Datas muito distantes: use até um ano para o início.');
  return { title, body: text, audience, class_id, pinned, starts_on, ends_on };
}
const noticePhase = (n, today) => n.starts_on > today ? 'agendado' : n.ends_on && n.ends_on < today ? 'encerrado' : 'no_ar';
const noticeClass = n => n.class_id && n.class_name ? { id: n.class_id, name: n.class_name, weekday: n.class_weekday, start_time: n.class_start } : null;
function noticeOut(n, me, ownDays, today) {
  const mine = n.created_by === me.id && Date.now() - Date.parse(n.created_at) < ownDays * 864e5;
  return { id: n.id, title: n.title, body: n.body, audience: n.audience, class: noticeClass(n), pinned: !!n.pinned, starts_on: n.starts_on, ends_on: n.ends_on,
    phase: noticePhase(n, today), author: n.author_name || null, created_at: n.created_at, updated_at: n.updated_at, can_edit: me.role === 'admin' || mine };
}

// ---------- Check-in pelo Portal (migração 007) ----------
// Regra aprovada (16/11/2026): o aluno pode SOLICITAR qualquer aula não cancelada da grade de HOJE, de 30 min antes do início até o
// fim. Não existe matrícula em turma; o controle é a decisão do professor. Ponto único: checkinWindow (trocar aqui quando houver matrícula).
const CHECKIN_BEFORE_MIN = 30, CHECKIN_DAY_MAX = 20;
const checkinSeen = new WeakSet();
async function hasCheckin(db) {
  if (checkinSeen.has(db)) return true;
  const r = await first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'checkin_requests'");
  if (r) checkinSeen.add(db);
  return !!r;
}
// Hora atual no fuso da academia, em minutos (o mesmo relógio de todayStr).
function nowMinutes() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return Number(p.hour) * 60 + Number(p.minute);
}
// Carimbo único da decisão: a escrita principal e a auditoria do mesmo batch se reconhecem por ele.
const checkinStamp = () => new Date().toISOString().replace('Z', '') + String(Math.floor(Math.random() * 1e3)).padStart(3, '0') + 'Z';
const checkinSlotOf = it => it.class_id ? 'c:' + it.class_id : 'l:' + it.id;
const hhmm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
function checkinWindow(it, now = nowMinutes()) {
  const s = minutes(it.start_time), e = minutes(it.end_time);
  if (it.status === 'cancelled') return { open: false, phase: 'cancelada' };
  if (now < s - CHECKIN_BEFORE_MIN) return { open: false, phase: 'em_breve', opens_at: hhmm(Math.max(0, s - CHECKIN_BEFORE_MIN)) };
  if (now > e) return { open: false, phase: 'encerrada' };
  return { open: true, phase: now < s ? 'aberta' : 'em_andamento' };
}
// Aulas de hoje do ponto de vista do aluno. Mesma projeção fechada do Portal: sem lista de alunos, contagem, tema ou motivo de cancelamento.
async function checkinSlots(db, sid) {
  const today = todayStr(), A = await agenda(db, today, today), now = nowMinutes();
  const [attended, reqs] = await Promise.all([portalAttendedSet(db, sid, today, today),
    all(db, 'SELECT * FROM checkin_requests WHERE student_id = ? AND date = ? ORDER BY requested_at', sid, today)]);
  const names = new Map((await all(db, 'SELECT id, name FROM classes')).map(c => [c.id, c.name]));
  return A.items.filter(it => it.date === today).map(it => {
    const slot = checkinSlotOf(it), w = checkinWindow(it, now);
    const mine = reqs.filter(r => r.slot === slot), last = mine[mine.length - 1] || null;
    return { slot, class_id: it.class_id || null, lesson_id: it.id || null, name: (it.class_id && names.get(it.class_id)) || 'Aula avulsa',
      start_time: it.start_time, end_time: it.end_time, modality: it.modality ?? null, instructor: it.instructor_name ?? null,
      cancelled: it.status === 'cancelled', ...w, attended: !!(it.id && attended.has(it.id)), request: last };
  });
}
const checkinPick = r => r && portalPick(r, ['id', 'date', 'name', 'start_time', 'end_time', 'status', 'requested_at', 'decided_at']);
async function checkinPortalView(db, sid) {
  const today = todayStr(), slots = await checkinSlots(db, sid);
  const hist = await all(db, `SELECT * FROM checkin_requests WHERE student_id = ? AND date >= ? ORDER BY requested_at DESC LIMIT 20`, sid, addDays(today, -30));
  return {
    today, now: hhmm(nowMinutes()), window_before_min: CHECKIN_BEFORE_MIN,
    slots: slots.map(s => ({ ...portalPick(s, ['slot', 'name', 'start_time', 'end_time', 'modality', 'instructor', 'cancelled', 'open', 'phase', 'opens_at', 'attended']), request: checkinPick(s.request) })),
    // Pendente de um dia que já passou: aparece como "expirada" (nenhum dado muda; o professor ainda pode decidir pela equipe).
    history: hist.map(r => ({ ...checkinPick(r), status: r.status === 'pending' && r.date < today ? 'expired' : r.status }))
  };
}
async function checkinRequest(db, me, sid, b) {
  const slotIn = typeof b.slot === 'string' && b.slot.length <= 80 ? b.slot : bad('Aula inválida.');
  const s = (await checkinSlots(db, sid)).find(x => x.slot === slotIn);
  if (!s) throw new HttpError(404, 'Aula não encontrada na agenda de hoje.');
  if (s.cancelled) throw new HttpError(409, 'Esta aula foi cancelada.');
  if (s.attended) throw new HttpError(409, 'Sua presença nesta aula já está registrada.');
  if (s.request && ['pending', 'confirmed'].includes(s.request.status)) return json(await checkinPortalView(db, sid));   // pedir de novo não duplica
  if (s.phase === 'em_breve') throw new HttpError(409, `O check-in desta aula abre às ${s.opens_at}.`);
  if (!s.open) throw new HttpError(409, 'Esta aula já terminou. Fale com o professor para registrar a presença.');
  const n = (await first(db, 'SELECT count(*) n FROM checkin_requests WHERE student_id = ? AND date = ?', sid, todayStr())).n;
  if (n >= CHECKIN_DAY_MAX) throw new HttpError(429, 'Muitas solicitações hoje. Fale com o professor.');
  const id = uuid();
  try {
    await db.batch([
      db.prepare(`INSERT INTO checkin_requests (id, student_id, account_id, date, class_id, lesson_id, slot, name, start_time, end_time) VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .bind(id, sid, me.id, todayStr(), s.class_id, s.lesson_id, s.slot, s.name, s.start_time, s.end_time),
      audit(db, 'checkin_requested', { target: ['student', sid], detail: { conta: me.id, solicitacao: id } })
    ]);
  } catch (e) {
    // Outra aba ou outro toque criou a mesma solicitação no mesmo instante: o índice único segurou; devolve a que existe.
    if (!/UNIQUE/.test(String(e && e.message))) throw e;
  }
  return json(await checkinPortalView(db, sid), 201);
}

// ---------- Portal do Aluno: projeções de leitura (P4) ----------
// Lista FECHADA de campos por resposta. Nada de: observações, objetivos, contato, data de nascimento, peso, notas de técnica,
// tema/observações de aula, motivo de cancelamento, ids da equipe, quem registrou, outros alunos ou contagens de presentes.
const portalPick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k] ?? null]));
const PORTAL_STUDENT_KEYS = ['id', 'name', 'belt', 'degrees', 'status'];
async function portalInstructors(db, sid) {
  return (await all(db, `SELECT s.name FROM student_instructors i JOIN staff s ON s.id = i.staff_id WHERE i.student_id = ? AND i.ended_at IS NULL AND s.active = 1 ORDER BY i.since`, sid)).map(r => r.name);
}
async function portalAttendedSet(db, sid, from, to) {
  return new Set((await all(db, 'SELECT l.id FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = ? AND l.date BETWEEN ? AND ?', sid, from, to)).map(r => r.id));
}
// Agenda da academia no período, do ponto de vista do aluno: horários, turma, modalidade, nível, professor, se foi cancelada
// e se ELE esteve presente. Sem lista de alunos, "costumam vir", contagem de presentes, tema da aula ou motivo do cancelamento.
async function portalAgenda(db, sid, from, to) {
  const A = await agenda(db, from, to);
  const [attended, classNames] = await Promise.all([portalAttendedSet(db, sid, from, to), all(db, 'SELECT id, name FROM classes').then(r => new Map(r.map(c => [c.id, c.name])))]);
  const items = A.items.map(it => ({
    date: it.date, start_time: it.start_time, end_time: it.end_time,
    name: (it.class_id && classNames.get(it.class_id)) || 'Aula avulsa',      // nunca o tema (title) da aula avulsa: é texto livre da equipe
    modality: it.modality ?? null, level: it.level ?? it.class_level ?? null, instructor: it.instructor_name ?? null,
    status: it.status === 'cancelled' ? 'cancelada' : it.kind === 'lesson' ? 'registrada' : 'prevista', cancel_kind: it.status === 'cancelled' ? it.cancel_kind : null,
    attended: !!(it.id && attended.has(it.id))
  }));
  return { from, to, today: A.today, items };
}
async function portalAttendance(db, sid, from, to) {
  const rows = await all(db, `SELECT l.date, l.start_time, l.end_time, l.modality, c.name class_name FROM attendance a JOIN lessons l ON l.id = a.lesson_id
    LEFT JOIN classes c ON c.id = l.class_id WHERE a.student_id = ? AND l.date BETWEEN ? AND ? ORDER BY l.date DESC, l.start_time DESC LIMIT 500`, sid, from, to);
  const total = (await first(db, 'SELECT count(*) n FROM attendance WHERE student_id = ?', sid)).n;
  return { from, to, total, items: rows.map(r => ({ date: r.date, start_time: r.start_time, end_time: r.end_time, modality: r.modality ?? null, name: r.class_name || 'Aula avulsa' })) };
}
async function portalMetrics(db, sid) {
  const C = await computeAll(db);
  const st = C.students.find(s => s.id === sid);
  if (!st) throw new HttpError(404, 'Aluno não encontrado.');
  return { st, m: st.metrics, today: C.today };
}
const portalNext = n => n ? { kind: n.kind, to_belt: n.to_belt ?? null, to_degrees: n.to_degrees ?? null } : null;
async function portalHome(db, sid) {
  const { st, m, today } = await portalMetrics(db, sid);
  const ag = await portalAgenda(db, sid, today, addDays(today, 13));
  const now = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
  return {
    student: portalPick(st, PORTAL_STUDENT_KEYS), today,
    next_lessons: ag.items.filter(i => i.status !== 'cancelada' && (i.date > today || i.end_time > now)).slice(0, 5),
    attendance: { total: m.classes_total, last_30d: m.classes_last_30d, last: m.last_attendance, weekly_avg: m.weekly_avg },
    progress: { next: portalNext(m.next), pct: m.progress, ready: m.ready },
    instructors: await portalInstructors(db, sid)
  };
}
// Diário de Aulas no Portal. A autorização está na consulta: registro publicado E presença deste aluno naquela aula. Não existe
// matrícula em turma no modelo, então a presença é a única prova de que o aluno participou. Projeção fechada: nunca lessons.title
// (tema interno), lessons.notes, ids da equipe, presentes ou rascunhos.
// Sanitiza orientações do diário para o Portal: preserva observações gerais da turma e eventual nota individual
// do PRÓPRIO aluno (`[Aluno: Nome] ...`), mas descarta no servidor qualquer anotação direcionada a outro aluno.
const normPortalName = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
function sanitizePortalGuidance(guidance, studentName) {
  if (!guidance) return null;
  const meNorm = normPortalName(studentName);
  const kept = [];
  for (const line of String(guidance).split(/\r?\n/)) {
    const m = line.match(/^\s*\[Aluno:\s*(.+?)\]\s*(.*)$/i);
    if (!m) { kept.push(line); continue; }
    if (meNorm && normPortalName(m[1]) === meNorm) {
      const note = m[2].trim();
      if (note) kept.push(`[Nota individual] ${note}`);
    }
  }
  const out = kept.join('\n').trim();
  return out || null;
}
async function portalJournal(db, sid, { from, to, lessonId } = {}) {
  const where = lessonId ? 'l.id = ?' : 'l.date BETWEEN ? AND ?', args = lessonId ? [lessonId] : [from, to];
  const [stu, rows] = await Promise.all([
    first(db, 'SELECT name FROM students WHERE id = ?', sid),
    all(db, `SELECT l.id, l.date, l.start_time, l.end_time, l.modality, c.name class_name, s.name instructor, j.content, j.objective, j.guidance, j.movements, j.published_at
      FROM lesson_journal j JOIN lessons l ON l.id = j.lesson_id JOIN attendance a ON a.lesson_id = l.id AND a.student_id = ?
      LEFT JOIN classes c ON c.id = l.class_id LEFT JOIN staff s ON s.id = l.instructor_id
      WHERE j.published = 1 AND ${where} ORDER BY l.date DESC, l.start_time DESC LIMIT 400`, sid, ...args)
  ]);
  if (!rows.length) return [];
  const stuName = stu ? stu.name : '';
  const techs = await all(db, `SELECT jt.lesson_id, t.name, t.category FROM lesson_journal_techniques jt JOIN techniques t ON t.id = jt.technique_id
    WHERE jt.lesson_id IN (SELECT value FROM json_each(?)) ORDER BY t.category, t.name`, JSON.stringify(rows.map(r => r.id)));
  return rows.map(r => ({ lesson_id: r.id, date: r.date, start_time: r.start_time, end_time: r.end_time, modality: r.modality ?? null, name: r.class_name || 'Aula avulsa',
    instructor: r.instructor ?? null, content: r.content, objective: r.objective ?? null, guidance: sanitizePortalGuidance(r.guidance, stuName), movements: JSON.parse(r.movements || '[]'),
    techniques: techs.filter(t => t.lesson_id === r.id).map(t => ({ name: t.name, category: t.category })), published_at: r.published_at }));
}
// Validação do corpo do diário (equipe). Campos fora da lista = 400.
const JOURNAL_KEYS = ['content', 'objective', 'guidance', 'movements', 'technique_ids', 'published'];
function journalBody(b) {
  const extra = Object.keys(b).filter(k => !JOURNAL_KEYS.includes(k));
  if (extra.length) bad('Campo não permitido: ' + extra[0].slice(0, 40) + '.');
  const txt = (v, max, label, req = false) => { const s = v == null ? '' : String(v).trim(); if (req && s.length < 3) bad(`Escreva ${label} (pelo menos 3 caracteres).`); if (s.length > max) bad(`${cap1(label)} com no máximo ${max} caracteres.`); return s || null; };
  const content = txt(b.content, 4000, 'o conteúdo da aula', true), objective = txt(b.objective, 600, 'o objetivo'), guidance = txt(b.guidance, 2000, 'as orientações');
  if (b.movements !== undefined && !Array.isArray(b.movements)) bad('Movimentos em formato inválido.');
  const movements = (b.movements || []).map(x => String(x ?? '').trim()).filter(Boolean);
  if (movements.length > 20 || movements.some(x => x.length > 80)) bad('Até 20 movimentos, com no máximo 80 caracteres cada.');
  if (b.technique_ids !== undefined && !Array.isArray(b.technique_ids)) bad('Técnicas em formato inválido.');
  const technique_ids = [...new Set((b.technique_ids || []).map(Number))];
  if (technique_ids.length > 40 || technique_ids.some(n => !Number.isInteger(n) || n < 1)) bad('Até 40 técnicas do catálogo.');
  if (b.published !== undefined && typeof b.published !== 'boolean') bad('Publicado deve ser verdadeiro ou falso.');
  return { content, objective, guidance, movements, technique_ids, published: b.published === true };
}
const cap1 = s => s.charAt(0).toUpperCase() + s.slice(1);

async function portalProgress(db, sid) {
  const { st, m } = await portalMetrics(db, sid);
  const promotions = await all(db, 'SELECT date, kind, to_belt, to_degrees FROM promotions WHERE student_id = ? ORDER BY date DESC, created_at DESC LIMIT 100', sid);
  return {
    student: portalPick(st, [...PORTAL_STUDENT_KEYS, 'belt_since', 'degree_since']),
    months_in_belt: m.months_in_belt, classes_since_degree: m.classes_since_degree, classes_since_belt: m.classes_since_belt, training_months: m.training_months,
    next: portalNext(m.next), pct: m.progress, ready: m.ready,
    criteria: m.criteria.map(c => portalPick(c, ['key', 'label', 'current', 'target', 'unit', 'met'])),
    experience: portalPick(m.experience, ['level', 'label']), learning: portalPick(m.learning, ['pct', 'label', 'mastered', 'curriculum_size']),
    promotions: promotions.map(p => portalPick(p, ['date', 'kind', 'to_belt', 'to_degrees']))
  };
}

// ---------- Projeções fechadas de autosserviço do Portal (Turmas, Eventos e Evolução por modalidade) ----------
// Sem dados de outros alunos, sem ids de equipe, sem observações internas, sem contato/PII (birth_date/weight_kg).
async function portalClassesView(db, sid) {
  const [stu, classes, counts, myRows] = await Promise.all([
    first(db, 'SELECT id, status FROM students WHERE id = ?', sid),
    all(db, `SELECT c.id, c.name, c.weekday, c.start_time, c.end_time, c.level, c.modality, c.max_capacity, s.name instructor
      FROM classes c LEFT JOIN staff s ON s.id = c.instructor_id WHERE c.active = 1 ORDER BY c.weekday, c.start_time, c.name`),
    all(db, `SELECT class_id,
      sum(CASE WHEN status = 'enrolled' THEN 1 ELSE 0 END) enrolled,
      sum(CASE WHEN status = 'waitlist' THEN 1 ELSE 0 END) waitlist
      FROM class_enrollments WHERE status IN ('enrolled', 'waitlist') GROUP BY class_id`),
    all(db, `SELECT e.id, e.class_id, e.status, e.waitlist_pos, e.enrolled_at, e.cancelled_at,
      c.name class_name, c.weekday, c.start_time, c.end_time, c.modality, c.level, c.active class_active, s.name instructor
      FROM class_enrollments e JOIN classes c ON c.id = e.class_id LEFT JOIN staff s ON s.id = c.instructor_id
      WHERE e.student_id = ? ORDER BY CASE e.status WHEN 'enrolled' THEN 0 WHEN 'waitlist' THEN 1 ELSE 2 END, c.weekday, c.start_time`, sid)
  ]);
  const cm = new Map(counts.map(r => [r.class_id, r]));
  const wlRows = myRows.filter(r => r.status === 'waitlist');
  const posMap = new Map();
  for (const w of wlRows) {
    const ahead = await first(db, "SELECT count(*) n FROM class_enrollments WHERE class_id = ? AND status = 'waitlist' AND (waitlist_pos < ? OR (waitlist_pos = ? AND enrolled_at <= ?))", w.class_id, w.waitlist_pos, w.waitlist_pos, w.enrolled_at);
    posMap.set(w.id, ahead ? ahead.n : 1);
  }
  const activeByClass = new Map(myRows.filter(r => r.status !== 'cancelled').map(r => [r.class_id, r]));
  const canEnroll = !!stu && stu.status === 'ativo';
  return {
    student_status: stu ? stu.status : 'ativo',
    can_enroll: canEnroll,
    my_enrollments: myRows.filter(r => r.status !== 'cancelled').map(r => ({
      id: r.id, class_id: r.class_id, class_name: r.class_name, weekday: r.weekday, start_time: r.start_time, end_time: r.end_time,
      duration_min: classDurationMin(r), modality: r.modality, level: r.level, instructor: r.instructor ?? null,
      status: r.status, position: r.status === 'waitlist' ? (posMap.get(r.id) || 1) : null, enrolled_at: r.enrolled_at
    })),
    classes: classes.map(c => {
      const ct = cm.get(c.id) || { enrolled: 0, waitlist: 0 };
      const cap = c.max_capacity ?? null;
      const mine = activeByClass.get(c.id) || null;
      return {
        id: c.id, name: c.name, weekday: c.weekday, start_time: c.start_time, end_time: c.end_time,
        duration_min: classDurationMin(c), level: c.level, modality: c.modality, instructor: c.instructor ?? null,
        max_capacity: cap, enrolled_count: ct.enrolled || 0, waitlist_count: ct.waitlist || 0,
        spots_left: cap === null ? null : Math.max(0, cap - (ct.enrolled || 0)),
        is_full: cap !== null && (ct.enrolled || 0) >= cap,
        my_enrollment: mine ? { id: mine.id, status: mine.status, position: mine.status === 'waitlist' ? (posMap.get(mine.id) || 1) : null } : null
      };
    }),
    history: myRows.filter(r => r.status === 'cancelled').slice(0, 15).map(r => ({
      id: r.id, class_name: r.class_name, weekday: r.weekday, start_time: r.start_time, end_time: r.end_time, cancelled_at: r.cancelled_at
    }))
  };
}

async function portalCategoryEligibility(db, ev, cat, stu) {
  try {
    await validateStudentForCategory(db, ev, cat, stu, null);
    return { eligible: true, reason: null, needs_weight: false };
  } catch (e) {
    const msg = e && e.message ? e.message : 'Categoria incompatível.';
    return { eligible: false, reason: msg, needs_weight: /exige peso/i.test(msg) };
  }
}

async function portalEventsView(db, sid) {
  const today = todayStr();
  const [stu, pubEvents, closedEvents, myRegs, myResults] = await Promise.all([
    first(db, 'SELECT id, status, belt, degrees, birth_date, sex, weight_kg FROM students WHERE id = ?', sid),
    all(db, `SELECT e.id, e.name, e.kind, e.description, e.modality, e.location, e.event_date, e.start_time, e.end_time, e.max_participants, e.status, r.name responsible
      FROM events e LEFT JOIN staff r ON r.id = e.responsible_id
      WHERE e.status = 'published' ORDER BY e.event_date ASC, e.start_time ASC`),
    all(db, `SELECT e.id, e.name, e.kind, e.description, e.modality, e.location, e.event_date, e.start_time, e.end_time, e.status, r.name responsible
      FROM events e LEFT JOIN staff r ON r.id = e.responsible_id
      WHERE e.status = 'closed' ORDER BY e.event_date DESC, e.start_time DESC LIMIT 30`),
    all(db, `SELECT r.id, r.event_id, r.category_id, r.status, r.waitlist_pos, r.checked_in, r.registered_at, r.cancelled_at,
      e.name event_name, e.kind event_kind, e.modality event_modality, e.location event_location, e.event_date, e.start_time, e.end_time, e.status event_status,
      c.name category_name, res.id result_id, res.placement result_placement, res.outcome result_outcome
      FROM event_registrations r
      JOIN events e ON e.id = r.event_id
      LEFT JOIN event_categories c ON c.id = r.category_id
      LEFT JOIN event_results res ON res.registration_id = r.id
      WHERE r.student_id = ?
      ORDER BY e.event_date DESC, e.start_time DESC, r.registered_at DESC`, sid),
    all(db, `SELECT res.id, res.event_id, res.placement, res.outcome, res.recorded_at,
      e.name event_name, e.kind event_kind, e.modality event_modality, e.event_date, e.location event_location,
      c.name category_name
      FROM event_results res
      JOIN events e ON e.id = res.event_id
      LEFT JOIN event_categories c ON c.id = res.category_id
      WHERE res.student_id = ?
      ORDER BY e.event_date DESC, res.recorded_at DESC`, sid)
  ]);
  const evIds = pubEvents.map(e => e.id);
  let cats = [], evCounts = [], catCounts = [];
  if (evIds.length) {
    const idJson = JSON.stringify(evIds);
    [cats, evCounts, catCounts] = await Promise.all([
      all(db, `SELECT c.id, c.event_id, c.name, c.modality, c.belt_filter, c.grad_system_id, c.min_age, c.max_age, c.min_weight_kg, c.max_weight_kg, c.sex, c.max_participants, c.position
        FROM event_categories c WHERE c.event_id IN (SELECT value FROM json_each(?)) ORDER BY c.position ASC, c.name ASC`, idJson),
      all(db, `SELECT event_id,
        sum(CASE WHEN status = 'registered' THEN 1 ELSE 0 END) registered,
        sum(CASE WHEN status = 'waitlist' THEN 1 ELSE 0 END) waitlist
        FROM event_registrations WHERE event_id IN (SELECT value FROM json_each(?)) AND status IN ('registered', 'waitlist') GROUP BY event_id`, idJson),
      all(db, `SELECT category_id,
        sum(CASE WHEN status = 'registered' THEN 1 ELSE 0 END) registered,
        sum(CASE WHEN status = 'waitlist' THEN 1 ELSE 0 END) waitlist
        FROM event_registrations WHERE event_id IN (SELECT value FROM json_each(?)) AND category_id IS NOT NULL AND status IN ('registered', 'waitlist') GROUP BY category_id`, idJson)
    ]);
  }
  const ecm = new Map(evCounts.map(r => [r.event_id, r]));
  const ccm = new Map(catCounts.map(r => [r.category_id, r]));
  const activeRegByEv = new Map(myRegs.filter(r => r.status !== 'cancelled').map(r => [r.event_id, r]));
  const wlPosMap = new Map();
  for (const r of myRegs.filter(x => x.status === 'waitlist')) {
    const ahead = await first(db, "SELECT count(*) n FROM event_registrations WHERE event_id = ? AND status = 'waitlist' AND (waitlist_pos < ? OR (waitlist_pos = ? AND registered_at <= ?))", r.event_id, r.waitlist_pos, r.waitlist_pos, r.registered_at);
    wlPosMap.set(r.id, ahead ? ahead.n : 1);
  }
  const canRegister = !!stu && stu.status === 'ativo';
  const eventsOut = [];
  for (const e of pubEvents) {
    const rc = ecm.get(e.id) || { registered: 0, waitlist: 0 };
    const eCats = [];
    for (const c of cats.filter(x => x.event_id === e.id)) {
      const cc = ccm.get(c.id) || { registered: 0, waitlist: 0 };
      const elig = stu ? await portalCategoryEligibility(db, e, c, stu) : { eligible: false, reason: 'Aluno indisponível.', needs_weight: false };
      const cSpots = c.max_participants === null ? null : Math.max(0, c.max_participants - (cc.registered || 0));
      eCats.push({
        id: c.id, name: c.name, modality: c.modality ?? e.modality,
        belt_list: c.belt_filter ? c.belt_filter.split(',').filter(Boolean) : [],
        min_age: c.min_age, max_age: c.max_age, min_weight_kg: c.min_weight_kg, max_weight_kg: c.max_weight_kg, sex: c.sex,
        max_participants: c.max_participants, registered_count: cc.registered || 0, waitlist_count: cc.waitlist || 0,
        spots_left: cSpots, is_full: c.max_participants !== null && (cc.registered || 0) >= c.max_participants,
        eligible: elig.eligible, ineligible_reason: elig.reason, needs_weight: elig.needs_weight
      });
    }
    const mine = activeRegByEv.get(e.id) || null;
    const spots = e.max_participants === null ? null : Math.max(0, e.max_participants - (rc.registered || 0));
    eventsOut.push({
      id: e.id, name: e.name, kind: e.kind, description: e.description ?? null, modality: e.modality, location: e.location ?? null,
      event_date: e.event_date, start_time: e.start_time, end_time: e.end_time ?? null, responsible: e.responsible ?? null,
      max_participants: e.max_participants, registered_count: rc.registered || 0, waitlist_count: rc.waitlist || 0,
      spots_left: spots, is_full: e.max_participants !== null && (rc.registered || 0) >= e.max_participants,
      categories: eCats,
      my_registration: mine ? {
        id: mine.id, category_id: mine.category_id, category_name: mine.category_name ?? null,
        status: mine.status, position: mine.status === 'waitlist' ? (wlPosMap.get(mine.id) || 1) : null,
        checked_in: !!mine.checked_in,
        can_cancel: e.status === 'published' && !mine.checked_in && !mine.result_id,
        result: mine.result_id ? { outcome: mine.result_outcome, placement: mine.result_placement } : null
      } : null
    });
  }
  const gold = myResults.filter(r => r.outcome === 'podium' && r.placement === 1).length;
  const silver = myResults.filter(r => r.outcome === 'podium' && r.placement === 2).length;
  const bronze = myResults.filter(r => r.outcome === 'podium' && r.placement === 3).length;
  return {
    today,
    can_register: canRegister,
    summary: {
      gold, silver, bronze, podiums: gold + silver + bronze,
      total_events: myRegs.filter(r => r.status === 'registered').length,
      active_registrations: myRegs.filter(r => r.status === 'registered' && r.event_status === 'published').length,
      waitlist: myRegs.filter(r => r.status === 'waitlist' && r.event_status === 'published').length,
      checked_in: myRegs.filter(r => r.checked_in === 1).length
    },
    events: eventsOut,
    past_events: closedEvents.map(e => {
      const mine = activeRegByEv.get(e.id) || null;
      return {
        id: e.id, name: e.name, kind: e.kind, description: e.description ?? null, modality: e.modality, location: e.location ?? null,
        event_date: e.event_date, start_time: e.start_time, end_time: e.end_time ?? null, responsible: e.responsible ?? null, status: e.status,
        my_registration: mine ? {
          id: mine.id, category_id: mine.category_id, category_name: mine.category_name ?? null,
          status: mine.status, checked_in: !!mine.checked_in,
          result: mine.result_id ? { outcome: mine.result_outcome, placement: mine.result_placement } : null
        } : null
      };
    }),
    registrations: myRegs.map(r => ({
      id: r.id, event_id: r.event_id, event_name: r.event_name, event_kind: r.event_kind, event_modality: r.event_modality,
      event_location: r.event_location ?? null, event_date: r.event_date, start_time: r.start_time, end_time: r.end_time ?? null,
      event_status: r.event_status, category_name: r.category_name ?? null, status: r.status,
      position: r.status === 'waitlist' ? (wlPosMap.get(r.id) || 1) : null,
      checked_in: !!r.checked_in,
      can_cancel: r.status !== 'cancelled' && r.event_status === 'published' && !r.checked_in && !r.result_id,
      result: r.result_id ? { outcome: r.result_outcome, placement: r.result_placement } : null
    })),
    results: myResults.map(r => ({
      id: r.id, event_id: r.event_id, event_name: r.event_name, event_kind: r.event_kind, event_modality: r.event_modality,
      event_date: r.event_date, event_location: r.event_location ?? null, category_name: r.category_name ?? null,
      outcome: r.outcome, placement: r.placement
    }))
  };
}

async function portalEvolutionView(db, sid) {
  const [attRow, hasGradRow] = await Promise.all([
    first(db, 'SELECT count(*) n FROM attendance WHERE student_id = ?', sid),
    first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'grad_enrollments'")
  ]);
  const official_attendances = attRow ? Number(attRow.n) || 0 : 0;
  if (!hasGradRow) return { official_attendances, trajectories: [], records: [], evaluations: [] };
  const [enrs, recs, evals] = await Promise.all([
    all(db, `SELECT e.id, e.degree, e.since, g.modality, g.name system_name, l.name level_name, l.color, l.color2, l.degrees max_degrees
      FROM grad_enrollments e JOIN grad_systems g ON g.id = e.system_id JOIN grad_levels l ON l.id = e.level_id
      WHERE e.student_id = ? ORDER BY g.modality, g.name`, sid),
    all(db, `SELECT r.effective_date, r.kind, r.to_label, r.to_degree, g.modality, g.name system_name
      FROM grad_records r JOIN grad_systems g ON g.id = r.system_id
      WHERE r.student_id = ? ORDER BY r.effective_date DESC, r.created_at DESC LIMIT 60`, sid),
    all(db, `SELECT v.date, v.scheduled_for, v.status, v.level_label, v.degree, v.result, g.modality, g.name system_name
      FROM grad_evaluations v JOIN grad_systems g ON g.id = v.system_id
      WHERE v.student_id = ? AND v.status IN ('agendada', 'realizada')
      ORDER BY coalesce(v.date, v.scheduled_for) DESC, v.created_at DESC LIMIT 40`, sid)
  ]);
  return {
    official_attendances,
    trajectories: enrs.map(e => ({ modality: e.modality, system: e.system_name, level: e.level_name, degree: e.degree, max_degrees: e.max_degrees, color: e.color, color2: e.color2, since: e.since })),
    records: recs.map(r => ({ date: r.effective_date, kind: r.kind, modality: r.modality, system: r.system_name, level: r.to_label, degree: r.to_degree })),
    evaluations: evals.map(v => ({ date: v.date || v.scheduled_for, status: v.status, modality: v.modality, system: v.system_name, level: v.level_label, degree: v.degree, result: v.result }))
  };
}

// =====================================================================
// Cálculo dos indicadores
// =====================================================================
async function loadCore(db) {
  const [students, att, skills, techniques, rules, classes, risk] = await Promise.all([
    all(db, 'SELECT * FROM students ORDER BY name COLLATE NOCASE'),
    all(db, `SELECT a.student_id, l.id lesson_id, l.date, l.start_time, l.end_time, l.class_id FROM attendance a JOIN lessons l ON l.id = a.lesson_id`),
    all(db, 'SELECT student_id, technique_id, level, updated_at FROM skills'),
    all(db, 'SELECT * FROM techniques ORDER BY category, name'),
    all(db, 'SELECT * FROM rules'),
    all(db, 'SELECT * FROM classes ORDER BY weekday, start_time'),
    first(db, "SELECT value FROM settings WHERE key = 'risk_days'")
  ]);
  // CRM-07: limite de dias sem presença para "em risco" (configuração do administrador; padrão 14).
  return { students, att, skills, techniques, rules: Object.fromEntries(rules.map(r => [r.belt, r])), classes, riskDays: riskDaysOf(risk ? risk.value : null) };
}

const adultEquivalent = belt => KIDS.includes(belt) ? 'branca' : belt;
const curriculumFor = (belt, techniques) => {
  const rank = ADULT.indexOf(adultEquivalent(belt));
  return techniques.filter(t => t.active && ADULT.indexOf(t.min_belt) <= rank);
};

// Sem data de nascimento, a faixa branca não diz se o aluno segue a trilha infantil ou a adulta: devolve undefined
// (próxima faixa "a definir", escolhida pelo instrutor). Faixas infantis já indicam a trilha infantil.
function nextBelt(st, age) {
  if (st.belt === 'preta') return null;
  if (st.belt === 'branca') return age == null ? undefined : age < 16 ? 'cinza' : 'azul';
  if (KIDS.includes(st.belt)) return st.belt !== 'verde' && (age == null || age < 16) ? KIDS[KIDS.indexOf(st.belt) + 1] : 'azul';
  return ADULT[ADULT.indexOf(st.belt) + 1];
}

function studentMetrics(st, core, today, attByStudent, skillsByStudent, lessonTechs, priorImported) {
  const att = (attByStudent.get(st.id) || []).slice().sort((a, b) => a.date < b.date ? -1 : 1);
  const r = core.rules[st.belt] || core.rules.branca;
  const age = ageOn(st.birth_date, today);
  const total = att.length;
  const last = total ? att[total - 1].date : null;
  // Aulas registradas no sistema + aulas informadas de antes do sistema (ex.: aluno antigo cadastrado agora).
  const sinceDegree = att.filter(a => a.date >= st.degree_since).length + (st.imported_classes_degree || 0);
  const sinceBelt = att.filter(a => a.date >= st.belt_since).length + (st.imported_classes_belt || 0);
  const d30 = addDays(today, -30), d84 = addDays(today, -84);
  const last30 = att.filter(a => a.date > d30).length;
  // D7: média por semana desde o início do aluno, com denominador limitado a 12 semanas (aluno novo não é diluído por semanas que não existiram).
  // Semanas = ceil((dias desde o início + 1) / 7), no mínimo 1 (sem divisão por zero; início futuro conta como 1).
  const weeksActive = Math.min(12, Math.max(1, Math.ceil((Math.max(0, daysBetween(st.start_date, today)) + 1) / 7)));
  const weekly = att.filter(a => a.date > d84).length / weeksActive;
  const hours = att.reduce((t, a) => t + Math.max(0, minutes(a.end_time) - minutes(a.start_time)), 0) / 60;
  const trainingMonths = Math.max(0, monthsBetween(st.start_date, today)) + (st.prior_months || 0);
  // Experiência total acompanha toda a trajetória: presenças no sistema + aulas importadas da faixa atual +
  // as importadas das faixas anteriores (guardadas em promotions.from_imported_belt, que a promoção zera no aluno) + experiência anterior.
  const expScore = total + (st.imported_classes_belt || 0) + (priorImported || 0) + (st.prior_months || 0) * 8;
  let expIdx = 0; EXPERIENCE.forEach(([min], i) => { if (expScore >= min) expIdx = i; });

  const sk = skillsByStudent.get(st.id) || new Map();
  const curr = curriculumFor(st.belt, core.techniques);
  const avgLevel = curr.length ? curr.reduce((t, x) => t + (sk.get(x.id)?.level || 0), 0) / curr.length : 0;
  const learningPct = Math.round((avgLevel / 5) * 100);
  let learnIdx = 0; LEARNING.forEach(([min], i) => { if (learningPct >= min) learnIdx = i; });
  const mastered = curr.filter(x => (sk.get(x.id)?.level || 0) >= 3).length;
  const curriculumPct = curr.length ? Math.round((mastered / curr.length) * 100) : 0;

  // Técnicas vistas em aula (por presença) e dificuldades: vistas 2+ vezes e ainda com nível <= 2.
  const seen = new Map();
  for (const a of att) for (const t of lessonTechs.get(a.lesson_id) || []) seen.set(t, (seen.get(t) || 0) + 1);
  const difficulties = [...seen.entries()].filter(([t, n]) => n >= 2 && (sk.get(t)?.level || 0) <= 2)
    .map(([t, n]) => ({ technique_id: t, times_seen: n, level: sk.get(t)?.level || 0 }))
    .sort((a, b) => b.times_seen - a.times_seen);

  // Próxima graduação
  const maxDeg = st.belt === 'preta' ? 6 : 4;
  let next = null;
  const crit = [];
  // `exact` guarda o valor sem arredondar: met e progress usam o exato; `current` (1 casa) é só para exibição.
  const add = (key, label, current, target, unit) => crit.push({ key, label, current: Math.round(current * 10) / 10, target, unit, met: current >= target, exact: current });
  if (st.degrees < maxDeg) {
    next = { kind: 'grau', to_belt: st.belt, to_degrees: st.degrees + 1 };
    add('months', 'Tempo desde o último grau', Math.max(0, monthsBetween(st.degree_since, today)), r.degree_months, 'meses');
    if (r.degree_classes > 0) add('classes', 'Aulas desde o último grau', sinceDegree, r.degree_classes, 'aulas');
  } else {
    const nb = nextBelt(st, age);
    if (nb !== null) {
      next = { kind: 'faixa', to_belt: nb || null, to_degrees: 0 };
      if (nb === undefined) next.choice_needed = true;
      if (r.belt_months != null) add('months', 'Tempo na faixa', Math.max(0, monthsBetween(st.belt_since, today)), r.belt_months, 'meses');
      if (r.belt_classes != null) add('classes', 'Aulas na faixa', sinceBelt, r.belt_classes, 'aulas');
      if (r.curriculum_pct != null) add('curriculum', 'Currículo dominado (nível ≥ 3)', curriculumPct, r.curriculum_pct, '%');
      // Sem data de nascimento o critério de idade não é avaliado (nem bloqueia): o cadastro fica sinalizado.
      const minAge = st.belt === 'branca' && nb === 'cinza' ? KID_MIN_AGE.cinza : nb === 'azul' && KIDS.includes(st.belt) ? 16 : r.next_min_age;
      if (minAge != null && age != null) add('age', 'Idade mínima (IBJJF)', age, minAge, 'anos');
    }
  }
  const progress = crit.length ? Math.round(crit.reduce((t, c) => t + Math.min(1, c.target > 0 ? c.exact / c.target : 1), 0) / crit.length * 100) : 0;
  const ready = !!next && crit.length > 0 && crit.every(c => c.met);
  // D4: início no futuro é dado inválido (a API recusa, mas o banco pode ter vindo de importação): sem ausência calculável, nunca negativa.
  // D4b: sem nenhuma presença a ausência conta desde o início do cadastro, então o aluno novo só entra em risco após 14 dias.
  const startFuture = st.start_date > today;
  const daysAbsent = last ? Math.max(0, daysBetween(last, today)) : startFuture ? null : daysBetween(st.start_date, today);
  return {
    age, needs_profile: !st.birth_date, data_issues: [...(st.birth_date ? [] : ['sem_nascimento']), ...(startFuture ? ['inicio_futuro'] : [])], classes_total: total, last_attendance: last, days_absent: daysAbsent,
    at_risk: st.status === 'ativo' && daysAbsent !== null && daysAbsent >= core.riskDays,   // CRM-07: limite configurável (padrão 14)
    classes_last_30d: last30, weekly_avg: Math.round(weekly * 10) / 10, mat_hours: Math.round(hours * 10) / 10,
    classes_since_degree: sinceDegree, classes_since_belt: sinceBelt,
    months_in_belt: Math.round(Math.max(0, monthsBetween(st.belt_since, today)) * 10) / 10,
    training_months: Math.round(trainingMonths * 10) / 10,
    experience: { score: expScore, in_belt: sinceBelt, level: expIdx + 1, label: EXPERIENCE[expIdx][1], next_at: EXPERIENCE[expIdx + 1]?.[0] ?? null },
    learning: { pct: learningPct, level: learnIdx + 1, label: LEARNING[learnIdx][1], curriculum_size: curr.length, mastered, curriculum_pct: curriculumPct },
    difficulties: difficulties.slice(0, 10),
    techniques_seen: seen.size,
    next, criteria: crit.map(({ exact, ...c }) => c), progress, ready
  };
}

async function computeAll(db) {
  const core = await loadCore(db);
  const today = todayStr();
  const attByStudent = new Map();
  for (const a of core.att) { if (!attByStudent.has(a.student_id)) attByStudent.set(a.student_id, []); attByStudent.get(a.student_id).push(a); }
  const skillsByStudent = new Map();
  for (const s of core.skills) { if (!skillsByStudent.has(s.student_id)) skillsByStudent.set(s.student_id, new Map()); skillsByStudent.get(s.student_id).set(s.technique_id, s); }
  // Data de cada aula vem da própria tabela de aulas: uma aula sem presentes também conta como "técnica ensinada".
  const [lt, lessonRows] = await Promise.all([all(db, 'SELECT lesson_id, technique_id FROM lesson_techniques'), all(db, 'SELECT id, date FROM lessons')]);
  const lessonDate = new Map(lessonRows.map(l => [l.id, l.date]));
  const lessonTechs = new Map();
  for (const x of lt) { if (!lessonTechs.has(x.lesson_id)) lessonTechs.set(x.lesson_id, []); lessonTechs.get(x.lesson_id).push(x.technique_id); }
  // Aulas importadas de faixas anteriores: só graduações de faixa (a de grau não zera imported_classes_belt, contá-la duplicaria).
  const priorImported = new Map((await all(db, "SELECT student_id, SUM(from_imported_belt) n FROM promotions WHERE kind = 'faixa' GROUP BY student_id")).map(r => [r.student_id, r.n || 0]));
  const students = core.students.map(st => ({ ...st, metrics: studentMetrics(st, core, today, attByStudent, skillsByStudent, lessonTechs, priorImported.get(st.id)) }));
  return { core, today, students, attByStudent, skillsByStudent, lessonTechs, lt, lessonDate };
}

async function dashboard(db, C) {
  const { core, today, students } = C;
  const active = students.filter(s => s.status === 'ativo');
  // Só aulas até hoje: uma aula programada para o futuro (Agenda V1) ainda não aconteceu e não entra nas médias nem nos totais.
  const lessons = await all(db, `SELECT l.*, (SELECT count(*) FROM attendance a WHERE a.lesson_id = l.id) n FROM lessons l WHERE l.date > ? AND l.date <= ? ORDER BY l.date`, addDays(today, -7 * 13), today);
  const ws = weekStart(today);
  const weeks = [...Array(12)].map((_, i) => addDays(ws, -7 * (11 - i)));
  const weekly = weeks.map(w => {
    const ls = lessons.filter(l => l.date >= w && l.date < addDays(w, 7));
    const ids = new Set(core.att.filter(a => a.date >= w && a.date < addDays(w, 7)).map(a => a.student_id));
    return { week: w, lessons: ls.length, attendance: ls.reduce((t, l) => t + l.n, 0), unique_students: ids.size };
  });
  const d30 = addDays(today, -30);
  const l30 = lessons.filter(l => l.date > d30);
  // D6: só entra no denominador da média a aula com chamada realizada (marcador roll_called = 1, ou com presentes).
  // Chamada feita com zero presentes conta como aula de presença zero; aula sem chamada (0) e histórico desconhecido (NULL) sem presentes ficam de fora.
  const called = l => l.roll_called === 1 || l.n > 0;
  const avgOf = ls => { const c = ls.filter(called).length; return c ? Math.round(ls.reduce((t, l) => t + l.n, 0) / c * 10) / 10 : 0; };
  const belts = BELTS.map(b => ({ belt: b, count: active.filter(s => s.belt === b).length })).filter(x => x.count);
  // Ocupação por horário fixo (últimas 8 semanas)
  const d56 = addDays(today, -56);
  const occupancy = core.classes.filter(c => c.active).map(c => {
    const ls = lessons.filter(l => l.class_id === c.id && l.date > d56);
    return { class_id: c.id, lessons: ls.length, avg: avgOf(ls) };
  });
  // Presença média por dia da semana e hora
  const heat = {};
  for (const l of lessons.filter(l => l.date > d56)) {
    const wd = new Date(l.date + 'T00:00:00Z').getUTCDay(), h = l.start_time.slice(0, 2);
    const k = `${wd}-${h}`; heat[k] = heat[k] || { weekday: wd, hour: +h, lessons: 0, called: 0, attendance: 0 };
    heat[k].lessons++; heat[k].attendance += l.n; if (called(l)) heat[k].called++;
  }
  const todayWd = new Date(today + 'T00:00:00Z').getUTCDay();
  const todays = core.classes.filter(c => c.active && c.weekday === todayWd).map(c => ({ ...c, lesson: lessons.find(l => l.class_id === c.id && l.date === today) || null }));
  const startMonth = today.slice(0, 8) + '01';
  return {
    today,
    kpis: {
      active_students: active.length,
      new_this_month: active.filter(s => s.start_date >= startMonth && s.start_date <= today).length, // D5: ativos que começaram no mês de referência, sem início futuro
      at_risk: active.filter(s => s.metrics.at_risk).length,
      ready: active.filter(s => s.metrics.ready).length,
      lessons_30d: l30.length,
      avg_per_lesson_30d: avgOf(l30),
      attendance_this_week: weekly[weekly.length - 1].attendance,
      attendance_last_week: weekly[weekly.length - 2].attendance,
      attendance_last_week_same_period: core.att.filter(a => a.date >= addDays(ws, -7) && a.date <= addDays(today, -7)).length
    },
    weekly, belts, occupancy, heat: Object.values(heat).map(({ called: c, ...h }) => ({ ...h, avg: c ? Math.round(h.attendance / c * 10) / 10 : 0 })), todays,
    ready_list: active.filter(s => s.metrics.ready).map(s => s.id),
    near_list: active.filter(s => !s.metrics.ready && s.metrics.progress >= 75).sort((a, b) => b.metrics.progress - a.metrics.progress).slice(0, 8).map(s => s.id),
    risk_list: active.filter(s => s.metrics.at_risk).sort((a, b) => b.metrics.days_absent - a.metrics.days_absent).map(s => s.id)
  };
}

function techniqueStats(C) {
  const { core, lt, skillsByStudent, today, lessonDate: lessonsById } = C;
  return core.techniques.map(t => {
    const taught = lt.filter(x => x.technique_id === t.id);
    const levels = [];
    for (const [, m] of skillsByStudent) { const s = m.get(t.id); if (s) levels.push(s.level); }
    const dates = taught.map(x => lessonsById.get(x.lesson_id)).filter(Boolean).sort();
    return {
      ...t, times_taught: taught.length, last_taught: dates.length ? dates[dates.length - 1] : null,
      taught_90d: dates.filter(d => d > addDays(today, -90)).length,
      assessed: levels.length, avg_level: levels.length ? Math.round(levels.reduce((a, b) => a + b, 0) / levels.length * 10) / 10 : null,
      proficient: levels.filter(l => l >= 3).length
    };
  });
}

// =====================================================================
// Rotas
// =====================================================================
// Campos que mudam a contagem para graduação: depois do cadastro, só o administrador corrige.
const GRADUATION_FIELDS = ['belt_since', 'degree_since', 'imported_classes_belt', 'imported_classes_degree'];
const STUDENT_FIELDS = async (b, existing, canFixGraduation = true) => {
  if (existing && !canFixGraduation) {
    for (const k of GRADUATION_FIELDS) if (b[k] !== undefined && b[k] !== '' && String(b[k]) !== String(existing[k])) throw new HttpError(403, 'Só o administrador corrige datas de graduação e aulas anteriores ao sistema.');
  }
  const today = todayStr();
  const o = {
    name: str(b.name, { min: 2, max: 80, field: 'Nome', required: true }),
    nickname: str(b.nickname, { max: 40, field: 'Apelido' }),
    birth_date: date(b.birth_date, 'Data de nascimento'),
    sex: oneOf(b.sex || null, ['m', 'f', 'x', null], 'Sexo', null),
    phone: str(b.phone, { max: 30, field: 'Telefone' }),
    email: b.email ? checkEmail(b.email) : null,
    start_date: date(b.start_date || (existing ? existing.start_date : today), 'Data de início', true),
    prior_months: int(b.prior_months ?? 0, 0, 600, 'Experiência anterior (meses)') ?? 0,
    weight_kg: real(b.weight_kg, 10, 250, 'Peso'),
    status: oneOf(b.status, ['ativo', 'trancado', 'inativo'], 'Situação', 'ativo'),
    goals: str(b.goals, { max: 500, field: 'Objetivos' }),
    notes: str(b.notes, { max: 2000, field: 'Observações' })
  };
  if (o.birth_date && (ageOn(o.birth_date, today) < 3 || ageOn(o.birth_date, today) > 100)) bad('Confira a data de nascimento.');
  if (!existing) {
    o.belt = oneOf(b.belt, BELTS, 'Faixa', 'branca');
    o.degrees = int(b.degrees ?? 0, 0, o.belt === 'preta' ? 6 : 4, 'Graus') ?? 0;
    o.belt_since = date(b.belt_since || o.start_date, 'Data da faixa atual', true);
    o.degree_since = date(b.degree_since || o.belt_since, 'Data do último grau', true);
    if (o.degree_since < o.belt_since) bad('O último grau não pode ser anterior à faixa atual.');
  }
  if (b.imported_classes_belt !== undefined || !existing) {
    o.imported_classes_belt = int(b.imported_classes_belt || 0, 0, 5000, 'Aulas na faixa antes do sistema');
    o.imported_classes_degree = int(b.imported_classes_degree || 0, 0, 5000, 'Aulas desde o último grau antes do sistema');
    if (o.imported_classes_degree > o.imported_classes_belt) bad('As aulas desde o último grau não podem ser mais que as aulas na faixa.');
  }
  if (existing && (b.belt_since !== undefined || b.degree_since !== undefined)) {
    // Correção de datas de graduação (ex.: aluno importado)
    o.belt_since = date(b.belt_since || existing.belt_since, 'Data da faixa atual', true);
    o.degree_since = date(b.degree_since || existing.degree_since, 'Data do último grau', true);
    if (o.degree_since < o.belt_since) bad('O último grau não pode ser anterior à faixa atual.');
  }
  return o;
};

const timeToMin = t => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };
const minToTime = n => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
const classDurationMin = c => (c && isTime(c.start_time) && isTime(c.end_time)) ? Math.max(0, timeToMin(c.end_time) - timeToMin(c.start_time)) : null;

const enrollSeen = new WeakSet();
async function hasEnrollments(db) {
  if (enrollSeen.has(db)) return true;
  const r = await first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'class_enrollments'");
  if (r) enrollSeen.add(db);
  return !!r;
}

const CLASS_FIELDS = b => {
  const start_time = b.start_time;
  if (!isTime(start_time)) bad('Informe o horário de início no formato HH:MM.');
  const durIn = b.duration_min === undefined || b.duration_min === null || b.duration_min === '' ? null : int(b.duration_min, 15, 360, 'Duração (minutos)', true);
  let end_time = b.end_time;
  if ((!end_time || end_time === '') && durIn !== null) {
    const endMin = timeToMin(start_time) + durIn;
    if (endMin > 23 * 60 + 59) bad('O horário de término ultrapassa 23:59.');
    end_time = minToTime(endMin);
  }
  if (!isTime(end_time)) bad('Informe os horários no formato HH:MM.');
  if (end_time <= start_time) bad('O horário de término deve ser depois do início.');
  if (durIn !== null && (timeToMin(end_time) - timeToMin(start_time)) !== durIn) bad('A duração informada não confere com o horário de início e término.');
  const max_capacity = b.max_capacity === undefined || b.max_capacity === null || b.max_capacity === '' ? null : int(b.max_capacity, 1, 500, 'Capacidade máxima', true);
  const o = {
    name: str(b.name, { min: 2, max: 60, field: 'Nome da turma', required: true }),
    weekday: int(b.weekday, 0, 6, 'Dia da semana', true),
    start_time, end_time,
    level: oneOf(b.level, ['todos', 'iniciante', 'intermediario', 'avancado', 'kids', 'competicao'], 'Nível', 'todos'),
    modality: oneOf(b.modality, ['gi', 'nogi', 'livre'], 'Modalidade', 'gi'),
    instructor_id: idOf(b.instructor_id, 'Instrutor'),
    active: flag(b.active, 'Ativo', 1),
    max_capacity
  };
  return o;
};

async function classCountsMap(db) {
  if (!(await hasEnrollments(db))) return { counts: new Map(), enrolledIds: new Map() };
  const rows = await all(db, "SELECT class_id, student_id, status FROM class_enrollments WHERE status IN ('enrolled', 'waitlist') ORDER BY enrolled_at, id");
  const counts = new Map(), enrolledIds = new Map();
  for (const r of rows) {
    const c = counts.get(r.class_id) || { enrolled: 0, waitlist: 0 };
    if (r.status === 'enrolled') {
      c.enrolled++;
      const arr = enrolledIds.get(r.class_id) || []; arr.push(r.student_id); enrolledIds.set(r.class_id, arr);
    } else c.waitlist++;
    counts.set(r.class_id, c);
  }
  return { counts, enrolledIds };
}

function attachClassMetrics(c, counts, enrolledIds = null) {
  const ct = counts.get(c.id) || { enrolled: 0, waitlist: 0 };
  const cap = c.max_capacity ?? null;
  const spots = cap === null ? null : Math.max(0, cap - ct.enrolled);
  const out = { ...c, max_capacity: cap, duration_min: classDurationMin(c), enrolled_count: ct.enrolled, waitlist_count: ct.waitlist, spots_left: spots, is_full: cap !== null && ct.enrolled >= cap };
  if (enrolledIds) out.enrolled_ids = enrolledIds.get(c.id) || [];
  return out;
}

async function checkClassInstructorConflict(db, o, excludeId = '') {
  if (!o.active || !o.instructor_id) return;
  const clash = await first(db, `SELECT id, name, start_time, end_time FROM classes
    WHERE active = 1 AND instructor_id = ? AND weekday = ? AND id <> ? AND start_time < ? AND end_time > ? ORDER BY start_time LIMIT 1`,
    o.instructor_id, o.weekday, excludeId, o.end_time, o.start_time);
  if (clash) throw new HttpError(409, `Este professor já tem outra turma ativa neste dia (${clash.name}, ${clash.start_time}–${clash.end_time}).`);
}

async function checkClassStudentsConflict(db, classId, o) {
  if (!o.active || !(await hasEnrollments(db))) return;
  const clash = await first(db, `SELECT count(DISTINCT e1.student_id) n FROM class_enrollments e1
    JOIN class_enrollments e2 ON e2.student_id = e1.student_id AND e2.status = 'enrolled' AND e2.class_id <> e1.class_id
    JOIN classes c2 ON c2.id = e2.class_id AND c2.active = 1
    WHERE e1.class_id = ? AND e1.status = 'enrolled' AND c2.weekday = ? AND c2.start_time < ? AND c2.end_time > ?`,
    classId, o.weekday, o.end_time, o.start_time);
  if (clash && clash.n > 0) throw new HttpError(409, `Não foi possível alterar o horário: ${clash.n} aluno${clash.n === 1 ? '' : 's'} matriculado${clash.n === 1 ? '' : 's'} já ${clash.n === 1 ? 'tem' : 'têm'} outra turma neste dia e horário.`);
}

// Decisão 2A: a equipe (inclusive o professor) vê só o FATO de o aluno ter mensalidade vencida em aberto, como alerta discreto no
// check-in e na chamada. Nunca valor, quantidade ou detalhe; o check-in NÃO é bloqueado. Sem o módulo financeiro, ninguém tem pendência.
async function finPendingIds(db, ids) {
  const uniq = [...new Set(ids.filter(Boolean))];
  if (!uniq.length || !(await hasFin(db))) return new Set();
  const rows = await all(db, `SELECT DISTINCT c.student_id FROM fin_charges c WHERE c.cancelled_at IS NULL
      AND c.paid_cents < (c.amount_cents - c.discount_cents + c.surcharge_cents) AND c.due_date < ? AND c.student_id IN (${uniq.map(() => '?').join(', ')})`, todayStr(), ...uniq);
  return new Set(rows.map(r => r.student_id));
}
async function classDetailView(db, classId) {
  const c = await first(db, 'SELECT c.*, s.name instructor_name FROM classes c LEFT JOIN staff s ON s.id = c.instructor_id WHERE c.id = ?', classId);
  if (!c) throw new HttpError(404, 'Turma não encontrada.');
  const ext = await hasEnrollments(db);
  if (!ext) return { class: attachClassMetrics(c, new Map()), enrolled: [], waitlist: [], cancelled: [], capabilities: { enrollments: false } };
  const rows = await all(db, `SELECT e.id, e.class_id, e.student_id, e.status, e.waitlist_pos, e.notes, e.enrolled_at, e.cancelled_at,
    st.name student_name, st.nickname student_nickname, st.belt student_belt, st.degrees student_degrees, st.status student_status,
    eb.name enrolled_by_name, cb.name cancelled_by_name
    FROM class_enrollments e
    JOIN students st ON st.id = e.student_id
    LEFT JOIN staff eb ON eb.id = e.enrolled_by
    LEFT JOIN staff cb ON cb.id = e.cancelled_by
    WHERE e.class_id = ?
    ORDER BY CASE e.status WHEN 'enrolled' THEN 0 WHEN 'waitlist' THEN 1 ELSE 2 END, COALESCE(e.waitlist_pos, 999999), e.enrolled_at ASC, e.cancelled_at DESC`, classId);
  const finP = await finPendingIds(db, rows.filter(r => r.status !== 'cancelled').map(r => r.student_id));
  for (const r of rows) r.fin_pending = finP.has(r.student_id);
  const enrolled = rows.filter(r => r.status === 'enrolled');
  const waitlist = rows.filter(r => r.status === 'waitlist').map((r, i) => ({ ...r, position: i + 1 }));
  const cancelled = rows.filter(r => r.status === 'cancelled').sort((a, b) => String(b.cancelled_at || '').localeCompare(String(a.cancelled_at || ''))).slice(0, 20);
  const counts = new Map([[c.id, { enrolled: enrolled.length, waitlist: waitlist.length }]]);
  return { class: attachClassMetrics(c, counts), enrolled, waitlist, cancelled, capabilities: { enrollments: true } };
}

// Estado de uma chamada (campos da aula e listas de presença e técnicas): usado na edição e, sem o texto livre (lessonForAudit), na auditoria.
async function lessonSnapshot(db, id) {
  const l = await first(db, 'SELECT id, class_id, date, start_time, end_time, modality, title, notes, instructor_id, created_by, created_at, roll_called FROM lessons WHERE id = ?', id);
  if (!l) return null;
  l.student_ids = (await all(db, 'SELECT student_id FROM attendance WHERE lesson_id = ? ORDER BY student_id', id)).map(r => r.student_id);
  l.technique_ids = (await all(db, 'SELECT technique_id FROM lesson_techniques WHERE lesson_id = ? ORDER BY technique_id', id)).map(r => r.technique_id);
  return l;
}

// Agenda V1: cancelamento, feriado e reposição vivem em agenda_exceptions (migração 004, db/migrations/004_agenda_cancelamento.sql).
// Enquanto a tabela não existir o recurso fica desligado (rotas respondem 501, a agenda funciona como antes). Só o "sim" é lembrado.
const agExtSeen = new WeakSet();
async function hasAgendaExt(db) {
  if (agExtSeen.has(db)) return true;
  const r = await first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'agenda_exceptions'");
  if (r) agExtSeen.add(db);
  return !!r;
}
const activeException = (db, lessonId, classId, date) => first(db, `SELECT * FROM agenda_exceptions WHERE restored_at IS NULL AND (
  (lesson_id IS NOT NULL AND lesson_id = ?) OR (lesson_id IS NULL AND class_id IS NOT NULL AND class_id = ? AND date = ?) OR (kind = 'holiday' AND date = ?)) LIMIT 1`, lessonId || '', classId || '', date, date);

const instructorExists = async (db, id) => { if (id && !(await first(db, 'SELECT id FROM staff WHERE id = ?', id))) bad('Instrutor não encontrado.'); };

async function saveLesson(db, staff, b, id, isFree = false) {
  // Tipos e formatos conferidos antes de qualquer consulta (V7).
  const classIn = idOf(b.class_id, 'Turma'), instructorIn = idOf(b.instructor_id, 'Instrutor');
  const studentIds = [...new Set(list(b.student_ids, 'Alunos da chamada').map(s => idOf(s, 'Aluno da chamada', true)))];
  const requestedTechs = [...new Set(list(b.technique_ids, 'Técnicas da aula').map(t => int(t, 1, 1e9, 'Técnica da aula', true)))];
  // Edição: o estado anterior vem do banco (nunca do cliente) e vai para a auditoria no mesmo batch da alteração.
  const before = id ? await lessonSnapshot(db, id) : null;
  if (id && !before) throw new HttpError(404, 'Aula não encontrada.');
  if (isFree && (requestedTechs.length || b.notes)) throw paidFeature();
  const techIds = isFree ? before?.technique_ids || [] : requestedTechs;
  const ext = await hasAgendaExt(db);
  const cls = classIn ? await first(db, 'SELECT * FROM classes WHERE id = ?', classIn) : null;
  if (classIn && !cls) bad('Turma não encontrada.');
  const o = {
    class_id: cls ? cls.id : null,
    // Agenda V1: a aula pode ser programada para uma data futura (sem chamada). Limite de um ano à frente.
    date: date(b.date, 'Data da aula', true, { future: true }),
    start_time: b.start_time || (cls && cls.start_time), end_time: b.end_time || (cls && cls.end_time),
    modality: oneOf(b.modality, ['gi', 'nogi', 'livre'], 'Modalidade', cls ? cls.modality : 'gi'),
    title: str(b.title, { max: 120, field: 'Tema da aula' }),
    notes: isFree ? before?.notes || null : str(b.notes, { max: 2000, field: 'Observações' }),
    // Na edição, sem instrutor informado, o responsável registrado é mantido (corrigir a chamada de outra pessoa não troca o responsável).
    instructor_id: instructorIn || (before ? before.instructor_id : (cls && cls.instructor_id) || staff.id)
  };
  if (!isTime(o.start_time) || !isTime(o.end_time) || o.end_time <= o.start_time) bad('Horário da aula inválido.');
  if (studentIds.length > LESSON_STUDENTS_MAX) bad(`A chamada aceita no máximo ${LESSON_STUDENTS_MAX} alunos.`);
  if (techIds.length > LESSON_TECHS_MAX) bad(`A aula aceita no máximo ${LESSON_TECHS_MAX} técnicas.`);
  const sJson = JSON.stringify(studentIds), tJson = JSON.stringify(techIds);
  // Uma consulta confere alunos e técnicas de uma vez (antes: uma consulta com um parâmetro por item).
  if (studentIds.length || techIds.length) {
    const f = await first(db, 'SELECT (SELECT count(*) FROM students WHERE id IN (SELECT value FROM json_each(?))) s, (SELECT count(*) FROM techniques WHERE id IN (SELECT value FROM json_each(?))) t', sJson, tJson);
    if (f.s !== studentIds.length) bad('Algum aluno da chamada não existe.');
    if (f.t !== techIds.length) bad('Alguma técnica não existe.');
  }
  if (instructorIn && !(await first(db, 'SELECT id FROM staff WHERE id = ?', instructorIn))) bad('Instrutor não encontrado.');
  if (o.date > addDays(todayStr(), AGENDA_AHEAD_DAYS)) bad('A data da aula está longe demais no futuro.');
  if (o.class_id) {
    const dup = await first(db, 'SELECT id FROM lessons WHERE class_id = ? AND date = ? AND id <> ?', o.class_id, o.date, id || '');
    if (dup) throw new HttpError(409, 'Já existe uma chamada desta turma neste dia.');
  }
  // Agenda V1: o mesmo professor não dá duas aulas ao mesmo tempo. Aula nova: vale quando o professor foi escolhido (ou veio da turma).
  // Aula editada: vale quando data, horário ou professor mudaram (corrigir a chamada de uma aula antiga nunca é bloqueado por um conflito
  // que já existia). Quando ninguém foi escolhido o responsável é quem registrou, o que não é uma escala de trabalho e não conflita.
  const deliberate = !!(instructorIn || (cls && cls.instructor_id));
  const moved = !!before && (before.date !== o.date || before.start_time !== o.start_time || before.end_time !== o.end_time || before.instructor_id !== o.instructor_id);
  if (o.instructor_id && (before ? moved : (deliberate || o.date > todayStr()))) {   // aula de dia futuro é sempre agendamento: sempre conferida (mesma regra da trava do banco)
    const live = ext ? ' AND NOT EXISTS (SELECT 1 FROM agenda_exceptions x WHERE x.lesson_id = lessons.id AND x.restored_at IS NULL)' : '';   // aula cancelada não ocupa o professor
    const clash = await first(db, 'SELECT start_time, end_time FROM lessons WHERE instructor_id = ? AND date = ? AND id <> ? AND start_time < ? AND end_time > ?' + live + ' ORDER BY start_time LIMIT 1', o.instructor_id, o.date, id || '', o.end_time, o.start_time);
    if (clash) throw new HttpError(409, `O professor já tem aula neste dia, das ${clash.start_time} às ${clash.end_time}.`);
  }
  // D6: marcador de chamada. Com presentes a chamada foi feita. Sem presentes: o valor informado (true = chamada feita, ninguém veio;
  // false = sem chamada); se não informado, aula nova começa "sem chamada" (0) e aula existente mantém o estado (inclusive desconhecido, NULL).
  const rollIn = b.roll_called === undefined || b.roll_called === null ? null : typeof b.roll_called === 'boolean' ? (b.roll_called ? 1 : 0) : bad('Chamada inválida.');
  if (rollIn === 0 && studentIds.length) bad('Há alunos presentes: a chamada não pode ser marcada como não realizada.');
  const roll = studentIds.length ? 1 : rollIn !== null ? rollIn : id ? before.roll_called : 0;
  // Presença é um fato que já aconteceu: aula futura não aceita chamada.
  if (isFree && o.date > todayStr()) throw paidFeature();
  if (o.date > todayStr() && (studentIds.length || roll === 1)) bad('Aula futura não pode ter chamada.');
  // Aula cancelada (ou dia de feriado) não recebe chamada: restaurar primeiro. Presença já registrada nunca é apagada por isso.
  const realized = !!before && (before.roll_called === 1 || before.student_ids.length > 0);   // aula já realizada: corrigir a chamada nunca é bloqueado
  if ((studentIds.length || roll === 1) && ext && !realized && await activeException(db, id, o.class_id, o.date)) throw new HttpError(409, 'Esta aula está cancelada. Restaure a aula antes de registrar a chamada.');
  const stmts = [];
  if (id) {
    stmts.push(db.prepare('UPDATE lessons SET class_id=?, date=?, start_time=?, end_time=?, modality=?, title=?, notes=?, instructor_id=?, roll_called=? WHERE id=?')
      .bind(o.class_id, o.date, o.start_time, o.end_time, o.modality, o.title, o.notes, o.instructor_id, roll, id));
    stmts.push(db.prepare('DELETE FROM attendance WHERE lesson_id = ?').bind(id));
    if (!isFree) stmts.push(db.prepare('DELETE FROM lesson_techniques WHERE lesson_id = ?').bind(id));
    // Só registra se a aula ainda existe no momento do batch (excluída no meio do caminho: o UPDATE não muda nada e não há evento).
    stmts.push(audit(db, 'lesson_updated', { actor: staff.id, target: ['lesson', id], detail: { lesson_id: id, before: lessonForAudit(before),
      after: { ...lessonForAudit(o), roll_called: roll, student_ids: studentIds.slice().sort(), technique_ids: techIds.slice().sort((x, y) => x - y) } } },
      { where: 'EXISTS (SELECT 1 FROM lessons WHERE id = ?)', params: [id] }));
  } else {
    id = uuid();
    stmts.push(db.prepare('INSERT INTO lessons (id, class_id, date, start_time, end_time, modality, title, notes, instructor_id, created_by, roll_called) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .bind(id, o.class_id, o.date, o.start_time, o.end_time, o.modality, o.title, o.notes, o.instructor_id, staff.id, roll));
    stmts.push(audit(db, 'lesson_created', { actor: staff.id, target: ['lesson', id], detail: { turma: o.class_id, data: o.date, alunos: studentIds.length, tecnicas: techIds.length, chamada: roll } }));
  }
  // Presenças, técnicas e "vista em aula" em 3 comandos fixos, qualquer que seja o tamanho das listas (antes: 1 comando
  // por aluno + 1 por técnica + 1 por aluno x técnica). Mesmo resultado: quem estava na aula passa a ter cada técnica
  // como "vista em aula" (nível 1), sem rebaixar ninguém.
  if (studentIds.length) stmts.push(db.prepare('INSERT INTO attendance (lesson_id, student_id) SELECT ?, value FROM json_each(?)').bind(id, sJson));
  if (!isFree && techIds.length) stmts.push(db.prepare('INSERT INTO lesson_techniques (lesson_id, technique_id) SELECT ?, value FROM json_each(?)').bind(id, tJson));
  if (!isFree && studentIds.length && techIds.length) stmts.push(db.prepare(`INSERT INTO skills (student_id, technique_id, level, updated_by)
      SELECT s.value, t.value, 1, ? FROM json_each(?) s, json_each(?) t WHERE true
      ON CONFLICT (student_id, technique_id) DO UPDATE SET level = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = excluded.updated_by WHERE skills.level < 1`).bind(staff.id, sJson, tJson));
  try { await db.batch(stmts); }
  catch (e) {
    // Trava do banco (migração 004): uma requisição simultânea ocupou o professor entre a conferência acima e a gravação.
    if (/conflito_professor/.test(String(e && e.message))) throw new HttpError(409, 'O professor já tem aula neste horário.');
    throw e;
  }
  return id;
}

// Agenda V1: aulas de um período. Mistura as aulas gravadas (lessons) com as ocorrências previstas pelos horários fixos (classes)
// que ainda não têm aula gravada. A recorrência semanal é a própria grade: nada é gerado nem gravado em massa.
async function agenda(db, from, to) {
  const today = todayStr();
  const [classes, lessons, regs] = await Promise.all([
    all(db, 'SELECT c.*, s.name instructor_name FROM classes c LEFT JOIN staff s ON s.id = c.instructor_id WHERE c.active = 1'),
    all(db, `SELECT l.id, l.class_id, l.date, l.start_time, l.end_time, l.modality, l.title, l.instructor_id, l.created_by, l.created_at, l.roll_called,
      c.name class_name, c.level class_level, s.name instructor_name, (SELECT count(*) FROM attendance a WHERE a.lesson_id = l.id) attendees
      FROM lessons l LEFT JOIN classes c ON c.id = l.class_id LEFT JOIN staff s ON s.id = l.instructor_id WHERE l.date BETWEEN ? AND ? ORDER BY l.date, l.start_time LIMIT 1000`, from, to),
    // "Costumam vir": alunos ativos com 2 ou mais presenças na turma nas últimas 8 semanas (para a chamada começar pelos prováveis).
    all(db, `SELECT l.class_id, a.student_id, count(*) n FROM attendance a JOIN lessons l ON l.id = a.lesson_id JOIN students st ON st.id = a.student_id
      WHERE l.class_id IS NOT NULL AND l.date > ? AND st.status = 'ativo' GROUP BY l.class_id, a.student_id HAVING count(*) >= 2 ORDER BY l.class_id, n DESC, a.student_id`, addDays(today, -56))
  ]);
  const items = lessons.map(l => ({ kind: 'lesson', ...l, name: l.class_name || l.title || 'Aula avulsa', class_name: undefined }));
  const have = new Set(lessons.filter(l => l.class_id).map(l => l.class_id + '|' + l.date));
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const wd = new Date(d + 'T00:00:00Z').getUTCDay();
    for (const c of classes) {
      // Só a partir do dia em que a turma foi cadastrada (no fuso da academia): a grade de hoje não reescreve o passado.
      if (c.weekday !== wd || have.has(c.id + '|' + d) || isoToLocalDate(c.created_at) > d) continue;
      items.push({ kind: 'planned', class_id: c.id, date: d, start_time: c.start_time, end_time: c.end_time, modality: c.modality, level: c.level,
        instructor_id: c.instructor_id, instructor_name: c.instructor_name, name: c.name });
    }
  }
  const hasEnr = await hasEnrollments(db);
  if (hasEnr) {
    const { counts } = await classCountsMap(db);
    const clsMap = new Map(classes.map(c => [c.id, c]));
    for (const it of items) {
      if (!it.class_id) continue;
      const cl = clsMap.get(it.class_id);
      const ct = counts.get(it.class_id) || { enrolled: 0, waitlist: 0 };
      const cap = cl ? (cl.max_capacity ?? null) : null;
      it.max_capacity = cap;
      it.enrolled_count = ct.enrolled;
      it.waitlist_count = ct.waitlist;
      it.spots_left = cap === null ? null : Math.max(0, cap - ct.enrolled);
      it.is_full = cap !== null && ct.enrolled >= cap;
    }
  }
  items.sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time));
  // Cancelamentos, feriados e reposições (só com a migração 004). Aula que já tem chamada continua "realizada": a presença prevalece.
  const ext = await hasAgendaExt(db);
  if (ext) {
    const exc = await all(db, 'SELECT * FROM agenda_exceptions WHERE restored_at IS NULL AND date BETWEEN ? AND ?', from, to);
    const byLesson = new Map(exc.filter(x => x.lesson_id).map(x => [x.lesson_id, x])), byClass = new Map(exc.filter(x => !x.lesson_id && x.class_id).map(x => [x.class_id + '|' + x.date, x]));
    const holiday = new Map(exc.filter(x => x.kind === 'holiday').map(x => [x.date, x]));
    const makeups = new Map((await all(db, `SELECT makeup_lesson_id, date FROM agenda_exceptions WHERE makeup_lesson_id IS NOT NULL AND restored_at IS NULL
      AND makeup_lesson_id IN (SELECT id FROM lessons WHERE date BETWEEN ? AND ?)`, from, to)).map(x => [x.makeup_lesson_id, x.date]));
    for (const it of items) {
      const realized = it.kind === 'lesson' && (it.roll_called === 1 || it.attendees > 0);
      const x = !realized && ((it.id && byLesson.get(it.id)) || (!it.id && byClass.get(it.class_id + '|' + it.date)) || holiday.get(it.date));
      if (x) { it.status = 'cancelled'; it.cancel_kind = x.kind; it.cancel_reason = x.reason; it.exception_id = x.id; if (x.makeup_lesson_id) it.makeup_lesson_id = x.makeup_lesson_id; }
      if (it.id && makeups.has(it.id)) it.makeup_of_date = makeups.get(it.id);
    }
  }
  // Conflito: o mesmo professor em duas aulas que se sobrepõem no mesmo dia (aula cancelada não ocupa o professor).
  const byDay = new Map();
  for (const it of items) if (it.instructor_id && it.status !== 'cancelled') { const k = it.date + '|' + it.instructor_id; if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(it); }
  for (const arr of byDay.values()) for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++)
    if (arr[i].start_time < arr[j].end_time && arr[j].start_time < arr[i].end_time) arr[i].conflict = arr[j].conflict = true;
  const regulars = {};
  for (const r of regs) { const a = regulars[r.class_id] || (regulars[r.class_id] = []); if (a.length < 40) a.push(r.student_id); }
  return { from, to, today, items, regulars, capabilities: { cancel: ext } };
}

async function lessonOut(db, id, isFree = false) {
  const l = await first(db, 'SELECT * FROM lessons WHERE id = ?', id);
  if (!l) throw new HttpError(404, 'Aula não encontrada.');
  l.student_ids = (await all(db, 'SELECT student_id FROM attendance WHERE lesson_id = ?', id)).map(r => r.student_id);
  l.technique_ids = isFree ? [] : (await all(db, 'SELECT technique_id FROM lesson_techniques WHERE lesson_id = ?', id)).map(r => r.technique_id);
  if (isFree) delete l.notes;
  return l;
}

function freeStudent({ metrics, notes, ...student }) {
  const { age, classes_total, weekly_avg, last_attendance } = metrics;
  return { ...student, metrics: { age, classes_total, weekly_avg, last_attendance } };
}

async function studentDetail(db, id, isFree = false) {
  const C = await computeAll(db);
  const st = C.students.find(s => s.id === id);
  if (!st) throw new HttpError(404, 'Aluno não encontrado.');
  const lessons = await all(db, `SELECT l.id, l.date, l.start_time, l.end_time, l.title, l.modality, c.name class_name
    FROM attendance a JOIN lessons l ON l.id = a.lesson_id LEFT JOIN classes c ON c.id = l.class_id WHERE a.student_id = ? ORDER BY l.date DESC, l.start_time DESC`, id);
  const promotions = await all(db, `SELECT p.*, s.name staff_name FROM promotions p LEFT JOIN staff s ON s.id = p.staff_id WHERE p.student_id = ? ORDER BY p.date DESC, p.created_at DESC`, id);
  const skills = await all(db, 'SELECT technique_id, level, note, updated_at FROM skills WHERE student_id = ?', id);
  const history = await all(db, 'SELECT technique_id, level, at FROM skill_history WHERE student_id = ? ORDER BY at DESC LIMIT 60', id);
  const ws = weekStart(C.today);
  const weeks = [...Array(26)].map((_, i) => addDays(ws, -7 * (25 - i)));
  const weekly = weeks.map(w => ({ week: w, count: lessons.filter(l => l.date >= w && l.date < addDays(w, 7)).length }));
  // Horário preferido
  const byClass = {};
  for (const l of lessons) { const k = l.class_name || 'Aula avulsa'; byClass[k] = (byClass[k] || 0) + 1; }
  const seenCount = {};
  for (const l of lessons) for (const t of C.lessonTechs.get(l.id) || []) seenCount[t] = (seenCount[t] || 0) + 1;
  if (isFree) return {
    student: freeStudent(st), lessons: lessons.slice(0, 120), weekly,
    history_counts: { presencas: st.metrics.classes_total, graduacoes: promotions.length, avaliacoes: skills.length, registros: history.length }
  };
  return { student: st, lessons: lessons.slice(0, 120), promotions, skills, history, weekly, by_class: byClass, seen: seenCount };
}

async function promote(db, staff, id, b) {
  const C = await computeAll(db);
  const st = C.students.find(s => s.id === id);
  if (!st) throw new HttpError(404, 'Aluno não encontrado.');
  const kind = oneOf(b.kind, ['grau', 'faixa'], 'Tipo de graduação');
  if (!kind) bad('Informe se é grau ou faixa.');
  const when = date(b.date || C.today, 'Data da graduação', true);
  if (when < st.degree_since) bad('A data não pode ser anterior à última graduação.');
  let toBelt = st.belt, toDeg = st.degrees;
  if (kind === 'grau') {
    const max = st.belt === 'preta' ? 6 : 4;
    if (st.degrees >= max) bad(`O aluno já tem o máximo de graus da faixa ${st.belt}.`);
    toDeg = st.degrees + 1;
  } else {
    toBelt = oneOf(b.to_belt, BELTS, 'Nova faixa');
    if (!toBelt) bad('Escolha a nova faixa.');
    if (BELTS.indexOf(toBelt) <= BELTS.indexOf(st.belt)) bad('A nova faixa precisa ser acima da atual.');
    if (KIDS.includes(toBelt) && toBelt !== 'branca' && (st.metrics.age != null && st.metrics.age >= 16)) bad('Faixas infantis são para alunos com até 15 anos.');
    toDeg = 0;
  }
  const m = st.metrics;
  const criteriaMet = m.next && m.next.kind === kind && (m.next.to_belt === toBelt || (m.next.choice_needed && ['cinza', 'azul'].includes(toBelt))) && m.ready ? 1 : 0;
  if (!criteriaMet && !flag(b.override, 'Confirmação', 0)) throw new HttpError(409, 'O aluno ainda não cumpre todos os critérios. Confirme para graduar mesmo assim.');
  const pid = uuid();
  await db.batch([
    db.prepare(`INSERT INTO promotions (id, student_id, kind, from_belt, from_degrees, to_belt, to_degrees, from_belt_since, from_degree_since, from_imported_belt, from_imported_degree, date, criteria_met, notes, staff_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(pid, id, kind, st.belt, st.degrees, toBelt, toDeg, st.belt_since, st.degree_since, st.imported_classes_belt || 0, st.imported_classes_degree || 0, when, criteriaMet, str(b.notes, { max: 500, field: 'Observação' }), staff.id),
    kind === 'grau'
      ? db.prepare(`UPDATE students SET degrees = ?, degree_since = ?, imported_classes_degree = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(toDeg, when, id)
      : db.prepare(`UPDATE students SET belt = ?, degrees = 0, belt_since = ?, degree_since = ?, imported_classes_belt = 0, imported_classes_degree = 0, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(toBelt, when, when, id),
    audit(db, 'promotion_created', { actor: staff.id, target: ['promotion', pid], detail: { aluno: id, tipo: kind, de_faixa: st.belt, de_graus: st.degrees, para_faixa: toBelt, para_graus: toDeg, data: when, criterios_cumpridos: !!criteriaMet } })
  ]);
  return pid;
}

// ---------- CRM: interessados (CRM-02; docs/crm.md) ----------
// O interessado é um registro comercial; a ficha da pessoa que treina continua sendo só a de students (nada é duplicado).
// Aula experimental, contato ou retorno NUNCA viram presença: o CRM não escreve em attendance.
const CRM_LEAD_SELECT = `SELECT l.*, st.name stage_name, st.outcome stage_outcome, o.name owner_name, ls.name lost_stage_name, lb.name lost_by_name, cb.name converted_by_name
  FROM crm_leads l JOIN crm_stages st ON st.id = l.stage_id LEFT JOIN staff o ON o.id = l.owner_id
  LEFT JOIN crm_stages ls ON ls.id = l.lost_stage_id LEFT JOIN staff lb ON lb.id = l.lost_by LEFT JOIN staff cb ON cb.id = l.converted_by`;
const crmLeadOut = r => ({ id: r.id, name: r.name, birth_date: r.birth_date, phone: r.phone, email: r.email, interest: r.interest,
  contact_name: r.contact_name, contact_relation: r.contact_relation, source: r.source, source_detail: r.source_detail, referred_student_id: r.referred_student_id,
  stage: { id: r.stage_id, name: r.stage_name, outcome: r.stage_outcome }, owner: r.owner_id ? { id: r.owner_id, name: r.owner_name } : null,
  status: r.status, lost_reason: r.lost_reason, student_id: r.student_id, converted_at: r.converted_at,
  converted_by: r.converted_by ? { id: r.converted_by, name: r.converted_by_name } : null,   // CRM-06: quem converteu
  // Perda (CRM-04): só com status 'perdido'. Motivo da lista fechada, detalhe (lost_reason), quando, quem e de qual etapa saiu.
  lost: r.status === 'perdido' ? { category: r.lost_category, label: CRM_LOST[r.lost_category] || null, reason: r.lost_reason, at: r.lost_at,
    by: r.lost_by ? { id: r.lost_by, name: r.lost_by_name } : null, from_stage: r.lost_stage_id ? { id: r.lost_stage_id, name: r.lost_stage_name } : null } : null,
  archived: !!r.archived_at, archived_at: r.archived_at, created_by: r.created_by, created_at: r.created_at, updated_at: r.updated_at });
// Telefone: guardado como digitado (exibição) e só com dígitos (busca e duplicidade). 8 a 15 dígitos: com ou sem DDD e país.
const crmPhone = v => {
  const phone = str(v, { max: 30, field: 'Telefone' });
  if (phone === null) return { phone: null, phone_digits: null };
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 8 || digits.length > 15) bad('Telefone inválido: informe o número com DDD (8 a 15 dígitos).');
  return { phone, phone_digits: digits };
};
// Campos de dados do interessado (POST e PUT). Etapa e responsável: `undefined` = não informados (o chamador decide o padrão).
async function crmLeadFields(db, b) {
  const o = {
    name: str(b.name, { min: 2, max: 80, field: 'Nome', required: true }),
    birth_date: date(b.birth_date, 'Data de nascimento'),
    ...crmPhone(b.phone),
    email: b.email === undefined || b.email === null || b.email === '' ? null : checkEmail(b.email),
    interest: str(b.interest, { max: 80, field: 'Interesse' }),
    contact_relation: oneOf(b.contact_relation, CRM_RELATIONS, 'Quem fez o contato', 'proprio'),
    contact_name: str(b.contact_name, { min: 2, max: 80, field: 'Nome do contato' }),
    source: oneOf(b.source, CRM_SOURCES, 'Origem', null),
    source_detail: str(b.source_detail, { max: 120, field: 'Detalhe da origem' }),
    referred_student_id: idOf(b.referred_student_id, 'Aluno relacionado')
  };
  if (!o.source) bad('Origem é obrigatória.');
  if (!o.phone && !o.email) bad('Informe um telefone ou um e-mail para retorno.');
  // Contato = só quem falou com a academia (não é responsável legal nem financeiro). Sendo a própria pessoa, não há outro nome.
  if (o.contact_relation === 'proprio') o.contact_name = null;
  if (o.referred_student_id) {
    if (!['indicacao', 'ex_aluno'].includes(o.source)) bad('Aluno relacionado só vale para indicação (quem indicou) ou ex-aluno (ficha anterior).');
    if (!(await first(db, 'SELECT 1 x FROM students WHERE id = ?', o.referred_student_id))) bad('Aluno relacionado não encontrado.');
  }
  // Etapa: só etapas abertas e ativas. Ganho = conversão (CRM-06) e perdido = registro da perda (CRM-04), com fluxo próprio.
  if (b.stage_id !== undefined) {
    o.stage_id = idOf(b.stage_id, 'Etapa', true);
    const st = await first(db, 'SELECT outcome, active FROM crm_stages WHERE id = ?', o.stage_id);
    if (!st) bad('Etapa não encontrada.');
    if (!st.active || st.outcome !== 'aberto') bad('Etapa inválida: escolha uma etapa aberta e ativa do funil.');
  }
  if (b.owner_id !== undefined) {
    o.owner_id = idOf(b.owner_id, 'Responsável');
    if (o.owner_id && !(await first(db, 'SELECT 1 x FROM staff WHERE id = ? AND active = 1', o.owner_id))) bad('Responsável não encontrado ou inativo.');
  }
  return o;
}
// Possíveis duplicatas (aviso, nunca bloqueio: famílias dividem telefone e e-mail). Telefone: últimos 8 dígitos (o mesmo número
// com ou sem DDD/país); e-mail e nome sem diferenciar maiúsculas (nome: igualdade exata, letras sem acento). Interessados e alunos.
const CRM_STUDENT_DIGITS = "replace(replace(replace(replace(replace(replace(replace(phone, ' ', ''), '-', ''), '(', ''), ')', ''), '+', ''), '.', ''), '/', '')";
async function crmDuplicates(db, { phone_digits = null, email = null, name = null }, excludeId = null) {
  const tail = phone_digits && phone_digits.length >= 8 ? phone_digits.slice(-8) : null;
  if (!tail && !email && !name) return { leads: [], students: [] };
  const why = r => [r.by_phone && 'telefone', r.by_email && 'email', r.by_name && 'nome'].filter(Boolean);
  const leads = await all(db, `SELECT l.id, l.name, l.status, l.archived_at, st.name stage_name,
      (substr(l.phone_digits, -8) = ?1) by_phone, (l.email = ?2) by_email, (l.name = ?3 COLLATE NOCASE) by_name
    FROM crm_leads l JOIN crm_stages st ON st.id = l.stage_id
    WHERE (?4 IS NULL OR l.id <> ?4) AND (substr(l.phone_digits, -8) = ?1 OR l.email = ?2 OR l.name = ?3 COLLATE NOCASE)
    ORDER BY l.created_at DESC LIMIT 20`, tail, email, name, excludeId);
  const students = await all(db, `SELECT id, name, status, (substr(${CRM_STUDENT_DIGITS}, -8) = ?1 AND length(${CRM_STUDENT_DIGITS}) >= 8) by_phone,
      (email = ?2 COLLATE NOCASE) by_email, (name = ?3 COLLATE NOCASE) by_name
    FROM students WHERE (substr(${CRM_STUDENT_DIGITS}, -8) = ?1 AND length(${CRM_STUDENT_DIGITS}) >= 8) OR email = ?2 COLLATE NOCASE OR name = ?3 COLLATE NOCASE
    ORDER BY name LIMIT 20`, tail, email, name);
  return {
    leads: leads.map(r => ({ id: r.id, name: r.name, status: r.status, archived: !!r.archived_at, stage: r.stage_name, matches: why(r) })),
    students: students.map(r => ({ id: r.id, name: r.name, status: r.status, matches: why(r) }))
  };
}
// Cursor opaco da lista (D4): posição (created_at, id) do último item da página. created_at não muda, então a paginação é
// estável mesmo com edições no meio do caminho.
const crmCursorAt = (at, id) => btoa(JSON.stringify([at, id])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const crmCursor = r => crmCursorAt(r.created_at, r.id);
const crmCursorRead = c => {
  try {
    const v = JSON.parse(atob(c.replace(/-/g, '+').replace(/_/g, '/')));
    if (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(v[0]) && UUID_RE.test(v[1])) return v;
  } catch { /* cai no erro abaixo */ }
  bad('Cursor inválido.');
};
const likeOf = s => '%' + s.replace(/[\\%_]/g, c => '\\' + c) + '%';
// Filtros comuns da lista e dos contadores do funil (CRM-04): responsável (UUID, `eu` ou `nenhum`), origem e busca.
function crmCommonFilter(q, me) {
  const where = [], p = [];
  const owner = q.get('owner') === 'eu' ? me.id : q.get('owner') === 'nenhum' ? 'nenhum' : idOf(q.get('owner'), 'Responsável');
  const source = oneOf(q.get('source'), CRM_SOURCES, 'Origem', null);
  const term = str(q.get('q'), { max: 80, field: 'Busca' });
  if (owner === 'nenhum') where.push('l.owner_id IS NULL'); else if (owner) { where.push('l.owner_id = ?'); p.push(owner); }
  if (source) { where.push('l.source = ?'); p.push(source); }
  if (term) {
    const digits = term.replace(/\D/g, '');
    where.push(`(l.name LIKE ? ESCAPE '\\' OR l.contact_name LIKE ? ESCAPE '\\' OR l.email LIKE ? ESCAPE '\\'${digits.length >= 3 ? ' OR l.phone_digits LIKE ?' : ''})`);
    p.push(likeOf(term), likeOf(term), likeOf(term)); if (digits.length >= 3) p.push(likeOf(digits));
  }
  return { where, p };
}
// Data e hora LOCAIS da academia ("2026-11-23T14:05", o valor de um <input type="datetime-local">) → instante UTC em ISO.
// O deslocamento vem do Intl no fuso TZ (o aparelho de quem registra pode estar em outro fuso).
const CRM_TZ_PARTS = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
function crmAt(v, field) {
  const m = typeof v === 'string' && v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m || !isDate(v.slice(0, 10)) || +m[4] > 23 || +m[5] > 59) bad(`${field} inválida: informe data e hora.`);
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const p = Object.fromEntries(CRM_TZ_PARTS.formatToParts(new Date(guess)).map(x => [x.type, x.value]));
  const t = guess - (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - guess);
  // Interação é o que já aconteceu (o agendamento de um retorno é tarefa, CRM-05). 5 min de folga para relógios desacertados.
  if (t > Date.now() + 5 * 60e3) bad(`${field} não pode estar no futuro.`);
  if (t < Date.now() - 730 * 864e5) bad(`${field} deve estar nos últimos 2 anos.`);
  return new Date(t).toISOString();
}
// Campos de uma interação (POST e PUT). A aula ligada a uma aula experimental é só referência: NUNCA vira presença.
async function crmInteractionFields(db, b, student = false) {
  const o = {
    kind: oneOf(b.kind, student ? CRM_STUDENT_KINDS : CRM_KINDS, 'Tipo de interação', null),
    body: str(b.body, { min: 1, max: 2000, field: 'Texto da interação', required: true }),
    occurred_at: crmAt(b.occurred_at, 'Data e hora da interação'),
    lesson_id: idOf(b.lesson_id, 'Aula'),
    // CRM-07: resultado do contato, só com aluno (ligação, WhatsApp, e-mail, visita). "Quer voltar" não é retorno: só a presença é.
    outcome: student ? oneOf(b.outcome, CRM_OUTCOMES, 'Resultado do contato', null) : null
  };
  if (!o.kind) bad('Escolha o tipo de interação.');
  if (!student && b.outcome) bad('Resultado do contato é só para alunos.');
  if (o.outcome && !CRM_CONTACT_KINDS.includes(o.kind)) bad('Nota não tem resultado: escolha ligação, WhatsApp, e-mail ou visita.');
  if (o.lesson_id) {
    if (o.kind !== 'aula_experimental') bad('Só a aula experimental aponta para uma aula.');
    if (!(await first(db, 'SELECT 1 x FROM lessons WHERE id = ?', o.lesson_id))) bad('Aula não encontrada.');
  }
  return o;
}
const CRM_INTERACTION_SELECT = `SELECT i.*, s.name staff_name, fs.name from_name, ts.name to_name, le.date lesson_date, le.start_time lesson_time,
    c.name lesson_class, le.title lesson_title
  FROM crm_interactions i LEFT JOIN staff s ON s.id = i.staff_id LEFT JOIN crm_stages fs ON fs.id = i.from_stage_id
  LEFT JOIN crm_stages ts ON ts.id = i.to_stage_id LEFT JOIN lessons le ON le.id = i.lesson_id LEFT JOIN classes c ON c.id = le.class_id`;
// can_edit: o que a tela pode oferecer a ESTA pessoa. O servidor confere de novo em cada PUT e DELETE.
const crmInteractionOut = (r, canEdit) => ({ id: r.id, kind: r.kind, body: r.body, occurred_at: r.occurred_at, created_at: r.created_at, updated_at: r.updated_at,
  staff: r.staff_id ? { id: r.staff_id, name: r.staff_name } : null,
  lesson: r.lesson_id ? { id: r.lesson_id, date: r.lesson_date, start_time: r.lesson_time, class_name: r.lesson_class, title: r.lesson_title } : null,
  from_stage: r.from_stage_id ? { id: r.from_stage_id, name: r.from_name } : null, to_stage: r.to_stage_id ? { id: r.to_stage_id, name: r.to_name } : null,
  outcome: r.outcome ?? null, can_edit: !!canEdit });

// ---------- CRM-05: tarefas e lembretes (docs/crm.md §11) ----------
// Tarefa é gestão interna do próximo contato: nunca é presença, chamada ou histórico de aula. Vence numa data e, se informado,
// num horário LOCAL da academia (TZ). Sem horário, vence no fim do dia: só fica atrasada no dia seguinte.
function crmNowLocal() {
  const p = Object.fromEntries(CRM_TZ_PARTS.formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}
// Pendente vencida: data anterior a hoje, ou de hoje com o horário já passado. Parâmetros: crmLateP(agora).
const CRM_TASK_LATE = '(t.done_at IS NULL AND (t.due_date < ? OR (t.due_date = ? AND t.due_time IS NOT NULL AND t.due_time < ?)))';
const crmLateP = n => [n.date, n.date, n.hm];
const CRM_TASK_SELECT = `SELECT t.*, a.name assignee_name, a.active assignee_active, c.name creator_name, dn.name done_name,
    l.name lead_name, l.status lead_status, l.archived_at lead_archived, l.student_id lead_student_id, s.name student_name, s.status student_status
  FROM crm_tasks t LEFT JOIN staff a ON a.id = t.assignee_id LEFT JOIN staff c ON c.id = t.created_by LEFT JOIN staff dn ON dn.id = t.done_by
  LEFT JOIN crm_leads l ON l.id = t.lead_id LEFT JOIN students s ON s.id = t.student_id`;
// Pendentes primeiro, pelo vencimento (as atrasadas vêm antes por vencerem antes; sem horário = fim do dia); concluídas depois,
// da conclusão mais recente para a mais antiga.
const CRM_TASK_ORDER = "(t.done_at IS NOT NULL), CASE WHEN t.done_at IS NULL THEN t.due_date || ' ' || coalesce(t.due_time, '24:00') END, t.done_at DESC, t.id";
// can: o que a tela pode oferecer a ESTA pessoa; o servidor confere de novo em cada escrita.
//   editar e excluir: o autor em até `days` dias, ou o administrador; concluir: o responsável, o autor ou o administrador;
//   reabrir: quem concluiu, em até `days` dias da conclusão, ou o administrador. Interessado arquivado: nada (restaure antes).
function crmTaskOut(r, me, now, days) {
  const adm = me.role === 'admin', fresh = at => !!at && Date.now() - Date.parse(at) < days * 864e5, live = !r.lead_archived;
  const own = adm || (r.created_by === me.id && fresh(r.created_at));
  return { id: r.id, title: r.title, notes: r.notes, due_date: r.due_date, due_time: r.due_time, done: !!r.done_at, done_at: r.done_at,
    overdue: !r.done_at && (r.due_date < now.date || (r.due_date === now.date && !!r.due_time && r.due_time < now.hm)), today: r.due_date === now.date,
    assignee: r.assignee_id ? { id: r.assignee_id, name: r.assignee_name, active: !!r.assignee_active } : null,
    created_by: r.created_by ? { id: r.created_by, name: r.creator_name } : null, created_at: r.created_at, updated_at: r.updated_at,
    done_by: r.done_by ? { id: r.done_by, name: r.done_name } : null,
    target: r.lead_id ? { type: 'lead', id: r.lead_id, name: r.lead_name, status: r.lead_status, archived: !!r.lead_archived, student_id: r.lead_student_id }
      : { type: 'student', id: r.student_id, name: r.student_name, status: r.student_status },
    can: { edit: live && !r.done_at && own, delete: live && own, complete: live && !r.done_at && (adm || r.assignee_id === me.id || r.created_by === me.id),
      reopen: live && !!r.done_at && (adm || (r.done_by === me.id && fresh(r.done_at))) } };
}
// Campos de uma tarefa (POST e PUT). Responsável: pessoa ATIVA da equipe (professor ou administrador). Vencimento: até 1 ano
// para trás (anotar um retorno esquecido) e 2 anos para frente; na edição, data e responsável só são conferidos se mudaram.
async function crmTaskFields(db, b, now, cur = null) {
  const o = {
    title: str(b.title, { min: 2, max: 120, field: 'Título da tarefa', required: true }),
    notes: str(b.notes, { min: 1, max: 1000, field: 'Descrição' }),
    due_date: date(b.due_date, 'Data de vencimento', true, { future: true }),
    due_time: null,
    assignee_id: idOf(b.assignee_id, 'Responsável', true)
  };
  if (b.due_time !== undefined && b.due_time !== null && b.due_time !== '') {
    if (typeof b.due_time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.due_time)) bad('Horário inválido: use HH:MM.');
    o.due_time = b.due_time;
  }
  if (!cur || o.due_date !== cur.due_date) {
    if (o.due_date < addDays(now.date, -365)) bad('Data de vencimento muito antiga: até 1 ano atrás.');
    if (o.due_date > addDays(now.date, 730)) bad('Data de vencimento deve estar nos próximos 2 anos.');
  }
  if ((!cur || o.assignee_id !== cur.assignee_id) && !(await first(db, 'SELECT 1 x FROM staff WHERE id = ? AND active = 1', o.assignee_id))) bad('Responsável não encontrado na equipe ativa.');
  return o;
}

// =====================================================================
// CRM-07: retenção e recuperação de alunos (docs/crm.md §13)
// =====================================================================
// Presença é SÓ attendance (a chamada confirmada pelo professor). Check-in, tarefa concluída, "quer voltar" e reativação do
// cadastro nunca contam como presença nem como retorno.
//   - Faixas: 7–13, 14–20, 21–29 e 30+ dias sem presença (days_absent, o mesmo número da ficha). "Em risco" é o at_risk de
//     sempre, com o limite configurável (padrão 14).
//   - Contato de retenção: ligação, WhatsApp, e-mail ou visita registrados com o aluno quando ele estava há RET_MIN_DAYS dias
//     ou mais sem presença (contando da última presença antes do contato, ou do início se nunca treinou).
//   - Retorno efetivo: a primeira presença oficial numa aula que começa no horário do contato ou depois.
//   - Situação, enquanto ausente: o resultado mais recente desde a última presença ("quer voltar", "não pretende voltar"), ou
//     "contatado" / "sem contato".
const crmLocalKey = iso => { const p = Object.fromEntries(CRM_TZ_PARTS.formatToParts(new Date(iso)).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`; };
const retBucket = d => d == null ? null : d >= 30 ? '30' : d >= 21 ? '21' : d >= 14 ? '14' : d >= RET_MIN_DAYS ? '7' : null;
const retNorm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
async function retentionData(db, C) {
  const now = crmNowLocal();
  const [ints, tasks, links, lessonsBy] = await Promise.all([
    all(db, `SELECT i.id, i.student_id, i.kind, i.outcome, i.occurred_at, i.staff_id, s.name staff_name FROM crm_interactions i LEFT JOIN staff s ON s.id = i.staff_id
      WHERE i.student_id IS NOT NULL AND i.kind <> 'sistema' ORDER BY i.occurred_at, i.created_at, i.id`),
    // Acompanhamentos pendentes: tarefas abertas do aluno e as de quando ele era interessado (as mesmas da ficha).
    all(db, `SELECT coalesce(t.student_id, l.student_id) sid, count(*) n, sum(CASE WHEN ${CRM_TASK_LATE} THEN 1 ELSE 0 END) late
      FROM crm_tasks t LEFT JOIN crm_leads l ON l.id = t.lead_id WHERE t.done_at IS NULL AND coalesce(t.student_id, l.student_id) IS NOT NULL GROUP BY sid`, ...crmLateP(now)),
    all(db, 'SELECT i.student_id, s.id, s.name FROM student_instructors i JOIN staff s ON s.id = i.staff_id WHERE i.ended_at IS NULL AND s.active = 1 ORDER BY i.since'),
    all(db, 'SELECT l.id, l.instructor_id, s.name FROM lessons l JOIN staff s ON s.id = l.instructor_id')
  ]);
  const group = (list, k) => { const g = new Map(); for (const x of list) { if (!g.has(x[k])) g.set(x[k], []); g.get(x[k]).push(x); } return g; };
  const byStu = group(ints.map(i => ({ ...i, key: crmLocalKey(i.occurred_at) })), 'student_id');
  const instBy = group(links, 'student_id'), taskBy = new Map(tasks.map(t => [t.sid, t])), lessonInst = new Map(lessonsBy.map(l => [l.id, { id: l.instructor_id, name: l.name }]));
  const rows = new Map();
  for (const st of C.students) {
    const att = (C.attByStudent.get(st.id) || []).filter(a => a.date <= C.today).map(a => ({ key: `${a.date} ${a.start_time}`, date: a.date, lesson_id: a.lesson_id }))
      .sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
    const lastAtt = att.length ? att[att.length - 1] : null, its = byStu.get(st.id) || [];
    const contacts = [];
    for (const i of its) {
      if (!CRM_CONTACT_KINDS.includes(i.kind)) continue;
      const idx = att.findIndex(a => a.key >= i.key);
      const prev = idx === -1 ? lastAtt : idx > 0 ? att[idx - 1] : null, next = idx === -1 ? null : att[idx];
      const absent = daysBetween(prev ? prev.date : st.start_date, i.key.slice(0, 10));
      if (absent >= RET_MIN_DAYS) contacts.push({ on: i.key.slice(0, 10), absent, returned_on: next ? next.date : null });
    }
    const ep = lastAtt ? its.filter(i => i.key > lastAtt.key) : its, epContacts = ep.filter(i => CRM_CONTACT_KINDS.includes(i.kind));
    const lastOut = [...ep].reverse().find(i => i.outcome), lc = epContacts[epContacts.length - 1];
    const situacao = lastOut && ['quer_voltar', 'nao_volta'].includes(lastOut.outcome) ? lastOut.outcome : epContacts.length ? 'contatado' : 'sem_contato';
    const linked = (instBy.get(st.id) || []).map(r => ({ id: r.id, name: r.name })), li = lastAtt ? lessonInst.get(lastAtt.lesson_id) : null, t = taskBy.get(st.id);
    const ret = [...contacts].reverse().find(c => c.returned_on);
    rows.set(st.id, {
      id: st.id, name: st.name, nickname: st.nickname, belt: st.belt, degrees: st.degrees, status: st.status, start_date: st.start_date,
      last_attendance: st.metrics.last_attendance, days_absent: st.metrics.days_absent, at_risk: st.metrics.at_risk, bucket: retBucket(st.metrics.days_absent),
      // Professor: o vínculo do aluno (student_instructors) ou, sem vínculo, quem deu a última aula em que ele esteve.
      instructors: linked.length ? linked : li ? [li] : [], instructor_source: linked.length ? 'vinculo' : li ? 'ultima_aula' : null,
      situacao, contacts_since_last: epContacts.length,
      last_contact: lc ? { occurred_at: lc.occurred_at, kind: lc.kind, outcome: lc.outcome, staff: lc.staff_id ? { id: lc.staff_id, name: lc.staff_name } : null } : null,
      last_return: ret ? { contacted_on: ret.on, returned_on: ret.returned_on } : null,
      open_tasks: t ? t.n : 0, late_tasks: t ? t.late || 0 : 0, _contacts: contacts
    });
  }
  return { riskDays: C.core.riskDays, today: C.today, rows };
}
// Indicadores do período [from, to] (datas locais). Taxa de recuperação: dos alunos com contato de retenção no período
// (denominador), quantos tiveram presença oficial depois de um desses contatos, até hoje (numerador).
function retentionKpis(R, from, to) {
  const returned = new Map();
  let contacted = 0, risk = 0, pend = 0, late = 0;
  for (const r of R.rows.values()) {
    if (r.status === 'ativo' && r.at_risk) risk++;
    pend += r.open_tasks; late += r.late_tasks;
    const inP = r._contacts.filter(c => c.on >= from && c.on <= to);
    if (!inP.length) continue;
    contacted++;
    const c = inP.find(x => x.returned_on);
    if (c) returned.set(r.id, { contacted_on: c.on, returned_on: c.returned_on, absent_at_contact: c.absent });
  }
  return { returned, kpis: { em_risco: risk, contatados: contacted, retornaram: returned.size, pendentes: pend, atrasadas: late,
    taxa: { retornaram: returned.size, contatados: contacted, pct: contacted ? Math.round(returned.size / contacted * 100) : null } } };
}
const retOut = ({ _contacts, ...r }) => r;

// =====================================================================
// CRM-08: relatórios e indicadores do CRM (docs/crm.md §14). Só leitura: nenhuma escrita além do evento da exportação.
// Agregação no servidor (GROUP BY por etapa, origem, situação, motivo, tipo, pessoa e dia). Datas no fuso da academia
// (America/Sao_Paulo, UTC-3 sem horário de verão: date(x, '-3 hours'), a mesma regra dos gatilhos do banco).
// Cada interessado conta UMA vez em cada quadro (agrupado pela situação ATUAL; nada de somar movimentações).
// Retenção vem pronta da CRM-07 (retentionData + retentionKpis): mesmas regras, nenhuma classificação nova.
// =====================================================================
const RPT_LD = c => `date(${c}, '-3 hours')`;
const RPT_EPOCH = '0001-01-01';
const rptPct = (n, d) => d ? Math.round(n / d * 1000) / 10 : null;
const rptAvg = a => a.length ? Math.round(a.reduce((x, y) => x + y, 0) / a.length * 10) / 10 : null;
const rptMedian = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2 * 10) / 10; };
// Agrupamento das séries: até 31 dias por dia, até 120 por semana (começa na segunda), acima disso por mês.
function rptBuckets(from, to) {
  const span = daysBetween(from, to) + 1, unit = span <= 31 ? 'dia' : span <= 120 ? 'semana' : 'mes';
  const keyOf = d => unit === 'dia' ? d : unit === 'mes' ? d.slice(0, 7) + '-01' : weekStart(d);
  const keys = []; let k = keyOf(from);
  while (k <= to) { keys.push(k); k = unit === 'dia' ? addDays(k, 1) : unit === 'semana' ? addDays(k, 7) : addMonthsClamp(k, 1); }
  return { unit, keyOf, keys };
}
// rows: [{ d: 'AAAA-MM-DD', ...contagens }] → série contínua (buckets vazios com zero).
function rptSeries(B, rows, fields) {
  const m = new Map(B.keys.map(k => [k, Object.fromEntries(fields.map(f => [f, 0]))]));
  for (const r of rows) { const b = m.get(B.keyOf(r.d)); if (b) for (const f of fields) b[f] += r[f] || 0; }
  return B.keys.map(k => ({ start: k, ...m.get(k) }));
}
async function crmReport(db, f) {
  const today = todayStr();
  const stages = await all(db, 'SELECT id, name, position, outcome, active FROM crm_stages ORDER BY position, name');
  const first0 = await first(db, `SELECT min(${RPT_LD('created_at')}) d FROM crm_leads`);
  const from = f.from || (first0 && first0.d) || today, to = f.to;
  const B = rptBuckets(from < to ? from : to, to);
  // Filtros dos quadros de interessados: responsável (owner_id) e, no funil e na origem, etapa e situação atuais.
  const own = (col) => f.owner === 'nenhum' ? [`${col} IS NULL`, []] : f.owner ? [`${col} = ?`, [f.owner]] : ['1', []];
  const [ownL, ownLP] = own('l.owner_id');
  const coh = `l.archived_at IS NULL AND ${RPT_LD('l.created_at')} BETWEEN ? AND ? AND ${ownL}${f.stage ? ' AND l.stage_id = ?' : ''}${f.status ? ' AND l.status = ?' : ''}`;
  const cohP = (a, b) => [a, b, ...ownLP, ...(f.stage ? [f.stage] : []), ...(f.status ? [f.status] : [])];
  const P0 = cohP(f.from || RPT_EPOCH, to);

  // ---------- 1. funil (coorte: cadastrados no período, situação atual) ----------
  const [byStage, byStatus, byDay, archived] = await Promise.all([
    all(db, `SELECT l.stage_id id, count(*) n FROM crm_leads l WHERE ${coh} GROUP BY l.stage_id`, ...P0),
    all(db, `SELECT l.status s, count(*) n FROM crm_leads l WHERE ${coh} GROUP BY l.status`, ...P0),
    all(db, `SELECT ${RPT_LD('l.created_at')} d, count(*) cadastrados, sum(l.status = 'convertido') convertidos, sum(l.status = 'perdido') perdidos
      FROM crm_leads l WHERE ${coh} GROUP BY d`, ...P0),
    first(db, `SELECT count(*) n FROM crm_leads l WHERE l.archived_at IS NOT NULL AND ${RPT_LD('l.created_at')} BETWEEN ? AND ? AND ${ownL}`, f.from || RPT_EPOCH, to, ...ownLP)
  ]);
  const st = Object.fromEntries(byStatus.map(r => [r.s, r.n]));
  const tot = { total: byStatus.reduce((t, r) => t + r.n, 0), aberto: st.aberto || 0, convertido: st.convertido || 0, perdido: st.perdido || 0 };
  const rates = t => ({ ...t, taxa_conversao: rptPct(t.convertido, t.total), taxa_perda: rptPct(t.perdido, t.total) });
  const sc = new Map(byStage.map(r => [r.id, r.n]));
  let anterior = null;
  if (f.from) {   // período anterior de mesmo tamanho, imediatamente antes (só com período definido)
    const len = daysBetween(f.from, to) + 1, pTo = addDays(f.from, -1), pFrom = addDays(pTo, -(len - 1));
    const rows = await all(db, `SELECT l.status s, count(*) n FROM crm_leads l WHERE ${coh} GROUP BY l.status`, ...cohP(pFrom, pTo));
    const p = Object.fromEntries(rows.map(r => [r.s, r.n])), pt = rows.reduce((t, r) => t + r.n, 0);
    anterior = { from: pFrom, to: pTo, ...rates({ total: pt, aberto: p.aberto || 0, convertido: p.convertido || 0, perdido: p.perdido || 0 }), suficiente: pt > 0 };
  }
  const funil = {
    ...rates(tot), arquivados_fora: archived.n,
    etapas: stages.filter(s => s.active || sc.get(s.id)).map(s => ({ id: s.id, name: s.name, outcome: s.outcome, active: !!s.active, count: sc.get(s.id) || 0 })),
    serie: rptSeries(B, byDay, ['cadastrados', 'convertidos', 'perdidos']), anterior
  };

  // ---------- 2. origem (mesma coorte) ----------
  const src = await all(db, `SELECT coalesce(l.source, 'nao_informada') s, count(*) n, sum(l.status = 'convertido') conv, sum(l.status = 'perdido') lost
    FROM crm_leads l WHERE ${coh} GROUP BY s`, ...P0);
  const sm = new Map(src.map(r => [r.s, r]));
  const origem = [...CRM_SOURCES, 'nao_informada'].map(k => { const r = sm.get(k) || { n: 0, conv: 0, lost: 0 }; return { source: k, total: r.n, convertidos: r.conv || 0, perdidos: r.lost || 0, taxa_conversao: rptPct(r.conv || 0, r.n) }; })
    .filter(r => r.total || r.source === 'nao_informada').sort((a, b) => b.total - a.total || (a.source === 'nao_informada') - (b.source === 'nao_informada'));

  // ---------- 3. perdas (evento: perdidos hoje com data da perda no período) ----------
  const lost = `l.status = 'perdido' AND l.archived_at IS NULL AND ${RPT_LD('l.lost_at')} BETWEEN ? AND ? AND ${ownL}`, lostP = [f.from || RPT_EPOCH, to, ...ownLP];
  const [lCat, lStage, lDay] = await Promise.all([
    all(db, `SELECT l.lost_category k, count(*) n FROM crm_leads l WHERE ${lost} GROUP BY k ORDER BY n DESC`, ...lostP),
    all(db, `SELECT l.lost_stage_id id, count(*) n FROM crm_leads l WHERE ${lost} GROUP BY id ORDER BY n DESC`, ...lostP),
    all(db, `SELECT ${RPT_LD('l.lost_at')} d, count(*) perdidos FROM crm_leads l WHERE ${lost} GROUP BY d`, ...lostP)
  ]);
  const stName = id => (stages.find(s => s.id === id) || {}).name || null;
  const perdas = {
    total: lCat.reduce((t, r) => t + r.n, 0),
    motivos: lCat.map(r => ({ motivo: r.k, label: CRM_LOST[r.k] || r.k, count: r.n })),
    etapas: lStage.map(r => ({ id: r.id, name: r.id ? stName(r.id) : null, count: r.n })),
    serie: rptSeries(B, lDay, ['perdidos'])
  };

  // ---------- 4. atividades (registros no período; registros automáticos do funil não contam) ----------
  const [ownI, ownIP] = own('i.staff_id'), [ownT, ownTP] = own('t.assignee_id');
  const act = `i.kind <> 'sistema' AND ${RPT_LD('i.occurred_at')} BETWEEN ? AND ? AND ${ownI}`, actP = [f.from || RPT_EPOCH, to, ...ownIP];
  const now = crmNowLocal(), live = '(t.lead_id IS NULL OR l.archived_at IS NULL)';
  const [aKind, aStaff, aOut, aDay, tNow, tDone, tStaff] = await Promise.all([
    all(db, `SELECT i.kind k, sum(i.lead_id IS NOT NULL) leads, sum(i.student_id IS NOT NULL) alunos FROM crm_interactions i WHERE ${act} GROUP BY k`, ...actP),
    all(db, `SELECT i.staff_id id, s.name, count(*) n, sum(i.lead_id IS NOT NULL) leads, sum(i.student_id IS NOT NULL) alunos FROM crm_interactions i LEFT JOIN staff s ON s.id = i.staff_id
      WHERE ${act} GROUP BY i.staff_id ORDER BY n DESC`, ...actP),
    all(db, `SELECT i.outcome k, count(*) n FROM crm_interactions i WHERE ${act} AND i.student_id IS NOT NULL AND i.kind IN ('ligacao', 'whatsapp', 'email', 'visita') GROUP BY k`, ...actP),
    all(db, `SELECT ${RPT_LD('i.occurred_at')} d, count(*) contatos FROM crm_interactions i WHERE ${act} GROUP BY d`, ...actP),
    first(db, `SELECT count(*) pendentes, sum(CASE WHEN ${CRM_TASK_LATE} THEN 1 ELSE 0 END) atrasadas FROM crm_tasks t LEFT JOIN crm_leads l ON l.id = t.lead_id
      WHERE t.done_at IS NULL AND ${live} AND ${ownT}`, ...crmLateP(now), ...ownTP),
    first(db, `SELECT count(*) n FROM crm_tasks t LEFT JOIN crm_leads l ON l.id = t.lead_id WHERE t.done_at IS NOT NULL AND ${RPT_LD('t.done_at')} BETWEEN ? AND ? AND ${ownT}`, f.from || RPT_EPOCH, to, ...ownTP),
    all(db, `SELECT t.assignee_id id, a.name, sum(t.done_at IS NULL AND ${live}) pendentes, sum(CASE WHEN ${CRM_TASK_LATE} AND ${live} THEN 1 ELSE 0 END) atrasadas,
        sum(t.done_at IS NOT NULL AND ${RPT_LD('t.done_at')} BETWEEN ? AND ?) concluidas
      FROM crm_tasks t LEFT JOIN staff a ON a.id = t.assignee_id LEFT JOIN crm_leads l ON l.id = t.lead_id WHERE ${ownT} GROUP BY t.assignee_id`, ...crmLateP(now), f.from || RPT_EPOCH, to, ...ownTP)
  ]);
  const km = new Map(aKind.map(r => [r.k, r]));
  const atividades = {
    total: aKind.reduce((t, r) => t + r.leads + r.alunos, 0),
    tipos: CRM_KINDS.map(k => ({ kind: k, interessados: (km.get(k) || {}).leads || 0, alunos: (km.get(k) || {}).alunos || 0 })).map(r => ({ ...r, total: r.interessados + r.alunos })),
    pessoas: aStaff.map(r => ({ id: r.id, name: r.id ? r.name : null, total: r.n, interessados: r.leads, alunos: r.alunos })),
    resultados: [...CRM_OUTCOMES, null].map(k => ({ outcome: k, count: (aOut.find(r => r.k === k) || {}).n || 0 })),
    serie: rptSeries(B, aDay, ['contatos']),
    tarefas: { pendentes: tNow.pendentes || 0, atrasadas: tNow.atrasadas || 0, concluidas: tDone.n,
      pessoas: tStaff.filter(r => r.pendentes || r.atrasadas || r.concluidas).map(r => ({ id: r.id, name: r.id ? r.name : null, pendentes: r.pendentes || 0, atrasadas: r.atrasadas || 0, concluidas: r.concluidas || 0 }))
        .sort((a, b) => b.pendentes - a.pendentes || b.concluidas - a.concluidas) }
  };

  // ---------- 5. conversão e tempo de atendimento ----------
  const ints = `(SELECT count(*) FROM crm_interactions x WHERE x.lead_id = l.id AND x.kind <> 'sistema')`;
  const [conv, lostT, open] = await Promise.all([
    all(db, `SELECT ${RPT_LD('l.created_at')} c, ${RPT_LD('l.converted_at')} d, ${ints} n FROM crm_leads l WHERE l.status = 'convertido' AND ${RPT_LD('l.converted_at')} BETWEEN ? AND ? AND ${ownL}`, f.from || RPT_EPOCH, to, ...ownLP),
    all(db, `SELECT ${RPT_LD('l.created_at')} c, ${RPT_LD('l.lost_at')} d, ${ints} n FROM crm_leads l WHERE ${lost}`, ...lostP),
    // Parados: interessados em aberto agora. Entrada na etapa = último registro do funil PARA a etapa atual; sem ele, o maior entre
    // o cadastro e a última movimentação (a etapa pode ter mudado pela edição, que não deixa registro): estimado quando houve
    // movimentação, mas nenhuma para a etapa atual. Sem nenhuma movimentação, conta desde o cadastro.
    all(db, `SELECT l.id, l.name, l.stage_id, o.name owner_name,
        (SELECT max(x.occurred_at) FROM crm_interactions x WHERE x.lead_id = l.id AND x.kind = 'sistema' AND x.to_stage_id = l.stage_id) exact_at,
        max(l.created_at, coalesce((SELECT max(x.occurred_at) FROM crm_interactions x WHERE x.lead_id = l.id AND x.kind = 'sistema'), '')) est_at,
        (SELECT count(*) FROM crm_interactions x WHERE x.lead_id = l.id AND x.kind = 'sistema') moves
      FROM crm_leads l LEFT JOIN staff o ON o.id = l.owner_id WHERE l.status = 'aberto' AND l.archived_at IS NULL AND ${ownL}${f.stage ? ' AND l.stage_id = ?' : ''}`, ...ownLP, ...(f.stage ? [f.stage] : []))
  ]);
  const span = rows => rows.map(r => r.c && r.d ? daysBetween(r.c, r.d) : null);
  const cd = span(conv), ok = cd.filter(x => x !== null && x >= 0), ld = span(lostT).filter(x => x !== null && x >= 0);
  const faixa = [[0, 7, 'Até 7 dias'], [8, 30, '8 a 30 dias'], [31, 90, '31 a 90 dias'], [91, Infinity, 'Mais de 90 dias']];
  const localDay = iso => crmLocalKey(iso).slice(0, 10);
  const parados = open.map(r => { const at = r.exact_at || r.est_at; return { id: r.id, name: r.name, stage_id: r.stage_id, stage: stName(r.stage_id), owner: r.owner_name || null, dias: Math.max(0, daysBetween(localDay(at), today)), exato: !!r.exact_at || !r.moves }; })
    .sort((a, b) => b.dias - a.dias || a.name.localeCompare(b.name, 'pt-BR'));
  const conversao = {
    total: conv.length, com_tempo: ok.length, ignorados: conv.length - ok.length,
    media_dias: rptAvg(ok), mediana_dias: rptMedian(ok), min_dias: ok.length ? Math.min(...ok) : null, max_dias: ok.length ? Math.max(...ok) : null,
    faixas: faixa.map(([a, b, label]) => ({ label, count: ok.filter(x => x >= a && x <= b).length })),
    serie: rptSeries(B, conv.filter(r => r.d).map(r => ({ d: r.d, convertidos: 1 })), ['convertidos']),
    comparacao: {
      convertidos: { total: conv.length, media_dias: rptAvg(ok), media_interacoes: rptAvg(conv.map(r => r.n)) },
      perdidos: { total: lostT.length, media_dias: rptAvg(ld), media_interacoes: rptAvg(lostT.map(r => r.n)) }
    },
    etapas: stages.filter(s => s.outcome === 'aberto').map(s => { const xs = parados.filter(p => p.stage_id === s.id); return { id: s.id, name: s.name, count: xs.length, media_dias: rptAvg(xs.map(x => x.dias)), max_dias: xs.length ? xs[0].dias : null }; })
      .filter(s => s.count || (stages.find(x => x.id === s.id) || {}).active),
    parados: parados.slice(0, 15), parados_total: parados.length
  };

  // ---------- 6. retenção: exatamente os indicadores da CRM-07 ----------
  const R = await retentionData(db, await computeAll(db)), K = retentionKpis(R, f.from || RPT_EPOCH, to);
  const retencao = { risk_days: R.riskDays, ...K.kpis };

  return { periodo: { from: f.from, to, inicio_dados: first0 && first0.d, total: !f.from, agrupamento: B.unit, hoje: today },
    filtros: { owner: f.owner || null, stage: f.stage || null, status: f.status || null }, funil, origem, perdas, atividades, conversao, retencao };
}
// Filtros da URL (relatório e CSV). Sem `from`: todo o período. `to` padrão: hoje.
function crmReportFilters(q) {
  const to = date(q.get('to') || todayStr(), 'Fim do período', true);
  const from = date(q.get('from'), 'Início do período');
  if (from && from > to) bad('O início do período deve ser antes do fim.');
  const owner = q.get('owner') || null;
  if (owner && owner !== 'nenhum') idOf(owner, 'Responsável');
  const stage = idOf(q.get('stage'), 'Etapa');
  const status = oneOf(q.get('status'), ['aberto', 'convertido', 'perdido'], 'Situação', null);
  return { from, to, owner, stage, status };
}
// CSV "longo": uma linha por número, com seção, indicador, item e valor. Nenhum contato (telefone, e-mail), nenhum texto livre
// (motivo escrito, conteúdo das interações, títulos de tarefa). Os nomes que aparecem são os da equipe e, nos interessados
// parados, o nome do interessado (necessário para agir), sem contato.
function crmReportCsv(r, labels) {
  const rows = [];
  const add = (secao, indicador, item, valor, obs = '') => rows.push([secao, indicador, item, valor == null ? '' : typeof valor === 'number' ? String(valor).replace('.', ',') : String(valor), obs]);
  const per = r.periodo.total ? (r.periodo.inicio_dados ? `todo o período (desde ${r.periodo.inicio_dados}) até ${r.periodo.to}` : `todo o período até ${r.periodo.to} (nenhum interessado cadastrado)`) : `${r.periodo.from} a ${r.periodo.to}`;
  add('Filtros', 'Período', '', per); add('Filtros', 'Responsável', '', labels.owner); add('Filtros', 'Etapa', '', labels.stage); add('Filtros', 'Situação', '', labels.status);
  const F = r.funil;
  add('Funil', 'Interessados cadastrados no período', '', F.total, 'arquivados não entram');
  add('Funil', 'Em aberto', '', F.aberto); add('Funil', 'Convertidos em aluno', '', F.convertido); add('Funil', 'Perdidos', '', F.perdido);
  add('Funil', 'Taxa de conversão (%)', '', F.taxa_conversao, 'convertidos ÷ cadastrados no período');
  add('Funil', 'Taxa de perda (%)', '', F.taxa_perda, 'perdidos ÷ cadastrados no período');
  add('Funil', 'Arquivados no período (fora dos cálculos)', '', F.arquivados_fora);
  for (const s of F.etapas) add('Funil', 'Interessados por etapa atual', s.name + (s.active ? '' : ' (inativa)'), s.count);
  for (const s of F.serie) add('Funil', `Cadastrados por ${r.periodo.agrupamento}`, s.start, s.cadastrados);
  if (F.anterior) { add('Funil', 'Período anterior: cadastrados', `${F.anterior.from} a ${F.anterior.to}`, F.anterior.total); add('Funil', 'Período anterior: taxa de conversão (%)', `${F.anterior.from} a ${F.anterior.to}`, F.anterior.taxa_conversao); }
  for (const o of r.origem) { add('Origem', 'Interessados', labels.src(o.source), o.total); add('Origem', 'Convertidos', labels.src(o.source), o.convertidos); add('Origem', 'Taxa de conversão (%)', labels.src(o.source), o.taxa_conversao); }
  add('Perdas', 'Perdidos no período', '', r.perdas.total, 'pela data da perda; reabertos e convertidos depois não contam');
  for (const m of r.perdas.motivos) add('Perdas', 'Motivo', m.label, m.count);
  for (const e of r.perdas.etapas) add('Perdas', 'Etapa em que perdeu', e.name || 'não registrada', e.count);
  for (const s of r.perdas.serie) add('Perdas', `Perdidos por ${r.periodo.agrupamento}`, s.start, s.perdidos);
  const A = r.atividades;
  add('Atividades', 'Registros no período', '', A.total, 'interessados e alunos; movimentações automáticas não contam');
  for (const t of A.tipos) { add('Atividades', 'Por tipo (interessados)', labels.kind(t.kind), t.interessados); add('Atividades', 'Por tipo (alunos)', labels.kind(t.kind), t.alunos); }
  for (const p of A.pessoas) add('Atividades', 'Por pessoa', p.name || 'pessoa removida', p.total);
  for (const o of A.resultados) add('Atividades', 'Resultado do contato com aluno', labels.out(o.outcome), o.count);
  add('Tarefas', 'Pendentes (agora)', '', A.tarefas.pendentes); add('Tarefas', 'Atrasadas (agora)', '', A.tarefas.atrasadas); add('Tarefas', 'Concluídas no período', '', A.tarefas.concluidas, 'tarefa concluída não é conversão');
  for (const p of A.tarefas.pessoas) { const n = p.name || 'sem responsável'; add('Tarefas', 'Pendentes por responsável', n, p.pendentes); add('Tarefas', 'Atrasadas por responsável', n, p.atrasadas); add('Tarefas', 'Concluídas por responsável', n, p.concluidas); }
  const C = r.conversao;
  add('Conversão', 'Convertidos no período', '', C.total, 'pela data da conversão');
  add('Conversão', 'Tempo médio até a conversão (dias)', '', C.media_dias, `dias corridos do cadastro à conversão; ${C.com_tempo} com datas válidas, ${C.ignorados} ignorados`);
  add('Conversão', 'Mediana (dias)', '', C.mediana_dias); add('Conversão', 'Menor (dias)', '', C.min_dias); add('Conversão', 'Maior (dias)', '', C.max_dias);
  for (const x of C.faixas) add('Conversão', 'Tempo até a conversão', x.label, x.count);
  add('Conversão', 'Convertidos: média de interações', '', C.comparacao.convertidos.media_interacoes); add('Conversão', 'Perdidos: média de interações', '', C.comparacao.perdidos.media_interacoes);
  add('Conversão', 'Perdidos: tempo médio até a perda (dias)', '', C.comparacao.perdidos.media_dias);
  for (const s of C.etapas) { add('Tempo na etapa', 'Em aberto agora', s.name, s.count); add('Tempo na etapa', 'Média de dias na etapa', s.name, s.media_dias); add('Tempo na etapa', 'Maior tempo (dias)', s.name, s.max_dias); }
  for (const p of C.parados) add('Tempo na etapa', 'Há mais tempo na etapa', `${p.name} (${p.stage})`, p.dias, p.exato ? '' : 'estimado: etapa trocada na edição');
  const T = r.retencao;
  add('Retenção', 'Alunos em risco agora', '', T.em_risco, `ativos há ${T.risk_days}+ dias sem presença confirmada`);
  add('Retenção', 'Alunos contatados no período', '', T.contatados, 'contato com aluno há 7+ dias sem presença');
  add('Retenção', 'Alunos que retornaram', '', T.retornaram, 'presença confirmada na chamada depois do contato');
  add('Retenção', 'Taxa de recuperação (%)', '', T.taxa.pct, `${T.taxa.retornaram} de ${T.taxa.contatados}`);
  add('Retenção', 'Tarefas de alunos pendentes', '', T.pendentes); add('Retenção', 'Tarefas de alunos atrasadas', '', T.atrasadas);
  const q = v => { let s = String(v ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  return { csv: '﻿' + [['Seção', 'Indicador', 'Item', 'Valor', 'Observação'], ...rows].map(x => x.map(q).join(';')).join('\r\n'), linhas: rows.length };
}
// Rótulos do CSV (os mesmos da tela).
const RPT_SRC = { indicacao: 'Indicação', instagram: 'Instagram', whatsapp: 'WhatsApp', site: 'Site', passou_na_porta: 'Passou na porta', evento: 'Evento', ex_aluno: 'Ex-aluno', outro: 'Outro', nao_informada: 'Não informada' };
const RPT_KIND = { ligacao: 'Ligação', whatsapp: 'WhatsApp', email: 'E-mail', visita: 'Visita', aula_experimental: 'Aula experimental', nota: 'Nota' };
const RPT_OUT = { sem_resposta: 'Sem resposta', conversou: 'Conversou', quer_voltar: 'Quer voltar', nao_volta: 'Não pretende voltar', null: 'Sem resultado registrado' };

// =====================================================================
// EST-01: produtos e estoque (docs/estoque.md). Sem preço, venda, cobrança ou fornecedor: só quantidade.
// Saldo = stock_variants.qty (>= 0 pelo CHECK). Toda mudança de saldo é uma linha de stock_movements no MESMO batch, com o saldo
// anterior e o posterior lidos e gravados pelo próprio banco (INSERT ... SELECT v.qty), e o UPDATE do saldo só acontece se a
// linha da movimentação foi inserida. Duas movimentações ao mesmo tempo: cada batch é uma transação; a segunda vê o saldo já
// alterado pela primeira e, se não houver saldo, não grava nada (409).
// =====================================================================
const STK_IN = ['compra', 'devolucao', 'ajuste_entrada'], STK_OUT = ['entrega', 'uso_interno', 'perda', 'ajuste_saida'];
const STK_ADJUST = ['ajuste_entrada', 'ajuste_saida'];
const STK_PRODUCT_FIELDS = ['name', 'description', 'category_id', 'active'];
const STK_VARIANT_FIELDS = ['name', 'size', 'color', 'sku', 'min_qty', 'active'];
const STK_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
// Situação do saldo: zerado (0), baixo (no mínimo ou abaixo, quando há mínimo) ou ok.
const stkStatus = v => v.qty === 0 ? 'zerado' : v.min_qty > 0 && v.qty <= v.min_qty ? 'baixo' : 'ok';
const stkVariantOut = v => ({ id: v.id, product_id: v.product_id, name: v.name, size: v.size, color: v.color, sku: v.sku, min_qty: v.min_qty, qty: v.qty,
  active: !!v.active, status: stkStatus(v), created_at: v.created_at, updated_at: v.updated_at });
function stkVariantFields(b) {
  const o = {
    name: str(b.name, { min: 1, max: 60, field: 'Identificação da variação', required: true }),
    size: str(b.size, { max: 20, field: 'Tamanho' }) || null,
    color: str(b.color, { max: 30, field: 'Cor' }) || null,
    sku: str(b.sku, { max: 40, field: 'Código (SKU)' }) || null,
    min_qty: int(b.min_qty ?? 0, 0, 100000, 'Estoque mínimo') ?? 0
  };
  return o;
}
async function stkProductFields(db, b) {
  const o = {
    name: str(b.name, { min: 2, max: 80, field: 'Nome do produto', required: true }),
    description: str(b.description, { max: 1000, field: 'Descrição' }) || null,
    category_id: idOf(b.category_id, 'Categoria')
  };
  if (o.category_id && !(await first(db, 'SELECT 1 x FROM stock_categories WHERE id = ?', o.category_id))) bad('Categoria não encontrada.');
  return o;
}
const STK_MOV_SELECT = `SELECT m.*, v.name variant_name, v.size variant_size, v.color variant_color, p.id product_id, p.name product_name, c.name category_name,
    s.name staff_name, st.name student_name, (SELECT x.id FROM stock_movements x WHERE x.corrects_id = m.id) corrected_by,
    (SELECT o.kind FROM stock_movements o WHERE o.id = m.corrects_id) corrects_kind
  FROM stock_movements m JOIN stock_variants v ON v.id = m.variant_id JOIN stock_products p ON p.id = v.product_id
  LEFT JOIN stock_categories c ON c.id = p.category_id LEFT JOIN staff s ON s.id = m.staff_id LEFT JOIN students st ON st.id = m.student_id`;
const stkMovOut = (r, me) => ({ id: r.id, direction: r.direction, kind: r.kind, quantity: r.quantity, qty_before: r.qty_before, qty_after: r.qty_after, note: r.note,
  occurred_at: r.occurred_at, product: { id: r.product_id, name: r.product_name, category: r.category_name || null },
  variant: { id: r.variant_id, name: r.variant_name, size: r.variant_size, color: r.variant_color },
  staff: r.staff_id ? { id: r.staff_id, name: r.staff_name } : null, student: r.student_id ? { id: r.student_id, name: r.student_name } : null,
  corrects: r.corrects_id ? { id: r.corrects_id, kind: r.corrects_kind } : null, corrected_by: r.corrected_by || null,
  can_correct: me.role === 'admin' && r.kind !== 'correcao' && r.kind !== 'saldo_inicial' && !r.corrected_by });
// Comandos de uma movimentação para entrar num batch: a linha (com saldo anterior e posterior calculados pelo banco) e o saldo.
// `extra`: condição SQL a mais (com parâmetros) avaliada no mesmo INSERT. active=false: vale mesmo com variação/produto inativos (correção).
function stkMoveStmts(db, m, { active = true, expected = null, extra = '', extraP = [] } = {}) {
  const delta = m.direction === 'entrada' ? m.quantity : -m.quantity;
  const cond = `v.id = ?${active ? ' AND v.active = 1 AND p.active = 1' : ''} AND v.qty + ? BETWEEN 0 AND 1000000${expected != null ? ' AND v.qty = ?' : ''}${extra}`;
  return [
    db.prepare(`INSERT INTO stock_movements (id, variant_id, direction, kind, quantity, qty_before, qty_after, note, student_id, corrects_id, request_id, staff_id)
        SELECT ?, v.id, ?, ?, ?, v.qty, v.qty + ?, ?, ?, ?, ?, ? FROM stock_variants v JOIN stock_products p ON p.id = v.product_id WHERE ${cond}`)
      .bind(m.id, m.direction, m.kind, m.quantity, delta, m.note || null, m.student_id || null, m.corrects_id || null, m.request_id || null, m.staff_id,
        m.variant_id, delta, ...(expected != null ? [expected] : []), ...extraP),
    db.prepare(`UPDATE stock_variants SET qty = qty + ?, updated_at = ${STK_NOW} WHERE id = ? AND EXISTS (SELECT 1 FROM stock_movements WHERE id = ?)`).bind(delta, m.variant_id, m.id)
  ];
}
// Por que uma movimentação não entrou (depois do batch): a resposta diz o que mudou, com o saldo atual.
async function stkWhyNot(db, vid, m, expected, active = true) {
  const v = await first(db, 'SELECT v.qty, v.active, p.active p_active FROM stock_variants v JOIN stock_products p ON p.id = v.product_id WHERE v.id = ?', vid);
  if (!v) throw new HttpError(404, 'Variação não encontrada.');
  if (active && (!v.active || !v.p_active)) throw new HttpError(409, 'Produto ou variação inativa: reative antes de movimentar o estoque.');
  if (expected != null && v.qty !== expected) throw new HttpError(409, `O saldo mudou enquanto você registrava: agora é ${v.qty}. Confira e tente de novo.`);
  if (m.direction === 'saida' && v.qty < m.quantity) throw new HttpError(409, `Saldo insuficiente: há ${v.qty} em estoque. O saldo não pode ficar negativo.`);
  if (m.direction === 'entrada' && v.qty + m.quantity > 1000000) bad('Saldo máximo de 1.000.000 unidades.');
  throw new HttpError(409, 'O estoque mudou enquanto você registrava. Recarregue e tente de novo.');
}
const stkUnique = e => { const s = String(e && (e.message || e)); return /UNIQUE/i.test(s) ? s : null; };

// =====================================================================
// GRD-01: graduação e evolução técnica configurável por modalidade (docs/graduacao.md). Convive com a graduação de
// jiu-jitsu que já existia (students.belt/degrees, promotions, rules, critérios de "aptos"), que não muda.
// Sistema = sequência de faixas de uma modalidade, configurada pela academia (nenhuma sequência fixa no código). Trajetória =
// graduação vigente do aluno em um sistema. Registro = cada mudança dela (inicial, promoção, correção), imutável. A promoção
// é sempre explícita: avaliação, frequência, idade ou tempo na faixa NUNCA promovem nem bloqueiam (só aparecem como apoio).
// Atomicidade: o registro é inserido com INSERT ... SELECT a partir da trajetória, condicionado à versão lida, e a trajetória
// só muda se o registro entrou (mesmo batch). Duas promoções ao mesmo tempo: a segunda não grava nada (409).
// =====================================================================
const GRD_RESULTS = ['aprovado', 'em_desenvolvimento', 'reprovado', 'inconclusiva'];
const GRD_EVAL_STATUS = ['agendada', 'realizada', 'cancelada', 'anulada'];
const GRD_KINDS = ['inicial', 'promocao', 'correcao'];
const GRD_SYSTEM_FIELDS = ['modality', 'name', 'description', 'active'];
const GRD_LEVEL_FIELDS = ['name', 'degrees', 'color', 'color2', 'active'];
const GRD_CRITERION_FIELDS = ['name', 'description', 'active'];
const GRD_LEVELS_MAX = 60, GRD_CRITERIA_MAX = 30;
const grdColor = (v, field, required = false) => {
  if (v === undefined || v === null || v === '') { if (required) bad(`${field} é obrigatória.`); return null; }
  if (typeof v !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(v)) bad(`${field} inválida: use o formato #rrggbb.`);
  return v.toLowerCase();
};
const grdSystemFields = b => ({
  modality: str(b.modality, { min: 2, max: 40, field: 'Modalidade', required: true }),
  name: str(b.name, { min: 2, max: 60, field: 'Nome do sistema', required: true }),
  description: str(b.description, { max: 500, field: 'Descrição' }) || null
});
const grdLevelFields = b => ({
  name: str(b.name, { min: 1, max: 40, field: 'Nome da faixa', required: true }),
  degrees: int(b.degrees ?? 0, 0, 10, 'Graus da faixa') ?? 0,
  color: grdColor(b.color ?? '#e8e6e1', 'Cor da faixa', true),
  color2: grdColor(b.color2, 'Segunda cor')
});
const grdCriterionFields = b => ({
  name: str(b.name, { min: 2, max: 60, field: 'Nome do critério', required: true }),
  description: str(b.description, { max: 300, field: 'Descrição do critério' }) || null
});
const grdRid = b => str(b.request_id, { min: 8, max: 64, field: 'Identificador da requisição', required: true });
const grdLevelOut = l => ({ id: l.id, system_id: l.system_id, name: l.name, position: l.position, degrees: l.degrees, color: l.color, color2: l.color2, active: !!l.active,
  ...(l.students !== undefined ? { students: l.students, in_use: !!(l.students || l.used) } : {}) });
const grdCriterionOut = c => ({ id: c.id, system_id: c.system_id, name: c.name, description: c.description, position: c.position, active: !!c.active });
// Etapas à frente da graduação atual, na ordem configurada: cada grau é uma etapa e entrar numa faixa nova (com 0 grau) é
// outra. Faixas inativas ficam fora (a atual vale mesmo inativa). Ex.: azul com 2 de 4 graus -> 3º grau (1 etapa), 4º grau
// (2), roxa (3). Promover para a 1ª etapa é o passo normal; para qualquer outra é salto (justificativa obrigatória).
function grdAhead(levels, cur) {
  const curLevel = levels.find(l => l.id === cur.level_id), seq = [];
  if (!curLevel) return seq;
  for (const l of levels) {
    if (l.position < curLevel.position || (!l.active && l.id !== curLevel.id)) continue;
    for (let d = l.id === curLevel.id ? cur.degree + 1 : 0; d <= l.degrees; d++) seq.push({ level_id: l.id, level_name: l.name, degree: d, steps: seq.length + 1 });
  }
  return seq;
}
const grdOrder = 'ORDER BY position, name COLLATE NOCASE';
const GRD_ENR_SELECT = `SELECT e.*, g.modality, g.name system_name, g.active system_active, l.name level_name, l.position level_position, l.degrees level_degrees,
    l.color level_color, l.color2 level_color2, l.active level_active, st.name student_name, st.status student_status, st.birth_date student_birth,
    r.kind rec_kind, r.staff_id rec_staff_id, rs.name rec_staff_name
  FROM grad_enrollments e JOIN grad_systems g ON g.id = e.system_id JOIN grad_levels l ON l.id = e.level_id JOIN students st ON st.id = e.student_id
  LEFT JOIN grad_records r ON r.id = e.record_id LEFT JOIN staff rs ON rs.id = r.staff_id`;
const grdEnrOut = e => ({ id: e.id, student: { id: e.student_id, name: e.student_name, status: e.student_status },
  system: { id: e.system_id, modality: e.modality, name: e.system_name, active: !!e.system_active },
  level: { id: e.level_id, name: e.level_name, position: e.level_position, degrees: e.level_degrees, color: e.level_color, color2: e.level_color2, active: !!e.level_active },
  degree: e.degree, since: e.since, version: e.version, record_id: e.record_id, notes: e.notes,
  recorded_by: e.rec_staff_id ? { id: e.rec_staff_id, name: e.rec_staff_name } : null, created_at: e.created_at, updated_at: e.updated_at });
const GRD_REC_SELECT = `SELECT r.*, g.modality, g.name system_name, st.name student_name, s.name staff_name, e.record_id current_id,
    tl.color to_color, tl.color2 to_color2, fl.color from_color, fl.color2 from_color2, (SELECT x.id FROM grad_records x WHERE x.corrects_id = r.id) corrected_by,
    (SELECT p.effective_date FROM grad_records p WHERE p.id = r.prev_id) prev_date
  FROM grad_records r JOIN grad_enrollments e ON e.id = r.enrollment_id JOIN grad_systems g ON g.id = r.system_id JOIN students st ON st.id = r.student_id
  JOIN grad_levels tl ON tl.id = r.to_level_id LEFT JOIN grad_levels fl ON fl.id = r.from_level_id LEFT JOIN staff s ON s.id = r.staff_id`;
const grdRecOut = (r, me) => ({ id: r.id, kind: r.kind, enrollment_id: r.enrollment_id, student: { id: r.student_id, name: r.student_name },
  system: { id: r.system_id, modality: r.modality, name: r.system_name },
  from: r.from_level_id ? { level_id: r.from_level_id, label: r.from_label, degree: r.from_degree, color: r.from_color, color2: r.from_color2 } : null,
  to: { level_id: r.to_level_id, label: r.to_label, degree: r.to_degree, color: r.to_color, color2: r.to_color2 },
  skipped: !!r.skipped, justification: r.justification, note: r.note, effective_date: r.effective_date, corrects_id: r.corrects_id, corrected_by: r.corrected_by || null,
  // Registro vigente antes deste (a graduação de "from") e a data efetiva dele: a tela de correção sugere essa data ao voltar
  // para a graduação anterior e não deixa escolher data antes dela (a API recusa).
  prev: r.prev_id ? { id: r.prev_id, effective_date: r.prev_date } : null,
  current: r.current_id === r.id, staff: r.staff_id ? { id: r.staff_id, name: r.staff_name } : null, created_at: r.created_at,
  can_correct: me.role === 'admin' && r.current_id === r.id && !r.corrected_by });
const GRD_EVAL_SELECT = `SELECT v.*, g.modality, g.name system_name, st.name student_name, ev.name evaluator_name, cb.name created_by_name, xb.name cancelled_by_name,
    (SELECT json_group_array(json_object('criterion_id', z.criterion_id, 'name', z.criterion_name, 'score', z.score, 'comment', z.comment))
       FROM (SELECT c.* FROM grad_evaluation_scores c LEFT JOIN grad_criteria k ON k.id = c.criterion_id WHERE c.evaluation_id = v.id ORDER BY k.position, c.criterion_name) z) scores_json
  FROM grad_evaluations v JOIN grad_systems g ON g.id = v.system_id JOIN students st ON st.id = v.student_id
  LEFT JOIN staff ev ON ev.id = v.evaluator_id LEFT JOIN staff cb ON cb.id = v.created_by LEFT JOIN staff xb ON xb.id = v.cancelled_by`;
const grdEvalOut = (v, me) => ({ id: v.id, enrollment_id: v.enrollment_id, student: { id: v.student_id, name: v.student_name },
  system: { id: v.system_id, modality: v.modality, name: v.system_name }, status: v.status, scheduled_for: v.scheduled_for, date: v.date,
  evaluator: v.evaluator_id ? { id: v.evaluator_id, name: v.evaluator_name } : null, level: v.level_id ? { id: v.level_id, label: v.level_label, degree: v.degree } : null,
  result: v.result, notes: v.notes, next_steps: v.next_steps, scores: JSON.parse(v.scores_json || '[]'), cancel_reason: v.cancel_reason,
  cancelled_by: v.cancelled_by ? { id: v.cancelled_by, name: v.cancelled_by_name } : null, cancelled_at: v.cancelled_at,
  created_by: v.created_by ? { id: v.created_by, name: v.created_by_name } : null, created_at: v.created_at, recorded_at: v.recorded_at,
  can_record: v.status === 'agendada', can_cancel: v.status === 'agendada', can_annul: v.status === 'realizada' && me.role === 'admin' });
// Informação de apoio ao professor (nunca bloqueia nem promove): idade, tempo desde a última graduação, presenças OFICIAIS
// (chamada do Diário de Aula, tabela attendance) desde então e a última avaliação realizada. As turmas não estão ligadas às
// modalidades deste módulo: as presenças contam todas as aulas com chamada do aluno.
async function grdSupport(db, e) {
  const today = todayStr();
  const [since, total, ev] = await Promise.all([
    first(db, 'SELECT count(*) n, max(l.date) last FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = ? AND l.date >= ? AND l.date <= ?', e.student_id, e.since, today),
    first(db, 'SELECT count(*) n FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = ? AND l.date <= ?', e.student_id, today),
    first(db, "SELECT date, result FROM grad_evaluations WHERE enrollment_id = ? AND status = 'realizada' ORDER BY date DESC, recorded_at DESC LIMIT 1", e.id)
  ]);
  return { age: ageOn(e.student_birth, today), days_since: Math.max(0, daysBetween(e.since, today)), months_since: Math.round(Math.max(0, monthsBetween(e.since, today)) * 10) / 10,
    classes_since: since.n, classes_total: total.n, last_class: since.last || null, last_evaluation: ev ? { date: ev.date, result: ev.result } : null };
}
async function grdLevels(db, sid) { return all(db, `SELECT * FROM grad_levels WHERE system_id = ? ${grdOrder}`, sid); }
// Sistema completo: faixas (com quantos alunos estão nelas e se já foram usadas em algum registro ou avaliação) e critérios.
async function grdSystemFull(db, sid) {
  const g = await first(db, 'SELECT g.*, s.name creator FROM grad_systems g LEFT JOIN staff s ON s.id = g.created_by WHERE g.id = ?', sid);
  if (!g) return null;
  const [levels, criteria, n] = await Promise.all([
    all(db, `SELECT l.*, (SELECT count(*) FROM grad_enrollments e WHERE e.level_id = l.id) students,
        (EXISTS (SELECT 1 FROM grad_records r WHERE r.to_level_id = l.id OR r.from_level_id = l.id) OR EXISTS (SELECT 1 FROM grad_evaluations v WHERE v.level_id = l.id)) used
      FROM grad_levels l WHERE l.system_id = ? ORDER BY l.position, l.name COLLATE NOCASE`, sid),
    all(db, `SELECT * FROM grad_criteria WHERE system_id = ? ${grdOrder}`, sid),
    first(db, 'SELECT count(*) n FROM grad_enrollments WHERE system_id = ?', sid)
  ]);
  return { id: g.id, modality: g.modality, name: g.name, description: g.description, active: !!g.active, created_by: g.creator || null, created_at: g.created_at, updated_at: g.updated_at,
    students: n.n, levels: levels.map(grdLevelOut), criteria: criteria.map(grdCriterionOut) };
}
// Notas dos critérios de uma avaliação realizada: critérios ativos do sistema, cada um uma vez, nota 1 a 5 e/ou comentário.
async function grdScores(db, systemId, raw) {
  const items = list(raw, 'Critérios avaliados');
  if (items.length > GRD_CRITERIA_MAX) bad(`No máximo ${GRD_CRITERIA_MAX} critérios.`);
  const crit = new Map((await all(db, 'SELECT * FROM grad_criteria WHERE system_id = ? AND active = 1', systemId)).map(c => [c.id, c])), seen = new Set(), out = [];
  for (const x of items) {
    if (!x || typeof x !== 'object') bad('Critério avaliado inválido.');
    const id = idOf(x.criterion_id, 'Critério', true), c = crit.get(id);
    if (!c) bad('Critério não encontrado ou inativo neste sistema.');
    if (seen.has(id)) bad(`O critério ${c.name} aparece duas vezes.`);
    seen.add(id);
    const score = int(x.score, 1, 5, `Nota de ${c.name}`), comment = str(x.comment, { max: 300, field: `Comentário de ${c.name}` }) || null;
    if (score === null && !comment) continue;   // critério não avaliado: fica de fora
    out.push({ criterion_id: id, name: c.name, score, comment });
  }
  return out;
}
// Faixa de uma avaliação para os filtros: a registrada nela (realizada/anulada: a graduação do aluno naquele dia) ou, se a
// avaliação ainda não tem faixa (agendada, ou cancelada antes de acontecer), a faixa ATUAL da trajetória. Sem isso, o filtro
// por faixa escondia todas as agendadas (level_id NULL), enquanto a distribuição de alunos da mesma tela usa a faixa atual.
const GRD_EVAL_LEVEL = 'coalesce(v.level_id, (SELECT ge.level_id FROM grad_enrollments ge WHERE ge.id = v.enrollment_id))';
// Intenção de uma avaliação nova, para comparar a repetição de um request_id com o que foi gravado. Só normaliza (sem
// consultar o banco nem validar): a validação de verdade continua na gravação. Notas: critérios com nota ou comentário.
const grdTxt = v => (typeof v === 'string' && v.trim()) ? v.trim() : null;
const grdNum = v => v === undefined || v === null || v === '' ? null : Number(v);
const grdScoreKey = items => (Array.isArray(items) ? items : []).map(x => x && typeof x === 'object' ? [String(x.criterion_id ?? ''), grdNum(x.score), grdTxt(x.comment)] : ['', null, null])
  .filter(([, s, c]) => s !== null || c !== null).map(x => JSON.stringify(x)).sort().join('|');
function grdEvalIntent(b, status, meId) {
  return status === 'agendada'
    ? ['agendada', grdTxt(b.scheduled_for), grdTxt(b.evaluator_id), grdTxt(b.notes)]
    : ['realizada', grdTxt(b.date) || todayStr(), grdTxt(b.evaluator_id) || meId, grdTxt(b.result), grdTxt(b.notes), grdTxt(b.next_steps), grdScoreKey(b.scores)];
}
// Compara com a avaliação gravada como ela NASCEU. Criada agendada (scheduled_for preenchido): a data prevista; avaliador e
// observações também, enquanto ninguém registrou o resultado (registrar troca os dois, e a repetição continua sendo a mesma).
function grdEvalSame(want, v) {
  if (want[0] === 'agendada') return v.scheduled_for !== null && v.scheduled_for === want[1]
    && (v.recorded_at !== null || ((v.evaluator_id ?? null) === want[2] && (v.notes ?? null) === want[3]));
  return v.scheduled_for === null && JSON.stringify(want) === JSON.stringify(['realizada', v.date, v.evaluator_id, v.result, v.notes, v.next_steps, grdScoreKey(JSON.parse(v.scores_json || '[]'))]);
}
const grdUnique = e => { const s = String(e && (e.message || e)); return /UNIQUE/i.test(s) ? s : null; };
const grdTrig = e => { const s = String(e && (e.message || e)); return /graduacao_|registro_graduacao|avaliacao_imutavel/.test(s) ? s : null; };

// ---------- FIN-01: módulo financeiro (docs/financeiro.md) ----------
// Tudo em centavos inteiros. Só o administrador vê e opera (professor: 403 + action_denied 'fin_admin'). Sem as tabelas da
// migração 014, as rotas respondem 501. As garantias de consistência (pago nunca acima do devido, pagamento imutável,
// cobrança/pagamento não apagáveis, uma cobrança por assinatura e competência) ficam no banco (gatilhos e índices da 014);
// o Worker valida antes para dar mensagens claras e grava histórico (fin_history) e auditoria no MESMO batch da escrita.
const FIN_PERIODS = { mensal: 1, bimestral: 2, trimestral: 3, semestral: 6, anual: 12 };
const FIN_PERIOD_LABEL = { mensal: 'Mensal', bimestral: 'Bimestral', trimestral: 'Trimestral', semestral: 'Semestral', anual: 'Anual' };
const FIN_METHODS = ['dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'transferencia', 'boleto', 'outro'];
const FIN_METHOD_LABEL = { dinheiro: 'Dinheiro', pix: 'Pix', cartao_credito: 'Cartão de crédito', cartao_debito: 'Cartão de débito', transferencia: 'Transferência', boleto: 'Boleto', outro: 'Outro' };
const FIN_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";
const FIN_MAX = 100000000;   // R$ 1.000.000,00 por lançamento
const finSeen = new WeakSet();
async function hasFin(db) {
  if (finSeen.has(db)) return true;
  const r = await first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'fin_history'");
  if (r) finSeen.add(db);
  return !!r;
}
const isComp = s => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const finComp = (v, field, required = false) => {
  if (v === undefined || v === null || v === '') { if (required) bad(`${field} é obrigatória.`); return null; }
  if (!isComp(v)) bad(`${field} inválida (use AAAA-MM).`);
  return v;
};
const compIdx = c => +c.slice(0, 4) * 12 + (+c.slice(5, 7) - 1);
const compOf = i => `${String(Math.floor(i / 12)).padStart(4, '0')}-${String(i % 12 + 1).padStart(2, '0')}`;
const compAdd = (c, n) => compOf(compIdx(c) + n);
const compEnd = c => { const [y, m] = c.split('-').map(Number); return `${c}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`; };
const compLabel = c => `${c.slice(5, 7)}/${c.slice(0, 4)}`;
const finDue = (c, day) => `${c}-${String(day).padStart(2, '0')}`;   // dia de vencimento vai até 28: existe em todo mês
const finCents = (v, field, { min = 0, max = FIN_MAX, required = false } = {}) => int(v, min, max, field, required);
const finRid = v => { if (v === undefined || v === null || v === '') return null; if (typeof v !== 'string' || !/^[\w-]{8,64}$/.test(v)) bad('Identificador da operação inválido.'); return v; };
const finReason = (v, field = 'Motivo') => str(v, { min: 3, max: 200, field, required: true });
const finUnique = e => { const s = String(e && (e.message || e)); return /UNIQUE/i.test(s) ? s : null; };
const finCheck = e => { const s = String(e && (e.message || e)); return /CHECK constraint|pagamento_|cobranca_|despesa_/.test(s) ? s : null; };
// A assinatura vence na competência c? Pelo ciclo da periodicidade a partir do mês de início, até o mês do fim (se houver).
const finSubDue = (s, c) => { const d = compIdx(c) - compIdx(s.start_date.slice(0, 7)); return d >= 0 && d % FIN_PERIODS[s.period] === 0 && (!s.end_date || c <= s.end_date.slice(0, 7)); };
const FIN_TOTAL = '(c.amount_cents - c.discount_cents + c.surcharge_cents)';
// Situação derivada (nunca gravada): cancelada, paga, vencida (inclui parcialmente paga e vencida), parcial, aberta.
const finStatusSql = `CASE WHEN c.cancelled_at IS NOT NULL THEN 'cancelada' WHEN c.paid_cents >= ${FIN_TOTAL} THEN 'paga'
  WHEN c.due_date < ? THEN 'vencida' WHEN c.paid_cents > 0 THEN 'parcial' ELSE 'aberta' END`;
const FIN_CHARGE_SEL = `SELECT c.*, ${finStatusSql} status, st.name student_name, st.status student_status, p.name plan_name, s.period sub_period
  FROM fin_charges c JOIN students st ON st.id = c.student_id LEFT JOIN fin_subscriptions s ON s.id = c.subscription_id LEFT JOIN fin_plans p ON p.id = s.plan_id`;
const finChargeOut = (r, today) => {
  const total = r.amount_cents - r.discount_cents + r.surcharge_cents;
  return { id: r.id, student: { id: r.student_id, name: r.student_name, status: r.student_status }, subscription_id: r.subscription_id, plan_name: r.plan_name || null,
    competence: r.competence, kind: r.kind, description: r.description, due_date: r.due_date, amount_cents: r.amount_cents, discount_cents: r.discount_cents,
    surcharge_cents: r.surcharge_cents, total_cents: total, paid_cents: r.paid_cents, open_cents: r.cancelled_at ? 0 : Math.max(0, total - r.paid_cents),
    status: r.status, partial: r.paid_cents > 0 && r.paid_cents < total, days_late: r.status === 'vencida' ? daysBetween(r.due_date, today) : 0,
    cancelled_at: r.cancelled_at, cancel_reason: r.cancel_reason, external_ref: r.external_ref, created_at: r.created_at };
};
const FIN_PAY_SEL = `SELECT y.*, c.description charge_description, c.due_date charge_due, c.competence, st.name student_name, sf.name staff_name, rb.name reversed_by_name
  FROM fin_payments y JOIN fin_charges c ON c.id = y.charge_id JOIN students st ON st.id = y.student_id
  LEFT JOIN staff sf ON sf.id = y.staff_id LEFT JOIN staff rb ON rb.id = y.reversed_by`;
const finPayOut = r => ({ id: r.id, charge: { id: r.charge_id, description: r.charge_description, due_date: r.charge_due, competence: r.competence },
  student: { id: r.student_id, name: r.student_name }, amount_cents: r.amount_cents, method: r.method, method_label: FIN_METHOD_LABEL[r.method], paid_at: r.paid_at,
  note: r.note, receipt_no: r.receipt_no, source: r.source, simulated: pixIsSimulated(r.external_ref), staff: r.staff_id ? { id: r.staff_id, name: r.staff_name } : null, created_at: r.created_at,
  reversed_at: r.reversed_at, reverse_reason: r.reverse_reason, reversed_by: r.reversed_by ? { id: r.reversed_by, name: r.reversed_by_name } : null,
  late_days: Math.max(0, daysBetween(r.charge_due, r.paid_at)) });
const FIN_EXP_SEL = `SELECT e.*, k.name category_name, pb.name paid_by_name FROM fin_expenses e JOIN fin_expense_categories k ON k.id = e.category_id LEFT JOIN staff pb ON pb.id = e.paid_by`;
const finExpStatus = (e, today) => e.cancelled_at ? 'cancelada' : e.paid_at ? 'paga' : e.due_date < today ? 'vencida' : 'a_pagar';
const finExpOut = (e, today) => ({ id: e.id, description: e.description, category: { id: e.category_id, name: e.category_name }, amount_cents: e.amount_cents,
  due_date: e.due_date, recurrence_id: e.recurrence_id, competence: e.competence, paid_at: e.paid_at, paid_method: e.paid_method,
  paid_by: e.paid_by ? { id: e.paid_by, name: e.paid_by_name } : null, note: e.note, status: finExpStatus(e, today), days_late: !e.paid_at && !e.cancelled_at && e.due_date < today ? daysBetween(e.due_date, today) : 0,
  cancelled_at: e.cancelled_at, cancel_reason: e.cancel_reason, created_at: e.created_at });
// Linha de histórico no MESMO batch da escrita; `where`/`params` condicionam ao sucesso da escrita principal.
function finHist(db, entity, entityId, studentId, action, detail, staffId, where = null, params = []) {
  const d = detail ? JSON.stringify(detail) : null;
  if (!where) return db.prepare('INSERT INTO fin_history (entity, entity_id, student_id, action, detail, staff_id) VALUES (?, ?, ?, ?, ?, ?)').bind(entity, entityId, studentId, action, d, staffId);
  return db.prepare(`INSERT INTO fin_history (entity, entity_id, student_id, action, detail, staff_id) SELECT ?, ?, ?, ?, ?, ? WHERE ${where}`).bind(entity, entityId, studentId, action, d, staffId, ...params);
}
const finHistOut = h => ({ id: h.id, entity: h.entity, entity_id: h.entity_id, student_id: h.student_id, action: h.action, detail: h.detail ? JSON.parse(h.detail) : null,
  staff: h.staff_id ? { id: h.staff_id, name: h.staff_name } : null, at: h.at });
const FIN_HIST_SEL = 'SELECT h.*, s.name staff_name FROM fin_history h LEFT JOIN staff s ON s.id = h.staff_id';

// Mensalidades e despesas fixas de uma competência. Idempotente: o índice único (assinatura|recorrência, competência) e o
// ON CONFLICT DO NOTHING garantem uma por mês mesmo com duas gerações ao mesmo tempo; o histórico só é gravado se a linha nasceu.
async function finGenerate(db, me, comp, dry) {
  const subs = await all(db, `SELECT s.*, p.name plan_name, st.name student_name, st.status student_status FROM fin_subscriptions s
    JOIN fin_plans p ON p.id = s.plan_id JOIN students st ON st.id = s.student_id
    WHERE s.start_date <= ? AND (s.end_date IS NULL OR s.end_date >= ?) AND (s.status = 'ativa' OR s.end_date IS NOT NULL)`, compEnd(comp), comp + '-01');
  const cycle = subs.filter(s => finSubDue(s, comp));
  const have = new Set((await all(db, 'SELECT subscription_id FROM fin_charges WHERE competence = ? AND subscription_id IS NOT NULL', comp)).map(r => r.subscription_id));
  const out = { competence: comp, charges: { due: cycle.length, existing: 0, created: 0, exempt: 0, inactive_student: 0, total_cents: 0, items: [] },
    expenses: { due: 0, existing: 0, created: 0, total_cents: 0, items: [] } };
  const todo = [];
  for (const s of cycle) {
    if (have.has(s.id)) { out.charges.existing++; continue; }
    if (s.amount_cents - s.discount_cents <= 0) { out.charges.exempt++; continue; }
    if (s.student_status !== 'ativo') { out.charges.inactive_student++; continue; }
    todo.push(s);
  }
  const recs = await all(db, `SELECT r.*, k.name category_name FROM fin_expense_recurrences r JOIN fin_expense_categories k ON k.id = r.category_id
    WHERE r.active = 1 AND r.start_month <= ? AND (r.end_month IS NULL OR r.end_month >= ?)`, comp, comp);
  const haveE = new Set((await all(db, 'SELECT recurrence_id FROM fin_expenses WHERE competence = ? AND recurrence_id IS NOT NULL', comp)).map(r => r.recurrence_id));
  out.expenses.due = recs.length;
  const etodo = recs.filter(r => { if (haveE.has(r.id)) { out.expenses.existing++; return false; } return true; });
  if (dry) {
    out.charges.items = todo.map(s => ({ subscription_id: s.id, student: { id: s.student_id, name: s.student_name }, plan_name: s.plan_name, due_date: finDue(comp, s.due_day), total_cents: s.amount_cents - s.discount_cents }));
    out.charges.created = todo.length; out.charges.total_cents = todo.reduce((a, s) => a + s.amount_cents - s.discount_cents, 0);
    out.expenses.items = etodo.map(r => ({ recurrence_id: r.id, description: r.description, category: r.category_name, due_date: finDue(comp, r.due_day), amount_cents: r.amount_cents }));
    out.expenses.created = etodo.length; out.expenses.total_cents = etodo.reduce((a, r) => a + r.amount_cents, 0);
    return out;
  }
  const stmts = [], made = [];
  for (const s of todo) {
    const id = uuid(), desc = `${FIN_PERIODS[s.period] === 1 ? 'Mensalidade' : 'Plano'} ${s.plan_name} · ${compLabel(comp)}`.slice(0, 120);
    stmts.push(db.prepare(`INSERT INTO fin_charges (id, student_id, subscription_id, competence, kind, description, due_date, amount_cents, discount_cents, created_by)
      VALUES (?, ?, ?, ?, 'mensalidade', ?, ?, ?, ?, ?) ON CONFLICT (subscription_id, competence) WHERE subscription_id IS NOT NULL DO NOTHING`)
      .bind(id, s.student_id, s.id, comp, desc, finDue(comp, s.due_day), s.amount_cents, s.discount_cents, me.id));
    stmts.push(finHist(db, 'cobranca', id, s.student_id, 'gerada', { competencia: comp, valor: s.amount_cents, desconto: s.discount_cents, vencimento: finDue(comp, s.due_day) }, me.id,
      'EXISTS (SELECT 1 FROM fin_charges WHERE id = ?)', [id]));
    made.push(['c', id, s.amount_cents - s.discount_cents]);
  }
  for (const r of etodo) {
    const id = uuid();
    stmts.push(db.prepare(`INSERT INTO fin_expenses (id, description, category_id, amount_cents, due_date, recurrence_id, competence, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (recurrence_id, competence) WHERE recurrence_id IS NOT NULL DO NOTHING`)
      .bind(id, r.description, r.category_id, r.amount_cents, finDue(comp, r.due_day), r.id, comp, me.id));
    stmts.push(finHist(db, 'despesa', id, null, 'gerada', { competencia: comp, valor: r.amount_cents, recorrencia: r.id }, me.id, 'EXISTS (SELECT 1 FROM fin_expenses WHERE id = ?)', [id]));
    made.push(['e', id, r.amount_cents]);
  }
  for (let i = 0; i < stmts.length; i += 80) {
    const res = await db.batch(stmts.slice(i, i + 80));
    res.forEach((x, j) => {
      if ((i + j) % 2) return;   // só os INSERT principais (o par seguinte é o histórico)
      const [k, , cents] = made[(i + j) / 2];
      if (x.meta?.changes === 1) { const o = k === 'c' ? out.charges : out.expenses; o.created++; o.total_cents += cents; }
      else if (k === 'c') out.charges.existing++; else out.expenses.existing++;
    });
  }
  if (out.charges.created || out.expenses.created) {
    await audit(db, 'fin_generated', { actor: me.id, detail: { competencia: comp, cobrancas: out.charges.created, despesas: out.expenses.created } }).run();
  }
  return out;
}

async function finOverview(db, from, to, today) {
  const one = async (sql, ...p) => (await first(db, sql, ...p)) || {};
  const endC = to.slice(0, 7), startC = compAdd(endC, -11), s0 = startC + '-01', s1 = compEnd(endC);
  // As consultas são independentes: disparadas juntas (antes eram sequenciais; a Home Executiva espera por esta resposta).
  const p_rec = one('SELECT coalesce(sum(amount_cents), 0) v, count(*) n FROM fin_payments WHERE reversed_at IS NULL AND paid_at BETWEEN ? AND ?', from, to);
  const p_exp = one(`SELECT coalesce(sum(${FIN_TOTAL}), 0) total, coalesce(sum(c.paid_cents), 0) paid, coalesce(sum(${FIN_TOTAL} - c.paid_cents), 0) open, count(*) n
    FROM fin_charges c WHERE c.cancelled_at IS NULL AND c.due_date BETWEEN ? AND ?`, from, to);
  const p_late = one(`SELECT coalesce(sum(${FIN_TOTAL} - c.paid_cents), 0) v, count(*) n, count(DISTINCT c.student_id) students FROM fin_charges c
    WHERE c.cancelled_at IS NULL AND c.due_date < ? AND c.paid_cents < ${FIN_TOTAL}`, today);
  const p_dueTill = one(`SELECT coalesce(sum(${FIN_TOTAL}), 0) v FROM fin_charges c WHERE c.cancelled_at IS NULL AND c.due_date < ?`, today);
  const p_ex = one(`SELECT coalesce(sum(CASE WHEN paid_at BETWEEN ? AND ? THEN amount_cents END), 0) paid,
    coalesce(sum(CASE WHEN cancelled_at IS NULL AND due_date BETWEEN ? AND ? THEN amount_cents END), 0) due,
    coalesce(sum(CASE WHEN cancelled_at IS NULL AND paid_at IS NULL AND due_date < ? THEN amount_cents END), 0) late FROM fin_expenses`, from, to, from, to, today);
  const map = rows => Object.fromEntries(rows.map(r => [r.m, r.v]));
  const p_pm = all(db, 'SELECT substr(paid_at, 1, 7) m, sum(amount_cents) v FROM fin_payments WHERE reversed_at IS NULL AND paid_at BETWEEN ? AND ? GROUP BY m', s0, s1);
  const p_em = all(db, 'SELECT substr(paid_at, 1, 7) m, sum(amount_cents) v FROM fin_expenses WHERE paid_at BETWEEN ? AND ? GROUP BY m', s0, s1);
  const p_cm = all(db, `SELECT substr(c.due_date, 1, 7) m, sum(${FIN_TOTAL}) v, sum(${FIN_TOTAL} - c.paid_cents) o FROM fin_charges c WHERE c.cancelled_at IS NULL AND c.due_date BETWEEN ? AND ? GROUP BY m`, s0, s1);
  const p_subs = one("SELECT count(*) n, count(DISTINCT student_id) students FROM fin_subscriptions WHERE status = 'ativa'");
  const [rec, exp, late, dueTill, ex, subs, pmRows, emRows, cmRows] = await Promise.all([p_rec, p_exp, p_late, p_dueTill, p_ex, p_subs, p_pm, p_em, p_cm]);
  const pm = map(pmRows), em = map(emRows);
  const cm = map(cmRows), om = Object.fromEntries(cmRows.map(r => [r.m, r.o]));   // om: o que ainda está em aberto das mensalidades que vencem no mês (Home Executiva)
  const series = Array.from({ length: 12 }, (_, i) => { const m = compAdd(startC, i); return { month: m, received_cents: pm[m] || 0, expenses_cents: em[m] || 0, expected_cents: cm[m] || 0, open_cents: om[m] || 0, result_cents: (pm[m] || 0) - (em[m] || 0) }; });
  return { period: { from, to }, today,
    received_cents: rec.v, payments: rec.n, expected_cents: exp.total, expected_paid_cents: exp.paid, open_cents: exp.open, charges: exp.n,
    overdue_cents: late.v, overdue_charges: late.n, overdue_students: late.students,
    delinquency_pct: dueTill.v > 0 ? Math.round(late.v / dueTill.v * 1000) / 10 : 0,
    expenses_paid_cents: ex.paid, expenses_due_cents: ex.due, expenses_late_cents: ex.late,
    result_cents: rec.v - ex.paid, series, active_subscriptions: subs.n, students_with_plan: subs.students };
}

async function finCashflow(db, from, to, today) {
  const curC = today.slice(0, 7), s0 = from + '-01', s1 = compEnd(to);
  const map = rows => Object.fromEntries(rows.map(r => [r.m, r.v]));
  const before = (await first(db, `SELECT (SELECT coalesce(sum(amount_cents), 0) FROM fin_payments WHERE reversed_at IS NULL AND paid_at < ?)
    - (SELECT coalesce(sum(amount_cents), 0) FROM fin_expenses WHERE paid_at < ?) v`, s0, s0)).v;
  const pin = map(await all(db, 'SELECT substr(paid_at, 1, 7) m, sum(amount_cents) v FROM fin_payments WHERE reversed_at IS NULL AND paid_at BETWEEN ? AND ? GROUP BY m', s0, s1));
  const pout = map(await all(db, 'SELECT substr(paid_at, 1, 7) m, sum(amount_cents) v FROM fin_expenses WHERE paid_at BETWEEN ? AND ? GROUP BY m', s0, s1));
  const fin = map(await all(db, `SELECT substr(c.due_date, 1, 7) m, sum(${FIN_TOTAL} - c.paid_cents) v FROM fin_charges c WHERE c.cancelled_at IS NULL AND c.paid_cents < ${FIN_TOTAL}
    AND c.due_date BETWEEN ? AND ? GROUP BY m`, s0, s1));
  const fout = map(await all(db, 'SELECT substr(due_date, 1, 7) m, sum(amount_cents) v FROM fin_expenses WHERE cancelled_at IS NULL AND paid_at IS NULL AND due_date BETWEEN ? AND ? GROUP BY m', s0, s1));
  // Previsão por planos e despesas fixas ainda não lançados nos meses futuros (estimativa, marcada à parte).
  const subs = await all(db, "SELECT s.* FROM fin_subscriptions s JOIN students st ON st.id = s.student_id WHERE (s.status = 'ativa' OR s.end_date IS NOT NULL) AND st.status = 'ativo' AND s.amount_cents - s.discount_cents > 0");
  const recs = await all(db, 'SELECT * FROM fin_expense_recurrences WHERE active = 1');
  const have = new Set((await all(db, "SELECT subscription_id || '|' || competence k FROM fin_charges WHERE subscription_id IS NOT NULL AND competence BETWEEN ? AND ?", from, to)).map(r => r.k));
  const haveE = new Set((await all(db, "SELECT recurrence_id || '|' || competence k FROM fin_expenses WHERE recurrence_id IS NOT NULL AND competence BETWEEN ? AND ?", from, to)).map(r => r.k));
  const n = compIdx(to) - compIdx(from) + 1, months = [];
  let acc = before;
  for (let i = 0; i < n; i++) {
    const m = compAdd(from, i), future = m >= curC;
    const inC = pin[m] || 0, outC = pout[m] || 0; acc += inC - outC;
    const estIn = future ? subs.filter(s => finSubDue(s, m) && !have.has(s.id + '|' + m)).reduce((a, s) => a + s.amount_cents - s.discount_cents, 0) : 0;
    const estOut = future ? recs.filter(r => r.start_month <= m && (!r.end_month || r.end_month >= m) && !haveE.has(r.id + '|' + m)).reduce((a, r) => a + r.amount_cents, 0) : 0;
    months.push({ month: m, in_cents: inC, out_cents: outC, net_cents: inC - outC, balance_cents: acc, future,
      expected_in_cents: future ? (fin[m] || 0) : 0, expected_out_cents: future ? (fout[m] || 0) : 0, estimated_in_cents: estIn, estimated_out_cents: estOut,
      overdue_in_cents: !future ? (fin[m] || 0) : 0 });
  }
  // Saldo projetado: a partir do saldo real até o mês corrente, somando o previsto (lançado + estimado) dos meses seguintes.
  let proj = before;
  for (const x of months) { proj += x.net_cents; if (x.future) proj += x.expected_in_cents + x.estimated_in_cents - x.expected_out_cents - x.estimated_out_cents; x.projected_balance_cents = proj; }
  return { from, to, today, opening_cents: before, months,
    totals: { in_cents: months.reduce((a, x) => a + x.in_cents, 0), out_cents: months.reduce((a, x) => a + x.out_cents, 0) } };
}

async function finMonthReport(db, month, today) {
  const s0 = month + '-01', s1 = compEnd(month);
  const byMethod = await all(db, 'SELECT method, count(*) n, sum(amount_cents) v FROM fin_payments WHERE reversed_at IS NULL AND paid_at BETWEEN ? AND ? GROUP BY method ORDER BY v DESC', s0, s1);
  const byCat = await all(db, `SELECT k.name, count(*) n, sum(e.amount_cents) v FROM fin_expenses e JOIN fin_expense_categories k ON k.id = e.category_id
    WHERE e.paid_at BETWEEN ? AND ? GROUP BY k.id ORDER BY v DESC`, s0, s1);
  const ch = (await first(db, `SELECT count(*) n, coalesce(sum(${FIN_TOTAL}), 0) total, coalesce(sum(c.paid_cents), 0) paid,
    coalesce(sum(CASE WHEN c.paid_cents < ${FIN_TOTAL} THEN ${FIN_TOTAL} - c.paid_cents END), 0) open,
    coalesce(sum(c.discount_cents), 0) discounts FROM fin_charges c WHERE c.cancelled_at IS NULL AND c.due_date BETWEEN ? AND ?`, s0, s1)) || {};
  const cancelled = (await first(db, 'SELECT count(*) n FROM fin_charges WHERE cancelled_at IS NOT NULL AND due_date BETWEEN ? AND ?', s0, s1)).n;
  const rec = byMethod.reduce((a, r) => a + r.v, 0), out = byCat.reduce((a, r) => a + r.v, 0);
  return { month, today, received_cents: rec, expenses_cents: out, result_cents: rec - out,
    by_method: byMethod.map(r => ({ method: r.method, label: FIN_METHOD_LABEL[r.method], count: r.n, cents: r.v })),
    by_category: byCat.map(r => ({ name: r.name, count: r.n, cents: r.v })),
    charges: { count: ch.n, total_cents: ch.total, paid_cents: ch.paid, open_cents: ch.open, discounts_cents: ch.discounts, cancelled } };
}

const finCsv = rows => '﻿' + rows.map(r => r.map(v => { let s = String(v ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }).join(';')).join('\r\n');
const finBRL = c => (c / 100).toFixed(2).replace('.', ',');

// ----- Portal do Aluno e da Família: mensalidades e recibos (SOMENTE LEITURA) -----
// Mostra o que o Financeiro já registrou, sem criar, alterar ou simular nada. Regras:
//  - desligado por padrão: a academia decide exibir (settings.fin_portal_visible, Financeiro › Planos); sem as tabelas, também indisponível;
//  - o id do aluno é conferido contra os alunos vinculados à sessão (aluno de outra conta e inexistente recebem o mesmo 404);
//  - projeção fechada, campo a campo: cobrança cancelada e pagamento estornado não aparecem; nada de equipe, motivos, observações,
//    histórico interno, request_id ou external_ref.
const FIN_PORTAL_KEY = 'fin_portal_visible';
async function finPortalEnabled(db) {
  if (!(await hasFin(db))) return false;
  return (await first(db, 'SELECT value FROM settings WHERE key = ?', FIN_PORTAL_KEY))?.value === '1';
}
async function finPortalGuard(db) {
  if (!(await finPortalEnabled(db))) throw new HttpError(501, 'As mensalidades ainda não estão disponíveis no Portal desta academia.');
}
async function finPortalView(db, sid) {
  const today = todayStr();
  const st = await first(db, 'SELECT id, name FROM students WHERE id = ?', sid);
  const rows = await all(db, `SELECT c.id, c.description, c.competence, c.due_date, c.amount_cents, c.discount_cents, c.surcharge_cents, c.paid_cents, ${finStatusSql} status
    FROM fin_charges c WHERE c.student_id = ? AND c.cancelled_at IS NULL ORDER BY c.due_date DESC, c.id LIMIT 120`, today, sid);
  const charges = rows.map(r => {
    const total = r.amount_cents - r.discount_cents + r.surcharge_cents;
    return { id: r.id, description: r.description, competence: r.competence, due_date: r.due_date, amount_cents: r.amount_cents, discount_cents: r.discount_cents,
      surcharge_cents: r.surcharge_cents, total_cents: total, paid_cents: r.paid_cents, open_cents: Math.max(0, total - r.paid_cents), status: r.status,
      partial: r.paid_cents > 0 && r.paid_cents < total, days_late: r.status === 'vencida' ? daysBetween(r.due_date, today) : 0 };
  });
  const open = charges.filter(c => c.open_cents > 0);
  const overdue = open.filter(c => c.status === 'vencida');
  // Totais sobre TODAS as cobranças ativas (a lista acima é só as 120 mais recentes).
  const agg = await first(db, `SELECT coalesce(sum(${FIN_TOTAL} - c.paid_cents), 0) open_cents,
      coalesce(sum(CASE WHEN c.due_date < ? THEN ${FIN_TOTAL} - c.paid_cents ELSE 0 END), 0) overdue_cents,
      coalesce(sum(CASE WHEN c.due_date < ? THEN 1 ELSE 0 END), 0) overdue_count,
      min(CASE WHEN c.due_date >= ? THEN c.due_date END) next_due
    FROM fin_charges c WHERE c.student_id = ? AND c.cancelled_at IS NULL AND c.paid_cents < ${FIN_TOTAL}`, today, today, today, sid);
  const nextDue = agg.next_due ? open.find(c => c.due_date === agg.next_due) || null : null;
  const plans = (await all(db, `SELECT s.amount_cents, s.discount_cents, s.period, s.due_day, p.name FROM fin_subscriptions s JOIN fin_plans p ON p.id = s.plan_id
    WHERE s.student_id = ? AND s.status = 'ativa' ORDER BY p.name COLLATE NOCASE`, sid))
    .map(p => ({ name: p.name, period_label: FIN_PERIOD_LABEL[p.period], total_cents: p.amount_cents - p.discount_cents, due_day: p.due_day }));
  const pays = (await all(db, `SELECT y.id, y.paid_at, y.amount_cents, y.method, y.receipt_no, y.external_ref, c.description FROM fin_payments y JOIN fin_charges c ON c.id = y.charge_id
    WHERE y.student_id = ? AND y.reversed_at IS NULL ORDER BY y.paid_at DESC, y.receipt_no DESC LIMIT 120`, sid))
    .map(y => ({ id: y.id, paid_at: y.paid_at, amount_cents: y.amount_cents, method_label: FIN_METHOD_LABEL[y.method], receipt_no: y.receipt_no, charge_description: y.description, simulated: pixIsSimulated(y.external_ref) }));
  return { today, student: { id: st.id, name: st.name }, plans,
    summary: { open_cents: agg.open_cents, overdue_cents: agg.overdue_cents, overdue_count: agg.overdue_count,
      next_due: nextDue ? { date: nextDue.due_date, cents: nextDue.open_cents, description: nextDue.description } : null },
    charges, payments: pays };
}
// Decisão 3A — em nome de quem sai o recibo. Aluno MENOR de idade na data do pagamento: no nome do responsável vinculado (conta de
// responsável ativa no Portal; o vínculo mais antigo, se houver mais de um). Menor sem responsável: no nome do próprio aluno. Maior de
// idade: sempre no próprio nome. Quando quem paga é o responsável, a referência cita o aluno ("Mensalidade 11/2026 de Teo").
async function receiptPayer(db, studentId, onDate) {
  const s = await first(db, 'SELECT name, birth_date FROM students WHERE id = ?', studentId);
  const minor = !!(s && s.birth_date && isDate(s.birth_date) && ageOn(s.birth_date, onDate || todayStr()) < 18);
  const g = minor ? await first(db, `SELECT a.name FROM portal_links l JOIN portal_accounts a ON a.id = l.account_id
      WHERE l.student_id = ? AND l.relation = 'guardian' AND l.revoked_at IS NULL AND a.active = 1 ORDER BY l.created_at, a.name COLLATE NOCASE LIMIT 1`, studentId) : null;
  return { payer_name: g ? g.name : (s ? s.name : ''), payer_role: g ? 'responsavel' : 'aluno', student_name: s ? s.name : '', minor };
}
async function finPortalReceipt(db, sid, payId) {
  const r = await first(db, `SELECT y.id, y.paid_at, y.amount_cents, y.method, y.receipt_no, y.created_at, y.external_ref, c.description, c.due_date,
      (c.amount_cents - c.discount_cents + c.surcharge_cents) total, c.paid_cents, st.name student_name
    FROM fin_payments y JOIN fin_charges c ON c.id = y.charge_id JOIN students st ON st.id = y.student_id
    WHERE y.id = ? AND y.student_id = ? AND y.reversed_at IS NULL`, payId, sid);
  if (!r) throw new HttpError(404, 'Recibo não encontrado.');
  const academy = (await first(db, "SELECT value FROM settings WHERE key = 'academy_name'"))?.value || 'Academia';
  const payer = await receiptPayer(db, sid, r.paid_at);
  return { receipt: { number: r.receipt_no, academy, student_name: r.student_name, payer_name: payer.payer_name, payer_role: payer.payer_role, amount_cents: r.amount_cents, method_label: FIN_METHOD_LABEL[r.method],
    paid_at: r.paid_at, issued_at: r.created_at, charge: { description: r.description, due_date: r.due_date }, charge_open_cents: Math.max(0, r.total - r.paid_cents), simulated: pixIsSimulated(r.external_ref) } };
}

async function finRoute({ db, me, path, method, url, body, admin }) {
  await admin('fin_admin');
  if (!(await hasFin(db))) throw new HttpError(501, 'O módulo financeiro ainda não está disponível nesta instalação.');
  const today = todayStr(), q = url.searchParams;
  let m;
  const charge = async id => { const r = await first(db, `${FIN_CHARGE_SEL} WHERE c.id = ?`, today, id); if (!r) throw new HttpError(404, 'Cobrança não encontrada.'); return r; };
  const studentOf = async id => { idOf(id, 'Aluno', true); const s = await first(db, 'SELECT id, name, status FROM students WHERE id = ?', id); if (!s) throw new HttpError(404, 'Aluno não encontrado.'); return s; };
  const range = (defFrom, defTo) => {
    const from = q.get('from') || defFrom, to = q.get('to') || defTo;
    if (!isDate(from) || !isDate(to)) bad('Período inválido.');
    if (from > to) bad('O início do período deve ser antes do fim.');
    if (daysBetween(from, to) > 3700) bad('Período longo demais (no máximo 10 anos).');
    return [from, to];
  };
  const monthStart = today.slice(0, 7) + '-01', monthEnd = compEnd(today.slice(0, 7));

  // ----- painel -----
  if (path === '/api/fin/overview' && method === 'GET') {
    const [from, to] = range(monthStart, monthEnd);
    // ?lite=1 (Home Executiva): só os números. As simulações de geração (pending_generation) são do Financeiro e custam duas rodadas de consultas.
    const lite = q.get('lite') === '1';
    const cur = today.slice(0, 7), next = compAdd(cur, 1);
    const upcomingP = all(db, `${FIN_CHARGE_SEL} WHERE c.cancelled_at IS NULL AND c.paid_cents < ${FIN_TOTAL} AND c.due_date BETWEEN ? AND ? ORDER BY c.due_date, st.name COLLATE NOCASE LIMIT 8`, today, today, addDays(today, 7));
    const [o, gens, upRows] = await Promise.all([finOverview(db, from, to, today), lite ? [] : Promise.all([finGenerate(db, me, cur, true), finGenerate(db, me, next, true)]), upcomingP]);
    const [g1, g2] = lite ? [] : gens;
    o.pending_generation = lite ? [] : [g1, g2].map(g => ({ competence: g.competence, charges: g.charges.created, charges_cents: g.charges.total_cents, expenses: g.expenses.created, expenses_cents: g.expenses.total_cents }));
    o.upcoming = upRows.map(r => finChargeOut(r, today));
    return json(o);
  }

  // ----- geração de mensalidades e despesas fixas (idempotente) -----
  if (path === '/api/fin/generate' && method === 'POST') {
    const b = await body(), comp = finComp(b.competence, 'Competência', true), dry = b.dry_run === true;
    if (compIdx(comp) > compIdx(today.slice(0, 7)) + 3) bad('Só dá para gerar até 3 meses à frente.');
    if (compIdx(comp) < compIdx(today.slice(0, 7)) - 24) bad('Competência antiga demais.');
    return json(await finGenerate(db, me, comp, dry), dry ? 200 : 201);
  }

  // ----- planos -----
  if (path === '/api/fin/plans' && method === 'GET') {
    const rows = await all(db, `SELECT p.*, (SELECT count(*) FROM fin_subscriptions s WHERE s.plan_id = p.id AND s.status = 'ativa') subs FROM fin_plans p ORDER BY p.active DESC, p.name COLLATE NOCASE`);
    return json({ items: rows.map(p => ({ id: p.id, name: p.name, description: p.description, amount_cents: p.amount_cents, period: p.period, period_label: FIN_PERIOD_LABEL[p.period],
      duration_months: p.duration_months, due_day: p.due_day, active: !!p.active, active_subscriptions: p.subs, updated_at: p.updated_at })) });
  }
  const planFields = (b, p = {}) => ({
    name: str(b.name ?? p.name, { min: 2, max: 60, field: 'Nome do plano', required: true }),
    description: b.description !== undefined ? str(b.description, { max: 300, field: 'Descrição' }) : (p.description ?? null),
    amount_cents: finCents(b.amount_cents ?? p.amount_cents, 'Valor', { required: true }),
    period: oneOf(b.period ?? p.period, Object.keys(FIN_PERIODS), 'Periodicidade', 'mensal'),
    duration_months: b.duration_months !== undefined ? int(b.duration_months, 1, 120, 'Duração (meses)') : (p.duration_months ?? null),
    due_day: int(b.due_day ?? p.due_day ?? 10, 1, 28, 'Dia de vencimento', true),
    active: flag(b.active, 'Ativo', p.active ?? 1)
  });
  if (path === '/api/fin/plans' && method === 'POST') {
    const o = planFields(await body()), id = uuid();
    if (await first(db, 'SELECT 1 x FROM fin_plans WHERE name = ? COLLATE NOCASE', o.name)) throw new HttpError(409, 'Já existe um plano com esse nome.');
    try {
      await db.batch([db.prepare('INSERT INTO fin_plans (id, name, description, amount_cents, period, duration_months, due_day, active, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, o.name, o.description, o.amount_cents, o.period, o.duration_months, o.due_day, o.active, me.id),
        finHist(db, 'plano', id, null, 'criado', { nome: o.name, valor: o.amount_cents, periodicidade: o.period, duracao: o.duration_months, vencimento: o.due_day }, me.id),
        audit(db, 'fin_plan_saved', { actor: me.id, detail: { plano: id, acao: 'criado' } })]);
    } catch (e) { if (finUnique(e)) throw new HttpError(409, 'Já existe um plano com esse nome.'); throw e; }
    return json({ plan: { id, ...o, active: !!o.active } }, 201);
  }
  if ((m = path.match(/^\/api\/fin\/plans\/([0-9a-f-]{36})$/)) && method === 'PUT') {
    const id = m[1], p = await first(db, 'SELECT * FROM fin_plans WHERE id = ?', id);
    if (!p) throw new HttpError(404, 'Plano não encontrado.');
    const b = await body(), o = planFields(b, p), apply = b.apply_to_active === true;
    const changes = {}; for (const k of ['name', 'description', 'amount_cents', 'period', 'duration_months', 'due_day', 'active']) if ((o[k] ?? null) !== (p[k] ?? null)) changes[k] = [p[k] ?? null, o[k] ?? null];
    const subs = apply && changes.amount_cents ? await all(db, "SELECT id, student_id, amount_cents, discount_cents FROM fin_subscriptions WHERE plan_id = ? AND status = 'ativa'", id) : [];
    if (!Object.keys(changes).length) return json({ plan: { id, ...o, active: !!o.active }, updated_subscriptions: 0 });
    if (changes.name && await first(db, 'SELECT 1 x FROM fin_plans WHERE name = ? COLLATE NOCASE AND id <> ?', o.name, id)) throw new HttpError(409, 'Já existe um plano com esse nome.');
    const op = uuid();
    const stmts = [db.prepare(`UPDATE fin_plans SET name = ?, description = ?, amount_cents = ?, period = ?, duration_months = ?, due_day = ?, active = ?, updated_at = ${FIN_NOW} WHERE id = ? AND updated_at = ?`)
      .bind(o.name, o.description, o.amount_cents, o.period, o.duration_months, o.due_day, o.active, id, p.updated_at),
      finHist(db, 'plano', id, null, 'alterado', { campos: changes, aplicado_assinaturas: subs.length, op }, me.id, 'changes() = 1'),
      audit(db, 'fin_plan_saved', { actor: me.id, detail: { plano: id, acao: 'alterado' } }, { where: 'changes() = 1' })];
    // As assinaturas só mudam se a alteração do plano foi gravada NESTE batch (o histórico com este "op" existe).
    const planDone = "EXISTS (SELECT 1 FROM fin_history WHERE entity = 'plano' AND entity_id = ? AND json_extract(detail, '$.op') = ?)";
    for (const s of subs) {
      // Novo valor nas assinaturas ativas (só se o administrador pediu); o desconto em reais é mantido, limitado ao novo valor.
      const disc = Math.min(s.discount_cents, o.amount_cents);
      stmts.push(db.prepare(`UPDATE fin_subscriptions SET amount_cents = ?, discount_cents = ?, updated_at = ${FIN_NOW} WHERE id = ? AND status = 'ativa' AND ${planDone}`).bind(o.amount_cents, disc, s.id, id, op));
      stmts.push(finHist(db, 'assinatura', s.id, s.student_id, 'valor_do_plano_aplicado', { valor: [s.amount_cents, o.amount_cents], desconto: [s.discount_cents, disc] }, me.id, 'changes() = 1'));
    }
    let res;
    try { res = await db.batch(stmts); } catch (e) { if (finUnique(e)) throw new HttpError(409, 'Já existe um plano com esse nome.'); throw e; }
    if (res[0].meta?.changes !== 1) throw new HttpError(409, 'O plano foi alterado por outra pessoa. Recarregue e tente de novo.');
    return json({ plan: { id, ...o, active: !!o.active }, updated_subscriptions: subs.length });
  }
  if ((m = path.match(/^\/api\/fin\/plans\/([0-9a-f-]{36})\/history$/)) && method === 'GET') {
    if (!(await first(db, 'SELECT 1 x FROM fin_plans WHERE id = ?', m[1]))) throw new HttpError(404, 'Plano não encontrado.');
    return json({ items: (await all(db, `${FIN_HIST_SEL} WHERE h.entity = 'plano' AND h.entity_id = ? ORDER BY h.id DESC LIMIT 200`, m[1])).map(finHistOut) });
  }

  // ----- assinaturas (plano do aluno) -----
  const subOut = s => ({ id: s.id, student: { id: s.student_id, name: s.student_name }, plan: { id: s.plan_id, name: s.plan_name }, amount_cents: s.amount_cents,
    discount_cents: s.discount_cents, total_cents: s.amount_cents - s.discount_cents, period: s.period, period_label: FIN_PERIOD_LABEL[s.period], due_day: s.due_day,
    start_date: s.start_date, end_date: s.end_date, status: s.status, notes: s.notes, ended_at: s.ended_at, end_reason: s.end_reason, created_at: s.created_at });
  const SUB_SEL = 'SELECT s.*, p.name plan_name, st.name student_name FROM fin_subscriptions s JOIN fin_plans p ON p.id = s.plan_id JOIN students st ON st.id = s.student_id';
  if (path === '/api/fin/subscriptions' && method === 'GET') {
    const st = oneOf(q.get('status'), ['ativa', 'encerrada', 'todas'], 'Situação', 'ativa'), sid = idOf(q.get('student'), 'Aluno'), pid = idOf(q.get('plan'), 'Plano');
    const w = [], p = [];
    if (st !== 'todas') { w.push('s.status = ?'); p.push(st); }
    if (sid) { w.push('s.student_id = ?'); p.push(sid); }
    if (pid) { w.push('s.plan_id = ?'); p.push(pid); }
    return json({ items: (await all(db, `${SUB_SEL} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY st.name COLLATE NOCASE, s.start_date DESC LIMIT 1000`, ...p)).map(subOut) });
  }
  if (path === '/api/fin/subscriptions' && method === 'POST') {
    const b = await body(), stu = await studentOf(b.student_id);
    if (stu.status === 'inativo') throw new HttpError(409, 'Aluno inativo não recebe plano. Reative o cadastro antes.');
    const plan = await first(db, 'SELECT * FROM fin_plans WHERE id = ?', idOf(b.plan_id, 'Plano', true));
    if (!plan) throw new HttpError(404, 'Plano não encontrado.');
    if (!plan.active) throw new HttpError(409, 'Este plano está inativo.');
    const amount = finCents(b.amount_cents ?? plan.amount_cents, 'Valor', { required: true });
    const discount = finCents(b.discount_cents ?? 0, 'Desconto') ?? 0;
    if (discount > amount) bad('O desconto não pode ser maior que o valor.');
    const start = b.start_date || today;
    if (!isDate(start)) bad('Data de início inválida.');
    if (daysBetween(today, start) > 366 || daysBetween(start, today) > 3660) bad('Data de início fora do intervalo aceito.');
    const end = b.end_date ? (isDate(b.end_date) ? b.end_date : bad('Data de término inválida.')) : plan.duration_months ? addDays(addMonthsClamp(start, plan.duration_months), -1) : null;
    if (end && end < start) bad('O término deve ser depois do início.');
    const dueDay = int(b.due_day ?? plan.due_day, 1, 28, 'Dia de vencimento', true), notes = str(b.notes, { max: 300, field: 'Observação' }), id = uuid();
    if (await first(db, "SELECT 1 x FROM fin_subscriptions WHERE student_id = ? AND plan_id = ? AND status = 'ativa'", stu.id, plan.id)) throw new HttpError(409, 'O aluno já tem este plano ativo.');
    try {
      await db.batch([db.prepare(`INSERT INTO fin_subscriptions (id, student_id, plan_id, amount_cents, discount_cents, period, due_day, start_date, end_date, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, stu.id, plan.id, amount, discount, plan.period, dueDay, start, end, notes, me.id),
        finHist(db, 'assinatura', id, stu.id, 'criada', { plano: plan.name, valor: amount, desconto: discount, periodicidade: plan.period, vencimento: dueDay, inicio: start, termino: end }, me.id),
        audit(db, 'fin_subscription_saved', { actor: me.id, target: ['student', stu.id], detail: { assinatura: id, acao: 'criada' } })]);
    } catch (e) { if (finUnique(e)) throw new HttpError(409, 'O aluno já tem este plano ativo.'); throw e; }
    return json({ subscription: subOut(await first(db, `${SUB_SEL} WHERE s.id = ?`, id)) }, 201);
  }
  if ((m = path.match(/^\/api\/fin\/subscriptions\/([0-9a-f-]{36})$/)) && method === 'PUT') {
    const s = await first(db, `${SUB_SEL} WHERE s.id = ?`, m[1]);
    if (!s) throw new HttpError(404, 'Plano do aluno não encontrado.');
    if (s.status !== 'ativa') throw new HttpError(409, 'Este plano do aluno já foi encerrado.');
    const b = await body();
    const o = { amount_cents: finCents(b.amount_cents ?? s.amount_cents, 'Valor', { required: true }), discount_cents: finCents(b.discount_cents ?? s.discount_cents, 'Desconto') ?? 0,
      due_day: int(b.due_day ?? s.due_day, 1, 28, 'Dia de vencimento', true), end_date: b.end_date === undefined ? s.end_date : (b.end_date || null),
      notes: b.notes !== undefined ? str(b.notes, { max: 300, field: 'Observação' }) : s.notes };
    if (o.discount_cents > o.amount_cents) bad('O desconto não pode ser maior que o valor.');
    if (o.end_date && (!isDate(o.end_date) || o.end_date < s.start_date)) bad('Data de término inválida.');
    const changes = {}; for (const k of Object.keys(o)) if ((o[k] ?? null) !== (s[k] ?? null)) changes[k] = [s[k] ?? null, o[k] ?? null];
    if (!Object.keys(changes).length) return json({ subscription: subOut(s) });
    if ((changes.amount_cents || changes.discount_cents) && !b.reason) bad('Informe o motivo da mudança de valor ou desconto.');
    const reason = b.reason ? finReason(b.reason) : null;
    const res = await db.batch([db.prepare(`UPDATE fin_subscriptions SET amount_cents = ?, discount_cents = ?, due_day = ?, end_date = ?, notes = ?, updated_at = ${FIN_NOW} WHERE id = ? AND status = 'ativa' AND updated_at = ?`)
      .bind(o.amount_cents, o.discount_cents, o.due_day, o.end_date, o.notes, s.id, s.updated_at),
      finHist(db, 'assinatura', s.id, s.student_id, 'alterada', { campos: changes, motivo: reason }, me.id, 'changes() = 1'),
      audit(db, 'fin_subscription_saved', { actor: me.id, target: ['student', s.student_id], detail: { assinatura: s.id, acao: 'alterada' } }, { where: 'changes() = 1' })]);
    if (res[0].meta?.changes !== 1) throw new HttpError(409, 'O plano do aluno foi alterado por outra pessoa. Recarregue e tente de novo.');
    return json({ subscription: subOut(await first(db, `${SUB_SEL} WHERE s.id = ?`, s.id)) });
  }
  if ((m = path.match(/^\/api\/fin\/subscriptions\/([0-9a-f-]{36})\/end$/)) && method === 'POST') {
    const s = await first(db, `${SUB_SEL} WHERE s.id = ?`, m[1]);
    if (!s) throw new HttpError(404, 'Plano do aluno não encontrado.');
    if (s.status !== 'ativa') throw new HttpError(409, 'Este plano do aluno já foi encerrado.');
    const b = await body(), end = b.end_date || today, reason = finReason(b.reason);
    if (!isDate(end) || end < s.start_date) bad('Data de término inválida.');
    const res = await db.batch([db.prepare(`UPDATE fin_subscriptions SET status = 'encerrada', end_date = ?, ended_at = ${FIN_NOW}, ended_by = ?, end_reason = ?, updated_at = ${FIN_NOW} WHERE id = ? AND status = 'ativa'`)
      .bind(end, me.id, reason, s.id),
      finHist(db, 'assinatura', s.id, s.student_id, 'encerrada', { termino: end, motivo: reason }, me.id, 'changes() = 1'),
      audit(db, 'fin_subscription_saved', { actor: me.id, target: ['student', s.student_id], detail: { assinatura: s.id, acao: 'encerrada' } }, { where: 'changes() = 1' })]);
    if (res[0].meta?.changes !== 1) throw new HttpError(409, 'Este plano do aluno já foi encerrado.');
    // Cobranças futuras em aberto, depois do término, ficam como estão: o administrador decide cancelar uma a uma (com motivo).
    const after = (await first(db, 'SELECT count(*) n FROM fin_charges WHERE subscription_id = ? AND cancelled_at IS NULL AND paid_cents = 0 AND competence > ?', s.id, end.slice(0, 7))).n;
    return json({ subscription: subOut(await first(db, `${SUB_SEL} WHERE s.id = ?`, s.id)), open_charges_after_end: after });
  }

  // ----- cobranças -----
  if (path === '/api/fin/charges' && method === 'GET') {
    const st = oneOf(q.get('status'), ['pendentes', 'abertas', 'vencidas', 'pagas', 'canceladas', 'todas'], 'Situação', 'pendentes');
    const w = [], p = [today];
    if (q.get('from') || q.get('to')) { const [from, to] = range('2000-01-01', '2100-12-31'); w.push('c.due_date BETWEEN ? AND ?'); p.push(from, to); }
    const sid = idOf(q.get('student'), 'Aluno'); if (sid) { w.push('c.student_id = ?'); p.push(sid); }
    const comp = finComp(q.get('competence'), 'Competência'); if (comp) { w.push('c.competence = ?'); p.push(comp); }
    const term = str(q.get('q'), { max: 80, field: 'Busca' }); if (term) { w.push("(st.name LIKE ? ESCAPE '\\' OR c.description LIKE ? ESCAPE '\\')"); p.push(likeOf(term), likeOf(term)); }
    const cond = { pendentes: `c.cancelled_at IS NULL AND c.paid_cents < ${FIN_TOTAL}`, abertas: `c.cancelled_at IS NULL AND c.paid_cents < ${FIN_TOTAL} AND c.due_date >= ?`,
      vencidas: `c.cancelled_at IS NULL AND c.paid_cents < ${FIN_TOTAL} AND c.due_date < ?`, pagas: `c.cancelled_at IS NULL AND c.paid_cents >= ${FIN_TOTAL}`, canceladas: 'c.cancelled_at IS NOT NULL', todas: '' }[st];
    if (cond) { w.push(cond); if (st === 'abertas' || st === 'vencidas') p.push(today); }
    const limit = int(q.get('limit') ?? 100, 1, 500, 'Limite'), offset = int(q.get('offset') ?? 0, 0, 1e6, 'Início');
    const where = w.length ? 'WHERE ' + w.join(' AND ') : '';
    const order = st === 'pagas' || st === 'canceladas' || st === 'todas' ? 'c.due_date DESC' : 'c.due_date ASC';
    const rows = await all(db, `${FIN_CHARGE_SEL} ${where} ORDER BY ${order}, st.name COLLATE NOCASE, c.id LIMIT ? OFFSET ?`, ...p, limit, offset);
    const tot = await first(db, `SELECT count(*) n, coalesce(sum(${FIN_TOTAL}), 0) total, coalesce(sum(CASE WHEN c.cancelled_at IS NULL THEN ${FIN_TOTAL} - c.paid_cents ELSE 0 END), 0) open
      FROM fin_charges c JOIN students st ON st.id = c.student_id ${where}`, ...p.slice(1));
    return json({ items: rows.map(r => finChargeOut(r, today)), total: tot.n, total_cents: tot.total, open_cents: tot.open, limit, offset });
  }
  if (path === '/api/fin/charges' && method === 'POST') {
    const b = await body(), rid = finRid(b.request_id);
    if (rid) { const ex = await first(db, 'SELECT id FROM fin_charges WHERE request_id = ?', rid); if (ex) return json({ charge: finChargeOut(await charge(ex.id), today), repeated: true }); }
    const stu = await studentOf(b.student_id);
    const o = { description: str(b.description, { min: 2, max: 120, field: 'Descrição', required: true }), due_date: b.due_date,
      amount_cents: finCents(b.amount_cents, 'Valor', { min: 1, required: true }), discount_cents: finCents(b.discount_cents ?? 0, 'Desconto') ?? 0 };
    if (!isDate(o.due_date)) bad('Vencimento inválido.');
    if (Math.abs(daysBetween(today, o.due_date)) > 3660) bad('Vencimento fora do intervalo aceito.');
    if (o.discount_cents > o.amount_cents) bad('O desconto não pode ser maior que o valor.');
    const id = uuid();
    try {
      await db.batch([db.prepare(`INSERT INTO fin_charges (id, student_id, kind, description, due_date, amount_cents, discount_cents, request_id, created_by) VALUES (?, ?, 'avulsa', ?, ?, ?, ?, ?, ?)`)
        .bind(id, stu.id, o.description, o.due_date, o.amount_cents, o.discount_cents, rid, me.id),
        finHist(db, 'cobranca', id, stu.id, 'criada', { descricao: o.description, valor: o.amount_cents, desconto: o.discount_cents, vencimento: o.due_date }, me.id),
        audit(db, 'fin_charge_saved', { actor: me.id, target: ['student', stu.id], detail: { cobranca: id, acao: 'criada' } })]);
    } catch (e) {
      if (rid && finUnique(e)) { const ex = await first(db, 'SELECT id FROM fin_charges WHERE request_id = ?', rid); if (ex) return json({ charge: finChargeOut(await charge(ex.id), today), repeated: true }); }
      throw e;
    }
    return json({ charge: finChargeOut(await charge(id), today) }, 201);
  }
  if ((m = path.match(/^\/api\/fin\/charges\/([0-9a-f-]{36})$/)) && method === 'GET') {
    const c = await charge(m[1]);
    const pays = (await all(db, `${FIN_PAY_SEL} WHERE y.charge_id = ? ORDER BY y.paid_at, y.receipt_no`, c.id)).map(finPayOut);
    const hist = (await all(db, `${FIN_HIST_SEL} WHERE (h.entity = 'cobranca' AND h.entity_id = ?) OR (h.entity = 'pagamento' AND h.entity_id IN (SELECT id FROM fin_payments WHERE charge_id = ?)) ORDER BY h.id DESC LIMIT 200`, c.id, c.id)).map(finHistOut);
    return json({ charge: finChargeOut(c, today), payments: pays, history: hist });
  }
  if ((m = path.match(/^\/api\/fin\/charges\/([0-9a-f-]{36})$/)) && method === 'PUT') {
    // Ajuste: desconto, acréscimo (multa/juros combinados), vencimento e descrição. Valor original nunca muda; motivo obrigatório.
    const c = await charge(m[1]);
    if (c.cancelled_at) throw new HttpError(409, 'Cobrança cancelada não pode ser alterada.');
    const b = await body(), reason = finReason(b.reason);
    const o = { discount_cents: finCents(b.discount_cents ?? c.discount_cents, 'Desconto') ?? 0, surcharge_cents: finCents(b.surcharge_cents ?? c.surcharge_cents, 'Acréscimo') ?? 0,
      due_date: b.due_date ?? c.due_date, description: str(b.description ?? c.description, { min: 2, max: 120, field: 'Descrição', required: true }) };
    if (!isDate(o.due_date)) bad('Vencimento inválido.');
    if (o.discount_cents > c.amount_cents + o.surcharge_cents) bad('O desconto não pode ser maior que o valor.');
    const total = c.amount_cents - o.discount_cents + o.surcharge_cents;
    if (total < c.paid_cents) throw new HttpError(409, 'Com esse ajuste o total ficaria menor que o já pago. Estorne um pagamento antes.');
    const changes = {}; for (const k of Object.keys(o)) if (o[k] !== c[k]) changes[k] = [c[k], o[k]];
    if (!Object.keys(changes).length) return json({ charge: finChargeOut(c, today) });
    let res;
    try {
      res = await db.batch([db.prepare(`UPDATE fin_charges SET discount_cents = ?, surcharge_cents = ?, due_date = ?, description = ?, updated_at = ${FIN_NOW} WHERE id = ? AND updated_at = ? AND cancelled_at IS NULL`)
        .bind(o.discount_cents, o.surcharge_cents, o.due_date, o.description, c.id, c.updated_at),
        finHist(db, 'cobranca', c.id, c.student_id, 'ajustada', { campos: changes, motivo: reason }, me.id, 'changes() = 1'),
        audit(db, 'fin_charge_saved', { actor: me.id, target: ['student', c.student_id], detail: { cobranca: c.id, acao: 'ajustada' } }, { where: 'changes() = 1' })]);
    } catch (e) { if (finCheck(e)) throw new HttpError(409, 'O ajuste deixaria a cobrança inconsistente com os pagamentos. Recarregue e confira.'); throw e; }
    if (res[0].meta?.changes !== 1) throw new HttpError(409, 'A cobrança mudou enquanto você ajustava (outro pagamento ou ajuste). Recarregue e tente de novo.');
    return json({ charge: finChargeOut(await charge(c.id), today) });
  }
  if ((m = path.match(/^\/api\/fin\/charges\/([0-9a-f-]{36})\/cancel$/)) && method === 'POST') {
    const c = await charge(m[1]);
    if (c.cancelled_at) throw new HttpError(409, 'Esta cobrança já está cancelada.');
    if (c.paid_cents > 0) throw new HttpError(409, 'A cobrança tem pagamento registrado. Estorne o pagamento antes de cancelar.');
    const reason = finReason((await body()).reason);
    let res;
    try {
      res = await db.batch([db.prepare(`UPDATE fin_charges SET cancelled_at = ${FIN_NOW}, cancelled_by = ?, cancel_reason = ?, updated_at = ${FIN_NOW} WHERE id = ? AND cancelled_at IS NULL AND paid_cents = 0`)
        .bind(me.id, reason, c.id),
        finHist(db, 'cobranca', c.id, c.student_id, 'cancelada', { motivo: reason, valor: c.amount_cents - c.discount_cents + c.surcharge_cents }, me.id, 'changes() = 1'),
        audit(db, 'fin_charge_saved', { actor: me.id, target: ['student', c.student_id], detail: { cobranca: c.id, acao: 'cancelada' } }, { where: 'changes() = 1' })]);
    } catch (e) { if (finCheck(e)) throw new HttpError(409, 'A cobrança mudou (pagamento registrado). Recarregue e confira.'); throw e; }
    if (res[0].meta?.changes !== 1) throw new HttpError(409, 'A cobrança mudou (pagamento registrado ou já cancelada). Recarregue e confira.');
    return json({ charge: finChargeOut(await charge(c.id), today) });
  }

  // ----- pagamentos (baixa manual) -----
  if (path === '/api/fin/payments' && method === 'POST') {
    const b = await body(), rid = finRid(b.request_id);
    const repeated = async () => { const ex = await first(db, `${FIN_PAY_SEL} WHERE y.request_id = ?`, rid); return ex ? json({ payment: finPayOut(ex), charge: finChargeOut(await charge(ex.charge_id), today), repeated: true }) : null; };
    if (rid) { const r = await repeated(); if (r) return r; }
    const c = await charge(idOf(b.charge_id, 'Cobrança', true));
    if (c.cancelled_at) throw new HttpError(409, 'Cobrança cancelada não recebe pagamento.');
    const total = c.amount_cents - c.discount_cents + c.surcharge_cents, open = total - c.paid_cents;
    if (open <= 0) throw new HttpError(409, 'Esta cobrança já está quitada.');
    const amount = finCents(b.amount_cents ?? open, 'Valor pago', { min: 1, required: true });
    if (amount > open) throw new HttpError(409, `O valor é maior que o saldo em aberto (${finBRL(open)}).`);
    const meth = oneOf(b.method, FIN_METHODS, 'Forma de pagamento', null); if (!meth) bad('Informe a forma de pagamento.');
    const paidAt = date(b.paid_at || today, 'Data do pagamento', true);
    if (daysBetween(paidAt, today) > 3660) bad('Data do pagamento antiga demais.');
    const note = str(b.note, { max: 200, field: 'Observação' }), id = uuid();
    const run = () => db.batch([
      db.prepare(`INSERT INTO fin_payments (id, charge_id, student_id, amount_cents, method, paid_at, note, receipt_no, request_id, staff_id)
        SELECT ?, c.id, c.student_id, ?, ?, ?, ?, (SELECT coalesce(max(receipt_no), 0) + 1 FROM /*global*/ fin_payments), ?, ? FROM fin_charges c
        WHERE c.id = ? AND c.cancelled_at IS NULL AND c.paid_cents + ? <= ${FIN_TOTAL}`).bind(id, amount, meth, paidAt, note, rid, me.id, c.id, amount),
      finHist(db, 'pagamento', id, c.student_id, 'registrado', { cobranca: c.id, valor: amount, forma: meth, data: paidAt }, me.id, 'EXISTS (SELECT 1 FROM fin_payments WHERE id = ?)', [id]),
      audit(db, 'fin_payment_saved', { actor: me.id, target: ['student', c.student_id], detail: { pagamento: id, cobranca: c.id, acao: 'registrado' } },
        { where: 'EXISTS (SELECT 1 FROM fin_payments WHERE id = ?)', params: [id] })]);
    let res;
    for (let attempt = 0; ; attempt++) {
      try { res = await run(); break; }
      catch (e) {
        const u = finUnique(e);
        if (u && /request_id/.test(u) && rid) { const r = await repeated(); if (r) return r; }
        if (u && /receipt_no/.test(u) && attempt < 3) continue;   // dois pagamentos ao mesmo tempo pegaram o mesmo número de recibo
        if (finCheck(e)) throw new HttpError(409, 'O saldo da cobrança mudou (outro pagamento ou ajuste). Recarregue e confira.');
        throw e;
      }
    }
    // D1 já pode ter confirmado o batch mesmo quando o adapter não devolve
    // meta.changes. Antes de dizer que falhou, confira o ID gerado: evita
    // mostrar erro ao operador depois de uma baixa que realmente foi gravada.
    const saved = await first(db, `${FIN_PAY_SEL} WHERE y.id = ?`, id);
    if (!saved) throw new HttpError(409, 'O saldo da cobrança mudou (outro pagamento, ajuste ou cancelamento). Recarregue e confira.');
    return json({ payment: finPayOut(saved), charge: finChargeOut(await charge(c.id), today) }, 201);
  }
  if (path === '/api/fin/payments' && method === 'GET') {
    const [from, to] = range(addDays(today, -30), today);
    const w = ['y.paid_at BETWEEN ? AND ?'], p = [from, to];
    const meth = oneOf(q.get('method'), FIN_METHODS, 'Forma de pagamento', null); if (meth) { w.push('y.method = ?'); p.push(meth); }
    const sid = idOf(q.get('student'), 'Aluno'); if (sid) { w.push('y.student_id = ?'); p.push(sid); }
    const st = oneOf(q.get('status'), ['validos', 'estornados', 'todos'], 'Situação', 'validos');
    if (st === 'validos') w.push('y.reversed_at IS NULL'); else if (st === 'estornados') w.push('y.reversed_at IS NOT NULL');
    const rows = await all(db, `${FIN_PAY_SEL} WHERE ${w.join(' AND ')} ORDER BY y.paid_at DESC, y.receipt_no DESC LIMIT 500`, ...p);
    return json({ items: rows.map(finPayOut), total_cents: rows.filter(r => !r.reversed_at).reduce((a, r) => a + r.amount_cents, 0), from, to });
  }
  if ((m = path.match(/^\/api\/fin\/payments\/([0-9a-f-]{36})$/)) && method === 'GET') {
    const r = await first(db, `${FIN_PAY_SEL} WHERE y.id = ?`, m[1]);
    if (!r) throw new HttpError(404, 'Pagamento não encontrado.');
    const academy = (await first(db, "SELECT value FROM settings WHERE key = 'academy_name'"))?.value || 'Academia';
    const payer = await receiptPayer(db, r.student_id, r.paid_at);
    return json({ payment: finPayOut(r), charge: finChargeOut(await charge(r.charge_id), today), receipt: { academy, number: r.receipt_no, issued_at: r.created_at, payer_name: payer.payer_name, payer_role: payer.payer_role, student_name: payer.student_name } });
  }
  if ((m = path.match(/^\/api\/fin\/payments\/([0-9a-f-]{36})\/reverse$/)) && method === 'POST') {
    const r = await first(db, 'SELECT * FROM fin_payments WHERE id = ?', m[1]);
    if (!r) throw new HttpError(404, 'Pagamento não encontrado.');
    if (r.reversed_at) throw new HttpError(409, 'Este pagamento já foi estornado.');
    const reason = finReason((await body()).reason);
    const res = await db.batch([db.prepare(`UPDATE fin_payments SET reversed_at = ${FIN_NOW}, reversed_by = ?, reverse_reason = ? WHERE id = ? AND reversed_at IS NULL`).bind(me.id, reason, r.id),
      finHist(db, 'pagamento', r.id, r.student_id, 'estornado', { cobranca: r.charge_id, valor: r.amount_cents, motivo: reason }, me.id, 'changes() = 1'),
      audit(db, 'fin_payment_saved', { actor: me.id, target: ['student', r.student_id], detail: { pagamento: r.id, cobranca: r.charge_id, acao: 'estornado' } }, { where: 'changes() = 1' })]);
    if (res[0].meta?.changes !== 1) throw new HttpError(409, 'Este pagamento já foi estornado.');
    return json({ payment: finPayOut(await first(db, `${FIN_PAY_SEL} WHERE y.id = ?`, r.id)), charge: finChargeOut(await charge(r.charge_id), today) });
  }

  // ----- inadimplência -----
  if (path === '/api/fin/delinquency' && method === 'GET') {
    const term = str(q.get('q'), { max: 80, field: 'Busca' }), minDays = int(q.get('min_days') ?? 1, 1, 3650, 'Dias de atraso');
    const rows = await all(db, `${FIN_CHARGE_SEL} WHERE c.cancelled_at IS NULL AND c.paid_cents < ${FIN_TOTAL} AND c.due_date <= ? ${term ? "AND st.name LIKE ? ESCAPE '\\'" : ''}
      ORDER BY c.due_date`, today, addDays(today, -minDays), ...(term ? [likeOf(term)] : []));
    const charges = rows.map(r => finChargeOut(r, today)), by = new Map();
    for (const c of charges) {
      const g = by.get(c.student.id) || { student: c.student, open_cents: 0, charges: 0, oldest_due: c.due_date, max_days: 0 };
      g.open_cents += c.open_cents; g.charges++; g.max_days = Math.max(g.max_days, c.days_late); if (c.due_date < g.oldest_due) g.oldest_due = c.due_date;
      by.set(c.student.id, g);
    }
    const students = [...by.values()].sort((a, b) => b.max_days - a.max_days || b.open_cents - a.open_cents);
    const bucket = d => d <= 15 ? 'ate_15' : d <= 30 ? 'ate_30' : d <= 60 ? 'ate_60' : 'mais_60';
    const buckets = { ate_15: { charges: 0, cents: 0 }, ate_30: { charges: 0, cents: 0 }, ate_60: { charges: 0, cents: 0 }, mais_60: { charges: 0, cents: 0 } };
    for (const c of charges) { const k = bucket(c.days_late); buckets[k].charges++; buckets[k].cents += c.open_cents; }
    const dueTill = (await first(db, `SELECT coalesce(sum(${FIN_TOTAL}), 0) v FROM fin_charges c WHERE c.cancelled_at IS NULL AND c.due_date < ?`, today)).v;
    const total = charges.reduce((a, c) => a + c.open_cents, 0);
    // Regularizações: pagamentos (não estornados) feitos depois do vencimento, nos últimos 90 dias.
    const reg = (await all(db, `${FIN_PAY_SEL} WHERE y.reversed_at IS NULL AND y.paid_at > c.due_date AND y.paid_at >= ? ORDER BY y.paid_at DESC, y.receipt_no DESC LIMIT 100`, addDays(today, -90))).map(finPayOut);
    return json({ today, total_cents: total, charges, students, buckets, students_count: students.length,
      avg_days: charges.length ? Math.round(charges.reduce((a, c) => a + c.days_late, 0) / charges.length) : 0,
      delinquency_pct: dueTill > 0 ? Math.round(total / dueTill * 1000) / 10 : 0, regularizations: reg,
      regularized_cents: reg.reduce((a, p) => a + p.amount_cents, 0) });
  }

  // ----- despesas -----
  if (path === '/api/fin/expense-categories' && method === 'GET') {
    return json({ items: (await all(db, 'SELECT k.*, (SELECT count(*) FROM fin_expenses e WHERE e.category_id = k.id) n FROM fin_expense_categories k ORDER BY k.active DESC, k.name COLLATE NOCASE'))
      .map(k => ({ id: k.id, name: k.name, active: !!k.active, expenses: k.n })) });
  }
  if (path === '/api/fin/expense-categories' && method === 'POST') {
    const name = str((await body()).name, { min: 2, max: 40, field: 'Nome da categoria', required: true }), id = uuid();
    if (await first(db, 'SELECT 1 x FROM fin_expense_categories WHERE name = ? COLLATE NOCASE', name)) throw new HttpError(409, 'Já existe uma categoria com esse nome.');
    try {
      await db.batch([db.prepare('INSERT INTO fin_expense_categories (id, name) VALUES (?, ?)').bind(id, name),
        finHist(db, 'categoria', id, null, 'criada', { nome: name }, me.id), audit(db, 'fin_expense_saved', { actor: me.id, detail: { registro: id, tipo: 'categoria', acao: 'criada' } })]);
    } catch (e) { if (finUnique(e)) throw new HttpError(409, 'Já existe uma categoria com esse nome.'); throw e; }
    return json({ category: { id, name, active: true, expenses: 0 } }, 201);
  }
  if ((m = path.match(/^\/api\/fin\/expense-categories\/([0-9a-f-]{36})$/)) && method === 'PUT') {
    const k = await first(db, 'SELECT * FROM fin_expense_categories WHERE id = ?', m[1]);
    if (!k) throw new HttpError(404, 'Categoria não encontrada.');
    const b = await body(), o = { name: str(b.name ?? k.name, { min: 2, max: 40, field: 'Nome da categoria', required: true }), active: flag(b.active, 'Ativa', k.active) };
    const changes = {}; for (const x of ['name', 'active']) if (o[x] !== k[x]) changes[x] = [k[x], o[x]];
    if (Object.keys(changes).length) {
      try {
        await db.batch([db.prepare(`UPDATE fin_expense_categories SET name = ?, active = ?, updated_at = ${FIN_NOW} WHERE id = ?`).bind(o.name, o.active, k.id),
          finHist(db, 'categoria', k.id, null, 'alterada', { campos: changes }, me.id), audit(db, 'fin_expense_saved', { actor: me.id, detail: { registro: k.id, tipo: 'categoria', acao: 'alterada' } })]);
      } catch (e) { if (finUnique(e)) throw new HttpError(409, 'Já existe uma categoria com esse nome.'); throw e; }
    }
    return json({ category: { id: k.id, name: o.name, active: !!o.active } });
  }
  const category = async id => { const k = await first(db, 'SELECT * FROM fin_expense_categories WHERE id = ?', idOf(id, 'Categoria', true)); if (!k) throw new HttpError(404, 'Categoria não encontrada.'); return k; };
  if (path === '/api/fin/expenses' && method === 'GET') {
    const st = oneOf(q.get('status'), ['pendentes', 'a_pagar', 'vencidas', 'pagas', 'canceladas', 'todas'], 'Situação', 'todas');
    const [from, to] = range(monthStart, monthEnd);
    const w = ['e.due_date BETWEEN ? AND ?'], p = [from, to];
    const cat = idOf(q.get('category'), 'Categoria'); if (cat) { w.push('e.category_id = ?'); p.push(cat); }
    const cond = { pendentes: 'e.cancelled_at IS NULL AND e.paid_at IS NULL', a_pagar: 'e.cancelled_at IS NULL AND e.paid_at IS NULL AND e.due_date >= ?', vencidas: 'e.cancelled_at IS NULL AND e.paid_at IS NULL AND e.due_date < ?',
      pagas: 'e.paid_at IS NOT NULL', canceladas: 'e.cancelled_at IS NOT NULL', todas: '' }[st];
    if (cond) { w.push(cond); if (st === 'a_pagar' || st === 'vencidas') p.push(today); }
    const rows = await all(db, `${FIN_EXP_SEL} WHERE ${w.join(' AND ')} ORDER BY e.due_date, e.description COLLATE NOCASE LIMIT 1000`, ...p);
    const items = rows.map(e => finExpOut(e, today)), sum = f => items.filter(f).reduce((a, e) => a + e.amount_cents, 0);
    const recs = await all(db, 'SELECT r.*, k.name category_name FROM fin_expense_recurrences r JOIN fin_expense_categories k ON k.id = r.category_id ORDER BY r.active DESC, r.description COLLATE NOCASE');
    return json({ items, from, to, totals: { paid_cents: sum(e => e.status === 'paga'), open_cents: sum(e => e.status === 'a_pagar' || e.status === 'vencidas' || e.status === 'vencida'), late_cents: sum(e => e.status === 'vencida') },
      recurrences: recs.map(r => ({ id: r.id, description: r.description, category: { id: r.category_id, name: r.category_name }, amount_cents: r.amount_cents, due_day: r.due_day,
        start_month: r.start_month, end_month: r.end_month, active: !!r.active })) });
  }
  const expFields = async (b, e = {}) => {
    const o = { description: str(b.description ?? e.description, { min: 2, max: 120, field: 'Descrição', required: true }),
      category_id: (await category(b.category_id ?? e.category_id)).id, amount_cents: finCents(b.amount_cents ?? e.amount_cents, 'Valor', { min: 1, required: true }),
      due_date: b.due_date ?? e.due_date, note: b.note !== undefined ? str(b.note, { max: 300, field: 'Observação' }) : (e.note ?? null) };
    if (!isDate(o.due_date)) bad('Vencimento inválido.');
    if (Math.abs(daysBetween(today, o.due_date)) > 3660) bad('Vencimento fora do intervalo aceito.');
    return o;
  };
  if (path === '/api/fin/expenses' && method === 'POST') {
    const b = await body(), rid = finRid(b.request_id);
    if (rid) { const ex = await first(db, `${FIN_EXP_SEL} WHERE e.request_id = ?`, rid); if (ex) return json({ expense: finExpOut(ex, today), repeated: true }); }
    const o = await expFields(b), id = uuid(), stmts = [];
    let recId = null;
    if (b.recurring === true) {
      // Despesa fixa: cria a recorrência e lança já esta competência (as próximas vêm na geração mensal, sem duplicar).
      recId = uuid();
      const endM = finComp(b.end_month, 'Último mês');
      if (endM && endM < o.due_date.slice(0, 7)) bad('O último mês deve ser depois do primeiro.');
      const day = Math.min(28, +o.due_date.slice(8, 10));
      stmts.push(db.prepare('INSERT INTO fin_expense_recurrences (id, description, category_id, amount_cents, due_day, start_month, end_month, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(recId, o.description, o.category_id, o.amount_cents, day, o.due_date.slice(0, 7), endM, me.id),
        finHist(db, 'recorrencia', recId, null, 'criada', { descricao: o.description, valor: o.amount_cents, dia: day, inicio: o.due_date.slice(0, 7), fim: endM }, me.id));
    }
    const paid = b.paid === true;
    const meth = paid ? oneOf(b.paid_method, FIN_METHODS, 'Forma de pagamento', null) || bad('Informe a forma de pagamento.') : null;
    const paidAt = paid ? date(b.paid_at || today, 'Data do pagamento', true) : null;
    stmts.push(db.prepare(`INSERT INTO fin_expenses (id, description, category_id, amount_cents, due_date, recurrence_id, competence, note, paid_at, paid_method, paid_by, request_id, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, o.description, o.category_id, o.amount_cents, o.due_date, recId, recId ? o.due_date.slice(0, 7) : null, o.note,
        paidAt, meth, paid ? me.id : null, rid, me.id),
      finHist(db, 'despesa', id, null, 'criada', { descricao: o.description, valor: o.amount_cents, vencimento: o.due_date, paga: paid ? { data: paidAt, forma: meth } : null, recorrencia: recId }, me.id),
      audit(db, 'fin_expense_saved', { actor: me.id, detail: { registro: id, tipo: 'despesa', acao: 'criada' } }));
    try { await db.batch(stmts); }
    catch (e) { if (rid && finUnique(e)) { const ex = await first(db, `${FIN_EXP_SEL} WHERE e.request_id = ?`, rid); if (ex) return json({ expense: finExpOut(ex, today), repeated: true }); } throw e; }
    return json({ expense: finExpOut(await first(db, `${FIN_EXP_SEL} WHERE e.id = ?`, id), today), recurrence_id: recId }, 201);
  }
  if ((m = path.match(/^\/api\/fin\/expenses\/([0-9a-f-]{36})(\/(pay|unpay|cancel|history))?$/))) {
    const e = await first(db, `${FIN_EXP_SEL} WHERE e.id = ?`, m[1]);
    if (!e) throw new HttpError(404, 'Despesa não encontrada.');
    const act = m[3] || '';
    if (act === 'history' && method === 'GET') return json({ expense: finExpOut(e, today), items: (await all(db, `${FIN_HIST_SEL} WHERE h.entity = 'despesa' AND h.entity_id = ? ORDER BY h.id DESC`, e.id)).map(finHistOut) });
    if (method !== (act ? 'POST' : 'PUT')) throw new HttpError(405, 'Método não permitido.');
    if (e.cancelled_at) throw new HttpError(409, 'Despesa cancelada não pode ser alterada.');
    const b = await body();
    let stmt, hist, acao;
    if (!act) {
      if (e.paid_at) throw new HttpError(409, 'Despesa paga não é editada. Estorne o pagamento antes.');
      const o = await expFields(b, e), changes = {};
      for (const k of Object.keys(o)) if ((o[k] ?? null) !== (e[k] ?? null)) changes[k] = [e[k] ?? null, o[k] ?? null];
      if (!Object.keys(changes).length) return json({ expense: finExpOut(e, today) });
      stmt = db.prepare(`UPDATE fin_expenses SET description = ?, category_id = ?, amount_cents = ?, due_date = ?, note = ?, updated_at = ${FIN_NOW} WHERE id = ? AND updated_at = ? AND paid_at IS NULL AND cancelled_at IS NULL`)
        .bind(o.description, o.category_id, o.amount_cents, o.due_date, o.note, e.id, e.updated_at);
      hist = ['alterada', { campos: changes }]; acao = 'alterada';
    } else if (act === 'pay') {
      if (e.paid_at) throw new HttpError(409, 'Esta despesa já está paga.');
      const meth = oneOf(b.method, FIN_METHODS, 'Forma de pagamento', null); if (!meth) bad('Informe a forma de pagamento.');
      const paidAt = date(b.paid_at || today, 'Data do pagamento', true);
      stmt = db.prepare(`UPDATE fin_expenses SET paid_at = ?, paid_method = ?, paid_by = ?, updated_at = ${FIN_NOW} WHERE id = ? AND paid_at IS NULL AND cancelled_at IS NULL`).bind(paidAt, meth, me.id, e.id);
      hist = ['paga', { data: paidAt, forma: meth, valor: e.amount_cents }]; acao = 'paga';
    } else if (act === 'unpay') {
      if (!e.paid_at) throw new HttpError(409, 'Esta despesa não está paga.');
      const reason = finReason(b.reason);
      stmt = db.prepare(`UPDATE fin_expenses SET paid_at = NULL, paid_method = NULL, paid_by = NULL, updated_at = ${FIN_NOW} WHERE id = ? AND paid_at IS NOT NULL AND cancelled_at IS NULL`).bind(e.id);
      hist = ['pagamento_estornado', { data: e.paid_at, forma: e.paid_method, valor: e.amount_cents, motivo: reason }]; acao = 'estornada';
    } else {
      if (e.paid_at) throw new HttpError(409, 'Despesa paga não é cancelada. Estorne o pagamento antes.');
      const reason = finReason(b.reason);
      stmt = db.prepare(`UPDATE fin_expenses SET cancelled_at = ${FIN_NOW}, cancelled_by = ?, cancel_reason = ?, updated_at = ${FIN_NOW} WHERE id = ? AND paid_at IS NULL AND cancelled_at IS NULL`).bind(me.id, reason, e.id);
      hist = ['cancelada', { motivo: reason, valor: e.amount_cents }]; acao = 'cancelada';
    }
    const res = await db.batch([stmt, finHist(db, 'despesa', e.id, null, hist[0], hist[1], me.id, 'changes() = 1'),
      audit(db, 'fin_expense_saved', { actor: me.id, detail: { registro: e.id, tipo: 'despesa', acao } }, { where: 'changes() = 1' })]);
    if (res[0].meta?.changes !== 1) throw new HttpError(409, 'A despesa mudou enquanto você salvava. Recarregue e tente de novo.');
    return json({ expense: finExpOut(await first(db, `${FIN_EXP_SEL} WHERE e.id = ?`, e.id), today) });
  }
  if ((m = path.match(/^\/api\/fin\/expense-recurrences\/([0-9a-f-]{36})$/)) && method === 'PUT') {
    const r = await first(db, 'SELECT * FROM fin_expense_recurrences WHERE id = ?', m[1]);
    if (!r) throw new HttpError(404, 'Despesa fixa não encontrada.');
    const b = await body();
    const o = { description: str(b.description ?? r.description, { min: 2, max: 120, field: 'Descrição', required: true }), category_id: (await category(b.category_id ?? r.category_id)).id,
      amount_cents: finCents(b.amount_cents ?? r.amount_cents, 'Valor', { min: 1, required: true }), due_day: int(b.due_day ?? r.due_day, 1, 28, 'Dia de vencimento', true),
      end_month: b.end_month === undefined ? r.end_month : finComp(b.end_month, 'Último mês'), active: flag(b.active, 'Ativa', r.active) };
    if (o.end_month && o.end_month < r.start_month) bad('O último mês deve ser depois do primeiro.');
    const changes = {}; for (const k of Object.keys(o)) if ((o[k] ?? null) !== (r[k] ?? null)) changes[k] = [r[k] ?? null, o[k] ?? null];
    if (Object.keys(changes).length) {
      await db.batch([db.prepare(`UPDATE fin_expense_recurrences SET description = ?, category_id = ?, amount_cents = ?, due_day = ?, end_month = ?, active = ?, updated_at = ${FIN_NOW} WHERE id = ?`)
        .bind(o.description, o.category_id, o.amount_cents, o.due_day, o.end_month, o.active, r.id),
        finHist(db, 'recorrencia', r.id, null, 'alterada', { campos: changes }, me.id), audit(db, 'fin_expense_saved', { actor: me.id, detail: { registro: r.id, tipo: 'recorrencia', acao: 'alterada' } })]);
    }
    return json({ recurrence: { id: r.id, ...o, active: !!o.active } });
  }

  // ----- fluxo de caixa e relatórios -----
  if ((path === '/api/fin/cashflow' || path === '/api/fin/cashflow.csv') && method === 'GET') {
    const cur = today.slice(0, 7), from = finComp(q.get('from'), 'Mês inicial') || compAdd(cur, -5), to = finComp(q.get('to'), 'Mês final') || compAdd(cur, 3);
    if (from > to) bad('O mês inicial deve ser antes do final.');
    if (compIdx(to) - compIdx(from) > 35) bad('No máximo 36 meses por consulta.');
    const cf = await finCashflow(db, from, to, today);
    if (path.endsWith('.csv')) {
      const head = ['Mês', 'Entradas (R$)', 'Saídas (R$)', 'Resultado (R$)', 'Saldo acumulado (R$)', 'Entradas previstas (R$)', 'Saídas previstas (R$)', 'Estimativa por planos (R$)', 'Estimativa despesas fixas (R$)', 'Saldo projetado (R$)'];
      const rows = cf.months.map(x => [compLabel(x.month), finBRL(x.in_cents), finBRL(x.out_cents), finBRL(x.net_cents), finBRL(x.balance_cents), finBRL(x.expected_in_cents), finBRL(x.expected_out_cents),
        finBRL(x.estimated_in_cents), finBRL(x.estimated_out_cents), finBRL(x.projected_balance_cents)]);
      await audit(db, 'fin_exported', { actor: me.id, target: ['export', 'financeiro.csv'], detail: { linhas: rows.length } }).run();
      return new Response(finCsv([head, ...rows]), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="fluxo-de-caixa-${from}-a-${to}.csv"`, 'cache-control': 'no-store' } });
    }
    return json(cf);
  }
  // ----- visibilidade das mensalidades no Portal (a academia decide; desligado por padrão) -----
  if (path === '/api/fin/portal-settings' && (method === 'GET' || method === 'PUT')) {
    const cur = (await first(db, 'SELECT value FROM settings WHERE key = ?', FIN_PORTAL_KEY))?.value === '1';
    if (method === 'GET') return json({ enabled: cur });
    const on = flag((await body()).enabled, 'Exibir no Portal', cur ? 1 : 0) === 1;
    if (on !== cur) {
      await db.batch([db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(FIN_PORTAL_KEY, on ? '1' : '0'),
        audit(db, 'fin_portal_visibility', { actor: me.id, detail: { ativo: on } })]);
    }
    return json({ enabled: on });
  }

  if (path === '/api/fin/report' && method === 'GET') {
    const month = finComp(q.get('month'), 'Mês') || today.slice(0, 7);
    return json(await finMonthReport(db, month, today));
  }

  // ----- financeiro do aluno -----
  if ((m = path.match(/^\/api\/fin\/students\/([0-9a-f-]{36})$/)) && method === 'GET') {
    const stu = await studentOf(m[1]);
    const subs = (await all(db, `${SUB_SEL} WHERE s.student_id = ? ORDER BY s.status, s.start_date DESC`, stu.id)).map(subOut);
    const charges = (await all(db, `${FIN_CHARGE_SEL} WHERE c.student_id = ? ORDER BY c.due_date DESC, c.id LIMIT 500`, today, stu.id)).map(r => finChargeOut(r, today));
    const pays = (await all(db, `${FIN_PAY_SEL} WHERE y.student_id = ? ORDER BY y.paid_at DESC, y.receipt_no DESC LIMIT 500`, stu.id)).map(finPayOut);
    const hist = (await all(db, `${FIN_HIST_SEL} WHERE h.student_id = ? ORDER BY h.id DESC LIMIT 200`, stu.id)).map(finHistOut);
    const sum = f => charges.filter(f).reduce((a, c) => a + c.open_cents, 0);
    return json({ student: stu, subscriptions: subs, charges, payments: pays, history: hist,
      totals: { open_cents: sum(c => c.status !== 'cancelada'), overdue_cents: sum(c => c.status === 'vencida'), overdue_charges: charges.filter(c => c.status === 'vencida').length,
        paid_cents: pays.filter(p => !p.reversed_at).reduce((a, p) => a + p.amount_cents, 0) } });
  }

  throw new HttpError(404, 'Rota não encontrada.');
}

// ---------- Política A+ de exclusão de alunos (P3-3) ----------
// =====================================================================
// Eventos e campeonatos (migração 013)
// =====================================================================
const eventsSeen = new WeakSet();
async function hasEvents(db) {
  if (eventsSeen.has(db)) return true;
  const r = await first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'events'");
  if (r) eventsSeen.add(db);
  return !!r;
}

// =====================================================================
// Dashboard Gerencial e Inteligência da Academia
// Consolidação analítica eficiente sobre os módulos existentes (sem inventar números,
// com numerador, denominador e período explícitos; consome fin_* quando integrado).
// =====================================================================
const intelFinSeen = new WeakSet();
async function hasFinModule(db) {
  if (intelFinSeen.has(db)) return true;
  const r = await first(db, "SELECT count(*) n FROM sqlite_master WHERE type = 'table' AND name IN ('fin_charges', 'fin_payments', 'fin_expenses')");
  if (r && r.n === 3) { intelFinSeen.add(db); return true; }
  return false;
}

function intelDeltaPct(cur, prev) {
  if (prev == null || prev === 0) return null;
  return Math.round(((cur - prev) / Math.abs(prev)) * 1000) / 10;
}
function intelSafePct(num, den) {
  if (!den || den <= 0) return null;
  return Math.round((num / den) * 1000) / 10;
}
function intelCompAdd(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const t = y * 12 + (m - 1) + delta;
  const ny = Math.floor(t / 12), nm = (t - ny * 12) + 1;
  return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}`;
}
function intelCompEnd(ym) {
  const [y, m] = ym.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${ym}-${String(last).padStart(2, '0')}`;
}
const INTEL_MON_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
function intelMonthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return `${INTEL_MON_SHORT[m - 1]}/${String(y).slice(2)}`;
}

async function parseIntelFilters(db, q) {
  const today = todayStr();
  const to = q.get('to') || today;
  const from = q.get('from') || addDays(to, -29);
  if (!isDate(from) || !isDate(to) || from > to) bad('Período inválido: informe datas válidas com início anterior ou igual ao fim.');
  const spanDays = daysBetween(from, to) + 1;
  if (spanDays > 732) bad('Consulte um período de no máximo 24 meses (732 dias) por vez.');
  const prev_to = addDays(from, -1);
  const prev_from = addDays(from, -spanDays);

  const modality = q.get('modality') ? str(q.get('modality'), { min: 2, max: 40, field: 'Modalidade' }) : null;
  const class_id = q.get('class_id') ? idOf(q.get('class_id'), 'Turma', true) : null;
  const instructor_id = q.get('instructor_id') ? idOf(q.get('instructor_id'), 'Professor', true) : null;

  if (class_id && !(await first(db, 'SELECT 1 x FROM classes WHERE id = ?', class_id))) throw new HttpError(404, 'Turma do filtro não encontrada.');
  if (instructor_id && !(await first(db, 'SELECT 1 x FROM staff WHERE id = ?', instructor_id))) throw new HttpError(404, 'Professor do filtro não encontrado.');

  return { today, from, to, span_days: spanDays, prev_from, prev_to, modality, class_id, instructor_id };
}

// Agregação financeira somente leitura consumindo exatamente o modelo de feat/financeiro (sem duplicar regras nem criar cobranças)
async function buildIntelFinancial(db, f) {
  if (!(await hasFinModule(db))) return { available: false };
  const FIN_TOT = '(c.amount_cents - c.discount_cents + c.surcharge_cents)';
  const periodStats = async (pFrom, pTo) => {
    const [rec, exp, ex] = await Promise.all([
      first(db, 'SELECT coalesce(sum(amount_cents), 0) v, count(*) n FROM fin_payments WHERE reversed_at IS NULL AND paid_at BETWEEN ? AND ?', pFrom, pTo),
      first(db, `SELECT coalesce(sum(${FIN_TOT}), 0) total, coalesce(sum(c.paid_cents), 0) paid, coalesce(sum(${FIN_TOT} - c.paid_cents), 0) open, count(*) n
        FROM fin_charges c WHERE c.cancelled_at IS NULL AND c.due_date BETWEEN ? AND ?`, pFrom, pTo),
      first(db, `SELECT coalesce(sum(CASE WHEN paid_at BETWEEN ? AND ? THEN amount_cents END), 0) paid,
        coalesce(sum(CASE WHEN cancelled_at IS NULL AND due_date BETWEEN ? AND ? THEN amount_cents END), 0) due FROM fin_expenses`, pFrom, pTo, pFrom, pTo)
    ]);
    return {
      received_cents: rec.v || 0,
      payments_count: rec.n || 0,
      expected_cents: exp.total || 0,
      open_cents: exp.open || 0,
      charges_count: exp.n || 0,
      expenses_paid_cents: ex.paid || 0,
      expenses_due_cents: ex.due || 0,
      result_cents: (rec.v || 0) - (ex.paid || 0)
    };
  };

  const [cur, prev, late, dueTill, subs] = await Promise.all([
    periodStats(f.from, f.to),
    periodStats(f.prev_from, f.prev_to),
    first(db, `SELECT coalesce(sum(${FIN_TOT} - c.paid_cents), 0) v, count(*) n, count(DISTINCT c.student_id) students
      FROM fin_charges c WHERE c.cancelled_at IS NULL AND c.due_date < ? AND c.paid_cents < ${FIN_TOT}`, f.today),
    first(db, `SELECT coalesce(sum(${FIN_TOT}), 0) v FROM fin_charges c WHERE c.cancelled_at IS NULL AND c.due_date < ?`, f.today),
    first(db, "SELECT count(*) n, count(DISTINCT student_id) students FROM fin_subscriptions WHERE status = 'ativa'").catch(() => ({ n: 0, students: 0 }))
  ]);

  const endM = f.to.slice(0, 7), startM = intelCompAdd(endM, -5);
  const s0 = startM + '-01', s1 = intelCompEnd(endM);
  const [pmRows, emRows, cmRows] = await Promise.all([
    all(db, 'SELECT substr(paid_at, 1, 7) m, sum(amount_cents) v FROM fin_payments WHERE reversed_at IS NULL AND paid_at BETWEEN ? AND ? GROUP BY m', s0, s1),
    all(db, 'SELECT substr(paid_at, 1, 7) m, sum(amount_cents) v FROM fin_expenses WHERE paid_at BETWEEN ? AND ? GROUP BY m', s0, s1),
    all(db, `SELECT substr(c.due_date, 1, 7) m, sum(${FIN_TOT}) v FROM fin_charges c WHERE c.cancelled_at IS NULL AND c.due_date BETWEEN ? AND ? GROUP BY m`, s0, s1)
  ]);
  const pm = Object.fromEntries(pmRows.map(r => [r.m, r.v || 0]));
  const em = Object.fromEntries(emRows.map(r => [r.m, r.v || 0]));
  const cm = Object.fromEntries(cmRows.map(r => [r.m, r.v || 0]));
  const monthly_series = Array.from({ length: 6 }, (_, i) => {
    const m = intelCompAdd(startM, i);
    const rec = pm[m] || 0, exp = em[m] || 0, expected = cm[m] || 0;
    return { month: m, label: intelMonthLabel(m), received_cents: rec, expected_cents: expected, expenses_cents: exp, result_cents: rec - exp };
  });

  return {
    available: true,
    current: cur,
    previous: prev,
    deltas: {
      received_pct: intelDeltaPct(cur.received_cents, prev.received_cents),
      expected_pct: intelDeltaPct(cur.expected_cents, prev.expected_cents),
      expenses_paid_pct: intelDeltaPct(cur.expenses_paid_cents, prev.expenses_paid_cents),
      result_diff_cents: cur.result_cents - prev.result_cents
    },
    delinquency: {
      overdue_cents: late.v || 0,
      overdue_charges: late.n || 0,
      overdue_students: late.students || 0,
      due_until_today_cents: dueTill.v || 0,
      delinquency_pct: (dueTill.v || 0) > 0 ? Math.round(((late.v || 0) / dueTill.v) * 1000) / 10 : 0
    },
    active_subscriptions: subs.n || 0,
    students_with_plan: subs.students || 0,
    monthly_series
  };
}

async function buildIntelStock(db) {
  const hasTbl = await first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'stock_variants'");
  if (!hasTbl) {
    return { available: false, active_products: 0, active_variants: 0, low_count: 0, zero_count: 0, alert_count: 0, critical_items: [] };
  }
  const live = 'v.active = 1 AND p.active = 1';
  const [counts, critical] = await Promise.all([
    first(db, `SELECT
      (SELECT count(*) FROM stock_products WHERE active = 1) active_products,
      (SELECT count(*) FROM stock_variants v JOIN stock_products p ON p.id = v.product_id WHERE ${live}) active_variants,
      (SELECT count(*) FROM stock_variants v JOIN stock_products p ON p.id = v.product_id WHERE ${live} AND v.qty > 0 AND v.min_qty > 0 AND v.qty <= v.min_qty) low_count,
      (SELECT count(*) FROM stock_variants v JOIN stock_products p ON p.id = v.product_id WHERE ${live} AND v.qty = 0) zero_count`),
    all(db, `SELECT v.id, v.product_id, p.name product_name, v.name, v.size, v.color, v.qty, v.min_qty
      FROM stock_variants v JOIN stock_products p ON p.id = v.product_id
      WHERE ${live} AND (v.qty = 0 OR (v.min_qty > 0 AND v.qty <= v.min_qty))
      ORDER BY v.qty ASC, p.name COLLATE NOCASE, v.name COLLATE NOCASE LIMIT 15`)
  ]);
  const lowCount = counts?.low_count || 0;
  const zeroCount = counts?.zero_count || 0;
  return {
    available: true,
    active_products: counts?.active_products || 0,
    active_variants: counts?.active_variants || 0,
    low_count: lowCount,
    zero_count: zeroCount,
    alert_count: lowCount + zeroCount,
    critical_items: critical.map(v => ({
      id: v.id,
      product_id: v.product_id,
      product_name: v.product_name,
      name: v.name,
      size: v.size || null,
      color: v.color || null,
      qty: v.qty,
      min_qty: v.min_qty || 0,
      status: v.qty === 0 ? 'zerado' : 'baixo'
    }))
  };
}

async function buildIntelligenceDashboard(db, q) {
  const f = await parseIntelFilters(db, q);
  const [hasEnr, hasEv, hasAgExt, settings] = await Promise.all([
    hasEnrollments(db),
    hasEvents(db),
    hasAgendaExt(db),
    getSettings(db)
  ]);
  const riskDays = riskDaysOf(settings.risk_days);

  // Carrega dados estruturais de forma enxuta e agregada em paralelo
  const liveLessonCond = hasAgExt ? 'AND NOT EXISTS (SELECT 1 FROM agenda_exceptions x WHERE x.lesson_id = l.id AND x.restored_at IS NULL)' : '';
  const lessonFilterParts = [];
  const lessonFilterParams = [];
  if (f.class_id) { lessonFilterParts.push('l.class_id = ?'); lessonFilterParams.push(f.class_id); }
  if (f.instructor_id) { lessonFilterParts.push('l.instructor_id = ?'); lessonFilterParams.push(f.instructor_id); }
  if (f.modality && ['gi', 'nogi', 'livre'].includes(f.modality.toLowerCase())) {
    lessonFilterParts.push('l.modality = ?');
    lessonFilterParams.push(f.modality.toLowerCase());
  }
  const lessonFilterSql = lessonFilterParts.length ? ' AND ' + lessonFilterParts.join(' AND ') : '';

  const endM = f.to.slice(0, 7), start6M = intelCompAdd(endM, -5), m6Start = start6M + '-01', m6End = intelCompEnd(endM);
  const w12Start = addDays(weekStart(f.to), -77);
  const wideFrom = [f.prev_from, m6Start, w12Start].sort()[0];

  const [
    studentsAll,
    staffAll,
    classesAll,
    enrRows,
    lessonsWide,
    attPerStudentCur,
    attPerStudentPrev,
    lastAttByStudent,
    statusAuditRows,
    crmStages,
    crmLeadsAll,
    crmLastIntByStu,
    crmOpenTasksByStu,
    crmUnattendedLeads,
    financialData,
    stockData
  ] = await Promise.all([
    all(db, 'SELECT id, name, nickname, belt, degrees, status, start_date, created_at FROM students ORDER BY name COLLATE NOCASE'),
    all(db, 'SELECT id, name, role, active FROM staff ORDER BY name COLLATE NOCASE'),
    all(db, 'SELECT c.*, s.name instructor_name FROM classes c LEFT JOIN staff s ON s.id = c.instructor_id ORDER BY c.weekday, c.start_time'),
    hasEnr ? all(db, 'SELECT id, class_id, student_id, status, waitlist_pos, enrolled_at, cancelled_at FROM class_enrollments') : Promise.resolve([]),
    all(db, `SELECT l.id, l.class_id, l.date, l.start_time, l.end_time, l.modality, l.instructor_id, l.roll_called,
        (SELECT count(*) FROM attendance a WHERE a.lesson_id = l.id) attendees
      FROM lessons l WHERE l.date BETWEEN ? AND ? ${liveLessonCond}${lessonFilterSql} ORDER BY l.date ASC, l.start_time ASC`, wideFrom, f.to, ...lessonFilterParams),
    all(db, `SELECT a.student_id, count(*) n FROM attendance a JOIN lessons l ON l.id = a.lesson_id
      WHERE l.date BETWEEN ? AND ? ${liveLessonCond}${lessonFilterSql} GROUP BY a.student_id`, f.from, f.to, ...lessonFilterParams),
    all(db, `SELECT a.student_id, count(*) n FROM attendance a JOIN lessons l ON l.id = a.lesson_id
      WHERE l.date BETWEEN ? AND ? ${liveLessonCond}${lessonFilterSql} GROUP BY a.student_id`, f.prev_from, f.prev_to, ...lessonFilterParams),
    all(db, `SELECT a.student_id, max(l.date) last_date, count(*) total_n FROM attendance a JOIN lessons l ON l.id = a.lesson_id
      WHERE l.date <= ? ${liveLessonCond} GROUP BY a.student_id`, f.today),
    all(db, `SELECT target_id student_id, at, json_extract(detail, '$.de') from_st, json_extract(detail, '$.para') to_st
      FROM audit_log WHERE event = 'student_status_changed' AND outcome = 'ok' AND substr(at, 1, 10) BETWEEN ? AND ?`, wideFrom, addDays(f.to, 1)),
    all(db, 'SELECT id, name, position, outcome, active FROM crm_stages WHERE active = 1 ORDER BY position ASC'),
    all(db, `SELECT l.id, l.name, l.source, l.stage_id, l.owner_id, l.status, l.lost_category, l.lost_at, l.student_id, l.converted_at, l.created_at, l.archived_at,
        st.name stage_name, sf.name owner_name
      FROM crm_leads l JOIN crm_stages st ON st.id = l.stage_id LEFT JOIN staff sf ON sf.id = l.owner_id
      WHERE l.archived_at IS NULL`),
    all(db, 'SELECT student_id, max(occurred_at) last_at FROM crm_interactions WHERE student_id IS NOT NULL GROUP BY student_id'),
    all(db, 'SELECT student_id, count(*) n FROM crm_tasks WHERE student_id IS NOT NULL AND done_at IS NULL GROUP BY student_id'),
    all(db, `SELECT l.id, l.name, l.source, l.created_at, st.name stage_name, sf.name owner_name,
        (SELECT max(i.occurred_at) FROM crm_interactions i WHERE i.lead_id = l.id AND i.kind <> 'sistema') last_contact_at,
        (SELECT count(*) FROM crm_tasks t WHERE t.lead_id = l.id AND t.done_at IS NULL) open_tasks
      FROM crm_leads l JOIN crm_stages st ON st.id = l.stage_id LEFT JOIN staff sf ON sf.id = l.owner_id
      WHERE l.archived_at IS NULL AND l.status = 'aberto'
      ORDER BY l.created_at ASC LIMIT 200`),
    buildIntelFinancial(db, f),
    buildIntelStock(db)
  ]);

  // Filtro opcional do escopo de alunos por turma/modalidade/professor quando selecionado
  let scopedStudentIds = null;
  if (f.class_id || f.instructor_id || (f.modality && ['gi', 'nogi', 'livre'].includes(f.modality.toLowerCase()))) {
    const matchClassIds = new Set(classesAll.filter(c => {
      if (f.class_id && c.id !== f.class_id) return false;
      if (f.instructor_id && c.instructor_id !== f.instructor_id) return false;
      if (f.modality && ['gi', 'nogi', 'livre'].includes(f.modality.toLowerCase()) && c.modality !== f.modality.toLowerCase()) return false;
      return true;
    }).map(c => c.id));
    const sSet = new Set();
    for (const e of enrRows) {
      if (e.status === 'enrolled' && matchClassIds.has(e.class_id)) sSet.add(e.student_id);
    }
    for (const r of attPerStudentCur) sSet.add(r.student_id);
    for (const r of attPerStudentPrev) sSet.add(r.student_id);
    scopedStudentIds = sSet;
  }
  const students = scopedStudentIds ? studentsAll.filter(s => scopedStudentIds.has(s.id)) : studentsAll;

  const curAttMap = new Map(attPerStudentCur.map(r => [r.student_id, r.n]));
  const prevAttMap = new Map(attPerStudentPrev.map(r => [r.student_id, r.n]));
  const lastAttMap = new Map(lastAttByStudent.map(r => [r.student_id, r]));
  const lastCrmMap = new Map(crmLastIntByStu.map(r => [r.student_id, r.last_at]));
  const openTasksMap = new Map(crmOpenTasksByStu.map(r => [r.student_id, r.n]));

  // 1. Base de alunos & Cancelamentos
  const activeStudents = students.filter(s => s.status === 'ativo');
  const lockedStudents = students.filter(s => s.status === 'trancado');
  const inactiveStudents = students.filter(s => s.status === 'inativo');

  const newCur = students.filter(s => s.start_date >= f.from && s.start_date <= f.to).length;
  const newPrev = students.filter(s => s.start_date >= f.prev_from && s.start_date <= f.prev_to).length;

  const stuScopeSet = new Set(students.map(s => s.id));
  const statusAuditLocal = statusAuditRows.map(r => ({ ...r, day: isoToLocalDate(r.at) }));
  const inactCurSet = new Set(statusAuditLocal.filter(r => stuScopeSet.has(r.student_id) && r.day >= f.from && r.day <= f.to && (r.to_st === 'inativo' || r.to_st === 'trancado')).map(r => r.student_id));
  const inactPrevSet = new Set(statusAuditLocal.filter(r => stuScopeSet.has(r.student_id) && r.day >= f.prev_from && r.day <= f.prev_to && (r.to_st === 'inativo' || r.to_st === 'trancado')).map(r => r.student_id));

  const enrCancelCur = enrRows.filter(e => e.status === 'cancelled' && e.cancelled_at && (!f.class_id || e.class_id === f.class_id) && isoToLocalDate(e.cancelled_at) >= f.from && isoToLocalDate(e.cancelled_at) <= f.to).length;
  const enrCancelPrev = enrRows.filter(e => e.status === 'cancelled' && e.cancelled_at && (!f.class_id || e.class_id === f.class_id) && isoToLocalDate(e.cancelled_at) >= f.prev_from && isoToLocalDate(e.cancelled_at) <= f.prev_to).length;

  const totalCancelsCur = inactCurSet.size + enrCancelCur;
  const totalCancelsPrev = inactPrevSet.size + enrCancelPrev;

  // Evolução mensal da base (últimos 6 meses)
  const baseEvolution = Array.from({ length: 6 }, (_, i) => {
    const m = intelCompAdd(start6M, i), mEnd = intelCompEnd(m);
    const entered = students.filter(s => s.start_date.slice(0, 7) === m).length;
    const exited = new Set(statusAuditLocal.filter(r => stuScopeSet.has(r.student_id) && r.day.slice(0, 7) === m && (r.to_st === 'inativo' || r.to_st === 'trancado')).map(r => r.student_id)).size;
    const startedUpTo = students.filter(s => s.start_date <= mEnd && s.status === 'ativo').length;
    return { month: m, label: intelMonthLabel(m), new_students: entered, exits: exited, net: entered - exited, active_cohort: startedUpTo };
  });

  // 2. Aulas & Frequência no período vs anterior
  const lessonsCur = lessonsWide.filter(l => l.date >= f.from && l.date <= f.to);
  const lessonsPrev = lessonsWide.filter(l => l.date >= f.prev_from && l.date <= f.prev_to);
  const rollCalledCur = lessonsCur.filter(l => l.roll_called === 1 || l.attendees > 0);
  const rollCalledPrev = lessonsPrev.filter(l => l.roll_called === 1 || l.attendees > 0);
  const totalAttCur = rollCalledCur.reduce((s, l) => s + l.attendees, 0);
  const totalAttPrev = rollCalledPrev.reduce((s, l) => s + l.attendees, 0);
  const avgPerLessonCur = rollCalledCur.length ? Math.round((totalAttCur / rollCalledCur.length) * 10) / 10 : 0;
  const avgPerLessonPrev = rollCalledPrev.length ? Math.round((totalAttPrev / rollCalledPrev.length) * 10) / 10 : 0;
  const pendingRollCur = lessonsCur.filter(l => l.roll_called === 0 && l.attendees === 0).length;

  const activeAttSum = activeStudents.reduce((s, st) => s + (curAttMap.get(st.id) || 0), 0);
  const avgLessonsPerActive = activeStudents.length ? Math.round((activeAttSum / activeStudents.length) * 10) / 10 : 0;

  // 3. Gestão de Turmas & Ocupação
  const filteredClasses = classesAll.filter(c => {
    if (f.class_id && c.id !== f.class_id) return false;
    if (f.instructor_id && c.instructor_id !== f.instructor_id) return false;
    if (f.modality && ['gi', 'nogi', 'livre'].includes(f.modality.toLowerCase()) && c.modality !== f.modality.toLowerCase()) return false;
    return true;
  });
  const activeClasses = filteredClasses.filter(c => c.active === 1);
  const enrByClass = new Map();
  for (const e of enrRows) {
    const o = enrByClass.get(e.class_id) || { enrolled: [], waitlist: [] };
    if (e.status === 'enrolled') o.enrolled.push(e);
    else if (e.status === 'waitlist') o.waitlist.push(e);
    enrByClass.set(e.class_id, o);
  }

  const lessonsByClassCur = new Map();
  for (const l of rollCalledCur) {
    if (!l.class_id) continue;
    const o = lessonsByClassCur.get(l.class_id) || { lessons: 0, present: 0 };
    o.lessons++; o.present += l.attendees;
    lessonsByClassCur.set(l.class_id, o);
  }

  const classAnalytics = activeClasses.map(c => {
    const eb = enrByClass.get(c.id) || { enrolled: [], waitlist: [] };
    const lb = lessonsByClassCur.get(c.id) || { lessons: 0, present: 0 };
    const enrolled_count = eb.enrolled.length;
    const waitlist_count = eb.waitlist.length;
    const cap = c.max_capacity ?? null;
    const spots_left = cap === null ? null : Math.max(0, cap - enrolled_count);
    const occupancy_pct = cap !== null && cap > 0 ? Math.round((enrolled_count / cap) * 1000) / 10 : null;
    const avg_present = lb.lessons > 0 ? Math.round((lb.present / lb.lessons) * 10) / 10 : 0;
    const state = cap !== null && enrolled_count >= cap ? 'full'
      : cap !== null && cap >= 4 && occupancy_pct < 40 ? 'low'
      : cap !== null ? 'healthy' : 'open_cap';
    return {
      id: c.id,
      name: c.name,
      weekday: c.weekday,
      start_time: c.start_time,
      end_time: c.end_time,
      modality: c.modality,
      level: c.level,
      instructor_id: c.instructor_id,
      instructor_name: c.instructor_name || null,
      max_capacity: cap,
      enrolled_count,
      spots_left,
      waitlist_count,
      occupancy_pct,
      lessons_held: lb.lessons,
      total_present: lb.present,
      avg_present,
      state
    };
  });

  const capClasses = classAnalytics.filter(c => c.max_capacity !== null);
  const totalCap = capClasses.reduce((s, c) => s + c.max_capacity, 0);
  const totalCapEnrolled = capClasses.reduce((s, c) => s + Math.min(c.enrolled_count, c.max_capacity), 0);
  const totalEnrolledAll = classAnalytics.reduce((s, c) => s + c.enrolled_count, 0);
  const totalSpotsLeft = capClasses.reduce((s, c) => s + c.spots_left, 0);
  const totalWaitlist = classAnalytics.reduce((s, c) => s + c.waitlist_count, 0);
  const globalOccupancyPct = totalCap > 0 ? Math.round((totalCapEnrolled / totalCap) * 1000) / 10 : null;

  const classesByModality = ['gi', 'nogi', 'livre'].map(mod => {
    const arr = classAnalytics.filter(c => c.modality === mod);
    const wCap = arr.filter(c => c.max_capacity !== null);
    const capSum = wCap.reduce((s, c) => s + c.max_capacity, 0);
    const enrCapSum = wCap.reduce((s, c) => s + Math.min(c.enrolled_count, c.max_capacity), 0);
    const lesSum = arr.reduce((s, c) => s + c.lessons_held, 0);
    const presSum = arr.reduce((s, c) => s + c.total_present, 0);
    return {
      modality: mod,
      classes_count: arr.length,
      enrolled_count: arr.reduce((s, c) => s + c.enrolled_count, 0),
      capacity: capSum || null,
      occupancy_pct: capSum > 0 ? Math.round((enrCapSum / capSum) * 1000) / 10 : null,
      waitlist_count: arr.reduce((s, c) => s + c.waitlist_count, 0),
      avg_present: lesSum > 0 ? Math.round((presSum / lesSum) * 10) / 10 : 0
    };
  }).filter(m => m.classes_count > 0);

  const timeBandOf = hm => { const h = Number(hm.slice(0, 2)); return h < 12 ? 'manha' : h < 18 ? 'tarde' : 'noite'; };
  const classesByTimeBand = [['manha', 'Manhã (05h–11h59)'], ['tarde', 'Tarde (12h–17h59)'], ['noite', 'Noite (18h–23h59)']].map(([key, label]) => {
    const arr = classAnalytics.filter(c => timeBandOf(c.start_time) === key);
    const wCap = arr.filter(c => c.max_capacity !== null);
    const capSum = wCap.reduce((s, c) => s + c.max_capacity, 0);
    const enrCapSum = wCap.reduce((s, c) => s + Math.min(c.enrolled_count, c.max_capacity), 0);
    const lesSum = arr.reduce((s, c) => s + c.lessons_held, 0);
    const presSum = arr.reduce((s, c) => s + c.total_present, 0);
    return {
      band: key,
      label,
      classes_count: arr.length,
      enrolled_count: arr.reduce((s, c) => s + c.enrolled_count, 0),
      capacity: capSum || null,
      occupancy_pct: capSum > 0 ? Math.round((enrCapSum / capSum) * 1000) / 10 : null,
      avg_present: lesSum > 0 ? Math.round((presSum / lesSum) * 10) / 10 : 0
    };
  }).filter(b => b.classes_count > 0);

  // 4. Faltas consecutivas nas turmas matriculadas (critério objetivo: 3+ últimas chamadas registradas da turma sem presença do aluno)
  const consecutiveAbsences = [];
  if (hasEnr && activeClasses.length) {
    const clsIdsJson = JSON.stringify(activeClasses.map(c => c.id));
    const recentClassLessons = await all(db, `SELECT l.id, l.class_id, l.date FROM lessons l
      WHERE l.class_id IN (SELECT value FROM json_each(?)) AND l.date <= ? ${liveLessonCond}
        AND (l.roll_called = 1 OR EXISTS (SELECT 1 FROM attendance a WHERE a.lesson_id = l.id))
      ORDER BY l.date DESC, l.start_time DESC LIMIT 800`, clsIdsJson, f.today);
    const topByClass = new Map();
    for (const l of recentClassLessons) {
      const arr = topByClass.get(l.class_id) || [];
      if (arr.length < 6) { arr.push(l); topByClass.set(l.class_id, arr); }
    }
    const checkLessonIds = [...new Set([...topByClass.values()].flat().map(l => l.id))];
    const attPairs = checkLessonIds.length
      ? new Set((await all(db, 'SELECT lesson_id, student_id FROM attendance WHERE lesson_id IN (SELECT value FROM json_each(?))', JSON.stringify(checkLessonIds))).map(r => `${r.lesson_id}|${r.student_id}`))
      : new Set();
    const stuMap = new Map(activeStudents.map(s => [s.id, s]));

    for (const c of classAnalytics) {
      const lArr = topByClass.get(c.id) || [];
      if (lArr.length < 3) continue;
      const eb = enrByClass.get(c.id) || { enrolled: [] };
      for (const e of eb.enrolled) {
        const st = stuMap.get(e.student_id);
        if (!st) continue;
        let streak = 0;
        for (const l of lArr) {
          if (st.start_date > l.date) break;
          if (attPairs.has(`${l.id}|${st.id}`)) break;
          streak++;
        }
        if (streak >= 3) {
          consecutiveAbsences.push({
            student_id: st.id,
            student_name: st.name,
            belt: st.belt,
            degrees: st.degrees,
            class_id: c.id,
            class_name: c.name,
            consecutive_misses: streak,
            last_attendance: lastAttMap.get(st.id)?.last_date || null
          });
        }
      }
    }
    consecutiveAbsences.sort((a, b) => b.consecutive_misses - a.consecutive_misses || a.student_name.localeCompare(b.student_name, 'pt-BR'));
  }

  // 5. Retenção e Evasão (100% transparente e baseada em critérios objetivos, sem "propensão" opaca)
  const noRecentItems = [];
  const dropItems = [];
  const weeksSpan = Math.max(1, f.span_days / 7);

  for (const s of activeStudents) {
    const lastAtt = lastAttMap.get(s.id)?.last_date || null;
    const refDate = lastAtt || s.start_date;
    const daysAbsent = refDate <= f.today ? daysBetween(refDate, f.today) : 0;
    const curC = curAttMap.get(s.id) || 0;
    const prevC = prevAttMap.get(s.id) || 0;
    const lastCrm = lastCrmMap.get(s.id) || null;
    const openTasks = openTasksMap.get(s.id) || 0;

    if (daysAbsent >= riskDays) {
      noRecentItems.push({
        id: s.id,
        name: s.name,
        belt: s.belt,
        degrees: s.degrees,
        start_date: s.start_date,
        last_attendance: lastAtt,
        days_absent: daysAbsent,
        bucket: daysAbsent >= 60 ? '60_plus' : daysAbsent >= 30 ? '30_59' : '14_29',
        last_crm_at: lastCrm,
        open_tasks: openTasks
      });
    }

    // Queda de frequência com dados suficientes: iniciou até o começo do período anterior, teve >= 3 presenças no período anterior e queda >= 50% no atual
    if (s.start_date <= f.prev_from && prevC >= 3 && curC <= prevC * 0.5) {
      const dropPct = Math.round(((prevC - curC) / prevC) * 100);
      dropItems.push({
        id: s.id,
        name: s.name,
        belt: s.belt,
        degrees: s.degrees,
        prev_attendances: prevC,
        cur_attendances: curC,
        drop_pct: dropPct,
        last_attendance: lastAtt,
        last_crm_at: lastCrm,
        open_tasks: openTasks
      });
    }
  }
  noRecentItems.sort((a, b) => b.days_absent - a.days_absent);
  dropItems.sort((a, b) => b.drop_pct - a.drop_pct || b.prev_attendances - a.prev_attendances);

  // Lista consolidada de alunos para acompanhamento (união transparente dos 3 critérios objetivos)
  const watchMap = new Map();
  const ensureWatch = (id, name, belt, degrees) => {
    if (!watchMap.has(id)) {
      watchMap.set(id, {
        id, name, belt, degrees,
        reasons: [],
        last_attendance: lastAttMap.get(id)?.last_date || null,
        last_crm_at: lastCrmMap.get(id) || null,
        open_tasks: openTasksMap.get(id) || 0
      });
    }
    return watchMap.get(id);
  };
  for (const x of noRecentItems) {
    ensureWatch(x.id, x.name, x.belt, x.degrees).reasons.push(x.last_attendance ? `${x.days_absent} dias sem presença` : `Sem primeira presença (${x.days_absent}d de cadastro)`);
  }
  for (const x of dropItems) {
    ensureWatch(x.id, x.name, x.belt, x.degrees).reasons.push(`Queda de ${x.drop_pct}% (${x.prev_attendances} → ${x.cur_attendances} aulas no período)`);
  }
  for (const x of consecutiveAbsences) {
    ensureWatch(x.student_id, x.student_name, x.belt, x.degrees).reasons.push(`${x.consecutive_misses} faltas seguidas em ${x.class_name}`);
  }
  const watchlist = [...watchMap.values()].slice(0, 80);

  // Taxa de permanência da base do início do período: alunos que iniciaram antes de `from` (excluindo quem já estava inativo antes de `from` e não mudou)
  const cohortCandidates = students.filter(s => s.start_date < f.from && (s.status === 'ativo' || inactCurSet.has(s.id)));
  const cohortRetained = cohortCandidates.filter(s => s.status === 'ativo').length;
  const cohortRetentionPct = cohortCandidates.length > 0 ? Math.round((cohortRetained / cohortCandidates.length) * 1000) / 10 : null;

  // 6. Análise de Frequência detalhada (por aluno, modalidade, professor, semanal e mensal)
  const attendanceByStudent = activeStudents.map(s => {
    const cur = curAttMap.get(s.id) || 0, prev = prevAttMap.get(s.id) || 0;
    const la = lastAttMap.get(s.id);
    return {
      id: s.id,
      name: s.name,
      belt: s.belt,
      degrees: s.degrees,
      cur_count: cur,
      prev_count: prev,
      delta: cur - prev,
      weekly_avg: Math.round((cur / weeksSpan) * 10) / 10,
      total_all_time: la ? la.total_n : 0,
      last_attendance: la ? la.last_date : null
    };
  }).sort((a, b) => b.cur_count - a.cur_count || a.name.localeCompare(b.name, 'pt-BR'));

  const attendanceByModality = ['gi', 'nogi', 'livre'].map(mod => {
    const ls = rollCalledCur.filter(l => l.modality === mod);
    const pres = ls.reduce((s, l) => s + l.attendees, 0);
    return {
      modality: mod,
      lessons_count: ls.length,
      total_present: pres,
      avg_present: ls.length ? Math.round((pres / ls.length) * 10) / 10 : 0,
      share_pct: totalAttCur > 0 ? Math.round((pres / totalAttCur) * 1000) / 10 : 0
    };
  }).filter(x => x.lessons_count > 0 || x.total_present > 0);

  const staffNameMap = new Map(staffAll.map(s => [s.id, s.name]));
  const instAgg = new Map();
  for (const l of rollCalledCur) {
    const k = l.instructor_id || 'sem_professor';
    const o = instAgg.get(k) || { id: l.instructor_id || null, name: l.instructor_id ? (staffNameMap.get(l.instructor_id) || 'Equipe') : 'Sem professor atribuído', lessons_count: 0, total_present: 0 };
    o.lessons_count++;
    o.total_present += l.attendees;
    instAgg.set(k, o);
  }
  const attendanceByInstructor = [...instAgg.values()].map(o => ({
    ...o,
    avg_present: o.lessons_count ? Math.round((o.total_present / o.lessons_count) * 10) / 10 : 0,
    active_classes: o.id ? activeClasses.filter(c => c.instructor_id === o.id).length : 0
  })).sort((a, b) => b.total_present - a.total_present);

  const endWk = weekStart(f.to);
  const weeklyEvolution = Array.from({ length: 12 }, (_, i) => {
    const ws = addDays(endWk, (i - 11) * 7), we = addDays(ws, 6);
    const ls = lessonsWide.filter(l => l.date >= ws && l.date <= we && (l.roll_called === 1 || l.attendees > 0));
    const pres = ls.reduce((s, l) => s + l.attendees, 0);
    return { week: ws, label: `${ws.slice(8, 10)}/${ws.slice(5, 7)}`, lessons: ls.length, present: pres, avg: ls.length ? Math.round((pres / ls.length) * 10) / 10 : 0 };
  });

  const monthlyAttendance = Array.from({ length: 6 }, (_, i) => {
    const m = intelCompAdd(start6M, i);
    const ls = lessonsWide.filter(l => l.date.slice(0, 7) === m && (l.roll_called === 1 || l.attendees > 0));
    const pres = ls.reduce((s, l) => s + l.attendees, 0);
    return { month: m, label: intelMonthLabel(m), lessons: ls.length, present: pres, avg_per_lesson: ls.length ? Math.round((pres / ls.length) * 10) / 10 : 0 };
  });

  // 7. Análise Comercial e CRM
  const crmLeadsScoped = f.instructor_id ? crmLeadsAll.filter(l => l.owner_id === f.instructor_id) : crmLeadsAll;
  const leadsCur = crmLeadsScoped.filter(l => { const d = isoToLocalDate(l.created_at); return d >= f.from && d <= f.to; });
  const leadsPrev = crmLeadsScoped.filter(l => { const d = isoToLocalDate(l.created_at); return d >= f.prev_from && d <= f.prev_to; });
  const convCur = crmLeadsScoped.filter(l => { if (l.status !== 'convertido' || !l.converted_at) return false; const d = isoToLocalDate(l.converted_at); return d >= f.from && d <= f.to; });
  const convPrev = crmLeadsScoped.filter(l => { if (l.status !== 'convertido' || !l.converted_at) return false; const d = isoToLocalDate(l.converted_at); return d >= f.prev_from && d <= f.prev_to; });
  const lostCur = crmLeadsScoped.filter(l => { if (l.status !== 'perdido' || !l.lost_at) return false; const d = isoToLocalDate(l.lost_at); return d >= f.from && d <= f.to; });

  const cohortConverted = leadsCur.filter(l => l.status === 'convertido').length;
  const cohortConvPct = intelSafePct(cohortConverted, leadsCur.length);
  const closedTotal = convCur.length + lostCur.length;
  const closedWinPct = intelSafePct(convCur.length, closedTotal);

  const convDurations = convCur
    .map(l => daysBetween(isoToLocalDate(l.created_at), isoToLocalDate(l.converted_at)))
    .filter(d => Number.isFinite(d) && d >= 0)
    .sort((a, b) => a - b);
  const avgConvDays = convDurations.length
    ? Math.round((convDurations.reduce((s, d) => s + d, 0) / convDurations.length) * 10) / 10
    : null;
  const medianConvDays = convDurations.length
    ? convDurations[Math.floor(convDurations.length / 2)]
    : null;

  const bySource = CRM_SOURCES.map(src => {
    const cArr = leadsCur.filter(l => l.source === src);
    const pArr = leadsPrev.filter(l => l.source === src);
    const conv = cArr.filter(l => l.status === 'convertido').length;
    return {
      source: src,
      leads_cur: cArr.length,
      leads_prev: pArr.length,
      converted_cur: conv,
      conversion_pct: intelSafePct(conv, cArr.length)
    };
  }).filter(x => x.leads_cur > 0 || x.leads_prev > 0).sort((a, b) => b.leads_cur - a.leads_cur);

  const funnelStages = crmStages.map(st => ({
    id: st.id,
    name: st.name,
    outcome: st.outcome,
    current_count: crmLeadsScoped.filter(l => l.stage_id === st.id && (st.outcome !== 'aberto' || l.status === 'aberto')).length
  }));

  const lostReasons = Object.entries(CRM_LOST).map(([cat, label]) => ({
    category: cat,
    label,
    count: lostCur.filter(l => l.lost_category === cat).length
  })).filter(x => x.count > 0).sort((a, b) => b.count - a.count);

  const staleLeadCutoff = addDays(f.today, -7);
  const unattendedLeads = crmUnattendedLeads.filter(l => {
    if (f.instructor_id && crmLeadsAll.find(x => x.id === l.id)?.owner_id !== f.instructor_id) return false;
    const lastRef = (l.last_contact_at || l.created_at).slice(0, 10);
    return l.open_tasks === 0 && lastRef <= staleLeadCutoff;
  }).map(l => ({
    id: l.id,
    name: l.name,
    source: l.source,
    stage_name: l.stage_name,
    owner_name: l.owner_name || null,
    days_without_followup: daysBetween((l.last_contact_at || l.created_at).slice(0, 10), f.today)
  })).sort((a, b) => b.days_without_followup - a.days_without_followup).slice(0, 40);

  // 8. Análise de Eventos e Campeonatos
  let eventsData = { available: hasEv, summary: null, upcoming: [], by_modality: [], items: [] };
  if (hasEv) {
    const [evsAll, evRegs, evResults] = await Promise.all([
      all(db, `SELECT e.*, s.name responsible_name FROM events e LEFT JOIN staff s ON s.id = e.responsible_id
        WHERE e.status <> 'cancelled' ORDER BY e.event_date DESC, e.start_time DESC`),
      all(db, "SELECT event_id, student_id, status, checked_in, registered_at FROM event_registrations WHERE status IN ('registered', 'waitlist')"),
      all(db, 'SELECT event_id, student_id, placement, outcome FROM event_results')
    ]);
    const evFiltered = evsAll.filter(e => {
      if (f.instructor_id && e.responsible_id !== f.instructor_id) return false;
      if (f.modality && !eventNorm(e.modality).includes(eventNorm(f.modality))) return false;
      return true;
    });
    const evInPeriod = evFiltered.filter(e => e.event_date >= f.from && e.event_date <= f.to);
    const scopeEvents = evInPeriod.length ? evInPeriod : evFiltered;
    const scopeIds = new Set(scopeEvents.map(e => e.id));
    const regsInScope = evRegs.filter(r => scopeIds.has(r.event_id));
    const resInScope = evResults.filter(r => scopeIds.has(r.event_id));

    const regConfirmed = regsInScope.filter(r => r.status === 'registered');
    const regWaitlist = regsInScope.filter(r => r.status === 'waitlist');
    const checkedIn = regConfirmed.filter(r => r.checked_in === 1);
    const uniqueParticipants = new Set(regConfirmed.map(r => r.student_id)).size;
    const gold = resInScope.filter(r => r.placement === 1).length;
    const silver = resInScope.filter(r => r.placement === 2).length;
    const bronze = resInScope.filter(r => r.placement === 3).length;
    const participated = resInScope.filter(r => r.outcome === 'participated').length;

    const modMap = new Map();
    for (const e of scopeEvents) {
      const m = modMap.get(e.modality) || { modality: e.modality, events_count: 0, registrations: 0, checked_in: 0, medals: 0 };
      m.events_count++;
      m.registrations += regConfirmed.filter(r => r.event_id === e.id).length;
      m.checked_in += checkedIn.filter(r => r.event_id === e.id).length;
      m.medals += resInScope.filter(r => r.event_id === e.id && r.placement != null).length;
      modMap.set(e.modality, m);
    }

    const mapEventRow = e => {
      const rc = evRegs.filter(r => r.event_id === e.id && r.status === 'registered');
      const rw = evRegs.filter(r => r.event_id === e.id && r.status === 'waitlist');
      const ci = rc.filter(r => r.checked_in === 1);
      const rs = evResults.filter(r => r.event_id === e.id && r.placement != null);
      return {
        id: e.id,
        name: e.name,
        kind: e.kind,
        modality: e.modality,
        event_date: e.event_date,
        start_time: e.start_time,
        status: e.status,
        max_participants: e.max_participants,
        registered_count: rc.length,
        waitlist_count: rw.length,
        checked_in_count: ci.length,
        medals_count: rs.length
      };
    };

    eventsData = {
      available: true,
      period_scoped: evInPeriod.length > 0,
      summary: {
        total_events: scopeEvents.length,
        published_events: evFiltered.filter(e => e.status === 'published').length,
        closed_events: evFiltered.filter(e => e.status === 'closed').length,
        registrations: regConfirmed.length,
        waitlist_count: regWaitlist.length,
        unique_participants: uniqueParticipants,
        checked_in_count: checkedIn.length,
        attendance_rate_pct: intelSafePct(checkedIn.length, regConfirmed.length),
        medals: { gold, silver, bronze, total_podium: gold + silver + bronze, participated }
      },
      upcoming: evFiltered.filter(e => e.status === 'published' && e.event_date >= f.today).sort((a, b) => a.event_date.localeCompare(b.event_date)).slice(0, 8).map(mapEventRow),
      by_modality: [...modMap.values()].sort((a, b) => b.registrations - a.registrations),
      items: evFiltered.slice(0, 30).map(mapEventRow)
    };
  }

  // 9. Alertas executivos acionáveis (com links clicáveis para tomada de decisão imediata)
  const alerts = [];
  if (noRecentItems.length > 0) {
    alerts.push({
      severity: 'warn',
      title: `${noRecentItems.length} aluno${noRecentItems.length === 1 ? '' : 's'} ativo${noRecentItems.length === 1 ? '' : 's'} sem treinar há ${riskDays}+ dias`,
      detail: 'Critério objetivo de ausência recente. Acione o acompanhamento de retenção.',
      target_tab: 'retencao',
      href: '#acompanhamento'
    });
  }
  if (dropItems.length > 0) {
    alerts.push({
      severity: 'warn',
      title: `${dropItems.length} aluno${dropItems.length === 1 ? '' : 's'} com queda de frequência ≥ 50%`,
      detail: 'Comparativo direto entre o período atual e o período imediatamente anterior.',
      target_tab: 'retencao',
      href: '#inteligencia/retencao'
    });
  }
  const fullWithWait = classAnalytics.filter(c => c.state === 'full' && c.waitlist_count > 0);
  if (fullWithWait.length > 0) {
    alerts.push({
      severity: 'accent',
      title: `${fullWithWait.length} turma${fullWithWait.length === 1 ? '' : 's'} lotada${fullWithWait.length === 1 ? '' : 's'} com lista de espera (${totalWaitlist} na fila)`,
      detail: `Ex.: ${fullWithWait.slice(0, 2).map(c => c.name).join(', ')}. Avalie ampliar vagas ou abrir novo horário.`,
      target_tab: 'turmas',
      href: `#turma/${fullWithWait[0].id}`
    });
  }
  const lowClasses = classAnalytics.filter(c => c.state === 'low');
  if (lowClasses.length > 0) {
    alerts.push({
      severity: 'info',
      title: `${lowClasses.length} turma${lowClasses.length === 1 ? '' : 's'} com ocupação abaixo de 40%`,
      detail: `Ex.: ${lowClasses.slice(0, 2).map(c => `${c.name} (${c.occupancy_pct}%)`).join(', ')}.`,
      target_tab: 'turmas',
      href: '#turmas'
    });
  }
  if (unattendedLeads.length > 0) {
    alerts.push({
      severity: 'warn',
      title: `${unattendedLeads.length} contato${unattendedLeads.length === 1 ? '' : 's'} em aberto sem acompanhamento há 7+ dias`,
      detail: 'Interessados do funil comercial sem interação recente nem tarefa agendada.',
      target_tab: 'comercial',
      href: `#interessado/${unattendedLeads[0].id}`
    });
  }
  if (financialData.available && financialData.delinquency.overdue_students > 0) {
    alerts.push({
      severity: 'warn',
      title: `${financialData.delinquency.overdue_students} aluno${financialData.delinquency.overdue_students === 1 ? '' : 's'} com cobranças vencidas (${financialData.delinquency.delinquency_pct}% de inadimplência)`,
      detail: 'Dados consumidos diretamente do módulo Financeiro.',
      target_tab: 'financeiro',
      href: '#financeiro'
    });
  }
  if (stockData.available && stockData.alert_count > 0) {
    alerts.push({
      severity: stockData.zero_count > 0 ? 'warn' : 'info',
      title: `${stockData.alert_count} item${stockData.alert_count === 1 ? '' : 'ns'} de estoque abaixo do mínimo${stockData.zero_count > 0 ? ` (${stockData.zero_count} zerado${stockData.zero_count === 1 ? '' : 's'})` : ''}`,
      detail: stockData.critical_items.slice(0, 2).map(v => `${v.product_name} (${v.name}: ${v.qty})`).join(', ') + '.',
      target_tab: 'principal',
      href: '#estoque/produtos'
    });
  }

  // 10. Radar da Academia / Ações Recomendadas (cruzamento operacional de dados reais — somente leitura)
  const radarActions = [];
  if (watchlist.length > 0) {
    radarActions.push({
      id: 'retention_risk',
      domain: 'retencao',
      domain_label: 'Retenção',
      severity: 'warn',
      count: watchlist.length,
      title: `${watchlist.length} aluno${watchlist.length === 1 ? '' : 's'} em alerta de evasão`,
      detail: `Baseado exclusivamente em presenças oficiais confirmadas (risco ≥ ${riskDays} dias, queda ≥ 50% ou faltas seguidas).`,
      cta_label: 'Abrir retenção',
      href: '#acompanhamento/retencao',
      target_tab: 'retencao',
      items: watchlist.slice(0, 5).map(w => ({
        id: w.id,
        label: w.name,
        meta: w.reasons.slice(0, 2).join(' · '),
        badge: w.last_attendance ? `Últ. ${w.last_attendance.split('-').reverse().join('/')}` : 'Sem presença',
        href: `#aluno/${w.id}`
      }))
    });
  }
  if (unattendedLeads.length > 0) {
    radarActions.push({
      id: 'crm_unattended',
      domain: 'comercial',
      domain_label: 'Comercial (CRM)',
      severity: 'warn',
      count: unattendedLeads.length,
      title: `${unattendedLeads.length} lead${unattendedLeads.length === 1 ? '' : 's'} sem follow-up há 7+ dias`,
      detail: 'Interessados em aberto sem interação recente nem tarefa agendada.',
      cta_label: 'Abrir funil',
      href: '#interessados',
      target_tab: 'comercial',
      items: unattendedLeads.slice(0, 5).map(l => ({
        id: l.id,
        label: l.name,
        meta: `${l.stage_name}${l.owner_name ? ` · ${l.owner_name}` : ''}`,
        badge: `${l.days_without_followup}d parado`,
        href: `#interessado/${l.id}`
      }))
    });
  }
  if (stockData.available && stockData.alert_count > 0) {
    radarActions.push({
      id: 'stock_critical',
      domain: 'estoque',
      domain_label: 'Estoque',
      severity: stockData.zero_count > 0 ? 'bad' : 'warn',
      count: stockData.alert_count,
      title: `${stockData.alert_count} item${stockData.alert_count === 1 ? '' : 'ns'} abaixo do estoque mínimo`,
      detail: stockData.zero_count > 0
        ? `${stockData.zero_count} sem estoque e ${stockData.low_count} no mínimo ou abaixo.`
        : `${stockData.low_count} variação(ões) no mínimo ou abaixo.`,
      cta_label: 'Repor estoque',
      href: '#estoque/produtos',
      target_tab: null,
      items: stockData.critical_items.slice(0, 5).map(v => ({
        id: v.id,
        label: `${v.product_name} · ${v.name}`,
        meta: v.min_qty ? `Mínimo: ${v.min_qty} un.` : 'Sem estoque',
        badge: v.qty === 0 ? 'Zerado' : `${v.qty} un.`,
        href: `#produto/${v.product_id}`
      }))
    });
  }
  if (financialData.available) {
    const ovStu = financialData.delinquency.overdue_students || 0;
    const ovCents = financialData.delinquency.overdue_cents || 0;
    radarActions.push({
      id: 'financial_health',
      domain: 'financeiro',
      domain_label: 'Financeiro',
      severity: ovStu > 0 ? 'warn' : 'good',
      count: ovStu,
      title: ovStu > 0
        ? `${ovStu} aluno${ovStu === 1 ? '' : 's'} com mensalidade vencida (${financialData.delinquency.delinquency_pct}%)`
        : 'Financeiro em dia no período',
      detail: `Recebido: R$ ${(financialData.current.received_cents / 100).toFixed(2).replace('.', ',')} · Resultado: R$ ${(financialData.current.result_cents / 100).toFixed(2).replace('.', ',')}${ovCents > 0 ? ` · Vencido: R$ ${(ovCents / 100).toFixed(2).replace('.', ',')}` : ''}.`,
      cta_label: 'Ver financeiro',
      href: '#financeiro',
      target_tab: 'financeiro',
      items: []
    });
  }
  const radar = {
    summary: {
      retention_risk: watchlist.length,
      unattended_leads: unattendedLeads.length,
      stock_alerts: stockData.alert_count,
      stock_zero: stockData.zero_count,
      stock_low: stockData.low_count,
      financial_available: !!financialData.available,
      financial_overdue_students: financialData.available ? (financialData.delinquency.overdue_students || 0) : 0,
      financial_overdue_cents: financialData.available ? (financialData.delinquency.overdue_cents || 0) : 0,
      financial_received_cents: financialData.available ? (financialData.current.received_cents || 0) : 0,
      financial_result_cents: financialData.available ? (financialData.current.result_cents || 0) : 0
    },
    actions: radarActions
  };

  return {
    filters: f,
    filter_options: {
      classes: classesAll.filter(c => c.active === 1).map(c => ({ id: c.id, name: c.name, weekday: c.weekday, start_time: c.start_time, modality: c.modality })),
      instructors: staffAll.filter(s => s.active === 1).map(s => ({ id: s.id, name: s.name, role: s.role })),
      modalities: [
        { value: 'gi', label: 'Kimono (Gi)' },
        { value: 'nogi', label: 'Sem kimono (No-Gi)' },
        { value: 'livre', label: 'Treino livre' }
      ]
    },
    definitions: {
      avg_attendance_per_lesson: 'Total de presenças registradas em aulas do período ÷ total de aulas com chamada realizada no período.',
      class_occupancy_pct: 'Soma de matrículas ativas em turmas com capacidade definida ÷ soma das capacidades máximas dessas turmas.',
      cohort_retention_pct: 'Alunos iniciados antes do período que permanecem ativos hoje ÷ base ativa no início do período.',
      frequency_drop: 'Alunos ativos iniciados antes do período anterior, com ≥ 3 presenças no período anterior e redução ≥ 50% no período atual.',
      cohort_conversion_pct: 'Interessados criados no período já convertidos em alunos ÷ total de interessados criados no período.'
    },
    principal: {
      students: {
        active: activeStudents.length,
        locked: lockedStudents.length,
        inactive: inactiveStudents.length,
        total: students.length,
        new_period: { cur: newCur, prev: newPrev, delta_pct: intelDeltaPct(newCur, newPrev) },
        cancellations: {
          cur: totalCancelsCur,
          prev: totalCancelsPrev,
          delta_pct: intelDeltaPct(totalCancelsCur, totalCancelsPrev),
          status_inactivations: inactCurSet.size,
          class_cancellations: enrCancelCur
        }
      },
      attendance: {
        avg_per_lesson: { cur: avgPerLessonCur, prev: avgPerLessonPrev, delta_pct: intelDeltaPct(avgPerLessonCur, avgPerLessonPrev), numerator: totalAttCur, denominator: rollCalledCur.length },
        avg_per_active_student: avgLessonsPerActive,
        total_presences: { cur: totalAttCur, prev: totalAttPrev, delta_pct: intelDeltaPct(totalAttCur, totalAttPrev) },
        lessons_held: { cur: rollCalledCur.length, prev: rollCalledPrev.length, delta_pct: intelDeltaPct(rollCalledCur.length, rollCalledPrev.length), pending_roll_call: pendingRollCur }
      },
      occupancy: {
        pct: globalOccupancyPct,
        enrolled_in_capped: totalCapEnrolled,
        total_capacity: totalCap,
        total_enrolled_all: totalEnrolledAll,
        available_spots: totalSpotsLeft,
        waitlist_total: totalWaitlist
      },
      base_evolution: baseEvolution,
      upcoming_events: eventsData.upcoming,
      alerts
    },
    retention: {
      risk_days: riskDays,
      cohort_retention: {
        retained: cohortRetained,
        base_start: cohortCandidates.length,
        pct: cohortRetentionPct
      },
      no_recent_attendance: {
        total: noRecentItems.length,
        buckets: {
          d14_29: noRecentItems.filter(x => x.bucket === '14_29').length,
          d30_59: noRecentItems.filter(x => x.bucket === '30_59').length,
          d60_plus: noRecentItems.filter(x => x.bucket === '60_plus').length
        },
        items: noRecentItems.slice(0, 60)
      },
      frequency_drop: {
        total: dropItems.length,
        min_prev_lessons: 3,
        min_drop_pct: 50,
        items: dropItems.slice(0, 60)
      },
      consecutive_absences: {
        total: consecutiveAbsences.length,
        items: consecutiveAbsences.slice(0, 60)
      },
      cancellations_comparison: {
        cur_inactivations: inactCurSet.size,
        prev_inactivations: inactPrevSet.size,
        cur_enrollment_cancels: enrCancelCur,
        prev_enrollment_cancels: enrCancelPrev,
        monthly: baseEvolution.map(b => ({ month: b.month, label: b.label, exits: b.exits, new_students: b.new_students }))
      },
      watchlist
    },
    attendance: {
      by_student: attendanceByStudent.slice(0, 120),
      by_class: classAnalytics.slice().sort((a, b) => b.avg_present - a.avg_present),
      by_modality: attendanceByModality,
      by_instructor: attendanceByInstructor,
      consecutive_absences: consecutiveAbsences.slice(0, 60),
      weekly_evolution: weeklyEvolution,
      monthly_comparison: monthlyAttendance
    },
    classes: {
      summary: {
        active_classes: activeClasses.length,
        classes_with_capacity: capClasses.length,
        total_capacity: totalCap,
        total_enrolled: totalEnrolledAll,
        available_spots: totalSpotsLeft,
        occupancy_pct: globalOccupancyPct,
        full_count: classAnalytics.filter(c => c.state === 'full').length,
        low_occupancy_count: lowClasses.length,
        waitlist_total: totalWaitlist
      },
      items: classAnalytics,
      full_classes: classAnalytics.filter(c => c.state === 'full'),
      low_occupancy_classes: lowClasses,
      waitlist_classes: classAnalytics.filter(c => c.waitlist_count > 0),
      by_modality: classesByModality,
      by_time_band: classesByTimeBand
    },
    commercial: {
      kpis: {
        new_leads: { cur: leadsCur.length, prev: leadsPrev.length, delta_pct: intelDeltaPct(leadsCur.length, leadsPrev.length) },
        conversions: { cur: convCur.length, prev: convPrev.length, delta_pct: intelDeltaPct(convCur.length, convPrev.length) },
        cohort_conversion_rate: { pct: cohortConvPct, converted: cohortConverted, total: leadsCur.length },
        closed_win_rate: { pct: closedWinPct, won: convCur.length, closed: closedTotal },
        avg_conversion_days: { days: avgConvDays, median_days: medianConvDays, sample_size: convDurations.length },
        unattended_count: unattendedLeads.length
      },
      by_source: bySource,
      funnel: funnelStages,
      lost_reasons: lostReasons,
      unattended_leads: unattendedLeads
    },
    financial: financialData,
    events: eventsData,
    stock: stockData,
    radar
  };
}

function intelCsvCell(v) {
  let s = String(v ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

async function exportIntelligenceCsv(db, me, q) {
  const type = oneOf(q.get('type') || 'operacional', INTEL_REPORT_TYPES, 'Tipo de relatório', 'operacional');
  const data = await buildIntelligenceDashboard(db, q);
  const f = data.filters;

  if (type === 'financeiro' && !data.financial.available) {
    throw new HttpError(501, 'Relatório financeiro indisponível: o módulo Financeiro ainda não está integrado neste banco.');
  }

  let head = [];
  let rows = [];
  if (type === 'operacional') {
    head = ['Indicador', 'Período Atual', 'Período Anterior', 'Variação %', 'Critério / Fórmula'];
    const p = data.principal;
    rows = [
      ['Alunos ativos', p.students.active, '', '', 'Cadastros com situação Ativo'],
      ['Alunos trancados', p.students.locked, '', '', 'Cadastros com situação Trancado'],
      ['Alunos inativos', p.students.inactive, '', '', 'Cadastros com situação Inativo'],
      ['Novos alunos no período', p.students.new_period.cur, p.students.new_period.prev, p.students.new_period.delta_pct ?? '', `${f.from} a ${f.to}`],
      ['Cancelamentos / saídas no período', p.students.cancellations.cur, p.students.cancellations.prev, p.students.cancellations.delta_pct ?? '', 'Inativações/trancamentos + cancelamentos de matrícula'],
      ['Aulas realizadas com chamada', p.attendance.lessons_held.cur, p.attendance.lessons_held.prev, p.attendance.lessons_held.delta_pct ?? '', 'Aulas não canceladas com chamada'],
      ['Total de presenças no período', p.attendance.total_presences.cur, p.attendance.total_presences.prev, p.attendance.total_presences.delta_pct ?? '', 'Presenças registradas na chamada'],
      ['Frequência média por aula', String(p.attendance.avg_per_lesson.cur).replace('.', ','), String(p.attendance.avg_per_lesson.prev).replace('.', ','), p.attendance.avg_per_lesson.delta_pct ?? '', data.definitions.avg_attendance_per_lesson],
      ['Taxa de ocupação das turmas (%)', p.occupancy.pct != null ? String(p.occupancy.pct).replace('.', ',') : '', '', '', data.definitions.class_occupancy_pct],
      ['Vagas disponíveis nas turmas', p.occupancy.available_spots, '', '', 'Soma de vagas livres em turmas com capacidade'],
      ['Alunos em fila de espera', p.occupancy.waitlist_total, '', '', 'Matrículas em situação waitlist']
    ];
  } else if (type === 'retencao') {
    head = ['Aluno', 'Faixa', 'Graus', 'Última presença', 'Último contato CRM', 'Tarefas abertas', 'Critérios objetivos identificados'];
    rows = data.retention.watchlist.map(w => [
      w.name, w.belt, w.degrees, w.last_attendance || 'nunca', w.last_crm_at ? w.last_crm_at.slice(0, 10) : '', w.open_tasks, w.reasons.join(' | ')
    ]);
  } else if (type === 'frequencia') {
    head = ['Aluno', 'Faixa', 'Graus', 'Presenças no período', 'Período anterior', 'Variação', 'Média semanal', 'Total histórico', 'Última presença'];
    rows = data.attendance.by_student.map(s => [
      s.name, s.belt, s.degrees, s.cur_count, s.prev_count, s.delta, String(s.weekly_avg).replace('.', ','), s.total_all_time, s.last_attendance || ''
    ]);
  } else if (type === 'turmas') {
    const WDL = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
    head = ['Turma', 'Dia', 'Horário', 'Modalidade', 'Professor', 'Matriculados', 'Capacidade', 'Vagas livres', 'Ocupação %', 'Lista de espera', 'Aulas no período', 'Média presentes/aula'];
    rows = data.classes.items.map(c => [
      c.name, WDL[c.weekday], `${c.start_time}-${c.end_time}`, c.modality, c.instructor_name || '', c.enrolled_count,
      c.max_capacity ?? 'Livre', c.spots_left ?? 'Livre', c.occupancy_pct != null ? String(c.occupancy_pct).replace('.', ',') : '',
      c.waitlist_count, c.lessons_held, String(c.avg_present).replace('.', ',')
    ]);
  } else if (type === 'comercial') {
    head = ['Origem', 'Novos contatos (atual)', 'Novos contatos (anterior)', 'Convertidos da safra', 'Taxa de conversão %'];
    rows = data.commercial.by_source.map(s => [
      s.source, s.leads_cur, s.leads_prev, s.converted_cur, s.conversion_pct != null ? String(s.conversion_pct).replace('.', ',') : ''
    ]);
  } else if (type === 'eventos') {
    head = ['Evento', 'Modalidade', 'Data', 'Situação', 'Inscritos', 'Fila de espera', 'Presenças confirmadas', 'Medalhas registradas'];
    rows = data.events.items.map(e => [
      e.name, e.modality, e.event_date, e.status, e.registered_count, e.waitlist_count, e.checked_in_count, e.medals_count
    ]);
  } else if (type === 'financeiro') {
    const brl = c => ((c || 0) / 100).toFixed(2).replace('.', ',');
    head = ['Competência', 'Receita recebida (R$)', 'Receita prevista (R$)', 'Despesas pagas (R$)', 'Resultado líquido (R$)'];
    rows = data.financial.monthly_series.map(m => [
      m.month, brl(m.received_cents), brl(m.expected_cents), brl(m.expenses_cents), brl(m.result_cents)
    ]);
  } else if (type === 'radar') {
    head = ['Área', 'Prioridade', 'Quantidade', 'Ação Recomendada', 'Detalhe', 'Item / Referência'];
    rows = [];
    for (const act of data.radar.actions) {
      if (act.items && act.items.length) {
        for (const it of act.items) {
          rows.push([act.domain_label, act.severity, act.count, act.title, `${it.label} (${it.badge}) — ${it.meta}`, it.href]);
        }
      } else {
        rows.push([act.domain_label, act.severity, act.count, act.title, act.detail, act.href]);
      }
    }
  }

  const appliedFilters = ['periodo'];
  if (f.modality) appliedFilters.push('modalidade');
  if (f.class_id) appliedFilters.push('turma');
  if (f.instructor_id) appliedFilters.push('professor');

  await audit(db, 'intelligence_exported', {
    actor: me.id,
    target: ['export', 'inteligencia.csv'],
    detail: { relatorio: type, linhas: rows.length, filtros: appliedFilters }
  }).run();

  const csv = '\uFEFF' + [head, ...rows].map(r => r.map(intelCsvCell).join(';')).join('\r\n');
  const filename = `tatame-${type}-${f.from}-a-${f.to}.csv`;
  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store'
    }
  });
}

// =====================================================================
// Central de Comunicação e Automações (migração 015)
// =====================================================================
const commSeen = new WeakSet();
async function hasComm(db) {
  if (commSeen.has(db)) return true;
  const r = await first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'comm_campaigns'");
  if (r) commSeen.add(db);
  return !!r;
}
// Um só detector do módulo financeiro (hasFin, definido no bloco FIN-01): a Comunicação o usa para o filtro e o gatilho de inadimplência.
const hasFinanceiro = db => hasFin(db);

const COMM_RECIPIENTS_MAX = 500, COMM_MASS_CONFIRM_THRESHOLD = 25, COMM_RETRY_MAX = 5;
const COMM_WD_NAMES = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const COMM_MOD_NAMES = { gi: 'Kimono', nogi: 'Sem kimono', livre: 'Treino livre' };

function commLocalNowParts() {
  return Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).formatToParts(new Date()).map(x => [x.type, x.value]));
}
function commParseScheduledLocal(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(s);
  if (!m || !isDate(m[1]) || !isTime(m[2])) bad('Informe data e horário válidos para o agendamento (AAAA-MM-DDTHH:MM).');
  const ms = Date.parse(`${m[1]}T${m[2]}:00.000-03:00`);
  if (isNaN(ms)) bad('Data/horário de agendamento inválidos.');
  if (ms <= Date.now() - 30e3) bad('O horário agendado precisa estar no futuro.');
  if (ms > Date.now() + 366 * 864e5) bad('Agende para no máximo 1 ano à frente.');
  return { local: s, utc: new Date(ms).toISOString() };
}

function commNormalizePhone(phone) {
  if (!phone) return null;
  const d = String(phone).replace(/\D+/g, '');
  if (d.length < 10 || d.length > 15) return null;
  return d.length <= 11 && !d.startsWith('55') ? '55' + d : d;
}

function commRenderTemplate(tpl, vars = {}) {
  let out = String(tpl || '');
  const map = {
    aluno: vars.aluno || 'aluno(a)',
    responsavel: vars.responsavel || vars.aluno || 'responsável',
    destinatario: vars.destinatario || vars.aluno || 'você',
    academia: vars.academia || 'Academia',
    turma: vars.turma || 'sua turma',
    horario: vars.horario || '',
    evento: vars.evento || 'evento',
    data: vars.data || '',
    dias: vars.dias != null ? String(vars.dias) : '',
    faltas: vars.faltas != null ? String(vars.faltas) : ''
  };
  for (const [k, v] of Object.entries(map)) {
    out = out.split(`{${k}}`).join(String(v));
  }
  return out.trim();
}

function commProviderSecretPresent(env, channel, provider) {
  if (!env || provider === 'none') return false;
  if (provider === 'tatame') return true;
  if (provider === 'webhook_https') return !!(env.COMM_WEBHOOK_SECRET && String(env.COMM_WEBHOOK_SECRET).trim());
  if (channel === 'email') return !!(env.COMM_EMAIL_API_KEY && String(env.COMM_EMAIL_API_KEY).trim());
  if (channel === 'whatsapp') return !!(env.COMM_WHATSAPP_TOKEN && String(env.COMM_WHATSAPP_TOKEN).trim());
  return false;
}

function commProviderReady(env, row) {
  if (!row || !row.enabled) return false;
  if (row.channel === 'internal') return row.provider === 'tatame';
  if (row.provider === 'none') return false;
  if (!commProviderSecretPresent(env, row.channel, row.provider)) return false;
  if (row.provider === 'resend') return !!row.sender_id;
  if (row.provider === 'smtp_relay') return !!(row.endpoint_url && row.sender_id);
  if (row.provider === 'whatsapp_cloud') return !!row.sender_id;
  if (row.provider === 'webhook_https') return !!row.endpoint_url;
  return false;
}

async function commGetProvidersMap(db, env) {
  const rows = await all(db, 'SELECT * FROM comm_providers ORDER BY CASE channel WHEN \'internal\' THEN 0 WHEN \'email\' THEN 1 ELSE 2 END');
  const map = new Map();
  for (const r of rows) {
    map.set(r.channel, {
      channel: r.channel,
      provider: r.provider,
      enabled: r.enabled === 1,
      endpoint_url: r.endpoint_url || null,
      sender_id: r.sender_id || null,
      sender_name: r.sender_name || null,
      secret_configured: commProviderSecretPresent(env, r.channel, r.provider),
      ready: commProviderReady(env, r),
      updated_at: r.updated_at
    });
  }
  if (!map.has('internal')) map.set('internal', { channel: 'internal', provider: 'tatame', enabled: true, endpoint_url: null, sender_id: null, sender_name: null, secret_configured: true, ready: true, updated_at: null });
  if (!map.has('email')) map.set('email', { channel: 'email', provider: 'none', enabled: false, endpoint_url: null, sender_id: null, sender_name: null, secret_configured: false, ready: false, updated_at: null });
  if (!map.has('whatsapp')) map.set('whatsapp', { channel: 'whatsapp', provider: 'none', enabled: false, endpoint_url: null, sender_id: null, sender_name: null, secret_configured: false, ready: false, updated_at: null });
  return map;
}

async function commProvidersView(db, env) {
  const map = await commGetProvidersMap(db, env);
  return {
    providers: [...map.values()],
    env_bindings: {
      email_api_key: !!(env && env.COMM_EMAIL_API_KEY && String(env.COMM_EMAIL_API_KEY).trim()),
      whatsapp_token: !!(env && env.COMM_WHATSAPP_TOKEN && String(env.COMM_WHATSAPP_TOKEN).trim()),
      webhook_secret: !!(env && env.COMM_WEBHOOK_SECRET && String(env.COMM_WEBHOOK_SECRET).trim())
    }
  };
}

async function commUpdateProvider(db, env, me, channel, b) {
  const allowedProviders = channel === 'email' ? ['none', 'resend', 'smtp_relay', 'webhook_https'] : ['none', 'whatsapp_cloud', 'webhook_https'];
  const provider = oneOf(b.provider, allowedProviders, 'Provedor', 'none');
  const enabled = provider === 'none' ? 0 : flag(b.enabled, 'Ativo', 0);
  let endpoint_url = str(b.endpoint_url, { min: 8, max: 300, field: 'URL do endpoint' });
  if (endpoint_url && !/^https:\/\/[^\s]+$/i.test(endpoint_url)) bad('O endpoint do provedor deve usar HTTPS (https://...).');
  const sender_id = str(b.sender_id, { min: 2, max: 120, field: channel === 'email' ? 'E-mail remetente' : 'Identificador do remetente' });
  if (channel === 'email' && sender_id && provider !== 'webhook_https' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender_id)) bad('Informe um e-mail remetente válido.');
  const sender_name = str(b.sender_name, { min: 2, max: 80, field: 'Nome do remetente' });
  if (enabled === 1) {
    if ((provider === 'smtp_relay' || provider === 'webhook_https') && !endpoint_url) bad('Informe o endpoint HTTPS para ativar este provedor.');
    if ((provider === 'resend' || provider === 'smtp_relay' || provider === 'whatsapp_cloud') && !sender_id) bad('Informe o remetente/identificador para ativar este provedor.');
  }
  const nowIso = new Date().toISOString();
  await db.batch([
    db.prepare(`INSERT INTO comm_providers (channel, provider, enabled, endpoint_url, sender_id, sender_name, updated_by, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (channel) DO UPDATE SET provider = excluded.provider, enabled = excluded.enabled, endpoint_url = excluded.endpoint_url,
        sender_id = excluded.sender_id, sender_name = excluded.sender_name, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .bind(channel, provider, enabled, endpoint_url, sender_id, sender_name, me.id, nowIso),
    audit(db, 'comm_provider_updated', { actor: me.id, detail: { canal: channel, provedor: provider, ativo: enabled === 1 } })
  ]);
  return commProvidersView(db, env);
}

// Envio externo REAL: nunca simula sucesso e nunca marca como enviado sem confirmação (HTTP 2xx + ID retornado pelo provedor).
async function commDispatchExternal(env, prov, deliv) {
  if (!prov || !prov.enabled || prov.provider === 'none') {
    return { status: 'blocked_unconfigured', provider_ref: null, error_code: 'provider_disabled', error_detail: 'Canal externo desativado ou sem provedor configurado.' };
  }
  if (!prov.ready) {
    return { status: 'blocked_unconfigured', provider_ref: null, error_code: 'missing_credentials', error_detail: 'Credencial de ambiente ou remetente não configurado no servidor.' };
  }
  if (!deliv.destination) {
    return { status: 'skipped_no_contact', provider_ref: null, error_code: 'missing_contact', error_detail: 'Destinatário sem contato válido cadastrado para este canal.' };
  }
  let url = prov.endpoint_url;
  let headers = { 'content-type': 'application/json' };
  let payload = null;
  if (deliv.channel === 'email') {
    if (prov.provider === 'resend') {
      url = url || 'https://api.resend.com/emails';
      headers.authorization = `Bearer ${String(env.COMM_EMAIL_API_KEY).trim()}`;
      const from = prov.sender_name ? `${prov.sender_name} <${prov.sender_id}>` : prov.sender_id;
      payload = { from, to: [deliv.destination], subject: deliv.rendered_title, text: deliv.rendered_body };
    } else if (prov.provider === 'smtp_relay') {
      headers.authorization = `Bearer ${String(env.COMM_EMAIL_API_KEY).trim()}`;
      payload = { from: prov.sender_id, from_name: prov.sender_name || null, to: deliv.destination, subject: deliv.rendered_title, text: deliv.rendered_body, delivery_id: deliv.id };
    } else if (prov.provider === 'webhook_https') {
      headers.authorization = `Bearer ${String(env.COMM_WEBHOOK_SECRET).trim()}`;
      headers['x-tatame-channel'] = 'email';
      payload = { channel: 'email', sender_id: prov.sender_id || null, sender_name: prov.sender_name || null, to: deliv.destination, subject: deliv.rendered_title, body: deliv.rendered_body, delivery_id: deliv.id };
    }
  } else if (deliv.channel === 'whatsapp') {
    if (prov.provider === 'whatsapp_cloud') {
      url = url || `https://graph.facebook.com/v20.0/${encodeURIComponent(prov.sender_id)}/messages`;
      headers.authorization = `Bearer ${String(env.COMM_WHATSAPP_TOKEN).trim()}`;
      payload = { messaging_product: 'whatsapp', recipient_type: 'individual', to: deliv.destination, type: 'text', text: { preview_url: false, body: `*${deliv.rendered_title}*\n\n${deliv.rendered_body}` } };
    } else if (prov.provider === 'webhook_https') {
      headers.authorization = `Bearer ${String(env.COMM_WEBHOOK_SECRET).trim()}`;
      headers['x-tatame-channel'] = 'whatsapp';
      payload = { channel: 'whatsapp', sender_id: prov.sender_id || null, to: deliv.destination, title: deliv.rendered_title, body: deliv.rendered_body, delivery_id: deliv.id };
    }
  }
  if (!url || !payload) {
    return { status: 'blocked_unconfigured', provider_ref: null, error_code: 'invalid_provider', error_detail: 'Configuração de provedor incompleta.' };
  }
  try {
    const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined;
    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), ...(signal ? { signal } : {}) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const errMsg = String(data?.error?.message || data?.message || data?.error || `HTTP ${res.status}`).slice(0, 260);
      return { status: 'failed', provider_ref: null, error_code: `http_${res.status}`, error_detail: errMsg };
    }
    const refRaw = prov.provider === 'whatsapp_cloud'
      ? data?.messages?.[0]?.id
      : (data?.id ?? data?.message_id ?? data?.provider_ref);
    const providerRef = typeof refRaw === 'string' && refRaw.trim() ? refRaw.trim().slice(0, 160) : null;
    if (!providerRef) {
      return { status: 'failed', provider_ref: null, error_code: 'unconfirmed_provider_response', error_detail: 'O provedor respondeu sem identificador de confirmação de envio.' };
    }
    return { status: 'sent', provider_ref: providerRef, error_code: null, error_detail: null };
  } catch (e) {
    return { status: 'failed', provider_ref: null, error_code: 'network_error', error_detail: String((e && e.message) || 'Falha de comunicação com o provedor externo.').slice(0, 260) };
  }
}

function commParseChannels(raw, def = ['internal']) {
  const arr = raw === undefined || raw === null ? def : list(raw, 'Canais');
  const uniq = [...new Set(arr.map(x => String(x || '').trim()))];
  if (!uniq.length || uniq.length > 3 || uniq.some(c => !COMM_CHANNELS.includes(c))) bad('Selecione pelo menos um canal válido (internal, email ou whatsapp).');
  return uniq;
}

function commSanitizeSegment(raw) {
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) bad('Filtro de segmentação inválido.');
  const seg = {};
  if (raw.class_id) seg.class_id = idOf(raw.class_id, 'Turma');
  if (raw.modality) seg.modality = str(raw.modality, { min: 2, max: 40, field: 'Modalidade' });
  if (raw.instructor_id) seg.instructor_id = idOf(raw.instructor_id, 'Professor');
  if (raw.enrollment_status) seg.enrollment_status = oneOf(raw.enrollment_status, ['enrolled', 'waitlist', 'sem_turma'], 'Situação da matrícula', null);
  if (raw.student_status) seg.student_status = oneOf(raw.student_status, ['ativo', 'trancado', 'inativo', 'todos'], 'Situação do aluno', 'ativo');
  if (raw.financial_overdue !== undefined && raw.financial_overdue !== null && raw.financial_overdue !== false && raw.financial_overdue !== 0) {
    seg.financial_overdue = flag(raw.financial_overdue, 'Inadimplência', 0) === 1;
  }
  if (raw.event_id) seg.event_id = idOf(raw.event_id, 'Evento');
  if (raw.event_reg_status) seg.event_reg_status = oneOf(raw.event_reg_status, ['registered', 'waitlist', 'checked_in'], 'Situação no evento', 'registered');
  if (raw.staff_role) seg.staff_role = oneOf(raw.staff_role, ['todos', 'professor', 'admin'], 'Função da equipe', 'todos');
  if (Array.isArray(raw.student_ids) && raw.student_ids.length) {
    if (raw.student_ids.length > COMM_RECIPIENTS_MAX) bad(`No máximo ${COMM_RECIPIENTS_MAX} alunos selecionados.`);
    seg.student_ids = [...new Set(raw.student_ids.map(x => idOf(x, 'Aluno', true)))];
  }
  if (Array.isArray(raw.staff_ids) && raw.staff_ids.length) {
    if (raw.staff_ids.length > 200) bad('No máximo 200 membros da equipe selecionados.');
    seg.staff_ids = [...new Set(raw.staff_ids.map(x => idOf(x, 'Membro da equipe', true)))];
  }
  if (Array.isArray(raw.portal_account_ids) && raw.portal_account_ids.length) {
    if (raw.portal_account_ids.length > COMM_RECIPIENTS_MAX) bad(`No máximo ${COMM_RECIPIENTS_MAX} contas do portal selecionadas.`);
    seg.portal_account_ids = [...new Set(raw.portal_account_ids.map(x => idOf(x, 'Conta do portal', true)))];
  }
  return seg;
}

// Resolve destinatários reais da própria academia conforme público e segmentação (sem inventar contatos nem cruzar dados externos).
async function commResolveRecipients(db, audienceType, seg) {
  const finAvail = await hasFinanceiro(db);
  if (seg.financial_overdue && !finAvail) {
    throw new HttpError(409, 'O filtro de inadimplência requer o módulo Financeiro integrado neste banco de dados.');
  }
  const hasEnr = await hasEnrollments(db), hasEv = await hasEvents(db);
  const today = todayStr();

  if (audienceType === 'staff') {
    const staffRows = await all(db, 'SELECT id, name, email, role FROM staff WHERE active = 1 ORDER BY name COLLATE NOCASE');
    const filtered = staffRows.filter(s => {
      if (seg.staff_ids && seg.staff_ids.length && !seg.staff_ids.includes(s.id)) return false;
      if (seg.staff_role && seg.staff_role !== 'todos' && s.role !== seg.staff_role) return false;
      return true;
    });
    return filtered.map(s => ({
      target_key: `staff:${s.id}`,
      recipient_kind: 'staff',
      student_id: null,
      portal_account_id: null,
      staff_id: s.id,
      display_name: s.name,
      student_name: null,
      email: s.email || null,
      phone_digits: null,
      has_portal: true,
      vars: { aluno: s.name, destinatario: s.name }
    }));
  }

  if (audienceType === 'individual') {
    const out = [];
    if (seg.staff_ids && seg.staff_ids.length) {
      const stRows = await all(db, 'SELECT id, name, email FROM staff WHERE active = 1 AND id IN (SELECT value FROM json_each(?))', JSON.stringify(seg.staff_ids));
      for (const s of stRows) {
        out.push({
          target_key: `staff:${s.id}`, recipient_kind: 'staff', student_id: null, portal_account_id: null, staff_id: s.id,
          display_name: s.name, student_name: null, email: s.email || null, phone_digits: null, has_portal: true,
          vars: { aluno: s.name, destinatario: s.name }
        });
      }
    }
    if (seg.portal_account_ids && seg.portal_account_ids.length) {
      const paRows = await all(db, `SELECT a.id, a.kind, a.name, a.email,
          (SELECT l.student_id FROM portal_links l WHERE l.account_id = a.id AND l.revoked_at IS NULL ORDER BY l.created_at LIMIT 1) student_id,
          (SELECT s.name FROM portal_links l JOIN students s ON s.id = l.student_id WHERE l.account_id = a.id AND l.revoked_at IS NULL ORDER BY l.created_at LIMIT 1) student_name,
          (SELECT s.phone FROM portal_links l JOIN students s ON s.id = l.student_id WHERE l.account_id = a.id AND l.revoked_at IS NULL ORDER BY l.created_at LIMIT 1) student_phone
        FROM portal_accounts a WHERE a.active = 1 AND a.id IN (SELECT value FROM json_each(?))`, JSON.stringify(seg.portal_account_ids));
      for (const a of paRows) {
        if (!a.student_id) continue;
        out.push({
          target_key: `portal:${a.id}`, recipient_kind: a.kind === 'guardian' ? 'guardian' : 'student',
          student_id: a.student_id, portal_account_id: a.id, staff_id: null,
          display_name: a.name, student_name: a.student_name || a.name, email: a.email || null,
          phone_digits: commNormalizePhone(a.student_phone), has_portal: true,
          vars: { aluno: a.student_name || a.name, responsavel: a.name, destinatario: a.name }
        });
      }
    }
    if (seg.student_ids && seg.student_ids.length) {
      const stuRows = await all(db, `SELECT s.id, s.name, s.email, s.phone,
          (SELECT l.account_id FROM portal_links l JOIN portal_accounts a ON a.id = l.account_id WHERE l.student_id = s.id AND l.relation = 'self' AND l.revoked_at IS NULL AND a.active = 1 LIMIT 1) self_account_id
        FROM students s WHERE s.id IN (SELECT value FROM json_each(?)) ORDER BY s.name COLLATE NOCASE`, JSON.stringify(seg.student_ids));
      for (const s of stuRows) {
        out.push({
          target_key: `stu:${s.id}`, recipient_kind: 'student', student_id: s.id, portal_account_id: s.self_account_id || null, staff_id: null,
          display_name: s.name, student_name: s.name, email: s.email || null, phone_digits: commNormalizePhone(s.phone), has_portal: !!s.self_account_id,
          vars: { aluno: s.name, destinatario: s.name }
        });
      }
    }
    return out;
  }

  // Segmentação sobre a base de alunos (students, guardians ou students_and_guardians)
  const stuStatus = seg.student_status || 'ativo';
  const where = [];
  const params = [];
  if (stuStatus !== 'todos') { where.push('s.status = ?'); params.push(stuStatus); }
  if (seg.student_ids && seg.student_ids.length) {
    where.push('s.id IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(seg.student_ids));
  }
  if (seg.class_id) {
    if (!hasEnr) throw new HttpError(409, 'A segmentação por turma exige o módulo de matrículas.');
    const es = seg.enrollment_status === 'waitlist' ? "e.status = 'waitlist'" : seg.enrollment_status === 'enrolled' ? "e.status = 'enrolled'" : "e.status IN ('enrolled', 'waitlist')";
    where.push(`EXISTS (SELECT 1 FROM class_enrollments e WHERE e.student_id = s.id AND e.class_id = ? AND ${es})`);
    params.push(seg.class_id);
  } else if (seg.enrollment_status) {
    if (!hasEnr) throw new HttpError(409, 'A segmentação por situação de matrícula exige o módulo de turmas.');
    if (seg.enrollment_status === 'sem_turma') {
      where.push("NOT EXISTS (SELECT 1 FROM class_enrollments e JOIN classes c ON c.id = e.class_id WHERE e.student_id = s.id AND e.status = 'enrolled' AND c.active = 1)");
    } else {
      where.push('EXISTS (SELECT 1 FROM class_enrollments e JOIN classes c ON c.id = e.class_id WHERE e.student_id = s.id AND e.status = ? AND c.active = 1)');
      params.push(seg.enrollment_status);
    }
  }
  if (seg.modality) {
    const modNorm = eventNorm(seg.modality);
    const modParts = [];
    const modParams = [];
    if (['gi', 'nogi', 'livre'].includes(modNorm)) {
      if (hasEnr) {
        modParts.push("EXISTS (SELECT 1 FROM class_enrollments e JOIN classes c ON c.id = e.class_id WHERE e.student_id = s.id AND e.status IN ('enrolled', 'waitlist') AND c.modality = ?)");
        modParams.push(modNorm);
      }
      modParts.push('EXISTS (SELECT 1 FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = s.id AND l.modality = ?)');
      modParams.push(modNorm);
    }
    modParts.push('EXISTS (SELECT 1 FROM grad_enrollments ge JOIN grad_systems gs ON gs.id = ge.system_id WHERE ge.student_id = s.id AND lower(gs.modality) = ?)');
    modParams.push(seg.modality.toLowerCase());
    if (hasEv) {
      modParts.push("EXISTS (SELECT 1 FROM event_registrations er JOIN events ev ON ev.id = er.event_id WHERE er.student_id = s.id AND er.status IN ('registered', 'waitlist') AND lower(ev.modality) = ?)");
      modParams.push(seg.modality.toLowerCase());
    }
    where.push('(' + modParts.join(' OR ') + ')');
    params.push(...modParams);
  }
  if (seg.instructor_id) {
    const instParts = ["EXISTS (SELECT 1 FROM student_instructors si WHERE si.student_id = s.id AND si.staff_id = ? AND si.ended_at IS NULL)"];
    const instParams = [seg.instructor_id];
    if (hasEnr) {
      instParts.push("EXISTS (SELECT 1 FROM class_enrollments e JOIN classes c ON c.id = e.class_id WHERE e.student_id = s.id AND e.status = 'enrolled' AND c.active = 1 AND c.instructor_id = ?)");
      instParams.push(seg.instructor_id);
    }
    where.push('(' + instParts.join(' OR ') + ')');
    params.push(...instParams);
  }
  if (seg.event_id) {
    if (!hasEv) throw new HttpError(409, 'A segmentação por evento exige o módulo de Eventos.');
    const evSt = seg.event_reg_status || 'registered';
    if (evSt === 'checked_in') {
      where.push("EXISTS (SELECT 1 FROM event_registrations er WHERE er.student_id = s.id AND er.event_id = ? AND er.status = 'registered' AND er.checked_in = 1)");
      params.push(seg.event_id);
    } else {
      where.push('EXISTS (SELECT 1 FROM event_registrations er WHERE er.student_id = s.id AND er.event_id = ? AND er.status = ?)');
      params.push(seg.event_id, evSt);
    }
  }
  if (seg.financial_overdue) {
    where.push("EXISTS (SELECT 1 FROM fin_charges fc WHERE fc.student_id = s.id AND fc.cancelled_at IS NULL AND fc.due_date < ? AND fc.paid_cents < (fc.amount_cents - fc.discount_cents + fc.surcharge_cents))");
    params.push(today);
  }

  const sqlWhere = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const matchedStudents = await all(db, `SELECT s.id, s.name, s.email, s.phone, s.status
    FROM students s ${sqlWhere} ORDER BY s.name COLLATE NOCASE LIMIT 1000`, ...params);
  if (!matchedStudents.length) return [];

  const sidsJson = JSON.stringify(matchedStudents.map(s => s.id));
  const links = await all(db, `SELECT l.student_id, l.relation, a.id account_id, a.name account_name, a.email account_email
    FROM portal_links l JOIN portal_accounts a ON a.id = l.account_id
    WHERE l.revoked_at IS NULL AND a.active = 1 AND l.student_id IN (SELECT value FROM json_each(?))
    ORDER BY l.created_at ASC`, sidsJson);

  const selfByStu = new Map(), guardiansByStu = new Map();
  for (const l of links) {
    if (l.relation === 'self') selfByStu.set(l.student_id, l);
    else {
      if (!guardiansByStu.has(l.student_id)) guardiansByStu.set(l.student_id, []);
      guardiansByStu.get(l.student_id).push(l);
    }
  }

  const out = [];
  const seenTargets = new Set();
  for (const s of matchedStudents) {
    const selfAcc = selfByStu.get(s.id) || null;
    const guards = guardiansByStu.get(s.id) || [];
    if (audienceType === 'students' || audienceType === 'students_and_guardians') {
      const tk = `stu:${s.id}`;
      if (!seenTargets.has(tk)) {
        seenTargets.add(tk);
        out.push({
          target_key: tk,
          recipient_kind: 'student',
          student_id: s.id,
          portal_account_id: selfAcc ? selfAcc.account_id : null,
          staff_id: null,
          display_name: s.name,
          student_name: s.name,
          email: s.email || (selfAcc ? selfAcc.account_email : null) || null,
          phone_digits: commNormalizePhone(s.phone),
          has_portal: !!(selfAcc || guards.length),
          vars: { aluno: s.name, destinatario: s.name }
        });
      }
    }
    if (audienceType === 'guardians' || audienceType === 'students_and_guardians') {
      for (const g of guards) {
        const tk = `guard:${g.account_id}:${s.id}`;
        // Uma entrega por (responsável, filho): o target_key já carrega o aluno, e o texto usa o nome do filho. Deduplicar por conta
        // descartava o 2º filho (ex.: o alerta de mensalidade vencida dele nunca saía).
        if (seenTargets.has(tk)) continue;
        seenTargets.add(tk);
        out.push({
          target_key: tk,
          recipient_kind: 'guardian',
          student_id: s.id,
          portal_account_id: g.account_id,
          staff_id: null,
          display_name: `${g.account_name} (resp. ${s.name})`,
          student_name: s.name,
          email: g.account_email || null,
          phone_digits: commNormalizePhone(s.phone),
          has_portal: true,
          vars: { aluno: s.name, responsavel: g.account_name, destinatario: g.account_name }
        });
      }
    }
  }
  return out;
}

function commSummarizeFamilies(recipients) {
  const byGuard = new Map();
  let guardianDeliveries = 0;
  for (const r of recipients) {
    if (r.recipient_kind !== 'guardian' || !r.portal_account_id) continue;
    guardianDeliveries++;
    let g = byGuard.get(r.portal_account_id);
    if (!g) {
      g = { account_id: r.portal_account_id, name: r.vars?.responsavel || r.display_name, children: [] };
      byGuard.set(r.portal_account_id, g);
    }
    if (r.student_name && !g.children.includes(r.student_name)) g.children.push(r.student_name);
  }
  const multi = [...byGuard.values()].filter(g => g.children.length > 1);
  return {
    guardian_deliveries: guardianDeliveries,
    unique_guardians: byGuard.size,
    multi_child_count: multi.length,
    multi_child_guardians: multi.slice(0, 10)
  };
}

function commApplyFamilyPolicy(recipients, { isAutomation = false, title = '', body = '' } = {}) {
  const perChild = isAutomation || /\{aluno\}/i.test(String(title || '')) || /\{aluno\}/i.test(String(body || ''));
  if (perChild) return recipients;
  // Aviso geral sem {aluno}: deduplica responsável com 2+ filhos no mesmo lote (1 envio consolidado identificando todos os filhos).
  // Quando o lote alcança apenas 1 filho do responsável, mantém student_id vinculado (revogação bloqueia imediatamente).
  // O consolidado guarda as entregas por filho em family_children: o canal interno usa ELAS (o Portal agrupa as entregas iguais em
  // um item com o selo de cada filho, a leitura confirma o grupo e revogar um vínculo tira só a entrega daquele filho); os canais
  // externos (e-mail, WhatsApp) usam o consolidado, 1 envio por responsável.
  const guardGroups = new Map();
  for (const r of recipients) {
    if (r.recipient_kind === 'guardian' && r.portal_account_id) {
      if (!guardGroups.has(r.portal_account_id)) guardGroups.set(r.portal_account_id, []);
      guardGroups.get(r.portal_account_id).push(r);
    }
  }
  const emittedGuard = new Set();
  const out = [];
  for (const r of recipients) {
    if (r.recipient_kind !== 'guardian' || !r.portal_account_id) {
      out.push(r);
      continue;
    }
    const grp = guardGroups.get(r.portal_account_id) || [r];
    if (grp.length === 1) {
      out.push(r);
      continue;
    }
    if (emittedGuard.has(r.portal_account_id)) continue;
    emittedGuard.add(r.portal_account_id);
    const childNames = [...new Set(grp.map(x => x.student_name).filter(Boolean))];
    const gName = r.vars?.responsavel || r.display_name;
    out.push({
      ...r,
      target_key: `guard:${r.portal_account_id}`,
      student_id: null,
      display_name: `${gName} (resp. ${childNames.join(', ')})`,
      student_name: childNames.join(', '),
      vars: { ...r.vars, aluno: childNames.join(', '), responsavel: gName, destinatario: gName },
      family_children: grp
    });
  }
  return out;
}

async function commSegmentPreview(db, env, b) {
  const audience_type = oneOf(b.audience_type, COMM_AUDIENCES, 'Público', 'students');
  const channels = commParseChannels(b.channels, ['internal']);
  const seg = commSanitizeSegment(b.segment);
  const [rawRecipients, provMap, finAvail] = await Promise.all([
    commResolveRecipients(db, audience_type, seg),
    commGetProvidersMap(db, env),
    hasFinanceiro(db)
  ]);
  const familySummary = commSummarizeFamilies(rawRecipients);
  const hasTemplateInfo = typeof b.title === 'string' || typeof b.body === 'string';
  const recipients = hasTemplateInfo
    ? commApplyFamilyPolicy(rawRecipients, { isAutomation: false, title: b.title || '', body: b.body || '' })
    : rawRecipients;
  const reach = {
    total: recipients.length,
    internal: recipients.filter(r => r.recipient_kind === 'staff' || r.has_portal || r.student_id).length,
    portal_active: recipients.filter(r => r.has_portal).length,
    email: recipients.filter(r => !!r.email).length,
    whatsapp: recipients.filter(r => !!r.phone_digits).length
  };
  const channelWarnings = [];
  for (const ch of channels) {
    if (ch === 'internal') continue;
    const p = provMap.get(ch);
    if (!p || !p.ready) {
      channelWarnings.push({
        channel: ch,
        code: 'provider_not_ready',
        message: ch === 'email'
          ? 'Canal externo não configurado (E-mail) — operando em modo interno/manual. Envios externos ficarão bloqueados (nunca simulados).'
          : 'Canal externo não configurado (WhatsApp) — operando em modo interno/manual. Envios externos ficarão bloqueados (nunca simulados).'
      });
    }
  }
  return {
    audience_type,
    channels,
    financial_available: finAvail,
    requires_mass_confirm: recipients.length > COMM_MASS_CONFIRM_THRESHOLD,
    reach,
    family_summary: familySummary,
    channel_warnings: channelWarnings,
    sample: recipients.slice(0, 15).map(r => ({
      recipient_kind: r.recipient_kind,
      display_name: r.display_name,
      student_name: r.student_name || null,
      has_portal: r.has_portal,
      has_email: !!r.email,
      has_whatsapp: !!r.phone_digits
    }))
  };
}

// Executa efetivamente as entregas pendentes/criadas de uma campanha, registrando CRM quando aplicável e contadores reais.
async function commExecuteCampaignDeliveries(db, env, camp, recipients, actorId = null, dedupePrefix = null) {
  const [settings, provMap] = await Promise.all([getSettings(db), commGetProvidersMap(db, env)]);
  const academyName = settings.academy_name || 'Academia';
  const channels = JSON.parse(camp.channels || '["internal"]');
  const nowIso = new Date().toISOString();
  const effectiveRecipients = commApplyFamilyPolicy(recipients, {
    isAutomation: !!camp.automation_id,
    title: camp.title,
    body: camp.body
  });

  let sentCount = 0, failedCount = 0, blockedCount = 0, skippedDedupe = 0;
  const stmts = [];
  const crmLoggedStudents = new Set();

  for (const consolidated of effectiveRecipients) {
    for (const ch of channels) {
    // canal interno de responsável consolidado: uma entrega por filho (ver commApplyFamilyPolicy)
    for (const r of ch === 'internal' && consolidated.family_children ? consolidated.family_children : [consolidated]) {
      const titleRendered = commRenderTemplate(camp.title, { ...r.vars, academia: academyName }).slice(0, 140);
      const bodyRendered = commRenderTemplate(camp.body, { ...r.vars, academia: academyName }).slice(0, 4000);
      const prov = provMap.get(ch);
      const dedupeKey = dedupePrefix
        ? `${dedupePrefix}:${ch}:${r.target_key}`
        : `camp:${camp.id}:${ch}:${r.target_key}`;
      const existing = await first(db, 'SELECT id, status FROM comm_deliveries WHERE dedupe_key = ?', dedupeKey);
      if (existing) { skippedDedupe++; continue; }

      const delivId = uuid();
      const destination = ch === 'email' ? r.email : ch === 'whatsapp' ? r.phone_digits : null;
      let status = 'queued', attempts = 1, providerRef = null, errorCode = null, errorDetail = null, sentAt = null;
      const provName = ch === 'internal' ? 'tatame' : (prov ? prov.provider : 'none');

      if (ch === 'internal') {
        status = 'sent';
        sentAt = nowIso;
        sentCount++;
      } else {
        const extRes = await commDispatchExternal(env, prov, {
          id: delivId,
          channel: ch,
          destination,
          rendered_title: titleRendered,
          rendered_body: bodyRendered
        });
        status = extRes.status;
        providerRef = extRes.provider_ref;
        errorCode = extRes.error_code;
        errorDetail = extRes.error_detail;
        if (status === 'sent') { sentAt = nowIso; sentCount++; }
        else if (status === 'blocked_unconfigured' || status === 'skipped_no_contact') { blockedCount++; failedCount++; }
        else { failedCount++; }
      }

      let crmIntId = null;
      if (status === 'sent' && camp.log_crm === 1 && r.student_id && !crmLoggedStudents.has(`${r.student_id}:${ch}`)) {
        crmLoggedStudents.add(`${r.student_id}:${ch}`);
        crmIntId = uuid();
        const crmKind = ch === 'whatsapp' ? 'whatsapp' : ch === 'email' ? 'email' : 'nota';
        const crmBody = `[Comunicado · ${camp.category}] ${titleRendered}\n${bodyRendered}`.slice(0, 1900);
        stmts.push(
          db.prepare(`INSERT INTO crm_interactions (id, student_id, kind, body, occurred_at, staff_id) VALUES (?, ?, ?, ?, ?, ?)`)
            .bind(crmIntId, r.student_id, crmKind, crmBody, nowIso, actorId)
        );
      }

      stmts.push(
        db.prepare(`INSERT OR IGNORE INTO comm_deliveries
          (id, campaign_id, recipient_kind, student_id, portal_account_id, staff_id, channel, provider, destination, rendered_title, rendered_body, status, attempts, provider_ref, error_code, error_detail, dedupe_key, crm_interaction_id, last_attempt_at, sent_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .bind(delivId, camp.id, r.recipient_kind, r.student_id, r.portal_account_id, r.staff_id, ch, provName, destination, titleRendered, bodyRendered, status, attempts, providerRef, errorCode, errorDetail, dedupeKey, crmIntId, nowIso, sentAt, nowIso)
      );
    }
    }
  }

  // Executa em blocos seguros para o D1 (máx. 60 statements por batch)
  for (let i = 0; i < stmts.length; i += 60) {
    await db.batch(stmts.slice(i, i + 60));
  }

  const agg = await first(db, `SELECT count(*) total,
      coalesce(sum(CASE WHEN status IN ('sent', 'delivered', 'read') THEN 1 ELSE 0 END), 0) sent,
      coalesce(sum(CASE WHEN status IN ('failed', 'blocked_unconfigured', 'skipped_no_contact') THEN 1 ELSE 0 END), 0) failed,
      coalesce(sum(CASE WHEN read_at IS NOT NULL THEN 1 ELSE 0 END), 0) read_n
    FROM comm_deliveries WHERE campaign_id = ?`, camp.id);

  const finalStatus = agg.total === 0 ? 'completed'
    : agg.sent > 0 && agg.failed > 0 ? 'partial'
    : agg.sent > 0 ? 'completed'
    : 'failed';

  await db.batch([
    db.prepare(`UPDATE comm_campaigns SET status = ?, total_recipients = ?, sent_count = ?, failed_count = ?, read_count = ?, executed_at = ?, updated_at = ? WHERE id = ?`)
      .bind(finalStatus, effectiveRecipients.length, agg.sent, agg.failed, agg.read_n, nowIso, nowIso, camp.id),
    audit(db, 'comm_campaign_dispatched', { actor: actorId, detail: { campanha: camp.id, enviados: agg.sent, falhas: agg.failed, bloqueados: blockedCount } })
  ]);

  return { status: finalStatus, sent_count: agg.sent, failed_count: agg.failed, blocked_count: blockedCount, skipped_dedupe: skippedDedupe };
}

async function commCreateCampaign(db, env, me, b) {
  const request_id = b.request_id !== undefined && b.request_id !== null && b.request_id !== ''
    ? str(b.request_id, { min: 8, max: 80, field: 'request_id' })
    : null;
  if (request_id) {
    const prev = await first(db, 'SELECT id FROM comm_campaigns WHERE request_id = ?', request_id);
    if (prev) return { ...(await commCampaignDetailView(db, prev.id, me)), idempotent: true };
  }

  const title = str(b.title, { min: 2, max: 120, field: 'Assunto / título', required: true });
  const msgBody = str(b.body, { min: 2, max: 4000, field: 'Mensagem', required: true });
  const category = oneOf(b.category, COMM_CATEGORIES, 'Categoria', 'aviso');
  const audience_type = oneOf(b.audience_type, COMM_AUDIENCES, 'Público', 'students');
  const channels = commParseChannels(b.channels, ['internal']);
  const seg = commSanitizeSegment(b.segment);
  const log_crm = flag(b.log_crm, 'Registrar no CRM', 1);
  const sched = commParseScheduledLocal(b.scheduled_for);

  const recipients = await commResolveRecipients(db, audience_type, seg);
  if (!recipients.length) bad('Nenhum destinatário encontrado para a segmentação escolhida.');
  if (recipients.length > COMM_RECIPIENTS_MAX) {
    bad(`A segmentação retornou ${recipients.length} destinatários (limite de segurança por envio: ${COMM_RECIPIENTS_MAX}). Refine os filtros.`);
  }
  if (recipients.length > COMM_MASS_CONFIRM_THRESHOLD && flag(b.confirm_mass, 'Confirmação de envio em lote', 0) !== 1) {
    return json({
      error: `Este envio alcançará ${recipients.length} destinatários. Confirme a prévia antes de disparar.`,
      code: 'mass_confirm_required',
      recipient_count: recipients.length
    }, 409);
  }

  const hasFilters = Object.keys(seg).some(k => k !== 'student_status' || seg[k] !== 'ativo');
  const kind = sched ? 'agendado' : audience_type === 'individual' ? 'individual' : hasFilters ? 'segmentado' : 'geral';
  const cid = uuid();
  const nowIso = new Date().toISOString();
  const initialStatus = sched ? 'scheduled' : 'processing';

  try {
    await db.batch([
      db.prepare(`INSERT INTO comm_campaigns
        (id, kind, category, title, body, channels, audience_type, segment_json, status, scheduled_for, scheduled_local, request_id, total_recipients, log_crm, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(cid, kind, category, title, msgBody, JSON.stringify(channels), audience_type, JSON.stringify(seg), initialStatus, sched ? sched.utc : null, sched ? sched.local : null, request_id, recipients.length, log_crm, me.id, nowIso, nowIso),
      audit(db, 'comm_campaign_created', { actor: me.id, detail: { campanha: cid, tipo: kind, categoria: category, publico: audience_type, canais: channels, agendada: !!sched, destinatarios: recipients.length } })
    ]);
  } catch (e) {
    if (request_id && /UNIQUE/i.test(String(e && e.message))) {
      const prev = await first(db, 'SELECT id FROM comm_campaigns WHERE request_id = ?', request_id);
      if (prev) return { ...(await commCampaignDetailView(db, prev.id, me)), idempotent: true };
    }
    throw e;
  }

  if (!sched) {
    await commExecuteCampaignDeliveries(db, env, {
      id: cid, category, title, body: msgBody, channels: JSON.stringify(channels), log_crm
    }, recipients, me.id);
  }

  return commCampaignDetailView(db, cid, me);
}

// Processa comunicados agendados cujo horário já chegou (atômico contra dupla execução concorrente).
async function commProcessDueCampaigns(db, env, actorId = null) {
  const nowIso = new Date().toISOString();
  const due = await all(db, `SELECT * FROM comm_campaigns WHERE status = 'scheduled' AND scheduled_for <= ? ORDER BY scheduled_for ASC LIMIT 10`, nowIso);
  let processed = 0, sentTotal = 0, failedTotal = 0;
  for (const camp of due) {
    const claim = await run(db, `UPDATE comm_campaigns SET status = 'processing', updated_at = ? WHERE id = ? AND status = 'scheduled'`, nowIso, camp.id);
    if (claim.meta?.changes !== 1) continue;
    processed++;
    const seg = JSON.parse(camp.segment_json || '{}');
    let recipients = [];
    try {
      recipients = await commResolveRecipients(db, camp.audience_type, seg);
    } catch {
      recipients = [];
    }
    const execRes = await commExecuteCampaignDeliveries(db, env, camp, recipients, camp.created_by || actorId);
    sentTotal += execRes.sent_count;
    failedTotal += execRes.failed_count;
    const runId = uuid();
    await db.batch([
      db.prepare(`INSERT INTO comm_automation_runs (id, automation_id, campaign_id, trigger_type, mode, status, matched_count, dispatched_count, skipped_dedupe_count, failed_count, triggered_by)
        VALUES (?, NULL, ?, 'agendamento', 'scheduled', ?, ?, ?, ?, ?, ?)`)
        .bind(runId, camp.id, execRes.failed_count > 0 && execRes.sent_count === 0 ? 'failed' : execRes.failed_count > 0 ? 'partial' : 'ok', recipients.length, execRes.sent_count, execRes.skipped_dedupe, execRes.failed_count, actorId),
      audit(db, 'comm_automation_ran', { actor: actorId, detail: { execucao: runId, gatilho: 'agendamento', enviados: execRes.sent_count, ignorados: execRes.skipped_dedupe, falhas: execRes.failed_count } })
    ]);
  }
  return { processed, sent: sentTotal, failed: failedTotal };
}

async function commRetryDelivery(db, env, me, delivId) {
  const d = await first(db, `SELECT d.*, c.category, c.log_crm FROM comm_deliveries d JOIN comm_campaigns c ON c.id = d.campaign_id WHERE d.id = ?`, delivId);
  if (!d) throw new HttpError(404, 'Registro de envio não encontrado.');
  if (d.channel === 'internal') throw new HttpError(409, 'Notificações internas não precisam de reenvio externo.');
  if (['sent', 'delivered', 'read'].includes(d.status)) throw new HttpError(409, 'Esta mensagem já foi confirmada pelo provedor.');
  if (d.attempts >= COMM_RETRY_MAX) throw new HttpError(409, `Limite de ${COMM_RETRY_MAX} tentativas atingido para este destinatário.`);

  // Atualiza contato do destinatário caso tenha sido cadastrado depois da falha
  let dest = d.destination;
  if (!dest && d.student_id) {
    const stu = await first(db, 'SELECT email, phone FROM students WHERE id = ?', d.student_id);
    if (stu) dest = d.channel === 'email' ? (stu.email || null) : commNormalizePhone(stu.phone);
  }
  const provMap = await commGetProvidersMap(db, env);
  const prov = provMap.get(d.channel);
  const extRes = await commDispatchExternal(env, prov, { ...d, destination: dest });
  const nowIso = new Date().toISOString();
  const isSent = extRes.status === 'sent';
  const stmts = [
    db.prepare(`UPDATE comm_deliveries SET provider = ?, destination = ?, status = ?, attempts = attempts + 1, provider_ref = ?, error_code = ?, error_detail = ?, last_attempt_at = ?, sent_at = CASE WHEN ? = 1 THEN ? ELSE sent_at END WHERE id = ?`)
      .bind(prov ? prov.provider : 'none', dest, extRes.status, extRes.provider_ref, extRes.error_code, extRes.error_detail, nowIso, isSent ? 1 : 0, nowIso, d.id),
    audit(db, 'comm_delivery_retried', { actor: me.id, detail: { entrega: d.id, canal: d.channel, enviado: isSent } })
  ];
  await db.batch(stmts);

  const agg = await first(db, `SELECT count(*) total,
      coalesce(sum(CASE WHEN status IN ('sent', 'delivered', 'read') THEN 1 ELSE 0 END), 0) sent,
      coalesce(sum(CASE WHEN status IN ('failed', 'blocked_unconfigured', 'skipped_no_contact') THEN 1 ELSE 0 END), 0) failed
    FROM comm_deliveries WHERE campaign_id = ?`, d.campaign_id);
  const campStatus = agg.sent > 0 && agg.failed > 0 ? 'partial' : agg.sent > 0 ? 'completed' : 'failed';
  await run(db, 'UPDATE comm_campaigns SET status = ?, sent_count = ?, failed_count = ?, updated_at = ? WHERE id = ?', campStatus, agg.sent, agg.failed, nowIso, d.campaign_id);

  return commCampaignDetailView(db, d.campaign_id, me);
}

// ---------- Automações configuráveis e idempotentes ----------
async function commAutomationsView(db, env) {
  const [rules, runs, finAvail] = await Promise.all([
    all(db, 'SELECT a.*, s.name updated_by_name FROM comm_automations a LEFT JOIN staff s ON s.id = a.updated_by ORDER BY a.id ASC'),
    all(db, `SELECT r.*, a.name automation_name, s.name triggered_by_name
      FROM comm_automation_runs r LEFT JOIN comm_automations a ON a.id = r.automation_id LEFT JOIN staff s ON s.id = r.triggered_by
      ORDER BY r.ran_at DESC LIMIT 40`),
    hasFinanceiro(db)
  ]);
  return {
    financial_available: finAvail,
    automations: rules.map(r => ({
      id: r.id,
      trigger_type: r.trigger_type,
      name: r.name,
      enabled: r.enabled === 1,
      channels: JSON.parse(r.channels || '["internal"]'),
      audience_type: r.audience_type,
      threshold_days: r.threshold_days,
      threshold_count: r.threshold_count,
      cooldown_days: r.cooldown_days,
      daily_limit: r.daily_limit,
      log_crm: r.log_crm === 1,
      create_crm_task: r.create_crm_task === 1,
      template_title: r.template_title,
      template_body: r.template_body,
      last_run_at: r.last_run_at,
      updated_at: r.updated_at,
      updated_by_name: r.updated_by_name || null,
      available: r.trigger_type !== 'mensalidade_vencida' || finAvail
    })),
    runs: runs.map(r => ({
      id: r.id,
      automation_id: r.automation_id,
      campaign_id: r.campaign_id,
      trigger_type: r.trigger_type,
      automation_name: r.automation_name || (r.trigger_type === 'agendamento' ? 'Comunicado programado' : r.trigger_type),
      mode: r.mode,
      status: r.status,
      matched_count: r.matched_count,
      dispatched_count: r.dispatched_count,
      skipped_dedupe_count: r.skipped_dedupe_count,
      failed_count: r.failed_count,
      note: r.note,
      triggered_by_name: r.triggered_by_name || null,
      ran_at: r.ran_at
    }))
  };
}

async function commUpdateAutomation(db, me, id, b) {
  const ex = await first(db, 'SELECT * FROM comm_automations WHERE id = ?', id);
  if (!ex) throw new HttpError(404, 'Regra de automação não encontrada.');
  const has = k => Object.prototype.hasOwnProperty.call(b, k);
  const enabled = has('enabled') ? flag(b.enabled, 'Ativa', ex.enabled) : ex.enabled;
  const channels = has('channels') ? commParseChannels(b.channels) : JSON.parse(ex.channels || '["internal"]');
  const audience_type = has('audience_type') ? oneOf(b.audience_type, ['students', 'guardians', 'students_and_guardians'], 'Público da regra', ex.audience_type) : ex.audience_type;
  const threshold_days = has('threshold_days') ? (b.threshold_days === null || b.threshold_days === '' ? null : int(b.threshold_days, 1, 365, 'Dias de referência', true)) : ex.threshold_days;
  const threshold_count = has('threshold_count') ? (b.threshold_count === null || b.threshold_count === '' ? null : int(b.threshold_count, 1, 60, 'Quantidade de faltas', true)) : ex.threshold_count;
  const cooldown_days = has('cooldown_days') ? int(b.cooldown_days, 0, 365, 'Intervalo mínimo (dias)', true) : ex.cooldown_days;
  const daily_limit = has('daily_limit') ? int(b.daily_limit, 1, 500, 'Limite por execução', true) : ex.daily_limit;
  const log_crm = has('log_crm') ? flag(b.log_crm, 'Registrar no CRM', ex.log_crm) : ex.log_crm;
  const create_crm_task = has('create_crm_task') ? flag(b.create_crm_task, 'Criar tarefa de acompanhamento', ex.create_crm_task) : ex.create_crm_task;
  const template_title = has('template_title') ? str(b.template_title, { min: 2, max: 120, field: 'Título da mensagem', required: true }) : ex.template_title;
  const template_body = has('template_body') ? str(b.template_body, { min: 2, max: 2000, field: 'Texto da mensagem', required: true }) : ex.template_body;

  const nextObj = {
    enabled, channels: JSON.stringify(channels), audience_type, threshold_days, threshold_count,
    cooldown_days, daily_limit, log_crm, create_crm_task, template_title, template_body
  };
  const campos = COMM_AUTO_FIELDS.filter(k => {
    const curVal = k === 'channels' ? ex.channels : ex[k];
    const nxtVal = nextObj[k];
    return (curVal ?? null) !== (nxtVal ?? null);
  });
  const nowIso = new Date().toISOString();
  await db.batch([
    db.prepare(`UPDATE comm_automations SET enabled=?, channels=?, audience_type=?, threshold_days=?, threshold_count=?, cooldown_days=?, daily_limit=?, log_crm=?, create_crm_task=?, template_title=?, template_body=?, updated_by=?, updated_at=? WHERE id=?`)
      .bind(enabled, nextObj.channels, audience_type, threshold_days, threshold_count, cooldown_days, daily_limit, log_crm, create_crm_task, template_title, template_body, me.id, nowIso, id),
    ...(campos.length ? [audit(db, 'comm_automation_updated', { actor: me.id, detail: { regra: id, gatilho: ex.trigger_type, campos } })] : [])
  ]);
  return commAutomationsView(db, null);
}

// Avalia os candidatos reais para uma regra automática específica, respeitando cooldown e chaves determinísticas.
async function commEvaluateAutomationCandidates(db, rule, extraCtx = {}) {
  const today = todayStr();
  const [finAvail, hasEnr, hasEv] = await Promise.all([hasFinanceiro(db), hasEnrollments(db), hasEvents(db)]);
  const trigger = rule.trigger_type;

  if (trigger === 'mensalidade_vencida' && !finAvail) {
    return { skippedReason: 'Módulo Financeiro ainda não integrado neste banco.', matches: [] };
  }
  if ((trigger === 'proxima_aula' || trigger === 'faltas_consecutivas' || trigger === 'mudanca_horario') && !hasEnr) {
    return { skippedReason: 'Módulo de Turmas e Matrículas não disponível.', matches: [] };
  }
  if (trigger === 'evento_lembrete' && !hasEv) {
    return { skippedReason: 'Módulo de Eventos não disponível.', matches: [] };
  }

  const matches = []; // { student_id, dedupe_token, vars }

  if (trigger === 'proxima_aula') {
    const ahead = rule.threshold_days || 1;
    const targetDates = [];
    for (let d = 0; d <= ahead; d++) targetDates.push(addDays(today, d));
    const A = await agenda(db, today, addDays(today, ahead));
    const openSlots = A.items.filter(it => it.status !== 'cancelled' && it.class_id && targetDates.includes(it.date));
    if (openSlots.length) {
      const classIds = [...new Set(openSlots.map(s => s.class_id))];
      const enrs = await all(db, `SELECT e.class_id, e.student_id, c.name class_name
        FROM class_enrollments e JOIN classes c ON c.id = e.class_id JOIN students s ON s.id = e.student_id
        WHERE e.status = 'enrolled' AND s.status = 'ativo' AND e.class_id IN (SELECT value FROM json_each(?))`, JSON.stringify(classIds));
      for (const slot of openSlots) {
        const dp = slot.date.split('-').reverse().join('/');
        for (const e of enrs.filter(x => x.class_id === slot.class_id)) {
          matches.push({
            student_id: e.student_id,
            dedupe_token: `proxima_aula:${slot.class_id}:${slot.date}`,
            vars: { turma: e.class_name, horario: `${slot.start_time}–${slot.end_time}`, data: dp }
          });
        }
      }
    }
  } else if (trigger === 'faltas_consecutivas') {
    const minAbs = rule.threshold_count || 3;
    const classes = await all(db, 'SELECT id, name, start_time, end_time FROM classes WHERE active = 1');
    for (const cls of classes) {
      const recentLessons = await all(db, `SELECT l.id, l.date FROM lessons l
        WHERE l.class_id = ? AND l.date <= ? AND (l.roll_called = 1 OR EXISTS (SELECT 1 FROM attendance a WHERE a.lesson_id = l.id))
        ORDER BY l.date DESC, l.start_time DESC LIMIT ?`, cls.id, today, minAbs);
      if (recentLessons.length < minAbs) continue;
      const lessonIds = recentLessons.map(l => l.id);
      const oldestDate = recentLessons[recentLessons.length - 1].date;
      const latestLessonId = recentLessons[0].id;
      const absentees = await all(db, `SELECT e.student_id FROM class_enrollments e JOIN students s ON s.id = e.student_id
        WHERE e.class_id = ? AND e.status = 'enrolled' AND s.status = 'ativo' AND s.start_date <= ?
          AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.student_id = e.student_id AND a.lesson_id IN (SELECT value FROM json_each(?)))`,
        cls.id, oldestDate, JSON.stringify(lessonIds));
      for (const ab of absentees) {
        matches.push({
          student_id: ab.student_id,
          dedupe_token: `faltas_consecutivas:${cls.id}:${latestLessonId}`,
          vars: { turma: cls.name, horario: `${cls.start_time}–${cls.end_time}`, faltas: minAbs }
        });
      }
    }
  } else if (trigger === 'sem_frequencia') {
    const minDays = rule.threshold_days || 14;
    const cutoff = addDays(today, -minDays);
    const bucket = Math.floor(dnum(today) / Math.max(1, rule.cooldown_days || 14));
    const rows = await all(db, `SELECT s.id student_id, s.start_date,
        (SELECT max(l.date) FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = s.id) last_att
      FROM students s WHERE s.status = 'ativo'`);
    for (const r of rows) {
      const refDate = r.last_att || r.start_date;
      if (refDate && refDate <= cutoff) {
        const diff = daysBetween(refDate, today);
        matches.push({
          student_id: r.student_id,
          dedupe_token: `sem_frequencia:${r.student_id}:b${bucket}`,
          vars: { dias: diff }
        });
      }
    }
  } else if (trigger === 'evento_lembrete') {
    const ahead = rule.threshold_days || 5;
    const evs = await all(db, `SELECT id, name, event_date, start_time FROM events WHERE status = 'published' AND event_date BETWEEN ? AND ?`, today, addDays(today, ahead));
    for (const ev of evs) {
      const regs = await all(db, `SELECT r.student_id FROM event_registrations r JOIN students s ON s.id = r.student_id
        WHERE r.event_id = ? AND r.status = 'registered' AND s.status = 'ativo'`, ev.id);
      const dp = ev.event_date.split('-').reverse().join('/');
      for (const reg of regs) {
        matches.push({
          student_id: reg.student_id,
          dedupe_token: `evento_lembrete:${ev.id}:${ev.event_date}`,
          vars: { evento: ev.name, data: dp, horario: ev.start_time }
        });
      }
    }
  } else if (trigger === 'mudanca_horario') {
    if (extraCtx.classId && extraCtx.newClass) {
      const cls = extraCtx.newClass;
      const enrs = await all(db, `SELECT e.student_id FROM class_enrollments e JOIN students s ON s.id = e.student_id
        WHERE e.class_id = ? AND e.status IN ('enrolled', 'waitlist') AND s.status = 'ativo'`, extraCtx.classId);
      const horario = `${COMM_WD_NAMES[cls.weekday]} · ${cls.start_time}–${cls.end_time}`;
      for (const e of enrs) {
        matches.push({
          student_id: e.student_id,
          dedupe_token: `mudanca_horario:${extraCtx.classId}:${cls.weekday}-${cls.start_time}-${cls.end_time}`,
          vars: { turma: cls.name, horario }
        });
      }
    }
  } else if (trigger === 'mensalidade_vencida') {
    const minDays = rule.threshold_days || 3;
    const cutoff = addDays(today, -minDays);
    const bucket = Math.floor(dnum(today) / Math.max(1, rule.cooldown_days || 7));
    const overdue = await all(db, `SELECT fc.id charge_id, fc.student_id, fc.due_date
      FROM fin_charges fc JOIN students s ON s.id = fc.student_id
      WHERE s.status IN ('ativo', 'trancado') AND fc.cancelled_at IS NULL AND fc.due_date <= ?
        AND fc.paid_cents < (fc.amount_cents - fc.discount_cents + fc.surcharge_cents)
      ORDER BY fc.due_date ASC`, cutoff);
    const seenStu = new Set();
    for (const c of overdue) {
      if (seenStu.has(c.student_id)) continue;
      seenStu.add(c.student_id);
      matches.push({
        student_id: c.student_id,
        dedupe_token: `mensalidade_vencida:${c.charge_id}:b${bucket}`,
        vars: { dias: daysBetween(c.due_date, today), data: c.due_date.split('-').reverse().join('/') }
      });
    }
  } else if (trigger === 'boas_vindas') {
    const windowDays = rule.threshold_days || 7;
    const since = addDays(today, -windowDays);
    const stuRows = extraCtx.studentId
      ? await all(db, "SELECT id, start_date FROM students WHERE id = ? AND status = 'ativo'", extraCtx.studentId)
      : await all(db, "SELECT id, start_date FROM students WHERE status = 'ativo' AND start_date >= ?", since);
    for (const s of stuRows) {
      matches.push({
        student_id: s.id,
        dedupe_token: `boas_vindas:${s.id}`,
        vars: { data: s.start_date.split('-').reverse().join('/') }
      });
    }
  } else if (trigger === 'aniversario') {
    const mmdd = today.slice(5, 10);
    const year = Number(today.slice(0, 4));
    const isLeap = (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
    const bdays = await all(db, `SELECT id, birth_date FROM students WHERE status = 'ativo' AND birth_date IS NOT NULL
      AND (substr(birth_date, 6, 5) = ? ${!isLeap && mmdd === '02-28' ? "OR substr(birth_date, 6, 5) = '02-29'" : ''})`, mmdd);
    for (const s of bdays) {
      matches.push({
        student_id: s.id,
        dedupe_token: `aniversario:${year}:${s.id}`,
        vars: { data: today.split('-').reverse().join('/') }
      });
    }
  }

  return { skippedReason: null, matches: matches.slice(0, rule.daily_limit || 100) };
}

const COMM_TRIGGER_CATEGORY = {
  proxima_aula: 'aula',
  faltas_consecutivas: 'frequencia',
  sem_frequencia: 'retencao',
  evento_lembrete: 'evento',
  mudanca_horario: 'horario',
  mensalidade_vencida: 'financeiro',
  boas_vindas: 'boas_vindas',
  aniversario: 'aniversario'
};

async function commExecuteSingleRule(db, env, rule, actorId, mode = 'manual', dryRun = false, extraCtx = {}) {
  const evalRes = await commEvaluateAutomationCandidates(db, rule, extraCtx);
  const nowIso = new Date().toISOString();
  if (evalRes.skippedReason) {
    if (!dryRun) {
      const runId = uuid();
      await db.batch([
        db.prepare(`INSERT INTO comm_automation_runs (id, automation_id, trigger_type, mode, status, matched_count, dispatched_count, skipped_dedupe_count, failed_count, note, triggered_by, ran_at)
          VALUES (?, ?, ?, ?, 'skipped', 0, 0, 0, 0, ?, ?, ?)`).bind(runId, rule.id, rule.trigger_type, mode, evalRes.skippedReason, actorId, nowIso),
        audit(db, 'comm_automation_ran', { actor: actorId, detail: { execucao: runId, gatilho: rule.trigger_type, enviados: 0, ignorados: 0, falhas: 0 } })
      ]);
    }
    return { rule_id: rule.id, trigger_type: rule.trigger_type, status: 'skipped', matched: 0, sent: 0, skipped_dedupe: 0, failed: 0, note: evalRes.skippedReason };
  }

  // Filtra alunos em cooldown recente para esta mesma regra (camada adicional além da dedupe_key)
  const cooldownDays = rule.cooldown_days || 0;
  const cooldownIso = cooldownDays > 0 ? new Date(Date.now() - cooldownDays * 864e5).toISOString() : null;
  const eligibleMatches = [];
  let skippedCooldown = 0;

  for (const m of evalRes.matches) {
    if (cooldownIso) {
      const recent = await first(db, `SELECT 1 x FROM comm_deliveries d JOIN comm_campaigns c ON c.id = d.campaign_id
        WHERE c.automation_id = ? AND d.student_id = ? AND d.status IN ('sent', 'delivered', 'read') AND d.sent_at > ? LIMIT 1`,
        rule.id, m.student_id, cooldownIso);
      if (recent) { skippedCooldown++; continue; }
    }
    eligibleMatches.push(m);
  }

  if (dryRun) {
    return {
      rule_id: rule.id,
      trigger_type: rule.trigger_type,
      status: 'ok',
      matched: evalRes.matches.length,
      eligible: eligibleMatches.length,
      skipped_dedupe: skippedCooldown,
      sent: 0,
      failed: 0,
      dry_run: true
    };
  }

  if (!eligibleMatches.length) {
    const runId = uuid();
    await db.batch([
      db.prepare('UPDATE comm_automations SET last_run_at = ? WHERE id = ?').bind(nowIso, rule.id),
      db.prepare(`INSERT INTO comm_automation_runs (id, automation_id, trigger_type, mode, status, matched_count, dispatched_count, skipped_dedupe_count, failed_count, note, triggered_by, ran_at)
        VALUES (?, ?, ?, ?, 'ok', ?, 0, ?, 0, ?, ?, ?)`).bind(runId, rule.id, rule.trigger_type, mode, evalRes.matches.length, skippedCooldown, evalRes.matches.length ? 'Todos os destinatários já receberam aviso dentro da janela de proteção.' : 'Nenhum destinatário elegível no momento.', actorId, nowIso),
      audit(db, 'comm_automation_ran', { actor: actorId, detail: { execucao: runId, gatilho: rule.trigger_type, enviados: 0, ignorados: skippedCooldown, falhas: 0 } })
    ]);
    return { rule_id: rule.id, trigger_type: rule.trigger_type, status: 'ok', matched: evalRes.matches.length, sent: 0, skipped_dedupe: skippedCooldown, failed: 0 };
  }

  // Resolve destinatários (aluno e/ou responsável) preservando as variáveis específicas de cada match
  const uniqueStudentIds = [...new Set(eligibleMatches.map(m => m.student_id))];
  const baseRecipients = await commResolveRecipients(db, rule.audience_type, { student_ids: uniqueStudentIds, student_status: 'todos' });
  const expanded = [];
  for (const m of eligibleMatches) {
    for (const r of baseRecipients.filter(x => x.student_id === m.student_id)) {
      expanded.push({ ...r, dedupe_token: m.dedupe_token, vars: { ...r.vars, ...m.vars } });
    }
  }

  const cid = uuid();
  const channels = JSON.parse(rule.channels || '["internal"]');
  const category = COMM_TRIGGER_CATEGORY[rule.trigger_type] || 'geral';
  await db.batch([
    db.prepare(`INSERT INTO comm_campaigns
      (id, kind, category, title, body, channels, audience_type, segment_json, status, automation_id, total_recipients, log_crm, created_by, created_at, updated_at)
      VALUES (?, 'automacao', ?, ?, ?, ?, ?, ?, 'processing', ?, ?, ?, ?, ?, ?)`)
      .bind(cid, category, rule.template_title, rule.template_body, rule.channels, rule.audience_type, JSON.stringify({ trigger_type: rule.trigger_type }), rule.id, expanded.length, rule.log_crm, actorId, nowIso, nowIso),
    audit(db, 'comm_campaign_created', { actor: actorId, detail: { campanha: cid, tipo: 'automacao', categoria: category, publico: rule.audience_type, canais: channels, agendada: false, destinatarios: expanded.length } })
  ]);

  // Entrega cada item usando o dedupe_token determinístico da regra
  const [settings, provMap] = await Promise.all([getSettings(db), commGetProvidersMap(db, env)]);
  const academyName = settings.academy_name || 'Academia';
  let sentCount = 0, failedCount = 0, blockedCount = 0, skippedDedupe = skippedCooldown;
  const stmts = [];
  const crmLogged = new Set(), taskCreated = new Set();

  let defaultAssignee = actorId;
  if (!defaultAssignee && rule.create_crm_task === 1) {
    const adm = await first(db, "SELECT id FROM staff WHERE active = 1 ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, created_at ASC LIMIT 1");
    defaultAssignee = adm ? adm.id : null;
  }

  for (const r of expanded) {
    const titleRendered = commRenderTemplate(rule.template_title, { ...r.vars, academia: academyName }).slice(0, 140);
    const bodyRendered = commRenderTemplate(rule.template_body, { ...r.vars, academia: academyName }).slice(0, 4000);
    for (const ch of channels) {
      const dedupeKey = `auto:${r.dedupe_token}:${ch}:${r.target_key}`;
      if (await first(db, 'SELECT 1 x FROM comm_deliveries WHERE dedupe_key = ?', dedupeKey)) {
        skippedDedupe++;
        continue;
      }
      const prov = provMap.get(ch);
      const delivId = uuid();
      const destination = ch === 'email' ? r.email : ch === 'whatsapp' ? r.phone_digits : null;
      const provName = ch === 'internal' ? 'tatame' : (prov ? prov.provider : 'none');
      let status = 'queued', providerRef = null, errorCode = null, errorDetail = null, sentAt = null;

      if (ch === 'internal') {
        status = 'sent'; sentAt = nowIso; sentCount++;
      } else {
        const extRes = await commDispatchExternal(env, prov, { id: delivId, channel: ch, destination, rendered_title: titleRendered, rendered_body: bodyRendered });
        status = extRes.status; providerRef = extRes.provider_ref; errorCode = extRes.error_code; errorDetail = extRes.error_detail;
        if (status === 'sent') { sentAt = nowIso; sentCount++; }
        else { if (status === 'blocked_unconfigured' || status === 'skipped_no_contact') blockedCount++; failedCount++; }
      }

      let crmIntId = null;
      if (status === 'sent' && rule.log_crm === 1 && r.student_id && !crmLogged.has(`${r.student_id}:${ch}`)) {
        crmLogged.add(`${r.student_id}:${ch}`);
        crmIntId = uuid();
        const crmKind = ch === 'whatsapp' ? 'whatsapp' : ch === 'email' ? 'email' : 'nota';
        stmts.push(db.prepare('INSERT INTO crm_interactions (id, student_id, kind, body, occurred_at, staff_id) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(crmIntId, r.student_id, crmKind, `[Automação · ${rule.name}] ${titleRendered}\n${bodyRendered}`.slice(0, 1900), nowIso, actorId));
      }
      if (status === 'sent' && rule.create_crm_task === 1 && r.student_id && defaultAssignee && !taskCreated.has(r.student_id)) {
        taskCreated.add(r.student_id);
        const openTask = await first(db, 'SELECT 1 x FROM crm_tasks WHERE student_id = ? AND done_at IS NULL LIMIT 1', r.student_id);
        if (!openTask) {
          stmts.push(db.prepare('INSERT INTO crm_tasks (id, student_id, title, notes, due_date, assignee_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .bind(uuid(), r.student_id, `Acompanhamento: ${rule.name}`.slice(0, 120), titleRendered.slice(0, 900), todayStr(), defaultAssignee, actorId));
        }
      }

      stmts.push(db.prepare(`INSERT OR IGNORE INTO comm_deliveries
        (id, campaign_id, recipient_kind, student_id, portal_account_id, staff_id, channel, provider, destination, rendered_title, rendered_body, status, attempts, provider_ref, error_code, error_detail, dedupe_key, crm_interaction_id, last_attempt_at, sent_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(delivId, cid, r.recipient_kind, r.student_id, r.portal_account_id, r.staff_id, ch, provName, destination, titleRendered, bodyRendered, status, providerRef, errorCode, errorDetail, dedupeKey, crmIntId, nowIso, sentAt, nowIso));
    }
  }

  for (let i = 0; i < stmts.length; i += 60) await db.batch(stmts.slice(i, i + 60));

  const agg = await first(db, `SELECT count(*) total,
      coalesce(sum(CASE WHEN status IN ('sent', 'delivered', 'read') THEN 1 ELSE 0 END), 0) sent,
      coalesce(sum(CASE WHEN status IN ('failed', 'blocked_unconfigured', 'skipped_no_contact') THEN 1 ELSE 0 END), 0) failed
    FROM comm_deliveries WHERE campaign_id = ?`, cid);

  const campStatus = agg.total === 0 ? 'completed' : agg.sent > 0 && agg.failed > 0 ? 'partial' : agg.sent > 0 ? 'completed' : 'failed';
  const runStatus = agg.failed > 0 && agg.sent === 0 ? 'failed' : agg.failed > 0 ? 'partial' : 'ok';
  const runId = uuid();

  await db.batch([
    db.prepare('UPDATE comm_campaigns SET status = ?, total_recipients = ?, sent_count = ?, failed_count = ?, executed_at = ?, updated_at = ? WHERE id = ?')
      .bind(campStatus, expanded.length, agg.sent, agg.failed, nowIso, nowIso, cid),
    db.prepare('UPDATE comm_automations SET last_run_at = ? WHERE id = ?').bind(nowIso, rule.id),
    db.prepare(`INSERT INTO comm_automation_runs (id, automation_id, campaign_id, trigger_type, mode, status, matched_count, dispatched_count, skipped_dedupe_count, failed_count, triggered_by, ran_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(runId, rule.id, cid, rule.trigger_type, mode, runStatus, evalRes.matches.length, agg.sent, skippedDedupe, agg.failed, actorId, nowIso),
    audit(db, 'comm_campaign_dispatched', { actor: actorId, detail: { campanha: cid, enviados: agg.sent, falhas: agg.failed, bloqueados: blockedCount } }),
    audit(db, 'comm_automation_ran', { actor: actorId, detail: { execucao: runId, gatilho: rule.trigger_type, enviados: agg.sent, ignorados: skippedDedupe, falhas: agg.failed } })
  ]);

  return { rule_id: rule.id, campaign_id: cid, trigger_type: rule.trigger_type, status: runStatus, matched: evalRes.matches.length, sent: agg.sent, skipped_dedupe: skippedDedupe, failed: agg.failed };
}

async function commRunAutomations(db, env, actorId, b = {}) {
  const dryRun = flag(b.dry_run, 'Simulação', 0) === 1;
  const ruleId = b.automation_id ? idOf(b.automation_id, 'Regra de automação', true) : null;
  const rules = ruleId
    ? await all(db, 'SELECT * FROM comm_automations WHERE id = ?', ruleId)
    : await all(db, 'SELECT * FROM comm_automations WHERE enabled = 1 ORDER BY id ASC');
  if (ruleId && !rules.length) throw new HttpError(404, 'Regra de automação não encontrada.');
  const dueRes = dryRun ? { processed: 0, sent: 0, failed: 0 } : await commProcessDueCampaigns(db, env, actorId);
  const results = [];
  for (const r of rules) {
    results.push(await commExecuteSingleRule(db, env, r, actorId, 'manual', dryRun));
  }
  return { dry_run: dryRun, scheduled_processed: dueRes, results, ...(await commAutomationsView(db, env)) };
}

async function commTriggerWelcomeIfEnabled(db, env, actorId, studentId) {
  const rule = await first(db, "SELECT * FROM comm_automations WHERE trigger_type = 'boas_vindas' AND enabled = 1");
  if (!rule) return;
  await commExecuteSingleRule(db, env, rule, actorId, 'event_hook', false, { studentId });
}

async function commTriggerScheduleChangeIfEnabled(db, env, actorId, classId, oldCls, newCls) {
  const rule = await first(db, "SELECT * FROM comm_automations WHERE trigger_type = 'mudanca_horario' AND enabled = 1");
  if (!rule) return;
  await commExecuteSingleRule(db, env, rule, actorId, 'event_hook', false, { classId, oldClass: oldCls, newClass: newCls });
}

// ---------- Consultas da Central, Caixa de Entrada e Portal ----------
async function commOverviewView(db, env, me) {
  const today = todayStr(), since30 = addDays(today, -30);
  const [kpis, unreadStaff, scheduled, recentCampaigns, recentRuns, provView, finAvail, settings] = await Promise.all([
    first(db, `SELECT
        (SELECT count(*) FROM comm_campaigns WHERE substr(created_at, 1, 10) >= ?) campaigns_30d,
        (SELECT count(*) FROM comm_campaigns WHERE status = 'scheduled') scheduled_pending,
        (SELECT count(*) FROM comm_deliveries WHERE status IN ('sent', 'delivered', 'read') AND substr(created_at, 1, 10) >= ?) sent_30d,
        (SELECT count(*) FROM comm_deliveries WHERE read_at IS NOT NULL AND substr(created_at, 1, 10) >= ?) read_30d,
        (SELECT count(*) FROM comm_deliveries WHERE status IN ('failed', 'blocked_unconfigured', 'skipped_no_contact') AND substr(created_at, 1, 10) >= ?) failed_30d,
        (SELECT count(*) FROM comm_automations WHERE enabled = 1) active_automations`,
      since30, since30, since30, since30),
    first(db, "SELECT count(*) n FROM comm_deliveries WHERE recipient_kind = 'staff' AND staff_id = ? AND channel = 'internal' AND status IN ('sent', 'delivered') AND read_at IS NULL", me.id),
    all(db, `SELECT c.*, s.name author_name FROM comm_campaigns c LEFT JOIN staff s ON s.id = c.created_by
      WHERE c.status = 'scheduled' ORDER BY c.scheduled_for ASC LIMIT 15`),
    all(db, `SELECT c.*, s.name author_name FROM comm_campaigns c LEFT JOIN staff s ON s.id = c.created_by
      ORDER BY c.created_at DESC LIMIT 20`),
    all(db, `SELECT r.*, a.name automation_name FROM comm_automation_runs r LEFT JOIN comm_automations a ON a.id = r.automation_id
      ORDER BY r.ran_at DESC LIMIT 10`),
    commProvidersView(db, env),
    hasFinanceiro(db),
    getSettings(db)
  ]);

  // Alunos que precisam de acompanhamento de relacionamento/retenção
  const riskDays = riskDaysOf(settings.risk_days);
  const cutoff = addDays(today, -riskDays);
  const followups = await all(db, `SELECT s.id, s.name, s.belt, s.degrees, s.phone, s.email, s.start_date,
      (SELECT max(l.date) FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = s.id) last_attendance,
      (SELECT max(occurred_at) FROM crm_interactions ci WHERE ci.student_id = s.id) last_contact_at,
      (SELECT count(*) FROM crm_tasks ct WHERE ct.student_id = s.id AND ct.done_at IS NULL) open_tasks,
      (SELECT max(sent_at) FROM comm_deliveries cd WHERE cd.student_id = s.id AND cd.status IN ('sent', 'delivered', 'read')) last_message_at
    FROM students s
    WHERE s.status = 'ativo'
      AND coalesce((SELECT max(l.date) FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = s.id), s.start_date) <= ?
    ORDER BY coalesce((SELECT max(l.date) FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = s.id), s.start_date) ASC
    LIMIT 25`, cutoff);

  const [classes, eventsList] = await Promise.all([
    all(db, 'SELECT id, name, weekday, start_time, end_time, modality FROM classes WHERE active = 1 ORDER BY weekday, start_time'),
    (await hasEvents(db)) ? all(db, "SELECT id, name, event_date, status, modality FROM events WHERE status IN ('published', 'closed') ORDER BY event_date DESC LIMIT 50") : Promise.resolve([])
  ]);

  return {
    today,
    financial_available: finAvail,
    risk_days: riskDays,
    kpis: {
      campaigns_30d: kpis.campaigns_30d,
      scheduled_pending: kpis.scheduled_pending,
      sent_30d: kpis.sent_30d,
      read_30d: kpis.read_30d,
      read_rate_30d: kpis.sent_30d > 0 ? Math.round((kpis.read_30d / kpis.sent_30d) * 100) : 0,
      failed_30d: kpis.failed_30d,
      active_automations: kpis.active_automations,
      unread_inbox: unreadStaff.n
    },
    providers: provView.providers,
    scheduled: scheduled.map(c => commCampaignSummaryOut(c, me)),
    recent_campaigns: recentCampaigns.map(c => commCampaignSummaryOut(c, me)),
    recent_runs: recentRuns,
    followups: followups.map(f => ({
      ...f,
      days_without_training: daysBetween(f.last_attendance || f.start_date, today)
    })),
    filter_options: {
      classes,
      events: eventsList
    }
  };
}

function commCampaignSummaryOut(c, me) {
  const mine = c.created_by === me.id && Date.now() - Date.parse(c.created_at) < 7 * 864e5;
  return {
    id: c.id,
    kind: c.kind,
    category: c.category,
    title: c.title,
    body: c.body,
    channels: JSON.parse(c.channels || '["internal"]'),
    audience_type: c.audience_type,
    segment: JSON.parse(c.segment_json || '{}'),
    status: c.status,
    scheduled_for: c.scheduled_for,
    scheduled_local: c.scheduled_local,
    automation_id: c.automation_id,
    total_recipients: c.total_recipients,
    sent_count: c.sent_count,
    failed_count: c.failed_count,
    read_count: c.read_count,
    log_crm: c.log_crm === 1,
    author_name: c.author_name || null,
    created_at: c.created_at,
    executed_at: c.executed_at,
    cancelled_at: c.cancelled_at,
    cancel_reason: c.cancel_reason,
    can_cancel: c.status === 'scheduled' && (me.role === 'admin' || mine)
  };
}

async function commListCampaigns(db, q, me) {
  const where = [];
  const params = [];
  const status = q.get('status');
  if (status && status !== 'todos') {
    if (!['draft', 'scheduled', 'processing', 'completed', 'partial', 'failed', 'cancelled'].includes(status)) bad('Situação inválida.');
    where.push('c.status = ?'); params.push(status);
  }
  const category = q.get('category');
  if (category && category !== 'todas') {
    if (!COMM_CATEGORIES.includes(category)) bad('Categoria inválida.');
    where.push('c.category = ?'); params.push(category);
  }
  const kind = q.get('kind');
  if (kind && kind !== 'todos') {
    if (!COMM_KINDS.includes(kind)) bad('Tipo inválido.');
    where.push('c.kind = ?'); params.push(kind);
  }
  const channel = q.get('channel');
  if (channel && channel !== 'todos') {
    if (!COMM_CHANNELS.includes(channel)) bad('Canal inválido.');
    where.push('EXISTS (SELECT 1 FROM json_each(c.channels) WHERE value = ?)'); params.push(channel);
  }
  const search = (q.get('q') || '').trim();
  if (search) {
    if (search.length > 80) bad('Busca muito longa.');
    const pat = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    where.push("(c.title LIKE ? ESCAPE '\\' OR c.body LIKE ? ESCAPE '\\')");
    params.push(pat, pat);
  }
  const sqlWhere = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const rows = await all(db, `SELECT c.*, s.name author_name FROM comm_campaigns c LEFT JOIN staff s ON s.id = c.created_by
    ${sqlWhere} ORDER BY c.created_at DESC LIMIT 100`, ...params);
  return { items: rows.map(c => commCampaignSummaryOut(c, me)) };
}

async function commCampaignDetailView(db, id, me) {
  const c = await first(db, `SELECT c.*, s.name author_name FROM comm_campaigns c LEFT JOIN staff s ON s.id = c.created_by WHERE c.id = ?`, id);
  if (!c) throw new HttpError(404, 'Comunicado não encontrado.');
  const deliveries = await all(db, `SELECT d.id, d.recipient_kind, d.student_id, d.portal_account_id, d.staff_id, d.channel, d.provider,
      d.status, d.attempts, d.provider_ref, d.error_code, d.error_detail, d.last_attempt_at, d.sent_at, d.read_at, d.created_at,
      s.name student_name, pa.name portal_name, st.name staff_name
    FROM comm_deliveries d
    LEFT JOIN students s ON s.id = d.student_id
    LEFT JOIN portal_accounts pa ON pa.id = d.portal_account_id
    LEFT JOIN staff st ON st.id = d.staff_id
    WHERE d.campaign_id = ?
    ORDER BY CASE d.status WHEN 'failed' THEN 0 WHEN 'blocked_unconfigured' THEN 1 WHEN 'skipped_no_contact' THEN 2 ELSE 3 END, d.created_at DESC
    LIMIT 500`, id);
  return {
    campaign: commCampaignSummaryOut(c, me),
    deliveries: deliveries.map(d => ({
      id: d.id,
      recipient_kind: d.recipient_kind,
      recipient_name: d.recipient_kind === 'staff' ? (d.staff_name || 'Equipe')
        : d.recipient_kind === 'guardian' ? `${d.portal_name || 'Responsável'}${d.student_name ? ` (${d.student_name})` : ''}`
        : (d.student_name || d.portal_name || 'Aluno'),
      student_id: d.student_id,
      channel: d.channel,
      provider: d.provider,
      status: d.status,
      attempts: d.attempts,
      provider_ref: d.provider_ref,
      error_code: d.error_code,
      error_detail: d.error_detail,
      sent_at: d.sent_at,
      read_at: d.read_at,
      can_retry: me.role === 'admin' && d.channel !== 'internal' && ['failed', 'blocked_unconfigured', 'skipped_no_contact'].includes(d.status) && d.attempts < COMM_RETRY_MAX
    }))
  };
}

async function commStaffInboxView(db, me) {
  const rows = await all(db, `SELECT d.id, d.campaign_id, d.rendered_title title, d.rendered_body body, d.status, d.sent_at, d.read_at,
      c.category, s.name author_name
    FROM comm_deliveries d
    JOIN comm_campaigns c ON c.id = d.campaign_id
    LEFT JOIN staff s ON s.id = c.created_by
    WHERE d.recipient_kind = 'staff' AND d.staff_id = ? AND d.channel = 'internal' AND d.status IN ('sent', 'delivered', 'read')
    ORDER BY d.sent_at DESC LIMIT 100`, me.id);
  const unread = rows.filter(r => !r.read_at).length;
  return { unread, items: rows };
}

async function commMarkStaffRead(db, me, delivId) {
  const d = await first(db, `SELECT id, campaign_id, read_at FROM comm_deliveries WHERE id = ? AND recipient_kind = 'staff' AND staff_id = ? AND channel = 'internal'`, delivId, me.id);
  if (!d) throw new HttpError(404, 'Mensagem não encontrada na sua caixa de entrada.');
  if (!d.read_at) {
    const nowIso = new Date().toISOString();
    const res = await db.batch([
      db.prepare(`UPDATE comm_deliveries SET status = 'read', read_at = ? WHERE id = ? AND read_at IS NULL`).bind(nowIso, d.id),
      audit(db, 'comm_message_read', { actor: me.id, detail: { entrega: d.id, perfil: 'staff' } }, { where: 'EXISTS (SELECT 1 FROM comm_deliveries WHERE id = ? AND read_at = ?)', params: [d.id, nowIso] })
    ]);
    if (res?.[0]?.meta?.changes === 1) {
      await run(db, 'UPDATE comm_campaigns SET read_count = (SELECT count(*) FROM comm_deliveries WHERE campaign_id = ? AND read_at IS NOT NULL) WHERE id = ?', d.campaign_id, d.campaign_id);
    }
  }
  return commStaffInboxView(db, me);
}

async function commStudentHistoryView(db, studentId) {
  const rows = await all(db, `SELECT d.id, d.campaign_id, d.recipient_kind, d.channel, d.provider, d.rendered_title title, d.rendered_body body,
      d.status, d.attempts, d.error_detail, d.sent_at, d.read_at, d.created_at, c.category, c.kind, s.name author_name
    FROM comm_deliveries d
    JOIN comm_campaigns c ON c.id = d.campaign_id
    LEFT JOIN staff s ON s.id = c.created_by
    WHERE d.student_id = ?
    ORDER BY d.created_at DESC LIMIT 100`, studentId);
  return { items: rows };
}

// ---------- Caixa de mensagens internas no Portal (projeção fechada) ----------
// ---------- Termo de Responsabilidade e PAR-Q digital (migração 018) ----------
// O aceite é por aluno e fica registrado (quem aceitou, quando, versão, respostas). Aluno adulto aceita por si; para o menor, quem
// aceita é o responsável, na conta Família. Só é exigido quando o administrador liga a exigência (Ajustes); academias novas já nascem
// com ela ligada. Sem a tabela (banco ainda na 017), tudo isto é ignorado: nada quebra.
const TERMS_VERSION = '2026-12';
const TERMS_DOC = {
  version: TERMS_VERSION,
  title: 'Termo de Responsabilidade e Declaração de Saúde',
  intro: 'Para treinar, precisamos que você leia, responda e aceite. É rápido e fica registrado na ficha do aluno.',
  sections: [
    { h: 'Participação voluntária', p: 'O treino de jiu-jitsu envolve contato físico, quedas, torções e finalizações. A participação é voluntária e há riscos inerentes à prática, como lesões leves ou graves, que podem ocorrer mesmo com todos os cuidados da academia.' },
    { h: 'Saúde e aptidão', p: 'Declaro que as informações de saúde abaixo são verdadeiras e que me comprometo a avisar a academia sobre qualquer mudança (lesão, cirurgia, gravidez, uso de medicação ou nova restrição médica). Recomenda-se avaliação médica antes de iniciar atividade física intensa.' },
    { h: 'Regras e cuidados', p: 'Vou seguir as orientações dos professores, respeitar os colegas, manter unhas aparadas e higiene, usar o equipamento adequado e interromper o treino e avisar o professor ao sentir dor ou mal-estar.' },
    { h: 'Menores de idade', p: 'Quando o aluno é menor de 18 anos, quem aceita é o responsável legal, que declara ter autoridade para isso, autoriza a participação e assume as obrigações deste termo em nome do menor.' },
    { h: 'Seus dados', p: 'Os dados de saúde são usados apenas para a segurança do treino e ficam visíveis só para a equipe da academia, conforme a Política de Privacidade.' }
  ],
  parq: [
    'Algum médico já disse que você possui algum problema de coração e que só deveria praticar atividade física com orientação médica?',
    'Você sente dor no peito quando pratica atividade física?',
    'No último mês, você sentiu dor no peito quando não estava praticando atividade física?',
    'Você perde o equilíbrio por causa de tontura ou já perdeu a consciência?',
    'Você tem algum problema ósseo ou articular que poderia piorar com a atividade física?',
    'Algum médico receita medicamentos para a sua pressão arterial ou para o seu coração?',
    'Você conhece alguma outra razão pela qual não deveria praticar atividade física?'
  ]
};
const termsSeen = new WeakSet();
async function hasTerms(db) {
  if (termsSeen.has(db)) return true;
  const r = await first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'terms_acceptances'");
  if (r) termsSeen.add(db);
  return !!r;
}
const termsRequired = async db => (await first(db, "SELECT value FROM settings WHERE key = 'portal_terms_required'"))?.value === '1';
async function portalTermsView(db, me) {
  if (!(await hasTerms(db))) return { available: false, required: false, version: TERMS_VERSION, pending: 0, items: [], document: TERMS_DOC };
  const sids = me.students.map(s => s.id), today = todayStr();
  const rows = sids.length ? await all(db, 'SELECT student_id, accepted_at FROM terms_acceptances WHERE terms_version = ? AND student_id IN (SELECT value FROM json_each(?))', TERMS_VERSION, JSON.stringify(sids)) : [];
  const by = new Map(rows.map(r => [r.student_id, r.accepted_at]));
  const births = new Map((sids.length ? await all(db, 'SELECT id, birth_date FROM students WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(sids)) : []).map(r => [r.id, r.birth_date]));
  const minorOf = id => { const a = ageOn(births.get(id), today); return a !== null && a < 18; };
  const items = me.students.map(s => ({ student_id: s.id, name: s.name, minor: minorOf(s.id), accepted: by.has(s.id), accepted_at: by.get(s.id) || null }));
  const required = await termsRequired(db);
  return { available: true, required, version: TERMS_VERSION, pending: required ? items.filter(i => !i.accepted).length : 0, items, document: TERMS_DOC };
}

async function portalMessagesView(db, me) {
  const sids = me.students.map(s => s.id);
  const sidsJson = JSON.stringify(sids);
  const stuMap = new Map(me.students.map(s => [s.id, s.name]));
  // Só entregas de alunos vinculados AGORA: revogar o vínculo com um filho tira as mensagens dele da caixa do responsável.
  const rows = await all(db, `SELECT d.id, d.campaign_id, d.recipient_kind, d.student_id, d.rendered_title title, d.rendered_body body,
      d.sent_at, d.read_at, c.category
    FROM comm_deliveries d
    JOIN comm_campaigns c ON c.id = d.campaign_id
    WHERE d.channel = 'internal' AND d.status IN ('sent', 'delivered', 'read')
      AND (d.student_id IS NULL OR d.student_id IN (SELECT value FROM json_each(?)))
      AND (d.portal_account_id = ? OR (d.portal_account_id IS NULL AND d.recipient_kind = 'student' AND d.student_id IN (SELECT value FROM json_each(?))))
    ORDER BY d.sent_at DESC LIMIT 80`, sidsJson, me.id, sidsJson);

  const items = rows.map(r => ({
    id: r.id,
    category: r.category,
    recipient_kind: r.recipient_kind,
    student_id: r.student_id || null,
    student_name: r.student_id ? (stuMap.get(r.student_id) || null) : null,
    title: r.title,
    body: r.body,
    sent_at: r.sent_at,
    read: !!r.read_at,
    read_at: r.read_at || null
  }));
  return { unread: items.filter(i => !i.read).length, items };
}

async function portalMarkMessageRead(db, me, delivId) {
  const sidsJson = JSON.stringify(me.students.map(s => s.id));
  const d = await first(db, `SELECT id, campaign_id, read_at FROM comm_deliveries
    WHERE id = ? AND channel = 'internal' AND status IN ('sent', 'delivered', 'read')
      AND (student_id IS NULL OR student_id IN (SELECT value FROM json_each(?)))
      AND (portal_account_id = ? OR (portal_account_id IS NULL AND recipient_kind = 'student' AND student_id IN (SELECT value FROM json_each(?))))`,
    delivId, sidsJson, me.id, sidsJson);
  if (!d) throw new HttpError(404, 'Mensagem não encontrada.');
  if (!d.read_at) {
    const nowIso = new Date().toISOString();
    const res = await db.batch([
      db.prepare(`UPDATE comm_deliveries SET status = 'read', read_at = ? WHERE id = ? AND read_at IS NULL`).bind(nowIso, d.id),
      audit(db, 'comm_message_read', { detail: { entrega: d.id, perfil: 'portal' } }, { where: 'EXISTS (SELECT 1 FROM comm_deliveries WHERE id = ? AND read_at = ?)', params: [d.id, nowIso] })
    ]);
    if (res?.[0]?.meta?.changes === 1) {
      await run(db, 'UPDATE comm_campaigns SET read_count = (SELECT count(*) FROM comm_deliveries WHERE campaign_id = ? AND read_at IS NOT NULL) WHERE id = ?', d.campaign_id, d.campaign_id);
    }
  }
  return portalMessagesView(db, me);
}

const eventNorm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const EVENT_NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

function eventBeltFilterNorm(v) {
  if (v === undefined || v === null || v === '') return null;
  const raw = Array.isArray(v) ? v : String(v).split(',');
  const list = [...new Set(raw.map(x => eventNorm(x)).filter(Boolean))];
  if (!list.length || list.includes('todas') || list.includes('qualquer')) return null;
  const out = list.join(',');
  if (out.length > 200) bad('Lista de faixas/graduações grande demais.');
  return out;
}

async function eventFields(db, b, existing = null) {
  const name = str(b.name, { min: 2, max: 120, field: 'Nome do evento', required: true });
  const kind = oneOf(b.kind, EVENT_KINDS, 'Tipo de evento', existing ? existing.kind : 'campeonato');
  const description = str(b.description, { max: 2000, field: 'Descrição' });
  const modality = str(b.modality, { min: 2, max: 40, field: 'Modalidade', required: true });
  const location = str(b.location, { max: 160, field: 'Local' });
  const event_date = date(b.event_date, 'Data do evento', true, { future: true });
  const start_time = b.start_time;
  if (!isTime(start_time)) bad('Informe o horário de início no formato HH:MM.');
  let end_time = null;
  if (b.end_time !== undefined && b.end_time !== null && b.end_time !== '') {
    if (!isTime(b.end_time)) bad('Informe o horário de término no formato HH:MM.');
    if (b.end_time <= start_time) bad('O horário de término precisa ser depois do início.');
    end_time = b.end_time;
  }
  const responsible_id = idOf(b.responsible_id, 'Responsável');
  if (responsible_id && (!existing || responsible_id !== existing.responsible_id)) {
    const st = await first(db, 'SELECT id, active FROM staff WHERE id = ?', responsible_id);
    if (!st || !st.active) bad('Responsável não encontrado na equipe ativa.');
  }
  const max_participants = b.max_participants === undefined || b.max_participants === null || b.max_participants === ''
    ? null : int(b.max_participants, 1, 5000, 'Limite de participantes', true);
  return { name, kind, description, modality, location, event_date, start_time, end_time, responsible_id, max_participants };
}

async function eventCatFields(db, b, existing = null) {
  const name = str(b.name, { min: 2, max: 100, field: 'Nome da categoria', required: true });
  const modality = str(b.modality, { min: 2, max: 40, field: 'Modalidade' });
  const belt_filter = eventBeltFilterNorm(b.belt_filter);
  const grad_system_id = idOf(b.grad_system_id, 'Sistema de graduação');
  if (grad_system_id && (!existing || grad_system_id !== existing.grad_system_id)) {
    if (!(await first(db, 'SELECT 1 x FROM grad_systems WHERE id = ?', grad_system_id))) bad('Sistema de graduação não encontrado.');
  }
  const min_age = b.min_age === undefined || b.min_age === null || b.min_age === '' ? null : int(b.min_age, 3, 100, 'Idade mínima', true);
  const max_age = b.max_age === undefined || b.max_age === null || b.max_age === '' ? null : int(b.max_age, 3, 100, 'Idade máxima', true);
  if (min_age !== null && max_age !== null && min_age > max_age) bad('A idade mínima não pode ser maior que a idade máxima.');
  const min_weight_kg = b.min_weight_kg === undefined || b.min_weight_kg === null || b.min_weight_kg === '' ? null : real(b.min_weight_kg, 10, 250, 'Peso mínimo');
  const max_weight_kg = b.max_weight_kg === undefined || b.max_weight_kg === null || b.max_weight_kg === '' ? null : real(b.max_weight_kg, 10, 250, 'Peso máximo');
  if (min_weight_kg !== null && max_weight_kg !== null && min_weight_kg > max_weight_kg) bad('O peso mínimo não pode ser maior que o peso máximo.');
  const sex = oneOf(b.sex || 'livre', ['m', 'f', 'livre'], 'Categoria esportiva (sexo)', 'livre');
  const max_participants = b.max_participants === undefined || b.max_participants === null || b.max_participants === ''
    ? null : int(b.max_participants, 1, 2000, 'Limite de vagas da categoria', true);
  const position = b.position === undefined || b.position === null || b.position === '' ? (existing ? existing.position : 0) : int(b.position, 0, 1000, 'Ordem', true);
  return { name, modality, belt_filter, grad_system_id, min_age, max_age, min_weight_kg, max_weight_kg, sex, max_participants, position };
}

async function validateStudentForCategory(db, ev, cat, stu, weightIn) {
  if (!cat) return;
  if (cat.sex && cat.sex !== 'livre') {
    const sexLabel = cat.sex === 'm' ? 'Masculino' : 'Feminino';
    if (!stu.sex) throw new HttpError(409, `Categoria ${cat.name} exige sexo ${sexLabel}. Atualize o cadastro do aluno.`);
    if (stu.sex !== cat.sex) throw new HttpError(409, `Aluno fora do perfil da categoria ${cat.name} (exige ${sexLabel}).`);
  }
  if (cat.min_age !== null || cat.max_age !== null) {
    if (!stu.birth_date) throw new HttpError(409, `Categoria ${cat.name} exige idade definida. Informe a data de nascimento do aluno.`);
    const age = ageOn(stu.birth_date, ev.event_date);
    if (cat.min_age !== null && age < cat.min_age) throw new HttpError(409, `Idade insuficiente para ${cat.name}: aluno terá ${age} anos (mínimo ${cat.min_age}).`);
    if (cat.max_age !== null && age > cat.max_age) throw new HttpError(409, `Idade acima do limite de ${cat.name}: aluno terá ${age} anos (máximo ${cat.max_age}).`);
  }
  if (cat.min_weight_kg !== null || cat.max_weight_kg !== null) {
    const w = weightIn !== null && weightIn !== undefined ? weightIn : stu.weight_kg;
    if (w === null || w === undefined) throw new HttpError(409, `Categoria ${cat.name} exige peso. Informe o peso na inscrição ou na ficha do aluno.`);
    if (cat.min_weight_kg !== null && w < cat.min_weight_kg) throw new HttpError(409, `Peso (${w} kg) abaixo do mínimo da categoria ${cat.name} (${cat.min_weight_kg} kg).`);
    if (cat.max_weight_kg !== null && w > cat.max_weight_kg) throw new HttpError(409, `Peso (${w} kg) acima do limite da categoria ${cat.name} (${cat.max_weight_kg} kg).`);
  }
  if (cat.belt_filter) {
    const allowed = cat.belt_filter.split(',').map(x => eventNorm(x)).filter(Boolean);
    if (allowed.length) {
      let studentRank = eventNorm(stu.belt);
      let rankLabel = stu.belt;
      if (cat.grad_system_id) {
        const ge = await first(db, `SELECT l.name level_name FROM grad_enrollments e JOIN grad_levels l ON l.id = e.level_id
          WHERE e.student_id = ? AND e.system_id = ?`, stu.id, cat.grad_system_id);
        if (!ge) throw new HttpError(409, `Categoria ${cat.name} exige graduação no sistema vinculado. Inclua o aluno em Evolução primeiro.`);
        studentRank = eventNorm(ge.level_name);
        rankLabel = ge.level_name;
      }
      if (!allowed.includes(studentRank)) {
        throw new HttpError(409, `Graduação incompatível com ${cat.name}: aluno está em "${rankLabel}" (aceitas: ${allowed.join(', ')}).`);
      }
    }
  }
}

async function eventModalities(db) {
  const base = ['Jiu-jitsu (Gi)', 'Jiu-jitsu (No-Gi)', 'Jiu-jitsu'];
  const [gs, evs] = await Promise.all([
    all(db, 'SELECT DISTINCT modality FROM grad_systems WHERE active = 1 ORDER BY modality').catch(() => []),
    all(db, 'SELECT DISTINCT modality FROM events ORDER BY modality').catch(() => [])
  ]);
  const seen = new Map();
  for (const m of [...base, ...gs.map(r => r.modality), ...evs.map(r => r.modality)]) {
    if (!m) continue;
    const k = eventNorm(m);
    if (!seen.has(k)) seen.set(k, m);
  }
  return [...seen.values()];
}

async function eventDetailView(db, eventId) {
  const ev = await first(db, `SELECT e.*, r.name responsible_name, c.name created_by_name
    FROM events e LEFT JOIN staff r ON r.id = e.responsible_id LEFT JOIN staff c ON c.id = e.created_by WHERE e.id = ?`, eventId);
  if (!ev) throw new HttpError(404, 'Evento não encontrado.');
  const [cats, regs, results] = await Promise.all([
    all(db, `SELECT c.*, g.name grad_system_name, g.modality grad_system_modality
      FROM event_categories c LEFT JOIN grad_systems g ON g.id = c.grad_system_id
      WHERE c.event_id = ? ORDER BY c.position ASC, c.name ASC`, eventId),
    all(db, `SELECT r.*, s.name student_name, s.nickname, s.belt, s.degrees, s.birth_date, s.sex, s.weight_kg student_weight_kg, s.status student_status,
      c.name category_name, rb.name registered_by_name, cb.name checked_in_by_name, xb.name cancelled_by_name,
      res.id result_id, res.placement result_placement, res.outcome result_outcome, res.notes result_notes, res.recorded_at result_recorded_at
      FROM event_registrations r
      JOIN students s ON s.id = r.student_id
      LEFT JOIN event_categories c ON c.id = r.category_id
      LEFT JOIN staff rb ON rb.id = r.registered_by
      LEFT JOIN staff cb ON cb.id = r.checked_in_by
      LEFT JOIN staff xb ON xb.id = r.cancelled_by
      LEFT JOIN event_results res ON res.registration_id = r.id
      WHERE r.event_id = ?
      ORDER BY CASE r.status WHEN 'registered' THEN 0 WHEN 'waitlist' THEN 1 ELSE 2 END,
        COALESCE(r.seed, 999999) ASC, r.waitlist_pos ASC, r.registered_at ASC`, eventId),
    all(db, `SELECT res.*, s.name student_name, s.nickname, s.belt, s.degrees, c.name category_name, c.position category_pos, st.name recorded_by_name
      FROM event_results res
      JOIN students s ON s.id = res.student_id
      LEFT JOIN event_categories c ON c.id = res.category_id
      LEFT JOIN staff st ON st.id = res.recorded_by
      WHERE res.event_id = ?
      ORDER BY COALESCE(c.position, 9999) ASC, COALESCE(c.name, '') ASC, COALESCE(res.placement, 99) ASC, s.name ASC`, eventId)
  ]);
  const activeRegs = regs.filter(r => r.status === 'registered');
  const waitlistRegs = regs.filter(r => r.status === 'waitlist');
  const cancelledRegs = regs.filter(r => r.status === 'cancelled');
  const catOut = cats.map(c => {
    const regC = activeRegs.filter(r => r.category_id === c.id);
    const wlC = waitlistRegs.filter(r => r.category_id === c.id);
    const chkC = regC.filter(r => r.checked_in === 1);
    const spots = c.max_participants === null ? null : Math.max(0, c.max_participants - regC.length);
    return {
      ...c,
      belt_list: c.belt_filter ? c.belt_filter.split(',').filter(Boolean) : [],
      registered_count: regC.length,
      waitlist_count: wlC.length,
      checked_in_count: chkC.length,
      spots_left: spots,
      is_full: c.max_participants !== null && regC.length >= c.max_participants
    };
  });
  let wlIdx = 0;
  const regOut = regs.map(r => {
    const pos = r.status === 'waitlist' ? ++wlIdx : null;
    return {
      ...r,
      checked_in: !!r.checked_in,
      effective_weight_kg: r.weight_kg ?? r.student_weight_kg ?? null,
      age_on_event: r.birth_date ? ageOn(r.birth_date, ev.event_date) : null,
      position: pos
    };
  });
  const spotsLeft = ev.max_participants === null ? null : Math.max(0, ev.max_participants - activeRegs.length);
  const eventOut = {
    ...ev,
    registered_count: activeRegs.length,
    waitlist_count: waitlistRegs.length,
    cancelled_count: cancelledRegs.length,
    checked_in_count: activeRegs.filter(r => r.checked_in === 1).length,
    categories_count: cats.length,
    results_count: results.length,
    podiums_count: results.filter(r => r.outcome === 'podium').length,
    spots_left: spotsLeft,
    is_full: ev.max_participants !== null && activeRegs.length >= ev.max_participants
  };
  const timeline = [
    { kind: 'created', at: ev.created_at, label: 'Evento criado', by: ev.created_by_name || null },
    ...(ev.published_at ? [{ kind: 'published', at: ev.published_at, label: 'Evento publicado (inscrições abertas)' }] : []),
    ...(ev.closed_at ? [{ kind: 'closed', at: ev.closed_at, label: 'Evento encerrado' }] : []),
    ...(ev.cancelled_at ? [{ kind: 'cancelled', at: ev.cancelled_at, label: 'Evento cancelado', reason: ev.cancel_reason }] : [])
  ].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  return {
    event: eventOut,
    categories: catOut,
    registrations: regOut,
    results,
    timeline,
    summary: {
      registered: activeRegs.length,
      waitlist: waitlistRegs.length,
      cancelled: cancelledRegs.length,
      checked_in: eventOut.checked_in_count,
      spots_left: spotsLeft,
      categories: cats.length,
      results: results.length,
      podiums: eventOut.podiums_count
    }
  };
}

async function studentEventsView(db, studentId) {
  if (!(await hasEvents(db))) return { capabilities: { events: false }, summary: { total_events: 0, active_registrations: 0, checked_in: 0, gold: 0, silver: 0, bronze: 0, podiums: 0 }, registrations: [], results: [] };
  const [regs, results] = await Promise.all([
    all(db, `SELECT r.id, r.event_id, r.category_id, r.status, r.waitlist_pos, r.weight_kg, r.checked_in, r.checked_in_at, r.seed, r.notes, r.registered_at, r.cancelled_at,
      e.name event_name, e.kind event_kind, e.modality event_modality, e.location event_location, e.event_date, e.start_time, e.end_time, e.status event_status,
      c.name category_name, res.id result_id, res.placement result_placement, res.outcome result_outcome, res.notes result_notes
      FROM event_registrations r
      JOIN events e ON e.id = r.event_id
      LEFT JOIN event_categories c ON c.id = r.category_id
      LEFT JOIN event_results res ON res.registration_id = r.id
      WHERE r.student_id = ?
      ORDER BY e.event_date DESC, e.start_time DESC, r.registered_at DESC`, studentId),
    all(db, `SELECT res.id, res.event_id, res.category_id, res.registration_id, res.placement, res.outcome, res.notes, res.recorded_at,
      e.name event_name, e.kind event_kind, e.modality event_modality, e.event_date, e.location event_location,
      c.name category_name, st.name recorded_by_name
      FROM event_results res
      JOIN events e ON e.id = res.event_id
      LEFT JOIN event_categories c ON c.id = res.category_id
      LEFT JOIN staff st ON st.id = res.recorded_by
      WHERE res.student_id = ?
      ORDER BY e.event_date DESC, res.recorded_at DESC`, studentId)
  ]);
  const gold = results.filter(r => r.outcome === 'podium' && r.placement === 1).length;
  const silver = results.filter(r => r.outcome === 'podium' && r.placement === 2).length;
  const bronze = results.filter(r => r.outcome === 'podium' && r.placement === 3).length;
  return {
    capabilities: { events: true },
    summary: {
      total_events: regs.filter(r => r.status === 'registered').length,
      active_registrations: regs.filter(r => r.status === 'registered' && r.event_status === 'published').length,
      waitlist: regs.filter(r => r.status === 'waitlist' && r.event_status === 'published').length,
      checked_in: regs.filter(r => r.checked_in === 1).length,
      gold, silver, bronze, podiums: gold + silver + bronze
    },
    registrations: regs.map(r => ({ ...r, checked_in: !!r.checked_in })),
    results
  };
}

const STUDENT_BLOCK_MSG = {
  attendance: 'Presenças registradas em aula.',
  promotions: 'Graduações registradas no histórico.',
  skills: 'Avaliações de técnicas registradas.',
  skill_history: 'Histórico de evolução técnica registrado.',
  grad_enrollments: 'Trajetória de graduação por modalidade registrada.',
  grad_records: 'Registros de graduação por modalidade.',
  grad_evaluations: 'Avaliações de graduação por modalidade.',
  stock_movements: 'Entregas de materiais do estoque registradas.',
  crm_converted: 'Aluno convertido de um interessado do CRM.',
  checkin_confirmed: 'Check-in confirmado pela equipe.',
  event_history: 'Participação confirmada ou resultados em eventos e campeonatos.',
  financeiro: 'Plano, cobranças ou pagamentos registrados no financeiro.'
};
async function studentDeleteBlockers(db, id) {
  const hasEv = await hasEvents(db);
  const r = await first(db, `SELECT
    (SELECT count(*) FROM attendance WHERE student_id = ?) attendance,
    (SELECT count(*) FROM promotions WHERE student_id = ?) promotions,
    (SELECT count(*) FROM skills WHERE student_id = ?) skills,
    (SELECT count(*) FROM skill_history WHERE student_id = ?) skill_history,
    (SELECT count(*) FROM grad_enrollments WHERE student_id = ?) grad_enrollments,
    (SELECT count(*) FROM grad_records WHERE student_id = ?) grad_records,
    (SELECT count(*) FROM grad_evaluations WHERE student_id = ?) grad_evaluations,
    (SELECT count(*) FROM stock_movements WHERE student_id = ?) stock_movements,
    (SELECT count(*) FROM crm_leads WHERE student_id = ?) crm_converted,
    (SELECT count(*) FROM checkin_requests WHERE student_id = ? AND status = 'confirmed') checkin_confirmed${hasEv ? `,
    ((SELECT count(*) FROM event_results WHERE student_id = ?) + (SELECT count(*) FROM event_registrations WHERE student_id = ? AND checked_in = 1)) event_history` : ''}`,
    id, id, id, id, id, id, id, id, id, id, ...(hasEv ? [id, id] : []));
  // FIN-01: histórico financeiro (plano, cobrança, pagamento) fica; o banco também recusa (FK sem cascata), aqui vira 409 claro.
  const fin = (await hasFin(db)) ? (await first(db, `SELECT (SELECT count(*) FROM fin_subscriptions WHERE student_id = ?) + (SELECT count(*) FROM fin_charges WHERE student_id = ?)
    + (SELECT count(*) FROM fin_history WHERE student_id = ?) n`, id, id, id)).n : 0;
  return Object.entries(STUDENT_BLOCK_MSG)
    .filter(([k]) => ((k === 'financeiro' ? fin : r?.[k]) || 0) > 0)
    .map(([code, message]) => ({ code, count: code === 'financeiro' ? fin : r[code], message }));
}
function studentDeleteBlockMessage(blockers) {
  const codes = new Set(blockers.map(b => b.code));
  if (codes.has('crm_converted') && codes.size === 1) return 'Este aluno veio de um interessado convertido e tem histórico comercial: não pode ser excluído. Marque como inativo.';
  if (codes.has('stock_movements') && codes.size === 1) return 'Este aluno recebeu materiais do estoque e esse histórico fica: não pode ser excluído. Marque como inativo.';
  if ((codes.has('grad_enrollments') || codes.has('grad_records') || codes.has('grad_evaluations')) && [...codes].every(c => c.startsWith('grad_'))) {
    return 'Este aluno tem histórico de graduação por modalidade e esse histórico fica: não pode ser excluído. Marque como inativo.';
  }
  if (codes.has('financeiro') && codes.size === 1) return 'Este aluno tem histórico financeiro (plano, cobranças ou pagamentos) e esse histórico fica: não pode ser excluído. Marque como inativo.';
  if (codes.has('checkin_confirmed') && codes.size === 1) return 'Este aluno tem check-in confirmado pela equipe e não pode ser excluído. Marque como inativo para preservar o histórico.';
  if (codes.has('event_history') && codes.size === 1) return 'Este aluno tem participação confirmada ou resultados em eventos e campeonatos: não pode ser excluído. Marque como inativo para preservar o histórico.';
  return 'Este aluno tem histórico (presenças, graduações, avaliações ou registros oficiais) e não pode ser excluído. Marque como inativo para preservar o histórico.';
}
// Token assinado de prévia de exclusão (v2): vincula criptograficamente (HMAC-SHA256 com chave derivada via HKDF-SHA256
// do pass_hash do administrador, mesma separação de domínio de deviceMac) o ator, o student_id, o instante de emissão
// (validade limitada a DELETE_PREVIEW_TTL_SEC), as 10 contagens verificadas no batch e o stateHash do snapshot completo.
// Sem dados pessoais no token. Trocar a senha do admin invalida tokens anteriores automaticamente.
const DELETE_PREVIEW_TTL_SEC = 600;
async function studentDeleteTokenMac(staffAuth, studentId, payload) {
  const ikm = await crypto.subtle.importKey('raw', Uint8Array.from(atob(staffAuth.pass_hash), c => c.charCodeAt(0)), 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(staffAuth.id), info: enc.encode('tatame:student-delete-preview:v2') },
    ikm, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']
  );
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(`v2|${staffAuth.id}|${studentId}|${payload}`)));
}
function parseStudentDeleteToken(token, expectedStudentId) {
  if (typeof token !== 'string' || typeof expectedStudentId !== 'string' || !UUID_RE.test(expectedStudentId)) return null;
  const m = token.match(/^v2\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(\d{9,11})\.(\d+)\.(\d+)\.(\d+)\.(\d+)\.(\d+)\.(\d+)\.(\d+)\.(\d+)\.(\d+)\.(\d+)\.([0-9a-f]{32})\.([0-9a-f]{64})$/);
  if (!m) return null;
  const studentId = m[1];
  if (!safeEqual(studentId, expectedStudentId)) return null;
  const issued = Number(m[2]);
  if (!Number.isSafeInteger(issued) || issued <= 0) return null;
  const n = m.slice(3, 13).map(Number);
  if (n.some(x => !Number.isSafeInteger(x) || x < 0 || x > 1e7)) return null;
  const stateHash = m[13], mac = m[14];
  return {
    studentId, issued, stateHash, mac,
    payload: `${issued}.${n.join('.')}.${stateHash}`,
    counts: {
      checkins: n[0], crm_interactions: n[1], crm_tasks_open: n[2], crm_tasks_done: n[3],
      portal_links: n[4], portal_accounts_delete: n[5], portal_sessions: n[6], portal_invites: n[7],
      crm_referrals: n[8], student_instructors: n[9]
    }
  };
}
async function studentDeleteSnapshot(db, id) {
  const blockers = await studentDeleteBlockers(db, id);
  const [checkins, interactions, tasks, links, referrals, instructors, accounts] = await Promise.all([
    all(db, 'SELECT id, status FROM checkin_requests WHERE student_id = ? ORDER BY id', id),
    all(db, 'SELECT id FROM crm_interactions WHERE student_id = ? ORDER BY id', id),
    all(db, 'SELECT id, done_at FROM crm_tasks WHERE student_id = ? ORDER BY id', id),
    all(db, 'SELECT id, account_id, revoked_at FROM portal_links WHERE student_id = ? ORDER BY id', id),
    all(db, 'SELECT id FROM crm_leads WHERE referred_student_id = ? ORDER BY id', id),
    all(db, 'SELECT id FROM student_instructors WHERE student_id = ? ORDER BY id', id),
    all(db, `SELECT a.id, a.kind,
        (SELECT count(*) FROM portal_links o WHERE o.account_id = a.id AND o.student_id <> ? AND o.revoked_at IS NULL) other_active,
        (SELECT count(*) FROM portal_sessions s WHERE s.account_id = a.id) sessions,
        (SELECT count(*) FROM portal_invites i WHERE i.account_id = a.id) invites
      FROM portal_accounts a
      WHERE a.id IN (SELECT DISTINCT account_id FROM portal_links WHERE student_id = ?)
      ORDER BY a.id`, id, id)
  ]);
  const affected = accounts.map(a => ({
    id: a.id, kind: a.kind, action: a.other_active > 0 ? 'preserve' : 'delete',
    other_active_students: a.other_active, sessions: a.sessions, invites: a.invites
  }));
  const delAccs = affected.filter(a => a.action === 'delete');
  const linkInvites = (await hasAccessInvites(db)) ? await all(db, `SELECT id FROM access_invites WHERE student_id = ?${delAccs.length ? ` OR portal_account_id IN (${delAccs.map(() => '?').join(', ')})` : ''} ORDER BY id`,
    id, ...delAccs.map(a => a.id)) : [];
  const counts = {
    checkins: checkins.length,
    crm_interactions: interactions.length,
    crm_tasks_open: tasks.filter(t => !t.done_at).length,
    crm_tasks_done: tasks.filter(t => !!t.done_at).length,
    portal_links: links.length,
    portal_accounts_delete: delAccs.length,
    portal_accounts_preserve: affected.length - delAccs.length,
    portal_sessions: delAccs.reduce((t, a) => t + a.sessions, 0),
    portal_invites: delAccs.reduce((t, a) => t + a.invites, 0) + linkInvites.length,   // código (contas excluídas) + link de 72h
    crm_referrals: referrals.length,
    student_instructors: instructors.length
  };
  const stateHash = (await sha256(JSON.stringify({
    id, blockers: blockers.map(b => [b.code, b.count]),
    checkins, interactions: interactions.map(x => x.id),
    tasks: tasks.map(t => [t.id, !!t.done_at]),
    links: links.map(l => [l.id, l.account_id, !!l.revoked_at]),
    affected, referrals: referrals.map(x => x.id), instructors: instructors.map(x => x.id), link_invites: linkInvites.map(x => x.id)
  }))).slice(0, 32);
  return { blockers, counts, affected, stateHash };
}
async function studentDeletePreview(db, id, staffAuth) {
  const { blockers, counts, affected, stateHash } = await studentDeleteSnapshot(db, id);
  const issued = Math.floor(Date.now() / 1000);
  const payload = `${issued}.${counts.checkins}.${counts.crm_interactions}.${counts.crm_tasks_open}.${counts.crm_tasks_done}.${counts.portal_links}.${counts.portal_accounts_delete}.${counts.portal_sessions}.${counts.portal_invites}.${counts.crm_referrals}.${counts.student_instructors}.${stateHash}`;
  const mac = await studentDeleteTokenMac(staffAuth, id, payload);
  const preview_token = `v2.${id}.${payload}.${mac}`;
  return {
    student_id: id,
    allowed: blockers.length === 0,
    blockers,
    counts,
    open_tasks: counts.crm_tasks_open,
    portal_accounts: { delete: counts.portal_accounts_delete, preserve: counts.portal_accounts_preserve, affected },
    referrals_to_clear: counts.crm_referrals,
    preview_token
  };
}

// ---------- Gestão de Convites e Recuperação de Acesso (migração 016, validade estrita 72h) ----------
const INVITE_TTL_MS = 72 * 3600 * 1000;
const INVITE_KINDS = ['entry', 'recovery'];
const INVITE_ROLES = ['admin', 'professor', 'student', 'guardian'];

async function hasAccessInvites(db) {
  return !!(await first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'access_invites'"));
}
function inviteGenToken() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function inviteHashToken(token) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode('tatame-invite:' + String(token || '').trim()));
  return [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
}
function inviteStatusOf(row, nowMs = Date.now()) {
  if (row.used_at) return 'utilizado';
  if (row.revoked_at) return 'revogado';
  if (Date.parse(row.expires_at) <= nowMs) return 'expirado';
  return 'pendente';
}
function isMinorDate(birthDate, refDate = todayStr()) {
  if (!birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(birthDate)) return false;
  const [by, bm, bd] = birthDate.split('-').map(Number);
  const [ry, rm, rd] = refDate.split('-').map(Number);
  let age = ry - by;
  if (rm < bm || (rm === bm && rd < bd)) age--;
  return age < 18;
}
async function requireInvitePlan(db, row, hasAcad) {
  if (!hasAcad) return;
  const academy = await getAcademyRow(db, row.academy_id);
  if (!academy) throw new HttpError(410, 'Academia indisponível.');
  if (academy.plan_code === FREE_PLAN_CODE) throw paidFeature();
}

async function checkInviteStudent(db, row) {
  const student = await first(db, 'SELECT name, status, birth_date FROM students WHERE id = ?', row.student_id);
  if (!student) throw new HttpError(404, 'Aluno não encontrado.');
  const block = student.status === 'inativo' ? 'aluno_inativo' : row.target_role === 'student' ? portalAgeBlock(student.birth_date) : null;
  if (block) throw new HttpError(409, PORTAL_STAFF_AGE_MSG[block] || 'Este aluno não pode receber este convite.', 'INVITE_INELIGIBLE');
  return student;
}

function revokePendingInvites(db, actor, condition, ...params) {
  return db.prepare(`UPDATE access_invites SET revoked_at = ${nowIsoSql}, revoked_by = ?
    WHERE used_at IS NULL AND revoked_at IS NULL AND (${condition})`).bind(actor, ...params);
}

function inviteBatchGuard(db, condition, params) {
  return [
    db.prepare(`INSERT INTO invite_acceptance_guard (ok) SELECT CASE WHEN (${condition}) THEN 1 ELSE 0 END`).bind(...params),
    db.prepare('DELETE FROM invite_acceptance_guard')
  ];
}

const inviteGuardFailed = e => /CHECK constraint failed: ok = 1/i.test(String(e?.message || e));

function buildInviteLink(url, kind, targetRole, token) {
  const isPortal = targetRole === 'student' || targetRole === 'guardian';
  const basePath = isPortal ? '/aluno/' : '/';
  const action = kind === 'recovery' ? 'recuperar' : 'convite';
  return `${url.origin}${basePath}#/${action}?token=${encodeURIComponent(token)}`;
}

async function route(req, env, url, ctx) {
  const rawDb = env.DB;
  if (!rawDb) throw new HttpError(500, 'Banco de dados não configurado (binding DB).');
  let db = rawDb;
  const scopedTables = await getScopedTables(rawDb);
  const hasAcad = !!scopedTables;
  const method = req.method, path = url.pathname.replace(/\/+$/, '');
  // Corpo limitado ANTES de ler tudo (Content-Length) e depois de ler (corpo sem Content-Length / chunked): 413.
  const body = async () => {
    const declared = Number(req.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > BODY_MAX) throw new HttpError(413, 'Requisição grande demais.');
    let text; try { text = await req.text(); } catch { bad('Corpo da requisição inválido.'); }
    if (enc.encode(text).length > BODY_MAX) throw new HttpError(413, 'Requisição grande demais.');
    let v; try { v = JSON.parse(text); } catch { bad('Corpo da requisição inválido.'); }
    if (!v || typeof v !== 'object' || Array.isArray(v)) bad('Corpo da requisição inválido.');
    return v;
  };

  // CSRF: toda escrita precisa do cabeçalho do app (navegadores não o enviam em formulários de outros sites).
  if (method !== 'GET' && !path.startsWith('/api/webhooks/') && req.headers.get('x-tatame') !== '1') throw new HttpError(403, 'Requisição bloqueada.');

  if (path === '/api/health') return json({ ok: true });

  // ---------- Webhooks de Pagamento (Pix Portal e Assinatura SaaS) ----------
  const checkWebhookSecret = (envSecret, sandboxAllowed = false) => {
    const expected = String(envSecret || '').trim();
    const got = String(req.headers.get('x-tatame-webhook-secret') || req.headers.get('x-webhook-secret') || '').trim();
    if (expected) {
      if (!got || got.length !== expected.length) throw new HttpError(401, 'Assinatura de webhook inválida.');
      let diff = 0;
      for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
      if (diff !== 0) throw new HttpError(401, 'Assinatura de webhook inválida.');
      return 'live';
    }
    if (req.headers.get('x-tatame-sandbox') === '1' && sandboxAllowed) return 'sandbox';
    throw new HttpError(401, 'Webhook não autorizado.');
  };

  if (path === '/api/webhooks/pix' && method === 'POST') {
    const whMode = checkWebhookSecret(env?.PIX_WEBHOOK_SECRET || env?.BILLING_WEBHOOK_SECRET, pixGatewayStatus(env, req.url).sandbox_enabled);
    const b = await body();
    const chargeId = idOf(b.charge_id, 'Cobrança', true);
    if (whMode === 'sandbox') return json({ ok: true, settled: true, ...await settlePixCharge(rawDb, { chargeId, simulated: true }) });
    if (whMode === 'sandbox') return json({ ok: true, settled: true, ...await settlePixCharge(rawDb, { chargeId, simulated: true }) });
    const txid = str(b.txid || `wh-${chargeId.slice(0, 12)}`, { min: 4, max: 120, field: 'txid', required: true });
    const settled = await settlePixCharge(rawDb, { chargeId, txid, amountCents: b.amount_cents ?? null, paidAt: b.paid_at || null });
    return json({ ok: true, settled: true, ...settled });
  }

  if (path === '/api/webhooks/billing' && method === 'POST') {
    const whMode = checkWebhookSecret(env?.BILLING_WEBHOOK_SECRET, subscriptionSandboxEnabled(env));
    if (whMode === 'sandbox' && !subscriptionSandboxEnabled(env)) throw new HttpError(401, 'Webhook sandbox indisponível neste ambiente.');
    if (!hasAcad) throw new HttpError(501, 'Módulo multi-academia indisponível.');
    const b = await body();
    const targetAcadId = str(b.academy_id, { min: 4, max: 80, field: 'academy_id', required: true });
    const acad = await first(rawDb, 'SELECT * FROM academies WHERE id = ?', targetAcadId);
    if (!acad) throw new HttpError(404, 'Academia não encontrada.');
    const nextStatus = oneOf(b.status, ['active', 'past_due', 'canceled'], 'Status', 'active');
    const nextPlan = oneOf(b.plan_code, PAID_PLAN_CODES, 'Plano', acad.plan_code === FREE_PLAN_CODE ? null : acad.plan_code);
    if (!nextPlan) bad('Informe um plano pago para a cobrança.');
    if (acad.plan_code === FREE_PLAN_CODE && b.status !== 'active') {
      throw new HttpError(409, 'A ativação do plano pago exige confirmação da assinatura.');
    }
    const nextCycle = oneOf(b.billing_cycle, SAAS_BILLING_CYCLES, 'Ciclo', acad.billing_cycle);
    const nowIso = new Date().toISOString();
    const scopedTarget = tenantDb(rawDb, targetAcadId);
    await rawDb.batch([
      rawDb.prepare(`UPDATE academies SET subscription_status = ?, plan_code = ?, billing_cycle = ?,
        pending_plan_code = NULL, pending_billing_cycle = NULL, pending_requested_at = NULL, updated_at = ?
        WHERE id = ?`).bind(nextStatus, nextPlan, nextCycle, nowIso, targetAcadId),
      audit(scopedTarget, 'subscription_activated', { actor: null, detail: { plano: nextPlan, ciclo: nextCycle, modo: whMode } })._rawStmt
    ]);
    return json({ ok: true, academy_id: targetAcadId, subscription_status: nextStatus, plan_code: nextPlan, billing_cycle: nextCycle });
  }

  // ---------- Onboarding SaaS self-service: criar nova academia + 1º Admin + Plano Gratuito ----------
  if (path === '/api/public/academies/register' && method === 'POST') {
    if (!hasAcad) throw new HttpError(501, 'Cadastro multi-academia ainda não disponível neste banco.');
    const net = networkOf(req.headers.get('cf-connecting-ip'));
    const ipKey = 'register:ip:' + net;
    if (await rateLimited(rawDb, [[ipKey, 20]])) throw new HttpError(429, 'Muitas tentativas de cadastro. Aguarde 15 minutos e tente de novo.');
    const b = await body();
    const academyName = str(b.academy_name, { min: 2, max: 80, field: 'Nome da academia', required: true });
    const primaryModality = str(b.primary_modality || 'Jiu-Jitsu', { min: 2, max: 60, field: 'Modalidade principal', required: true });
    const name = str(b.name, { min: 2, max: 80, field: 'Nome do responsável', required: true });
    const email = checkEmail(b.email);
    const pw = checkPassword(b.password, { email, name });
    const belt = oneOf(b.belt, BELTS, 'Faixa', null);

    const exists = await first(rawDb, 'SELECT id FROM staff WHERE lower(email) = lower(?)', email);
    if (exists) throw new HttpError(409, 'Já existe uma conta cadastrada com este e-mail.');

    const academyId = uuid();
    const staffId = uuid();
    let slug = slugifyAcademy(academyName);
    if (RESERVED_SLUGS.has(slug) || await first(rawDb, 'SELECT id FROM academies WHERE lower(slug) = lower(?)', slug)) {
      slug = `${slug.slice(0, 68)}-${academyId.slice(0, 6)}`;
    }
    const { hash, salt } = await hashPassword(pw);
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const sessExp = new Date(nowMs + SESSION_DAYS * 864e5).toISOString();
    const scopedNew = tenantDb(rawDb, academyId);

    try {
      await rawDb.batch([
        rawDb.prepare(`INSERT INTO academies (id, name, slug, primary_modality, plan_code, subscription_status, billing_cycle, trial_ends_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'active', 'monthly', NULL, ?, ?)`).bind(academyId, academyName, slug, primaryModality, FREE_PLAN_CODE, nowIso, nowIso),
        rawDb.prepare(`INSERT INTO academy_settings (academy_id, key, value, updated_at) VALUES (?, 'academy_name', ?, ?)`).bind(academyId, academyName, nowIso),
        rawDb.prepare(`INSERT INTO academy_settings (academy_id, key, value, updated_at) VALUES (?, 'portal_terms_required', '1', ?)`).bind(academyId, nowIso),
        rawDb.prepare(`INSERT INTO staff (id, name, email, pass_hash, pass_salt, role, belt, active, academy_id)
          VALUES (?, ?, ?, ?, ?, 'admin', ?, 1, ?)`).bind(staffId, name, email, hash, salt, belt, academyId),
        rawDb.prepare('INSERT INTO auth_sessions (token_hash, staff_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), staffId, sessExp),
        rawDb.prepare("DELETE FROM auth_sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"),
        rawDb.prepare('INSERT INTO login_attempts (key) VALUES (?)').bind(ipKey),
        audit(scopedNew, 'academy_registered', { actor: staffId, target: ['staff', staffId], detail: { plano: FREE_PLAN_CODE, dias_teste: 0 } })._rawStmt
      ]);
    } catch (e) {
      if (/UNIQUE constraint failed: staff\.email/i.test(String(e?.message || e))) throw new HttpError(409, 'Já existe uma conta cadastrada com este e-mail.');
      throw e;
    }

    const staffRow = { id: staffId, pass_hash: hash };
    const h = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    h.append('set-cookie', sessionCookie(token, SESSION_DAYS * 86400));
    h.append('set-cookie', await deviceCookie(staffRow));
    const acadOut = academyTrialMetrics({
      id: academyId, name: academyName, slug, primary_modality: primaryModality,
      plan_code: FREE_PLAN_CODE, subscription_status: 'active', billing_cycle: 'monthly',
      trial_ends_at: null, created_at: nowIso
    }, nowMs);
    return new Response(JSON.stringify({
      ok: true,
      academy: acadOut,
      me: { id: staffId, name, email, role: 'admin', belt, academy_id: academyId }
    }), { status: 201, headers: h });
  }

  // ---------- Aula Experimental (página pública /<slug>/experimental) ----------
  // Sem login: o interessado escolhe a turma e deixa nome e WhatsApp; o pedido cai no CRM (Interessados) da academia do slug.
  // Só expõe nome da academia, modalidade e a grade (turma, dia, horário). Nada de dado de aluno nem de professor.
  let mx = path.match(/^\/api\/public\/academies\/([a-z0-9][a-z0-9-]{0,62})\/experimental$/);
  if (mx && (method === 'GET' || method === 'POST')) {
    if (!hasAcad) throw new HttpError(501, 'Aula experimental ainda não disponível neste banco.');
    const acad = await first(rawDb, 'SELECT * FROM academies WHERE lower(slug) = lower(?)', mx[1]);
    const gone = !acad || acad.plan_code === FREE_PLAN_CODE || acad.subscription_status === 'canceled' || academyTrialMetrics(acad).trial_expired;
    if (gone) throw new HttpError(404, 'Esta página não está disponível.');
    const sdb = tenantDb(rawDb, acad.id);
    const classes = await all(sdb, 'SELECT id, name, weekday, start_time, end_time, modality, level FROM classes WHERE active = 1 ORDER BY weekday, start_time, name COLLATE NOCASE LIMIT 60');
    if (method === 'GET') return json({ academy: { name: acad.name, slug: acad.slug, modality: acad.primary_modality }, classes }, 200);
    const net = networkOf(req.headers.get('cf-connecting-ip')), ipKey = 'exp:ip:' + net, slugKey = 'exp:slug:' + acad.id;
    if (await rateLimited(rawDb, [[ipKey, 6], [slugKey, 80]])) throw new HttpError(429, 'Muitos pedidos em pouco tempo. Tente de novo em alguns minutos.');
    const b = await body();
    if (typeof b.website === 'string' && b.website.trim()) return json({ ok: true }, 201);   // isca para robôs: parece sucesso e não grava nada
    const name = str(b.name, { min: 2, max: 80, field: 'Nome', required: true });
    const ph = crmPhone(b.phone); if (!ph.phone) bad('Informe o seu WhatsApp com DDD.');
    if (ph.phone_digits.length < 10 || ph.phone_digits.length > 13) bad('WhatsApp inválido: use DDD e número (ex.: 11 91234-5678).');
    const objective = str(b.objective, { max: 80, field: 'Objetivo' });
    const classId = b.class_id ? idOf(b.class_id, 'Turma') : null;
    const cls = classId ? classes.find(c => c.id === classId) : null;
    if (classId && !cls) bad('Turma não encontrada.');
    const wd = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
    const detail = ('Aula experimental (página pública)' + (cls ? ` · ${cls.name}, ${wd[cls.weekday]} ${cls.start_time}` : '')).slice(0, 120);
    const stage = await first(sdb, "SELECT id FROM crm_stages WHERE active = 1 AND outcome = 'aberto' ORDER BY position, id LIMIT 1");
    if (!stage) throw new HttpError(503, 'A academia ainda não está recebendo pedidos por aqui. Fale com ela pelo WhatsApp.');
    const dup = await first(sdb, "SELECT id FROM crm_leads WHERE phone_digits = ? AND status = 'aberto' LIMIT 1", ph.phone_digits);
    const id = dup ? dup.id : uuid();
    const stmts = [rawDb.prepare('INSERT INTO login_attempts (key) VALUES (?)').bind(ipKey), rawDb.prepare('INSERT INTO login_attempts (key) VALUES (?)').bind(slugKey)];
    if (!dup) stmts.push(
      sdb.prepare(`INSERT INTO crm_leads (id, name, phone, phone_digits, interest, contact_relation, source, source_detail, stage_id, owner_id, created_by)
        VALUES (?, ?, ?, ?, ?, 'proprio', 'site', ?, ?, NULL, NULL)`).bind(id, name, ph.phone, ph.phone_digits, objective, detail, stage.id),
      audit(sdb, 'crm_lead_public', { detail: { lead: id, origem: 'site' } }));
    await sdb.batch(stmts);   // o batch do banco com escopo aceita as consultas cruas (login_attempts) e as com escopo
    return json({ ok: true, academy: acad.name, repeated: !!dup }, 201);
  }

  // ---------- Rotas públicas de validação e consumo de convite/recuperação (72h, uso único) ----------
  if (path === '/api/invites/public/check' && method === 'GET') {
    if (!(await hasAccessInvites(rawDb))) throw new HttpError(501, 'Módulo de convites ainda não disponível.');
    const token = String(url.searchParams.get('token') || '').trim();
    if (token.length < 32) return json({ valid: false, status: 'invalido' }, 404);
    const th = await inviteHashToken(token);
    const row = await first(rawDb, 'SELECT * FROM access_invites WHERE token_hash = ?', th);
    if (!row) return json({ valid: false, status: 'invalido' }, 404);
    const status = inviteStatusOf(row);
    if (status === 'pendente') {
      await requireInvitePlan(rawDb, row, hasAcad);
      if (row.kind === 'entry' && row.student_id) {
        await checkInviteStudent(hasAcad ? tenantDb(rawDb, row.academy_id, scopedTables) : rawDb, row);
      }
    }
    return json({ valid: status === 'pendente', status, kind: row.kind, target_role: row.target_role, email: row.email, name: row.name, expires_at: row.expires_at }, status === 'pendente' ? 200 : 410);
  }

  if (path === '/api/invites/public/consume' && method === 'POST') {
    if (!(await hasAccessInvites(rawDb))) throw new HttpError(501, 'Módulo de convites ainda não disponível.');
    const b = await body();
    const token = String(b.token || '').trim();
    if (token.length < 32) throw new HttpError(400, 'Token de convite inválido.');
    const th = await inviteHashToken(token);
    const row = await first(rawDb, 'SELECT * FROM access_invites WHERE token_hash = ?', th);
    if (!row) throw new HttpError(404, 'Convite não encontrado.');
    await requireInvitePlan(rawDb, row, hasAcad);
    const st = inviteStatusOf(row);
    if (st === 'utilizado') throw new HttpError(410, 'Este link já foi utilizado (uso único).');
    if (st === 'revogado') throw new HttpError(410, 'Este link foi revogado pela academia.');
    if (st === 'expirado') throw new HttpError(410, 'Este link expirou (validade de 72 horas).');

    const name = str(b.name || row.name || row.email.split('@')[0], { min: 2, max: 100, field: 'Nome', required: true });
    const pw = checkPassword(b.password, { email: row.email, name });
    const { hash, salt } = await hashPassword(pw);
    const nowIso = new Date().toISOString();
    const invAcademyId = (hasAcad && row.academy_id) ? row.academy_id : DEFAULT_ACADEMY_ID;
    const invDb = hasAcad ? tenantDb(rawDb, invAcademyId) : rawDb;

    // 1) TODAS as validações que podem recusar o convite (409/404) acontecem ANTES de ele ser marcado como usado: um conflito
    //    nunca "queima" o link. O resultado é um plano: as instruções a gravar e a resposta.
    let stmts, result, existingPortalLogin = false, ownStudent;
    const acceptedIds = [row.id];
    let accountGuard = [];
    if (row.kind === 'entry') {
      if (row.target_role === 'admin' || row.target_role === 'professor') {
        const existsStaff = await first(rawDb, 'SELECT id FROM staff WHERE lower(email) = lower(?)', row.email);
        if (existsStaff) throw new HttpError(409, 'Já existe uma conta da equipe com este e-mail.');
        const sid = uuid();
        stmts = [
          invDb.prepare('INSERT INTO staff (id, name, email, pass_hash, pass_salt, role, active) VALUES (?, ?, ?, ?, ?, ?, 1)').bind(sid, name, row.email.toLowerCase(), hash, salt, row.target_role),
          audit(invDb, 'invite_entry_consumed', { detail: { convite: row.id, perfil: row.target_role } })
        ];
        result = { ok: true, kind: 'entry', target_role: row.target_role, account_id: sid };
      } else {
        const accGlobal = await first(rawDb, 'SELECT id, academy_id, active, kind, pass_hash, activated_at FROM portal_accounts WHERE lower(email) = lower(?)', row.email);
        if (accGlobal && hasAcad && accGlobal.academy_id && accGlobal.academy_id !== invAcademyId) {
          throw new HttpError(409, 'Já existe uma conta do portal com este e-mail em outra academia.');
        }
        // Conta desativada pela academia não volta por um link: só a equipe reativa (nunca um convite antigo ou reaproveitado).
        if (accGlobal && accGlobal.active !== 1) throw new HttpError(409, 'Esta conta do portal foi desativada pela academia. Fale com a recepção.');
        if (accGlobal && accGlobal.kind !== row.target_role) throw new HttpError(409, 'Este e-mail já é de uma conta do portal de outro tipo (aluno × responsável).');
        if (row.target_role === 'student' && row.student_id && await first(invDb, `SELECT 1 x FROM portal_links l JOIN portal_accounts a ON a.id = l.account_id
            WHERE l.student_id = ? AND l.relation = 'self' AND l.revoked_at IS NULL AND a.active = 1 AND a.id <> ?`, row.student_id, accGlobal ? accGlobal.id : '')) {
          throw new HttpError(409, 'Este aluno já tem conta própria no portal.');
        }
        if (accGlobal) accountGuard = ['portal_accounts', accGlobal.id, accGlobal.pass_hash];
        const accId = accGlobal ? accGlobal.id : uuid();
        stmts = [];
        if (!accGlobal) {
          stmts.push(invDb.prepare(`INSERT INTO portal_accounts (id, email, name, kind, pass_hash, pass_salt, active, activated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ${nowIsoSql})`).bind(accId, row.email.toLowerCase(), name, row.target_role, hash, salt));
        } else if (!accGlobal.activated_at) {
          stmts.push(invDb.prepare(`UPDATE portal_accounts SET pass_hash = ?, pass_salt = ?, activated_at = coalesce(activated_at, ${nowIsoSql}) WHERE id = ? AND active = 1`).bind(hash, salt, accId));
        }
        existingPortalLogin = Boolean(accGlobal?.activated_at);
        if (row.student_id) {
          const student = await checkInviteStudent(invDb, row);
          if (row.target_role === 'student') ownStudent = student;
          stmts.push(invDb.prepare('INSERT INTO portal_links (id, account_id, student_id, relation) VALUES (?, ?, ?, ?) ON CONFLICT(account_id, student_id) WHERE revoked_at IS NULL DO NOTHING').bind(uuid(), accId, row.student_id, row.target_role === 'guardian' ? 'guardian' : 'self'));
        }
        // Um único acesso vale para todos os alunos convidados para este e-mail (ex.: responsável por dois filhos): os outros convites
        // de entrada pendentes do mesmo e-mail e perfil, nesta academia, são aceitos junto (vínculos criados e convites marcados como usados).
        const siblings = await all(invDb, `SELECT id, student_id FROM access_invites WHERE lower(email) = lower(?) AND kind = 'entry' AND target_role = ? AND id <> ?
          AND student_id IS NOT NULL AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?`, row.email, row.target_role, row.id, nowIso);
        for (const sibling of row.target_role === 'guardian' ? siblings : []) {
          const student = await first(invDb, "SELECT id FROM students WHERE id = ? AND status <> 'inativo'", sibling.student_id);
          if (!student) continue;
          acceptedIds.push(sibling.id);
          stmts.push(invDb.prepare("INSERT INTO portal_links (id, account_id, student_id, relation) VALUES (?, ?, ?, 'guardian') ON CONFLICT(account_id, student_id) WHERE revoked_at IS NULL DO NOTHING").bind(uuid(), accId, sibling.student_id));
        }
        stmts.push(audit(invDb, 'invite_entry_consumed', { detail: { convite: row.id, perfil: row.target_role } }));
        result = { ok: true, kind: 'entry', target_role: row.target_role, account_id: accId };
      }
    } else {
      if (row.target_role === 'admin' || row.target_role === 'professor') {
        const stf = row.staff_id
          ? await first(invDb, 'SELECT id, pass_hash FROM staff WHERE id = ? AND active = 1', row.staff_id)
          : await first(invDb, 'SELECT id, pass_hash FROM staff WHERE lower(email) = lower(?) AND active = 1', row.email);
        if (!stf) throw new HttpError(404, 'Conta da equipe ativa não encontrada para recuperação.');
        accountGuard = ['staff', stf.id, stf.pass_hash];
        // Senha nova = fim de TODAS as sessões abertas da conta (mesmo padrão do portal e da troca de senha da equipe).
        stmts = [
          invDb.prepare('UPDATE staff SET pass_hash = ?, pass_salt = ? WHERE id = ?').bind(hash, salt, stf.id),
          invDb.prepare('DELETE FROM auth_sessions WHERE staff_id = ?').bind(stf.id),
          audit(invDb, 'invite_recovery_consumed', { target: ['staff', stf.id], detail: { convite: row.id, perfil: row.target_role } })
        ];
        result = { ok: true, kind: 'recovery', target_role: row.target_role, account_id: stf.id };
      } else {
        const acc = row.portal_account_id
          ? await first(invDb, 'SELECT id, pass_hash FROM portal_accounts WHERE id = ? AND active = 1', row.portal_account_id)
          : await first(invDb, 'SELECT id, pass_hash FROM portal_accounts WHERE lower(email) = lower(?) AND active = 1', row.email);
        // Recuperação nunca reativa conta desativada pela academia (um link emitido antes da desativação não a traz de volta).
        if (!acc) throw new HttpError(404, 'Conta do portal ativa não encontrada para recuperação.');
        accountGuard = ['portal_accounts', acc.id, acc.pass_hash];
        stmts = [
          invDb.prepare(`UPDATE portal_accounts SET pass_hash = ?, pass_salt = ?, activated_at = coalesce(activated_at, ${nowIsoSql}) WHERE id = ? AND active = 1`).bind(hash, salt, acc.id),
          invDb.prepare('DELETE FROM portal_sessions WHERE account_id = ?').bind(acc.id),
          audit(invDb, 'invite_recovery_consumed', { detail: { convite: row.id, perfil: row.target_role } })
        ];
        result = { ok: true, kind: 'recovery', target_role: row.target_role, account_id: acc.id };
      }
    }

    // O CHECK aborta o lote inteiro se o convite, a conta ou o plano mudou durante a validação.
    const ids = JSON.stringify(acceptedIds);
    const planCheck = hasAcad ? " AND EXISTS (SELECT 1 FROM academies WHERE id = ? AND plan_code <> 'free')" : '';
    const accountCheck = accountGuard.length
      ? ` AND EXISTS (SELECT 1 FROM ${accountGuard[0]} WHERE id = ? AND active = 1 AND pass_hash IS ?)` : '';
    const studentCheck = row.kind === 'entry' && row.student_id ? ` AND NOT EXISTS (
      SELECT 1 FROM access_invites i LEFT JOIN students s ON s.id = i.student_id
      WHERE i.id IN (SELECT value FROM json_each(?)) AND (s.id IS NULL OR s.status = 'inativo')
    )` : '';
    const ageCheck = ownStudent ? ' AND EXISTS (SELECT 1 FROM students WHERE id = ? AND birth_date IS ?)' : '';
    const condition = `(SELECT count(*) FROM access_invites
      WHERE id IN (SELECT value FROM json_each(?)) AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ${nowIsoSql}) = ?${planCheck}${accountCheck}${studentCheck}${ageCheck}`;
    try {
      await invDb.batch([
        ...inviteBatchGuard(rawDb, condition, [
          ids, acceptedIds.length, ...(hasAcad ? [invAcademyId] : []), ...accountGuard.slice(1),
          ...(studentCheck ? [ids] : []), ...(ownStudent ? [row.student_id, ownStudent.birth_date] : [])
        ]),
        invDb.prepare('UPDATE access_invites SET used_at = ? WHERE id IN (SELECT value FROM json_each(?))').bind(nowIso, ids),
        ...stmts
      ]);
    } catch (e) {
      if (inviteGuardFailed(e)) {
        await requireInvitePlan(rawDb, row, hasAcad);
        throw new HttpError(410, 'Este link não está mais disponível para uso.');
      }
      if (/UNIQUE constraint failed/i.test(String(e?.message || e))) throw new HttpError(409, 'A conta ou o vínculo já existe.');
      throw e;
    }
    // A conta e seus vínculos já foram gravados. Se a sessão falhar, o login continua disponível.
    if (existingPortalLogin) return json({ ...result, session: false, motivo: 'conta_existente' });
    try {
      if (row.target_role === 'admin' || row.target_role === 'professor') {
        const device = await deviceCookie({ id: result.account_id, pass_hash: hash });
        const cookie = await createSession(rawDb, result.account_id);
        const h = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        h.append('set-cookie', cookie);
        h.append('set-cookie', device);
        return new Response(JSON.stringify({ ...result, session: true }), { status: 200, headers: h });
      }
      const pacc = await first(invDb, 'SELECT * FROM portal_accounts WHERE id = ?', result.account_id);
      const elig = await portalEligibility(invDb, pacc);
      if (!elig.ok) return json({ ...result, session: false, motivo: elig.motivo });
      const ps = await newPortalSession(invDb, pacc.id);
      await run(invDb, 'INSERT INTO portal_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)', ps.th, pacc.id, ps.exp);
      return portalJson({ ...result, session: true }, 200, ps.cookie);
    } catch (e) {
      console.error(e);
      return json({ ...result, session: false, motivo: 'login_necessario' });
    }
  }

  if (path === '/api/status' && method === 'GET') {
    const s = await getSettings(rawDb);
    const n = await first(rawDb, 'SELECT count(*) n FROM staff');
    // O código de ativação é sempre exigido no primeiro acesso (nunca há setup sem código).
    return json({
      setup_needed: n.n === 0,
      setup_code_required: n.n === 0,
      academy_name: s.academy_name || null,
      multi_academy: hasAcad,
      self_service_registration: hasAcad
    });
  }

  if (path === '/api/setup' && method === 'POST') {
    const n = await first(rawDb, 'SELECT count(*) n FROM staff');
    if (n.n > 0) throw new HttpError(409, 'A academia já foi configurada.');
    const b = await body();
    if (!b || typeof b !== 'object' || Array.isArray(b)) bad('Corpo da requisição inválido.');
    // Código de ativação OBRIGATÓRIO: sem hash configurado, código errado, curto ou vencido = recusado (falha fechada).
    // O código só é aceito no campo setup_code; o valor nunca é devolvido nem registrado.
    const code = typeof b.setup_code === 'string' ? normalizeResetCode(b.setup_code) : '';
    const given = await setupCodeHash(code);
    const tok = await first(rawDb, 'SELECT (SELECT value FROM settings WHERE key = ?) h, (SELECT value FROM settings WHERE key = ?) e', SETUP_HASH_KEY, SETUP_EXP_KEY);
    const live = !!(tok && typeof tok.h === 'string' && /^[0-9a-f]{64}$/.test(tok.h) && tok.e && Date.parse(tok.e) > Date.now());
    if (!(code.length >= 26 && live && safeEqual(given, tok.h))) throw new HttpError(403, SETUP_DENIED);
    const academy = str(b.academy_name, { min: 2, max: 80, field: 'Nome da academia', required: true });
    const name = str(b.name, { min: 2, max: 80, field: 'Seu nome', required: true });
    const email = checkEmail(b.email), pw = checkPassword(b.password, { email, name });
    const { hash, salt } = await hashPassword(pw);
    const belt = oneOf(b.belt, BELTS, 'Faixa', null);
    const id = uuid();
    const nowIso = new Date().toISOString();
    const created = 'EXISTS (SELECT 1 FROM staff WHERE id = ?)';
    const res = await rawDb.batch([
      rawDb.prepare(`INSERT INTO staff (id, name, email, pass_hash, pass_salt, role, belt) SELECT ?, ?, ?, ?, ?, 'admin', ?
        WHERE NOT EXISTS (SELECT 1 FROM staff)
          AND EXISTS (SELECT 1 FROM settings WHERE key = ? AND value = ?)
          AND EXISTS (SELECT 1 FROM settings WHERE key = ? AND value > ?)`).bind(id, name, email, hash, salt, belt, SETUP_HASH_KEY, given, SETUP_EXP_KEY, nowIso),
      rawDb.prepare(`INSERT INTO settings (key, value) SELECT 'academy_name', ? WHERE ${created} ON CONFLICT (key) DO UPDATE SET value = excluded.value`).bind(academy, id),
      rawDb.prepare(`INSERT INTO settings (key, value) SELECT 'setup_done', '1' WHERE ${created} ON CONFLICT (key) DO UPDATE SET value = '1'`).bind(id),
      rawDb.prepare(`DELETE FROM settings WHERE key IN ('setup_token', ?, ?) AND ${created}`).bind(SETUP_HASH_KEY, SETUP_EXP_KEY, id),
      ...(hasAcad ? [rawDb.prepare(`UPDATE academies SET name = ?, updated_at = ? WHERE id = ? AND ${created}`).bind(academy, nowIso, DEFAULT_ACADEMY_ID, id)] : []),
      // Instalação concluída e primeiro administrador: só se ESTE batch criou o administrador (mesma condição dos demais).
      audit(rawDb, 'setup_completed', { actor: id, target: ['staff', id], detail: { papel: 'admin' } }, { where: created, params: [id] })
    ]);
    if (res?.[0]?.meta?.changes !== 1) {
      const n2 = await first(rawDb, 'SELECT count(*) n FROM staff');
      if (n2.n > 0) throw new HttpError(409, 'A academia já foi configurada.');
      throw new HttpError(403, SETUP_DENIED);
    }
    return json({ ok: true }, 201, { 'set-cookie': await createSession(rawDb, id) });
  }

  if (path === '/api/login' && method === 'POST') {
    const b = await body();
    const email = String(b.email || '').trim().toLowerCase().slice(0, 120), pw = String(b.password || '');
    const net = networkOf(req.headers.get('cf-connecting-ip'));
    const pairKey = 'email:' + email + '|ip:' + net, ipKey = 'ip:' + net;
    const LOCKED = 'Muitas tentativas. Aguarde 15 minutos e tente de novo.';
    if (await rateLimited(db, [[pairKey, LOGIN_LIMITS.pair], [ipKey, LOGIN_LIMITS.ip]])) throw new HttpError(429, LOCKED);
    const s = await first(db, 'SELECT * FROM staff WHERE email = ? AND active = 1', email);
    const known = await knownDevice(req, s);
    const acct = await accountFailures(db, email);
    if (!known && acct >= LOGIN_LIMITS.account) throw new HttpError(429, LOCKED);
    // Sempre calcula o hash (contra o sal real ou o fantasma), para a resposta não revelar se o e-mail existe.
    const computed = (await hashPassword(pw, s ? s.pass_salt : GHOST_SALT)).hash;
    const ok = !!s && safeEqual(computed, s.pass_hash);
    if (!ok) {
      // Um registro login_locked só quando um limite é atingido por ESTE erro (não uma linha por senha errada).
      const reached = [];
      const counts = await first(db, "SELECT (SELECT count(*) FROM login_attempts WHERE key = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')) p, (SELECT count(*) FROM login_attempts WHERE key = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')) i", pairKey, ipKey);
      if (counts.p + 1 === LOGIN_LIMITS.pair) reached.push('par');
      if (counts.i + 1 === LOGIN_LIMITS.ip) reached.push('rede');
      if (acct + 1 === LOGIN_LIMITS.account) reached.push('conta');
      await db.batch([
        db.prepare('INSERT INTO login_attempts (key) VALUES (?)').bind(pairKey), db.prepare('INSERT INTO login_attempts (key) VALUES (?)').bind(ipKey),
        db.prepare("DELETE FROM login_attempts WHERE at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')"),
        ...(reached.length ? [audit(db, 'login_locked', { target: s ? ['staff', s.id] : null, outcome: 'limit', detail: { limites: reached, rede: net, conta_existe: !!s } })] : [])
      ]);
      throw new HttpError(401, 'E-mail ou senha incorretos.');
    }
    // Sucesso: sessão, limpeza do par, auditoria e cookie de aparelho num único batch (tudo ou nada).
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    await db.batch([
      db.prepare('INSERT INTO auth_sessions (token_hash, staff_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), s.id, new Date(Date.now() + SESSION_DAYS * 864e5).toISOString()),
      db.prepare("DELETE FROM auth_sessions WHERE expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"),
      db.prepare('DELETE FROM login_attempts WHERE key = ?').bind(pairKey),
      audit(db, 'login_ok', { actor: s.id, target: ['staff', s.id], detail: { rede: net, aparelho_conhecido: known } })
    ]);
    const h = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    h.append('set-cookie', sessionCookie(token, SESSION_DAYS * 86400));
    h.append('set-cookie', await deviceCookie(s));
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: h });
  }

  if (path === '/api/reset' && method === 'POST') {
    const b = await body();
    const email = String(b.email || '').trim().toLowerCase().slice(0, 120), code = normalizeResetCode(b.code);
    const net = networkOf(req.headers.get('cf-connecting-ip'));   // mesma regra do login: IPv4 inteiro, IPv6 por /64
    const pairKey = 'reset:email:' + email + '|ip:' + net, ipKey = 'reset:ip:' + net;
    if (await rateLimited(db, [[pairKey, LOGIN_LIMITS.pair], [ipKey, LOGIN_LIMITS.ip]])) throw new HttpError(429, 'Muitas tentativas. Aguarde 15 minutos e tente de novo.');
    const newPw = checkPassword(b.password, { email });
    if (b.password_confirm !== undefined && b.password_confirm !== newPw) bad('As senhas não conferem.');
    // Erro: só os contadores de tentativa. O código do dono NÃO muda. reset_failed é gravado uma vez, quando ESTE erro atinge
    // um limite (como login_locked), e não a cada tentativa (que deixaria qualquer um encher a auditoria).
    const fail = async staffId => {
      const c = await first(db, "SELECT (SELECT count(*) FROM login_attempts WHERE key = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')) p, (SELECT count(*) FROM login_attempts WHERE key = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')) i", pairKey, ipKey);
      const reached = [...(c.p + 1 === LOGIN_LIMITS.pair ? ['par'] : []), ...(c.i + 1 === LOGIN_LIMITS.ip ? ['rede'] : [])];
      await db.batch([db.prepare('INSERT INTO login_attempts (key) VALUES (?)').bind(pairKey), db.prepare('INSERT INTO login_attempts (key) VALUES (?)').bind(ipKey),
        db.prepare("DELETE FROM login_attempts WHERE at < strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-1 hour')"),
        ...(reached.length ? [audit(db, 'reset_failed', { target: staffId ? ['staff', staffId] : null, outcome: 'limit', detail: { limites: reached, rede: net } })] : [])]);
    };
    const s = await first(db, 'SELECT id FROM staff WHERE email = ? AND active = 1', email);
    const pr = s ? await first(db, 'SELECT * FROM password_resets WHERE staff_id = ?', s.id) : null;
    const given = await resetCodeHash(s ? s.id : 'none', code);
    const match = !!pr && code.length >= 20 && safeEqual(given, pr.code_hash);
    // Mensagem genérica enquanto o código não confere: não revela se o e-mail existe nem se há código pendente.
    if (!match) { await fail(s && pr ? s.id : null); throw new HttpError(400, RESET_BAD); }
    if (pr.used_at) throw new HttpError(400, 'Este código já foi utilizado. Peça um novo código.');
    if (Date.parse(pr.expires_at) <= Date.now()) throw new HttpError(400, 'Este código expirou. Peça um novo código.');
    // Consumo atômico e sem estado parcial (antes: o código era marcado como usado num comando separado, ANTES da senha; se a
    // gravação da senha falhasse, o dono perdia o código sem ter redefinido nada). Agora é um único batch: cada comando só age
    // se o código ainda está pendente, válido e com este hash, e o consumo é o ÚLTIMO comando. Uma segunda requisição
    // (simultânea ou repetida) encontra o código já usado e não muda nada. Falha em qualquer comando: rollback, código intacto.
    const { hash, salt } = await hashPassword(newPw);
    const nowIso = new Date().toISOString();
    const pending = 'EXISTS (SELECT 1 FROM password_resets WHERE staff_id = ? AND code_hash = ? AND used_at IS NULL AND expires_at > ?)';
    const P = [s.id, given, nowIso];
    const res = await db.batch([
      db.prepare(`UPDATE staff SET pass_hash = ?, pass_salt = ? WHERE id = ? AND active = 1 AND ${pending}`).bind(hash, salt, s.id, ...P),
      db.prepare(`DELETE FROM auth_sessions WHERE staff_id = ? AND ${pending}`).bind(s.id, ...P),
      db.prepare(`DELETE FROM login_attempts WHERE (key = ? OR key = ?) AND ${pending}`).bind(pairKey, 'email:' + email + '|ip:' + net, ...P),
      audit(db, 'reset_used', { actor: s.id, target: ['staff', s.id] }, { where: pending, params: P }),
      db.prepare("UPDATE password_resets SET used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE staff_id = ? AND code_hash = ? AND used_at IS NULL AND expires_at > ?").bind(...P)
    ]);
    if (res?.[4]?.meta?.changes !== 1) throw new HttpError(400, 'Este código já foi utilizado. Peça um novo código.');
    return json({ ok: true });
  }

  if (path === '/api/logout' && method === 'POST') {
    const t = cookieOf(req, COOKIE);
    if (t) {
      // Logout de uma sessão que existe: o evento e o fim da sessão no mesmo batch, e o evento só se a sessão ainda existe naquele
      // instante (dois logouts simultâneos: um evento). Sem sessão (cookie vencido, forjado ou ausente): nada a registrar.
      const th = await sha256(t);
      const sess = /^[0-9a-f]{64}$/.test(t) ? await first(db, 'SELECT staff_id FROM auth_sessions WHERE token_hash = ?', th) : null;
      // Sair SEMPRE encerra a sessão (é a operação que aumenta a segurança; a auditoria não pode impedi-la): se o evento não puder
      // ser montado ou gravado, a sessão é apagada sozinha. Única exceção ao "tudo ou nada"; a exportação, ao contrário, falha fechada.
      let ev = null;
      try { if (sess) ev = audit(db, 'logout', { actor: sess.staff_id, target: ['staff', sess.staff_id] }, { where: 'EXISTS (SELECT 1 FROM auth_sessions WHERE token_hash = ? AND staff_id = ?)', params: [th, sess.staff_id] }); } catch { ev = null; }
      const end = () => db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').bind(th);
      try { await db.batch([...(ev ? [ev] : []), end()]); } catch (e) { if (!ev) throw e; await end().run(); }
    }
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
  }

  // ---------- Portal do Aluno: sessão própria, nunca a da equipe ----------
  if (isPortalSelfPath(path)) return portalRoute(req, rawDb, path, method, body, ctx, scopedTables, env);

  // ---------- daqui em diante: só equipe logada (isolada por academy_id) ----------
  const me = await currentStaff(req, rawDb, ctx, hasAcad);
  if (!me) {
    // Professor, Aluno e Família devem receber 403 em /api/admin/subscription*
    if (path === '/api/admin/subscription' || path.startsWith('/api/admin/subscription/')) {
      const portalMe = await currentPortal(req, rawDb, ctx, scopedTables);
      if (portalMe) throw new HttpError(403, 'Apenas o administrador da academia pode gerenciar o plano e a assinatura.');
    }
    throw new HttpError(401, 'Sessão expirada. Entre novamente.');
  }
  const academyId = me.academy_id || DEFAULT_ACADEMY_ID;
  db = hasAcad ? tenantDb(rawDb, academyId, scopedTables) : rawDb;
  const isFree = ctx.planCode === FREE_PLAN_CODE;
  if (isFree && !freeStaffPath(path)) throw paidFeature();
  // Matriz de acesso (ver README, "Perfis"). Professor faz o dia a dia; o que está marcado com admin() é só do administrador.
  // Editar ou excluir chamada e desfazer graduação: o professor só mexe no que ele mesmo registrou há menos de OWN_DAYS dias.
  // V6: cada negação abaixo deixa um action_denied (ação tentada + motivo + alvo, sem dados), com o limite de auditDenied. A regra
  // de autorização e a resposta não mudam: a gravação acontece antes do throw e não pode trocá-lo.
  const admin = async (acao, target = null) => { if (me.role !== 'admin') { await auditDenied(db, me.id, acao, 'requer_admin', target); throw new HttpError(403, 'Apenas o administrador pode fazer isso.'); } };
  const OWN_DAYS = 7;
  const ownRecent = async (staffId, createdAt, what, acao, target) => {
    if (me.role === 'admin') return;
    // Autoria e idade vêm do registro no banco (created_by, created_at), nunca do corpo da requisição. Com OWN_DAYS dias ou mais: negado.
    if (staffId !== me.id || !(Date.now() - Date.parse(createdAt) < OWN_DAYS * 864e5)) {
      await auditDenied(db, me.id, acao, 'autoria_ou_prazo', target);
      throw new HttpError(403, `Só o administrador altera ou exclui ${what} de outra pessoa ou com ${OWN_DAYS} dias ou mais.`);
    }
  };
  // Check-in pelo portal: confirmar ou recusar altera a chamada daquela aula, então segue a mesma regra (mensagem própria).
  const ownRecentGuard = async (L, acao) => {
    try { await ownRecent(L.created_by, L.created_at, 'chamadas', acao, ['lesson', L.id]); }
    catch (e) { if (e instanceof HttpError && e.status === 403) throw new HttpError(403, 'A chamada desta aula foi aberta por outra pessoa da equipe. Só o administrador ou quem a abriu decide as solicitações dela.'); throw e; }
  };
  let m;

  if (path === '/api/logout-all' && method === 'POST') {
    await db.batch([
      db.prepare('DELETE FROM auth_sessions WHERE staff_id = ?').bind(me.id),
      audit(db, 'staff_sessions_revoked', { actor: me.id, target: ['staff', me.id] })
    ]);
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie('', 0) });
  }

  if (path === '/api/me' && method === 'GET') {
    const settings = await getSettings(db);
    const academy = staffAcademySummary(hasAcad ? await getAcademyRow(rawDb, academyId) : null, settings, me.role);
    return json({ me, settings: academy?.plan_code === FREE_PLAN_CODE ? { academy_name: settings.academy_name } : settings, ...(academy ? { academy } : {}) });
  }
  // V9: troca da própria senha. Limite de PW_CHANGE_MAX conferências da senha atual por conta em 15 min (vale de qualquer IP:
  // a chave é a conta). Cada tentativa RESERVA a vaga antes de calcular o hash, num único INSERT condicionado (atômico): mesmo
  // com requisições simultâneas, no máximo PW_CHANGE_MAX conferências acontecem na janela. Senha atual certa zera o contador.
  if (path === '/api/me/password' && method === 'PUT') {
    const b = await body();
    const s = await first(db, 'SELECT * FROM staff WHERE id = ?', me.id);
    const newPw = checkPassword(b.password, { email: s.email, name: s.name });   // política antes: não gasta vaga nem revela nada
    const pwKey = 'pwchange:' + me.id;
    const slot = await run(db, `INSERT INTO login_attempts (key) SELECT ? WHERE (SELECT count(*) FROM login_attempts WHERE key = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')) < ?`, pwKey, pwKey, PW_CHANGE_MAX);
    if (slot.meta?.changes !== 1) throw new HttpError(429, 'Muitas tentativas de troca de senha. Aguarde 15 minutos e tente de novo.');
    if (!safeEqual((await hashPassword(typeof b.current === 'string' ? b.current : '', s.pass_salt)).hash, s.pass_hash)) {
      // Uma linha password_change_failed só quando ESTE erro esgota o limite (não uma por tentativa).
      const used = (await first(db, "SELECT count(*) n FROM login_attempts WHERE key = ? AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-15 minutes')", pwKey)).n;
      if (used === PW_CHANGE_MAX) await audit(db, 'password_change_failed', { actor: me.id, target: ['staff', me.id], outcome: 'limit', detail: { tentativas: used, janela_min: 15 } }).run();
      bad('Senha atual incorreta.');
    }
    await run(db, 'DELETE FROM login_attempts WHERE key = ?', pwKey);   // senha atual provada: o contador volta a zero
    // Só depois de provar a senha atual (senão viraria um oráculo para adivinhá-la): a nova precisa ser diferente.
    if (safeEqual((await hashPassword(newPw, s.pass_salt)).hash, s.pass_hash)) bad('A senha nova precisa ser diferente da atual.');
    const { hash, salt } = await hashPassword(newPw);
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    // Tudo ou nada: senha, fim das outras sessões, códigos de recuperação pendentes, contador, auditoria e a sessão nova.
    await db.batch([
      db.prepare('UPDATE staff SET pass_hash = ?, pass_salt = ? WHERE id = ?').bind(hash, salt, me.id),
      db.prepare('DELETE FROM auth_sessions WHERE staff_id = ?').bind(me.id),
      db.prepare('DELETE FROM password_resets WHERE staff_id = ?').bind(me.id),
      db.prepare('DELETE FROM login_attempts WHERE key = ?').bind(pwKey),
      audit(db, 'password_changed', { actor: me.id, target: ['staff', me.id], detail: { por: 'propria_conta', sessoes_encerradas: true, codigos_de_recuperacao_invalidados: true } }),
      db.prepare('INSERT INTO auth_sessions (token_hash, staff_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), me.id, new Date(Date.now() + SESSION_DAYS * 864e5).toISOString())
    ]);
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie(token, SESSION_DAYS * 86400) });
  }

  // Estado completo para o app
  if (path === '/api/state' && method === 'GET') {
    const C = await computeAll(db);
    const [staff, settings] = await Promise.all([all(db, 'SELECT id, name, email, role, belt, active FROM staff ORDER BY name'), getSettings(db)]);
    const academy = staffAcademySummary(hasAcad ? await getAcademyRow(rawDb, academyId) : null, settings, me.role);
    const dash = await dashboard(db, C);
    if (academy?.plan_code === FREE_PLAN_CODE) {
      return json({
        me, academy, settings: { academy_name: settings.academy_name }, today: C.today,
        students: C.students.map(freeStudent), classes: C.core.classes, techniques: [],
        staff: staff.map(({ email, ...member }) => member),
        dashboard: { todays: dash.todays.map(({ lesson, ...slot }) => ({
          ...slot, lesson: lesson ? { id: lesson.id, n: lesson.n, roll_called: lesson.roll_called } : null
        })) }
      });
    }
    const cm = await classCountsMap(db);
    const classesOut = C.core.classes.map(c => attachClassMetrics(c, cm.counts, cm.enrolledIds));
    return json({
      me, settings, today: C.today, students: C.students, classes: classesOut, techniques: techniqueStats(C),
      rules: Object.values(C.core.rules), staff: me.role === 'admin' ? staff : staff.map(({ email, ...s }) => s),
      retention: { risk_days: C.core.riskDays }, dashboard: dash, labels: { skills: SKILL_LABELS, experience: EXPERIENCE, learning: LEARNING },
      ...(academy ? { academy } : {})
    });
  }

  // ---------- alunos ----------
  if (path === '/api/students' && method === 'POST') {
    const b = await body();
    if (isFree && b.notes) throw paidFeature();
    const o = await STUDENT_FIELDS(b, null);
    const id = uuid();
    const cols = Object.keys(o);
    await db.batch([
      db.prepare(`INSERT INTO students (id, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`).bind(id, ...cols.map(c => o[c])),
      audit(db, 'student_created', { actor: me.id, target: ['student', id], detail: { situacao: o.status, faixa: o.belt, graus: o.degrees } })
    ]);
    if (!isFree && o.status === 'ativo' && (await hasComm(db))) {
      await commTriggerWelcomeIfEnabled(db, env, me.id, id).catch(() => {});
    }
    return json(await studentDetail(db, id, isFree), 201);
  }
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})$/))) {
    const id = m[1];
    if (method === 'GET') {
      if (isFree) return json(await studentDetail(db, id, true));
      const [detail, crm_lead, enrollments] = await Promise.all([
        studentDetail(db, id),
        first(db, `SELECT l.id, l.name, l.converted_at, cb.name converted_by_name FROM crm_leads l LEFT JOIN staff cb ON cb.id = l.converted_by
          WHERE l.student_id = ?`, id),   // CRM-06: o interessado convertido neste aluno, se houver
        (await hasEnrollments(db))
          ? all(db, `SELECT e.id, e.class_id, e.status, e.waitlist_pos, e.notes, e.enrolled_at,
              c.name class_name, c.weekday, c.start_time, c.end_time, c.modality, c.level, c.active class_active, c.max_capacity,
              s.name instructor_name
              FROM class_enrollments e JOIN classes c ON c.id = e.class_id LEFT JOIN staff s ON s.id = c.instructor_id
              WHERE e.student_id = ? AND e.status IN ('enrolled', 'waitlist')
              ORDER BY CASE e.status WHEN 'enrolled' THEN 0 ELSE 1 END, c.weekday, c.start_time`, id)
          : Promise.resolve([])
      ]);
      // Ficha 360: o histórico de check-ins pelo portal (pedido do aluno), separado da presença oficial. Só leitura; sem o módulo, lista vazia.
      const checkins = (await hasCheckin(db))
        ? await all(db, `SELECT r.id, r.date, r.name, r.start_time, r.status, r.requested_at, r.decided_at FROM checkin_requests r WHERE r.student_id = ? ORDER BY r.date DESC, r.requested_at DESC LIMIT 30`, id)
        : [];
      return json({ ...detail, crm_lead: crm_lead || null, enrollments, checkins });
    }
    const ex = await first(db, 'SELECT * FROM students WHERE id = ?', id);
    if (!ex) throw new HttpError(404, 'Aluno não encontrado.');
    const T = ['student', id], alive = { where: 'EXISTS (SELECT 1 FROM students WHERE id = ?)', params: [id] };
    if (method === 'PUT') {
      let o;
      const b = await body();
      if (isFree && b.notes) throw paidFeature();
      try { o = await STUDENT_FIELDS(isFree ? { ...b, notes: ex.notes } : b, ex, me.role === 'admin'); }
      catch (e) { if (e instanceof HttpError && e.status === 403) await auditDenied(db, me.id, 'student_graduation_fix', 'requer_admin', T); throw e; }
      const cols = Object.keys(o);
      // Eventos (V6) no mesmo batch e ANTES do UPDATE (as condições olham o estado anterior): só nomes de campos, nunca valores
      // pessoais; situação com de/para; correção de graduação (só admin) com os valores de antes e depois (datas e contagens).
      const same = (a, b) => (a ?? null) === (b ?? null) || (a != null && b != null && String(a) === String(b));
      const campos = STUDENT_EDIT_FIELDS.filter(k => k in o && !same(o[k], ex[k]));
      const grad = GRADUATION_FIELDS.filter(k => k in o && !same(o[k], ex[k]));
      const evs = [];
      if (campos.length) evs.push(audit(db, 'student_updated', { actor: me.id, target: T, detail: { campos } }, alive));
      if (o.status !== ex.status) evs.push(audit(db, 'student_status_changed', { actor: me.id, target: T, detail: { de: ex.status, para: o.status } },
        { where: 'EXISTS (SELECT 1 FROM students WHERE id = ? AND status <> ?)', params: [id, o.status] }));
      if (grad.length) { const antes = Object.fromEntries(GRADUATION_FIELDS.map(k => [k, ex[k]])); evs.push(audit(db, 'student_graduation_corrected', { actor: me.id, target: T, detail: { antes, depois: { ...antes, ...Object.fromEntries(grad.map(k => [k, o[k]])) } } }, alive)); }
      await db.batch([...evs, db.prepare(`UPDATE students SET ${cols.map(c => c + ' = ?').join(', ')}, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`).bind(...cols.map(c => o[c]), id)]);
      return json(await studentDetail(db, id, isFree));
    }
    if (method === 'DELETE') {
      await admin('student_delete', T);
      // O preview_token só vale no corpo JSON. Na URL ele iria para logs de acesso e histórico; no cabeçalho, para logs de
      // proxy. Token (ou o parâmetro/cabeçalho, mesmo vazio) fora do corpo: recusa explícita, sem fallback, mesmo com outro no corpo.
      if (url.searchParams.has('preview_token') || req.headers.has('x-delete-preview')) {
        return json({ error: 'Envie o preview_token somente no corpo JSON da requisição (nunca na URL ou em cabeçalho). Gere uma nova prévia.', code: 'preview_token_location' }, 400);
      }
      const declared = Number(req.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > BODY_MAX) throw new HttpError(413, 'Requisição grande demais.');
      let reqBody = null;
      const rawText = await req.text().catch(() => '');
      if (rawText.trim()) {
        if (enc.encode(rawText).length > BODY_MAX) throw new HttpError(413, 'Requisição grande demais.');
        try { reqBody = JSON.parse(rawText); } catch { bad('Corpo da requisição inválido.'); }
        if (!reqBody || typeof reqBody !== 'object' || Array.isArray(reqBody)) bad('Corpo da requisição inválido.');
      }
      const tokenIn = reqBody && reqBody.preview_token !== undefined ? reqBody.preview_token : null;
      if (tokenIn === null || tokenIn === undefined || tokenIn === '') {
        return json({ error: 'Prévia de exclusão obrigatória. Gere uma prévia antes de confirmar a exclusão.', code: 'preview_required', requires_preview: true }, 400);
      }
      const parsed = parseStudentDeleteToken(tokenIn, id);
      if (!parsed) {
        return json({ error: 'Token de prévia de exclusão inválido. Gere uma nova prévia.', code: 'preview_invalid', requires_preview: true }, 400);
      }
      const staffAuth = await first(db, 'SELECT id, role, active, pass_hash FROM staff WHERE id = ?', me.id);
      if (!staffAuth || !staffAuth.active) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
      if (staffAuth.role !== 'admin') { await auditDenied(db, me.id, 'student_delete', 'requer_admin', T); throw new HttpError(403, 'Apenas o administrador pode fazer isso.'); }
      const expectedMac = await studentDeleteTokenMac(staffAuth, id, parsed.payload);
      if (!safeEqual(expectedMac, parsed.mac)) {
        return json({ error: 'Token de prévia de exclusão inválido. Gere uma nova prévia.', code: 'preview_invalid', requires_preview: true }, 400);
      }
      const nowSec = Math.floor(Date.now() / 1000);
      if (parsed.issued > nowSec + 60 || nowSec - parsed.issued > DELETE_PREVIEW_TTL_SEC) {
        return json({ error: 'A prévia de exclusão expirou. Gere uma nova prévia antes de confirmar a exclusão.', code: 'preview_expired', requires_preview: true }, 409);
      }
      const preview = parsed.counts;

      // Política A+: bloqueia exclusão se houver histórico oficial ou vínculo imutável; caso contrário valida o snapshot
      // da prévia obrigatória, limpa explicitamente registros auxiliares e exclui contas órfãs do Portal em um único batch atômico.
      const cur = await studentDeleteSnapshot(db, id);
      if (cur.blockers.length) throw new HttpError(409, studentDeleteBlockMessage(cur.blockers));
      if (!safeEqual(cur.stateHash, parsed.stateHash)) {
        return json({ error: 'O estado deste aluno mudou desde a prévia. Gere uma nova prévia antes de confirmar a exclusão.', code: 'preview_stale', requires_preview: true }, 409);
      }

      const ORPHAN = `SELECT DISTINCT l.account_id FROM portal_links l WHERE l.student_id = ? AND NOT EXISTS (SELECT 1 FROM portal_links o WHERE o.account_id = l.account_id AND o.student_id <> ? AND o.revoked_at IS NULL)`;
      const OP = [id, id];
      const finOn = await hasFin(db), aiOn = await hasAccessInvites(db);
      const AIP = aiOn ? [id, ...OP] : [];   // parâmetros da contagem de convites por link (016), quando a tabela existe
      const cond = `EXISTS (SELECT 1 FROM staff WHERE id = ? AND role = 'admin' AND active = 1)
        AND EXISTS (SELECT 1 FROM students WHERE id = ?)
        AND NOT EXISTS (SELECT 1 FROM attendance WHERE student_id = ?)
        AND NOT EXISTS (SELECT 1 FROM promotions WHERE student_id = ?)
        AND NOT EXISTS (SELECT 1 FROM skills WHERE student_id = ?)
        AND NOT EXISTS (SELECT 1 FROM skill_history WHERE student_id = ?)
        AND NOT EXISTS (SELECT 1 FROM grad_enrollments WHERE student_id = ?)
        AND NOT EXISTS (SELECT 1 FROM grad_records WHERE student_id = ?)
        AND NOT EXISTS (SELECT 1 FROM grad_evaluations WHERE student_id = ?)
        AND NOT EXISTS (SELECT 1 FROM stock_movements WHERE student_id = ?)
        AND NOT EXISTS (SELECT 1 FROM crm_leads WHERE student_id = ?)
        AND NOT EXISTS (SELECT 1 FROM checkin_requests WHERE student_id = ? AND status = 'confirmed')${finOn ? `
        AND NOT EXISTS (SELECT 1 FROM fin_subscriptions WHERE student_id = ?)
        AND NOT EXISTS (SELECT 1 FROM fin_charges WHERE student_id = ?)
        AND NOT EXISTS (SELECT 1 FROM fin_history WHERE student_id = ?)` : ''}`;
      const CP = [me.id, id, id, id, id, id, id, id, id, id, id, id, ...(finOn ? [id, id, id] : [])];

      const previewCond = ` AND (SELECT count(*) FROM checkin_requests WHERE student_id = ?) = ?
        AND (SELECT count(*) FROM crm_interactions WHERE student_id = ?) = ?
        AND (SELECT count(*) FROM crm_tasks WHERE student_id = ? AND done_at IS NULL) = ?
        AND (SELECT count(*) FROM crm_tasks WHERE student_id = ? AND done_at IS NOT NULL) = ?
        AND (SELECT count(*) FROM portal_links WHERE student_id = ?) = ?
        AND (SELECT count(*) FROM portal_accounts WHERE id IN (${ORPHAN})) = ?
        AND (SELECT count(*) FROM portal_sessions WHERE account_id IN (${ORPHAN})) = ?
        AND ((SELECT count(*) FROM portal_invites WHERE account_id IN (${ORPHAN}))${aiOn ? ` + (SELECT count(*) FROM access_invites WHERE student_id = ? OR portal_account_id IN (${ORPHAN}))` : ''}) = ?
        AND (SELECT count(*) FROM crm_leads WHERE referred_student_id = ?) = ?
        AND (SELECT count(*) FROM student_instructors WHERE student_id = ?) = ?`;
      const PP = [
        id, preview.checkins, id, preview.crm_interactions,
        id, preview.crm_tasks_open, id, preview.crm_tasks_done,
        id, preview.portal_links, ...OP, preview.portal_accounts_delete,
        ...OP, preview.portal_sessions, ...OP, ...AIP, preview.portal_invites,
        id, preview.crm_referrals, id, preview.student_instructors
      ];

      const audited = "EXISTS (SELECT 1 FROM audit_log WHERE event = 'student_deleted' AND target_type = 'student' AND target_id = ?)";
      const detailSql = `json_object(
        'presencas', 0, 'graduacoes', 0, 'avaliacoes', 0,
        'checkins', (SELECT count(*) FROM checkin_requests WHERE student_id = ?),
        'interacoes', (SELECT count(*) FROM crm_interactions WHERE student_id = ?),
        'tarefas_abertas', (SELECT count(*) FROM crm_tasks WHERE student_id = ? AND done_at IS NULL),
        'tarefas_concluidas', (SELECT count(*) FROM crm_tasks WHERE student_id = ? AND done_at IS NOT NULL),
        'portal_vinculos', (SELECT count(*) FROM portal_links WHERE student_id = ?),
        'portal_contas', (SELECT count(*) FROM portal_accounts WHERE id IN (${ORPHAN})),
        'portal_sessoes', (SELECT count(*) FROM portal_sessions WHERE account_id IN (${ORPHAN})),
        'portal_convites', (SELECT count(*) FROM portal_invites WHERE account_id IN (${ORPHAN}))${aiOn ? ` + (SELECT count(*) FROM access_invites WHERE student_id = ? OR portal_account_id IN (${ORPHAN}))` : ''},
        'indicacoes', (SELECT count(*) FROM crm_leads WHERE referred_student_id = ?),
        'professores', (SELECT count(*) FROM student_instructors WHERE student_id = ?)
      )`;
      const hasEnr = await hasEnrollments(db), hasEv = await hasEvents(db), hasCm = await hasComm(db), hasAi = await hasAccessInvites(db), hasTe = await hasTerms(db);
      const evCond = hasEv ? ' AND NOT EXISTS (SELECT 1 FROM event_results WHERE student_id = ?) AND NOT EXISTS (SELECT 1 FROM event_registrations WHERE student_id = ? AND checked_in = 1)' : '';
      const evCP = hasEv ? [id, id] : [];
      const fullCond = `${cond}${evCond}`, fullCP = [...CP, ...evCP];
      const res = await db.batch([
        // 1. Auditoria com contagens reais calculadas DENTRO da transação, antes de qualquer remoção.
        audit(db, 'student_deleted', { actor: me.id, target: T }, {
          detailSql, detailParams: [id, id, id, id, id, ...OP, ...OP, ...OP, ...AIP, id, id],
          where: `${fullCond}${previewCond}`, params: [...fullCP, ...PP]
        }),
        // 2–6. Limpeza explícita dos registros auxiliares do aluno (sem depender de ON DELETE CASCADE/SET NULL).
        ...(hasCm ? [
          db.prepare(`DELETE FROM comm_deliveries WHERE student_id = ? AND ${fullCond} AND ${audited}`).bind(id, ...fullCP, id),
          db.prepare(`UPDATE comm_deliveries SET portal_account_id = NULL WHERE portal_account_id IN (${ORPHAN}) AND ${fullCond} AND ${audited}`).bind(...OP, ...fullCP, id)
        ] : []),
        ...(hasEv ? [db.prepare(`DELETE FROM event_registrations WHERE student_id = ? AND checked_in = 0 AND ${fullCond} AND ${audited}`).bind(id, ...fullCP, id)] : []),
        ...(hasEnr ? [db.prepare(`DELETE FROM class_enrollments WHERE student_id = ? AND ${fullCond} AND ${audited}`).bind(id, ...fullCP, id)] : []),
        ...(hasTe ? [db.prepare(`DELETE FROM terms_acceptances WHERE student_id = ? AND ${fullCond} AND ${audited}`).bind(id, ...fullCP, id)] : []),
        db.prepare(`DELETE FROM checkin_requests WHERE student_id = ? AND ${fullCond} AND ${audited}`).bind(id, ...fullCP, id),
        db.prepare(`DELETE FROM crm_interactions WHERE student_id = ? AND ${fullCond} AND ${audited}`).bind(id, ...fullCP, id),
        db.prepare(`DELETE FROM crm_tasks WHERE student_id = ? AND ${fullCond} AND ${audited}`).bind(id, ...fullCP, id),
        db.prepare(`DELETE FROM student_instructors WHERE student_id = ? AND ${fullCond} AND ${audited}`).bind(id, ...fullCP, id),
        db.prepare(`UPDATE crm_leads SET referred_student_id = NULL WHERE referred_student_id = ? AND ${fullCond} AND ${audited}`).bind(id, ...fullCP, id),
        // 7–10. Limpeza explícita das contas órfãs do Portal (sessões, convites, referência em check-in de outro aluno, conta).
        db.prepare(`DELETE FROM portal_sessions WHERE account_id IN (${ORPHAN}) AND ${fullCond} AND ${audited}`).bind(...OP, ...fullCP, id),
        db.prepare(`DELETE FROM portal_invites WHERE account_id IN (${ORPHAN}) AND ${fullCond} AND ${audited}`).bind(...OP, ...fullCP, id),
        // Convites por link (016) deste aluno ou das contas órfãs: a referência de reemissão é solta antes, e os convites saem (sem CASCADE).
        ...(hasAi ? [
          db.prepare(`UPDATE access_invites SET reissued_from_id = NULL WHERE reissued_from_id IN (SELECT id FROM access_invites WHERE student_id = ? OR portal_account_id IN (${ORPHAN})) AND ${fullCond} AND ${audited}`).bind(id, ...OP, ...fullCP, id),
          db.prepare(`DELETE FROM access_invites WHERE (student_id = ? OR portal_account_id IN (${ORPHAN})) AND ${fullCond} AND ${audited}`).bind(id, ...OP, ...fullCP, id)
        ] : []),
        db.prepare(`UPDATE checkin_requests SET account_id = NULL WHERE account_id IN (${ORPHAN}) AND ${fullCond} AND ${audited}`).bind(...OP, ...fullCP, id),
        db.prepare(`DELETE FROM portal_accounts WHERE id IN (${ORPHAN}) AND ${fullCond} AND ${audited}`).bind(...OP, ...fullCP, id),
        // 11. Vínculos do Portal: remove os deste aluno e eventuais vínculos revogados das contas órfãs recém-excluídas.
        db.prepare(`DELETE FROM portal_links WHERE (student_id = ? OR NOT EXISTS (SELECT 1 FROM portal_accounts a WHERE a.id = portal_links.account_id)) AND ${fullCond} AND ${audited}`).bind(id, ...fullCP, id),
        // 12. Exclusão definitiva do aluno (último passo; changes === 1 confirma sucesso integral).
        db.prepare(`DELETE FROM students WHERE id = ? AND ${fullCond} AND ${audited}`).bind(id, ...fullCP, id)
      ]);
      if (res?.[res.length - 1]?.meta?.changes !== 1) {
        const actor = await first(db, 'SELECT role, active FROM staff WHERE id = ?', me.id);
        if (!actor || !actor.active) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
        if (actor.role !== 'admin') { await auditDenied(db, me.id, 'student_delete', 'requer_admin', T); throw new HttpError(403, 'Apenas o administrador pode fazer isso.'); }
        if (!(await first(db, 'SELECT 1 x FROM students WHERE id = ?', id))) throw new HttpError(404, 'Aluno não encontrado.');
        const bNow = await studentDeleteBlockers(db, id);
        if (bNow.length) throw new HttpError(409, studentDeleteBlockMessage(bNow));
        return json({ error: 'O estado deste aluno mudou desde a prévia. Gere uma nova prévia antes de confirmar a exclusão.', code: 'preview_stale', requires_preview: true }, 409);
      }
      return json({ ok: true });
    }
  }
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/delete-preview$/)) && method === 'GET') {
    const id = m[1];
    // Autorização ANTES da verificação de existência: impede enumeração de IDs por professores.
    await admin('student_delete', ['student', id]);
    const staffAuth = await first(db, 'SELECT id, role, active, pass_hash FROM staff WHERE id = ?', me.id);
    if (!staffAuth || !staffAuth.active) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
    if (staffAuth.role !== 'admin') { await auditDenied(db, me.id, 'student_delete', 'requer_admin', ['student', id]); throw new HttpError(403, 'Apenas o administrador pode fazer isso.'); }
    if (!(await first(db, 'SELECT 1 x FROM students WHERE id = ?', id))) throw new HttpError(404, 'Aluno não encontrado.');
    return json(await studentDeletePreview(db, id, staffAuth));
  }
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/promote$/)) && method === 'POST') {
    await promote(db, me, m[1], await body());
    return json(await studentDetail(db, m[1]), 201);
  }
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/skills$/)) && method === 'PUT') {
    const b = await body();
    const st = await first(db, 'SELECT id FROM students WHERE id = ?', m[1]);
    if (!st) throw new HttpError(404, 'Aluno não encontrado.');
    const items = Array.isArray(b.items) ? b.items : [b];
    if (!items.length) bad('Nenhuma avaliação enviada.');
    if (items.length > SKILLS_MAX) bad(`No máximo ${SKILLS_MAX} avaliações por vez.`);
    // Valida tudo em memória; depois UMA consulta confere as técnicas e 2 comandos gravam o lote inteiro (antes: 1 consulta
    // por item + 2 comandos por item). Técnica repetida no mesmo lote é recusada (antes: a última vencia, em silêncio).
    if (items.some(it => !it || typeof it !== 'object' || Array.isArray(it))) bad('Avaliação inválida.');
    const rows = items.map(it => ({ t: int(it.technique_id, 1, 1e9, 'Técnica', true), l: int(it.level, 0, 5, 'Nível', true), n: str(it.note, { max: 300, field: 'Observação' }) }));
    if (new Set(rows.map(r => r.t)).size !== rows.length) bad('A mesma técnica aparece mais de uma vez.');
    const rJson = JSON.stringify(rows);
    const found = await first(db, "SELECT count(*) n FROM techniques WHERE id IN (SELECT json_extract(value, '$.t') FROM json_each(?))", rJson);
    if (found.n !== rows.length) bad('Técnica não encontrada.');
    await db.batch([
      db.prepare(`INSERT INTO skills (student_id, technique_id, level, note, updated_by)
        SELECT ?, json_extract(value, '$.t'), json_extract(value, '$.l'), json_extract(value, '$.n'), ? FROM json_each(?) WHERE true
        ON CONFLICT (student_id, technique_id) DO UPDATE SET level = excluded.level, note = excluded.note, updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`).bind(m[1], me.id, rJson),
      db.prepare("INSERT INTO skill_history (student_id, technique_id, level, staff_id) SELECT ?, json_extract(value, '$.t'), json_extract(value, '$.l'), ? FROM json_each(?) ORDER BY key").bind(m[1], me.id, rJson)
    ]);
    return json(await studentDetail(db, m[1]));
  }

  // ---------- Portal do Aluno: administração pela equipe ----------
  // Qualquer pessoa da equipe vê a situação e emite convite. Revogar conta ou vínculo: administrador, ou quem criou há menos de 7 dias.
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/portal$/)) && method === 'GET') {
    const s = await first(db, 'SELECT id, status, birth_date FROM students WHERE id = ?', m[1]);
    if (!s) throw new HttpError(404, 'Aluno não encontrado.');
    return json(await portalStaffView(db, s, me));
  }
  // Emitir convite. Corpo: { account_id } reemite para uma conta já vinculada a este aluno (primeiro acesso ou recuperação de senha);
  // { kind, email, name? } cria a conta (ou vincula uma conta de responsável já existente) e emite. O código só aparece nesta resposta.
  // Emissão de convite por CÓDIGO (fluxo antigo): desativada. Convites são emitidos pela Gestão de Convites (/api/admin/invites, link de 72h).
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/portal\/invite$/)) && method === 'POST') throw new HttpError(410, 'O convite por código foi desativado. Use a Gestão de Convites (link de 72 horas).');
  if ((m = path.match(/^\/api\/portal\/links\/([0-9a-f-]{36})\/revoke$/)) && method === 'POST') {
    const l = await first(db, 'SELECT * FROM portal_links WHERE id = ?', m[1]);
    if (!l) throw new HttpError(404, 'Vínculo não encontrado.');
    if (l.revoked_at) throw new HttpError(409, 'Este vínculo já foi revogado.');
    await admin('portal_link_revoke', ['student', l.student_id]);
    const account = await first(db, 'SELECT id, email, kind FROM portal_accounts WHERE id = ?', l.account_id);
    const last = !(await first(db, 'SELECT 1 x FROM portal_links WHERE account_id = ? AND id <> ? AND revoked_at IS NULL', l.account_id, l.id));
    const G = 'EXISTS (SELECT 1 FROM portal_links WHERE id = ? AND revoked_at IS NULL)';
    const res = await db.batch([
      audit(db, 'portal_link_revoked', { actor: me.id, target: ['student', l.student_id], detail: { conta: l.account_id, aluno: l.student_id, vinculo: l.id, relacao: l.relation, sessoes_encerradas: last, convites_invalidados: last } }, { where: G, params: [l.id] }),
      db.prepare(`UPDATE portal_links SET revoked_at = ${nowIsoSql}, revoked_by = ? WHERE id = ? AND revoked_at IS NULL`).bind(me.id, l.id),
      db.prepare('DELETE FROM portal_sessions WHERE account_id = ? AND NOT EXISTS (SELECT 1 FROM portal_links WHERE account_id = ? AND revoked_at IS NULL)').bind(l.account_id, l.account_id),
      db.prepare(`UPDATE portal_invites SET revoked_at = ${nowIsoSql} WHERE account_id = ? AND used_at IS NULL AND revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM portal_links WHERE account_id = ? AND revoked_at IS NULL)`).bind(l.account_id, l.account_id),
      ...((account && await hasAccessInvites(db)) ? [revokePendingInvites(db, me.id,
        "target_role = ? AND lower(email) = lower(?) AND ((kind = 'entry' AND student_id = ?) OR (kind = 'recovery' AND NOT EXISTS (SELECT 1 FROM portal_links WHERE account_id = ? AND revoked_at IS NULL)))",
        account.kind, account.email, l.student_id, l.account_id)] : [])
    ]);
    if (res[1].meta?.changes !== 1) throw new HttpError(409, 'Este vínculo já foi revogado.');
    return json({ ok: true });
  }
  // Desativar a conta do portal: todos os vínculos revogados, sessões encerradas e convite pendente invalidado, de uma vez.
  if ((m = path.match(/^\/api\/portal\/accounts\/([0-9a-f-]{36})\/revoke$/)) && method === 'POST') {
    const a = await first(db, 'SELECT * FROM portal_accounts WHERE id = ?', m[1]);
    if (!a) throw new HttpError(404, 'Conta do portal não encontrada.');
    if (a.active !== 1) throw new HttpError(409, 'Esta conta do portal já está desativada.');
    await admin('portal_account_revoke');
    const links = (await first(db, 'SELECT count(*) n FROM portal_links WHERE account_id = ? AND revoked_at IS NULL', a.id)).n;
    const res = await db.batch([
      audit(db, 'portal_account_revoked', { actor: me.id, detail: { conta: a.id, tipo: a.kind, vinculos_revogados: links, sessoes_encerradas: true, convites_invalidados: true } },
        { where: 'EXISTS (SELECT 1 FROM portal_accounts WHERE id = ? AND active = 1)', params: [a.id] }),
      db.prepare('UPDATE portal_accounts SET active = 0 WHERE id = ? AND active = 1').bind(a.id),
      db.prepare(`UPDATE portal_links SET revoked_at = ${nowIsoSql}, revoked_by = ? WHERE account_id = ? AND revoked_at IS NULL`).bind(me.id, a.id),
      db.prepare('DELETE FROM portal_sessions WHERE account_id = ?').bind(a.id),
      db.prepare(`UPDATE portal_invites SET revoked_at = ${nowIsoSql} WHERE account_id = ? AND used_at IS NULL AND revoked_at IS NULL`).bind(a.id),
      // Links (72h) pendentes desta conta ou deste e-mail também caem: nenhum convite antigo reativa a conta desativada.
      ...((await hasAccessInvites(db)) ? [revokePendingInvites(db, me.id, 'target_role = ? AND (portal_account_id = ? OR lower(email) = lower(?))', a.kind, a.id, a.email)] : [])
    ]);
    if (res[1].meta?.changes !== 1) throw new HttpError(409, 'Esta conta do portal já está desativada.');
    return json({ ok: true });
  }

  // ---------- Diário de Aulas (equipe) ----------
  // Escrever o diário de uma aula: administrador, ou o professor da aula / quem a registrou. Editar um diário já salvo: administrador,
  // ou quem o escreveu há menos de 7 dias (mesma regra de editar chamada). Só aulas que já aconteceram (data até hoje).
  const journalAccess = (l, j) => me.role === 'admin' ? true
    : j ? (j.created_by === me.id && Date.now() - Date.parse(j.created_at) < 7 * 864e5)
    : (l.instructor_id === me.id || l.created_by === me.id);
  if (path === '/api/journal' && method === 'GET') {
    const q = url.searchParams, today = todayStr();
    const from = q.get('from') || addDays(today, -30), to = q.get('to') || today;
    const classIdF = q.get('class_id') || '';
    if (!isDate(from) || !isDate(to) || to < from) bad('Período inválido.');
    if (dnum(to) - dnum(from) >= 92) bad('Consulte no máximo 92 dias por vez.');
    const where = ['l.date BETWEEN ? AND ?', 'l.date <= ?'];
    const params = [from, to, today];
    if (classIdF) { where.push('l.class_id = ?'); params.push(classIdF); }
    if (me.role !== 'admin' && q.get('mine') === '1') {
      where.push('(l.instructor_id = ? OR l.created_by = ? OR c.instructor_id = ? OR (l.instructor_id IS NULL AND c.instructor_id IS NULL))');
      params.push(me.id, me.id, me.id);
    }
    const rows = await all(db, `SELECT l.id, l.class_id, l.date, l.start_time, l.end_time, l.modality, l.instructor_id, l.created_by, c.name class_name, s.name instructor_name,
        (SELECT count(*) FROM attendance a WHERE a.lesson_id = l.id) present, j.content j_content, j.movements j_movements, j.published, j.updated_at j_updated, j.created_by j_by, j.created_at j_at
      FROM lessons l LEFT JOIN classes c ON c.id = l.class_id LEFT JOIN staff s ON s.id = l.instructor_id LEFT JOIN lesson_journal j ON j.lesson_id = l.id
      WHERE ${where.join(' AND ')} ORDER BY l.date DESC, l.start_time DESC LIMIT 500`, ...params);
    return json({ from, to, items: rows.map(r => ({ id: r.id, class_id: r.class_id || null, date: r.date, start_time: r.start_time, end_time: r.end_time, modality: r.modality, name: r.class_name || 'Aula avulsa',
      instructor: r.instructor_name, present: r.present,
      journal: r.j_updated ? { content: r.j_content || '', movements: JSON.parse(r.j_movements || '[]'), published: r.published === 1, updated_at: r.j_updated } : null,
      can_edit: journalAccess(r, r.j_updated ? { created_by: r.j_by, created_at: r.j_at } : null) })) });
  }
  if ((m = path.match(/^\/api\/professor\/classes\/([0-9a-f-]{36})\/radar$/)) && method === 'GET') {
    const cid = m[1];
    const cls = await first(db, 'SELECT id, name, weekday, start_time, end_time, modality, instructor_id FROM classes WHERE id = ?', cid);
    if (!cls) throw new HttpError(404, 'Turma não encontrada.');
    if (me.role !== 'admin' && cls.instructor_id && cls.instructor_id !== me.id) {
      throw new HttpError(403, 'Acesso restrito às turmas sob sua responsabilidade.');
    }
    const hasEnroll = !!(await first(db, "SELECT 1 x FROM sqlite_master WHERE type = 'table' AND name = 'class_enrollments'"));
    const idSet = new Set();
    if (hasEnroll) {
      const enr = await all(db, "SELECT student_id FROM class_enrollments WHERE class_id = ? AND status = 'enrolled'", cid);
      for (const r of enr) idSet.add(r.student_id);
    }
    const attRows = await all(db, 'SELECT DISTINCT a.student_id FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE l.class_id = ?', cid);
    for (const r of attRows) idSet.add(r.student_id);
    const C = await computeAll(db);
    const officialByStu = new Map();
    // Presenças oficiais NESTA turma (chamadas das aulas dela), não a soma de todas as turmas do aluno.
    const counts = await all(db, 'SELECT a.student_id, count(*) n FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE l.class_id = ? GROUP BY a.student_id', cid);
    for (const r of counts) officialByStu.set(r.student_id, r.n);
    const students = C.students
      .filter(s => idSet.has(s.id) && s.status !== 'inativo')
      .map(s => {
        const m_ = s.metrics || {};
        const official = officialByStu.get(s.id) || 0;
        const readiness_status = m_.ready ? 'pronto' : ((m_.progress || 0) >= 70 ? 'acompanhar' : 'em_evolucao');
        return {
          id: s.id,
          name: s.name,
          belt: s.belt,
          degrees: s.degrees,
          official_attendances: official,
          progress: m_.progress || 0,
          ready: !!m_.ready,
          next: m_.next || null,
          readiness_status
        };
      })
      .sort((a, b) => Number(b.ready) - Number(a.ready) || b.progress - a.progress || a.name.localeCompare(b.name));
    return json({ class: cls, students });
  }
  if ((m = path.match(/^\/api\/lessons\/([0-9a-f-]{36})\/journal$/)) && (method === 'GET' || method === 'PUT')) {
    const l = await first(db, `SELECT l.*, c.name class_name, s.name instructor_name, (SELECT count(*) FROM attendance a WHERE a.lesson_id = l.id) present
      FROM lessons l LEFT JOIN classes c ON c.id = l.class_id LEFT JOIN staff s ON s.id = l.instructor_id WHERE l.id = ?`, m[1]);
    if (!l) throw new HttpError(404, 'Aula não encontrada.');
    const j = await first(db, 'SELECT * FROM lesson_journal WHERE lesson_id = ?', l.id);
    const lessonOut = { id: l.id, date: l.date, start_time: l.start_time, end_time: l.end_time, modality: l.modality, name: l.class_name || 'Aula avulsa', instructor: l.instructor_name, present: l.present };
    const out = async () => {
      const jj = await first(db, 'SELECT * FROM lesson_journal WHERE lesson_id = ?', l.id);
      const tids = jj ? (await all(db, 'SELECT technique_id FROM lesson_journal_techniques WHERE lesson_id = ?', l.id)).map(r => r.technique_id) : [];
      const present_students = await all(db, 'SELECT s.id, s.name, s.belt, s.degrees FROM attendance a JOIN students s ON s.id = a.student_id WHERE a.lesson_id = ? ORDER BY s.name', l.id);
      return { lesson: lessonOut, can_edit: journalAccess(l, jj), present_students, lesson_technique_ids: (await all(db, 'SELECT technique_id FROM lesson_techniques WHERE lesson_id = ?', l.id)).map(r => r.technique_id),
        journal: jj ? { content: jj.content, objective: jj.objective, guidance: jj.guidance, movements: JSON.parse(jj.movements || '[]'), technique_ids: tids,
          published: jj.published === 1, published_at: jj.published_at, updated_at: jj.updated_at } : null };
    };
    if (method === 'GET') return json(await out());
    const b = journalBody(await body());
    if (l.date > todayStr()) throw new HttpError(409, 'O diário é da aula que já aconteceu. Esta aula ainda não chegou.');
    if (!journalAccess(l, j)) {
      await auditDenied(db, me.id, 'journal_save', 'autoria_ou_prazo', ['lesson', l.id]);
      throw new HttpError(403, j ? 'Só o administrador edita o diário escrito por outra pessoa ou com 7 dias ou mais.' : 'Só o professor da aula, quem a registrou ou o administrador escreve este diário.');
    }
    if (b.technique_ids.length) {
      const n = (await first(db, 'SELECT count(*) n FROM techniques WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(b.technique_ids))).n;
      if (n !== b.technique_ids.length) bad('Alguma técnica não existe no catálogo.');
    }
    const pubAt = b.published ? (j && j.published === 1 ? j.published_at : new Date().toISOString()) : null;
    await db.batch([
      j ? db.prepare(`UPDATE lesson_journal SET content = ?, objective = ?, guidance = ?, movements = ?, published = ?, published_at = ?, updated_by = ?, updated_at = ${nowIsoSql} WHERE lesson_id = ?`)
          .bind(b.content, b.objective, b.guidance, JSON.stringify(b.movements), b.published ? 1 : 0, pubAt, me.id, l.id)
        : db.prepare('INSERT INTO lesson_journal (lesson_id, content, objective, guidance, movements, published, published_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(l.id, b.content, b.objective, b.guidance, JSON.stringify(b.movements), b.published ? 1 : 0, pubAt, me.id, me.id),
      db.prepare('DELETE FROM lesson_journal_techniques WHERE lesson_id = ?').bind(l.id),
      db.prepare('INSERT INTO lesson_journal_techniques (lesson_id, technique_id) SELECT ?, value FROM json_each(?)').bind(l.id, JSON.stringify(b.technique_ids)),
      audit(db, 'journal_saved', { actor: me.id, target: ['lesson', l.id], detail: { aula: l.id, novo: !j, publicado: b.published, tecnicas: b.technique_ids.length, movimentos: b.movements.length } })
    ]);
    return json(await out());
  }
  if ((m = path.match(/^\/api\/promotions\/([0-9a-f-]{36})$/)) && method === 'DELETE') {
    const p = await first(db, 'SELECT * FROM promotions WHERE id = ?', m[1]);
    if (!p) throw new HttpError(404, 'Graduação não encontrada.');
    await ownRecent(p.staff_id, p.created_at, 'graduações', 'promotion_undo', ['promotion', p.id]);
    const latest = await first(db, 'SELECT id FROM promotions WHERE student_id = ? ORDER BY date DESC, created_at DESC LIMIT 1', p.student_id);
    if (latest.id !== p.id) bad('Só é possível desfazer a graduação mais recente do aluno.');
    await db.batch([
      // A graduação desfeita (de/para dela). Só se ainda existe no batch: dois "desfazer" simultâneos geram um evento.
      audit(db, 'promotion_undone', { actor: me.id, target: ['promotion', p.id], detail: { aluno: p.student_id, tipo: p.kind, de_faixa: p.from_belt, de_graus: p.from_degrees, para_faixa: p.to_belt, para_graus: p.to_degrees } },
        { where: 'EXISTS (SELECT 1 FROM promotions WHERE id = ?)', params: [p.id] }),
      db.prepare(`UPDATE students SET belt = ?, degrees = ?, belt_since = ?, degree_since = ?, imported_classes_belt = ?, imported_classes_degree = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?`)
        .bind(p.from_belt, p.from_degrees, p.from_belt_since, p.from_degree_since, p.from_imported_belt, p.from_imported_degree, p.student_id),
      db.prepare('DELETE FROM promotions WHERE id = ?').bind(p.id)
    ]);
    return json(await studentDetail(db, p.student_id));
  }

  // ---------- turmas / horários e matrículas (migração 012) ----------
  if (path === '/api/classes' && method === 'GET') {
    const activeP = url.searchParams.get('active');
    const modP = url.searchParams.get('modality');
    const instP = url.searchParams.get('instructor_id');
    const wdP = url.searchParams.get('weekday');
    const qP = (url.searchParams.get('q') || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const [rows, cm] = await Promise.all([
      all(db, 'SELECT c.*, s.name instructor_name FROM classes c LEFT JOIN staff s ON s.id = c.instructor_id ORDER BY c.weekday, c.start_time, c.name'),
      classCountsMap(db)
    ]);
    let items = rows.map(c => attachClassMetrics(c, cm.counts));
    if (activeP === '1' || activeP === '0') items = items.filter(c => c.active === Number(activeP));
    if (modP && ['gi', 'nogi', 'livre'].includes(modP)) items = items.filter(c => c.modality === modP);
    if (instP && UUID_RE.test(instP)) items = items.filter(c => c.instructor_id === instP);
    if (wdP !== null && wdP !== '' && /^[0-6]$/.test(wdP)) items = items.filter(c => c.weekday === Number(wdP));
    if (qP) {
      const normQ = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      items = items.filter(c => normQ(c.name).includes(qP) || normQ(c.instructor_name).includes(qP));
    }
    const activeAll = rows.map(c => attachClassMetrics(c, cm.counts)).filter(c => c.active === 1);
    const summary = {
      total_active: activeAll.length,
      total_enrolled: activeAll.reduce((t, c) => t + c.enrolled_count, 0),
      total_waitlist: activeAll.reduce((t, c) => t + c.waitlist_count, 0),
      spots_available: activeAll.reduce((t, c) => t + (c.spots_left ?? 0), 0),
      full_classes: activeAll.filter(c => c.is_full).length
    };
    return json({ items, summary, capabilities: { enrollments: await hasEnrollments(db) } });
  }
  if (path === '/api/classes' && method === 'POST') {
    const o = CLASS_FIELDS(await body()); await instructorExists(db, o.instructor_id);
    await checkClassInstructorConflict(db, o);
    const id = uuid(), ext = await hasEnrollments(db);
    await db.batch([
      ext
        ? db.prepare('INSERT INTO classes (id, name, weekday, start_time, end_time, level, modality, instructor_id, active, max_capacity) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(id, o.name, o.weekday, o.start_time, o.end_time, o.level, o.modality, o.instructor_id, o.active, o.max_capacity)
        : db.prepare('INSERT INTO classes (id, name, weekday, start_time, end_time, level, modality, instructor_id, active) VALUES (?,?,?,?,?,?,?,?,?)').bind(id, o.name, o.weekday, o.start_time, o.end_time, o.level, o.modality, o.instructor_id, o.active),
      audit(db, 'class_created', { actor: me.id, target: ['class', id], detail: { dia: o.weekday, inicio: o.start_time, fim: o.end_time, nivel: o.level, modalidade: o.modality, ativa: o.active, instrutor: o.instructor_id } })
    ]);
    const row = await first(db, 'SELECT * FROM classes WHERE id = ?', id);
    return json(attachClassMetrics(row, new Map()), 201);
  }
  if ((m = path.match(/^\/api\/classes\/([0-9a-f-]{36})$/))) {
    if (method === 'GET') return json(await classDetailView(db, m[1]));
    const ex = await first(db, 'SELECT * FROM classes WHERE id = ?', m[1]);
    if (!ex) throw new HttpError(404, 'Turma não encontrada.');
    const T = ['class', ex.id], alive = { where: 'EXISTS (SELECT 1 FROM classes WHERE id = ?)', params: [ex.id] };
    if (method === 'PUT') {
      const o = CLASS_FIELDS(await body()); await instructorExists(db, o.instructor_id);
      await checkClassInstructorConflict(db, o, ex.id);
      const ext = await hasEnrollments(db);
      if (ext && o.max_capacity !== null) {
        const curEnr = (await first(db, "SELECT count(*) n FROM class_enrollments WHERE class_id = ? AND status = 'enrolled'", ex.id)).n;
        if (o.max_capacity < curEnr) throw new HttpError(409, `Esta turma já tem ${curEnr} aluno${curEnr === 1 ? '' : 's'} matriculado${curEnr === 1 ? '' : 's'}. Cancele matrículas antes de reduzir a capacidade para ${o.max_capacity}.`);
      }
      const timeChanged = o.weekday !== ex.weekday || o.start_time !== ex.start_time || o.end_time !== ex.end_time || (o.active === 1 && ex.active === 0);
      if (timeChanged) await checkClassStudentsConflict(db, ex.id, o);
      const campos = (ext ? CLASS_EDIT_FIELDS : CLASS_EDIT_FIELDS.filter(k => k !== 'max_capacity')).filter(k => (o[k] ?? null) !== (ex[k] ?? null));
      await db.batch([
        ext
          ? db.prepare('UPDATE classes SET name=?, weekday=?, start_time=?, end_time=?, level=?, modality=?, instructor_id=?, active=?, max_capacity=? WHERE id=?').bind(o.name, o.weekday, o.start_time, o.end_time, o.level, o.modality, o.instructor_id, o.active, o.max_capacity, m[1])
          : db.prepare('UPDATE classes SET name=?, weekday=?, start_time=?, end_time=?, level=?, modality=?, instructor_id=?, active=? WHERE id=?').bind(o.name, o.weekday, o.start_time, o.end_time, o.level, o.modality, o.instructor_id, o.active, m[1]),
        ...(campos.length ? [audit(db, 'class_updated', { actor: me.id, target: T, detail: { campos } }, alive)] : [])
      ]);
      const schedChanged = o.active === 1 && ex.active === 1 && (o.weekday !== ex.weekday || o.start_time !== ex.start_time || o.end_time !== ex.end_time);
      if (schedChanged && (await hasComm(db))) {
        await commTriggerScheduleChangeIfEnabled(db, env, me.id, m[1], ex, o).catch(() => {});
      }
      const [row, cm] = await Promise.all([first(db, 'SELECT * FROM classes WHERE id = ?', m[1]), classCountsMap(db)]);
      return json(attachClassMetrics(row, cm.counts));
    }
    if (method === 'DELETE') {
      await admin('class_delete', T);
      await db.batch([audit(db, 'class_deleted', { actor: me.id, target: T }, alive), db.prepare('DELETE FROM classes WHERE id = ?').bind(ex.id)]);
      return json({ ok: true });
    }
  }
  // Matrículas e lista de espera por turma (migração 012)
  if ((m = path.match(/^\/api\/classes\/([0-9a-f-]{36})\/enrollments$/))) {
    if (!(await hasEnrollments(db))) throw new HttpError(501, 'Gestão de matrículas ainda não está disponível nesta instalação.');
    const classId = m[1];
    if (method === 'GET') return json(await classDetailView(db, classId));
    if (method === 'POST') {
      const b = await body();
      const studentId = idOf(b.student_id, 'Aluno', true);
      const allowWaitlist = flag(b.allow_waitlist, 'Lista de espera', 0) === 1;
      const notes = str(b.notes, { max: 300, field: 'Observação' });
      const [cls, stu, existing] = await Promise.all([
        first(db, 'SELECT * FROM classes WHERE id = ?', classId),
        first(db, 'SELECT id, name, status FROM students WHERE id = ?', studentId),
        first(db, "SELECT id, status FROM class_enrollments WHERE class_id = ? AND student_id = ? AND status IN ('enrolled', 'waitlist')", classId, studentId)
      ]);
      if (!cls) throw new HttpError(404, 'Turma não encontrada.');
      if (!cls.active) throw new HttpError(409, 'Turma desativada não aceita novas matrículas.');
      if (!stu) throw new HttpError(404, 'Aluno não encontrado.');
      if (stu.status !== 'ativo') throw new HttpError(409, 'Apenas alunos ativos podem ser matriculados em turmas.');
      if (existing) throw new HttpError(409, existing.status === 'enrolled' ? 'Este aluno já está matriculado nesta turma.' : 'Este aluno já está na lista de espera desta turma.');
      const clash = await first(db, `SELECT c2.id, c2.name, c2.start_time, c2.end_time FROM class_enrollments e2
        JOIN classes c2 ON c2.id = e2.class_id
        WHERE e2.student_id = ? AND e2.status = 'enrolled' AND c2.active = 1 AND c2.id <> ? AND c2.weekday = ? AND c2.start_time < ? AND c2.end_time > ? LIMIT 1`,
        studentId, classId, cls.weekday, cls.end_time, cls.start_time);
      if (clash) throw new HttpError(409, `Conflito de horário: este aluno já está matriculado em ${clash.name} (${clash.start_time}–${clash.end_time}).`);

      // Inserção atômica de matrícula: valida turma ativa, aluno ativo, ausência de conflito e capacidade disponível dentro da mesma transação.
      const eid = uuid();
      const validRefs = "EXISTS (SELECT 1 FROM classes WHERE id = ? AND active = 1) AND EXISTS (SELECT 1 FROM students WHERE id = ? AND status = 'ativo')";
      const noConflict = `NOT EXISTS (SELECT 1 FROM class_enrollments e2 JOIN classes c2 ON c2.id = e2.class_id
        WHERE e2.student_id = ? AND e2.status = 'enrolled' AND c2.active = 1 AND c2.id <> ? AND c2.weekday = ? AND c2.start_time < ? AND c2.end_time > ?)`;
      const hasSlot = "((SELECT max_capacity FROM classes WHERE id = ?) IS NULL OR (SELECT count(*) FROM class_enrollments WHERE class_id = ? AND status = 'enrolled') < (SELECT max_capacity FROM classes WHERE id = ?))";
      const created = 'EXISTS (SELECT 1 FROM class_enrollments WHERE id = ?)';
      let res;
      try {
        res = await db.batch([
          db.prepare(`INSERT INTO class_enrollments (id, class_id, student_id, status, waitlist_pos, notes, enrolled_by)
            SELECT ?, ?, ?, 'enrolled', NULL, ?, ?
            WHERE ${validRefs} AND ${noConflict} AND ${hasSlot}`).bind(
            eid, classId, studentId, notes, me.id,
            classId, studentId,
            studentId, classId, cls.weekday, cls.end_time, cls.start_time,
            classId, classId, classId
          ),
          audit(db, 'class_enrollment_created', { actor: me.id, target: ['class', classId], detail: { matricula: eid, aluno: studentId } }, { where: created, params: [eid] })
        ]);
      } catch (e) {
        if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, 'Este aluno já possui vínculo ativo nesta turma.');
        throw e;
      }
      if (res?.[0]?.meta?.changes === 1) {
        const detail = await classDetailView(db, classId);
        return json({ enrollment: detail.enrolled.find(x => x.id === eid), ...detail }, 201);
      }
      // Se não inseriu: confere se a turma lotou (inclusive por corrida concorrente) ou se houve conflito de horário concorrente.
      const clashNow = await first(db, `SELECT c2.name, c2.start_time, c2.end_time FROM class_enrollments e2 JOIN classes c2 ON c2.id = e2.class_id
        WHERE e2.student_id = ? AND e2.status = 'enrolled' AND c2.active = 1 AND c2.id <> ? AND c2.weekday = ? AND c2.start_time < ? AND c2.end_time > ? LIMIT 1`,
        studentId, classId, cls.weekday, cls.end_time, cls.start_time);
      if (clashNow) throw new HttpError(409, `Conflito de horário: este aluno já está matriculado em ${clashNow.name} (${clashNow.start_time}–${clashNow.end_time}).`);
      const clsNow = await first(db, 'SELECT active, max_capacity FROM classes WHERE id = ?', classId);
      if (!clsNow || !clsNow.active) throw new HttpError(409, 'Turma desativada não aceita novas matrículas.');
      if (!allowWaitlist) {
        return json({ error: 'Turma lotada. Você pode adicionar o aluno à lista de espera.', code: 'class_full', waitlist_available: true }, 409);
      }
      // Entra na lista de espera em posição FIFO atômica.
      const wid = uuid();
      try {
        const wres = await db.batch([
          db.prepare(`INSERT INTO class_enrollments (id, class_id, student_id, status, waitlist_pos, notes, enrolled_by)
            SELECT ?, ?, ?, 'waitlist', COALESCE((SELECT max(waitlist_pos) FROM class_enrollments WHERE class_id = ? AND status = 'waitlist'), 0) + 1, ?, ?
            WHERE ${validRefs} AND ${noConflict}`).bind(
            wid, classId, studentId, classId, notes, me.id,
            classId, studentId,
            studentId, classId, cls.weekday, cls.end_time, cls.start_time
          ),
          audit(db, 'class_enrollment_waitlisted', { actor: me.id, target: ['class', classId] }, {
            detailSql: "json_object('matricula', ?, 'aluno', ?, 'posicao', (SELECT waitlist_pos FROM class_enrollments WHERE id = ?))",
            detailParams: [wid, studentId, wid],
            where: 'EXISTS (SELECT 1 FROM class_enrollments WHERE id = ?)', params: [wid]
          })
        ]);
        if (wres?.[0]?.meta?.changes !== 1) throw new HttpError(409, 'Não foi possível incluir o aluno na lista de espera. Atualize e tente novamente.');
      } catch (e) {
        if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, 'Este aluno já possui vínculo ativo nesta turma.');
        throw e;
      }
      const detail = await classDetailView(db, classId);
      return json({ enrollment: detail.waitlist.find(x => x.id === wid), ...detail }, 201);
    }
    throw new HttpError(405, 'Método não permitido.');
  }
  if ((m = path.match(/^\/api\/classes\/([0-9a-f-]{36})\/enrollments\/([0-9a-f-]{36})\/(cancel|promote)$/))) {
    if (method !== 'POST') throw new HttpError(405, 'Método não permitido.');
    if (!(await hasEnrollments(db))) throw new HttpError(501, 'Gestão de matrículas ainda não está disponível nesta instalação.');
    const [, classId, eid, action] = m;
    const [cls, enr] = await Promise.all([
      first(db, 'SELECT * FROM classes WHERE id = ?', classId),
      first(db, 'SELECT * FROM class_enrollments WHERE id = ? AND class_id = ?', eid, classId)
    ]);
    if (!cls) throw new HttpError(404, 'Turma não encontrada.');
    if (!enr) throw new HttpError(404, 'Matrícula não encontrada nesta turma.');
    if (action === 'cancel') {
      if (enr.status === 'cancelled') throw new HttpError(409, 'Esta matrícula já foi cancelada.');
      let b = {}; try { b = await body(); } catch { b = {}; }
      const promoteNext = flag(b.promote_waitlist, 'Promover lista de espera', 0) === 1;
      const activeCond = "EXISTS (SELECT 1 FROM class_enrollments WHERE id = ? AND class_id = ? AND status IN ('enrolled', 'waitlist'))";
      const cres = await db.batch([
        audit(db, 'class_enrollment_cancelled', { actor: me.id, target: ['class', classId], detail: { matricula: enr.id, aluno: enr.student_id, de: enr.status } }, { where: activeCond, params: [enr.id, classId] }),
        db.prepare("UPDATE class_enrollments SET status = 'cancelled', waitlist_pos = NULL, cancelled_by = ?, cancelled_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ? AND class_id = ? AND status IN ('enrolled', 'waitlist')").bind(me.id, enr.id, classId)
      ]);
      if (cres?.[1]?.meta?.changes !== 1) throw new HttpError(409, 'Esta matrícula já foi alterada. Atualize a turma.');
      let promoted = null;
      if (enr.status === 'enrolled' && promoteNext && cls.active) {
        const candidates = await all(db, `SELECT e.id, e.student_id FROM class_enrollments e JOIN students s ON s.id = e.student_id
          WHERE e.class_id = ? AND e.status = 'waitlist' AND s.status = 'ativo' ORDER BY e.waitlist_pos ASC, e.enrolled_at ASC LIMIT 20`, classId);
        for (const cand of candidates) {
          const hasSlot = "((SELECT max_capacity FROM classes WHERE id = ?) IS NULL OR (SELECT count(*) FROM class_enrollments WHERE class_id = ? AND status = 'enrolled') < (SELECT max_capacity FROM classes WHERE id = ?))";
          const noConflict = `NOT EXISTS (SELECT 1 FROM class_enrollments e2 JOIN classes c2 ON c2.id = e2.class_id
            WHERE e2.student_id = ? AND e2.status = 'enrolled' AND c2.active = 1 AND c2.id <> ? AND c2.weekday = ? AND c2.start_time < ? AND c2.end_time > ?)`;
          const pres = await db.batch([
            db.prepare(`UPDATE class_enrollments SET status = 'enrolled', waitlist_pos = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
              WHERE id = ? AND class_id = ? AND status = 'waitlist' AND ${hasSlot} AND ${noConflict}`).bind(
              cand.id, classId, classId, classId, classId, cand.student_id, classId, cls.weekday, cls.end_time, cls.start_time
            ),
            audit(db, 'class_enrollment_promoted', { actor: me.id, target: ['class', classId], detail: { matricula: cand.id, aluno: cand.student_id, automatica: true } }, {
              where: "EXISTS (SELECT 1 FROM class_enrollments WHERE id = ? AND status = 'enrolled')", params: [cand.id]
            })
          ]);
          if (pres?.[0]?.meta?.changes === 1) { promoted = cand.id; break; }
        }
      }
      const detail = await classDetailView(db, classId);
      return json({ ok: true, cancelled_id: enr.id, promoted: promoted ? detail.enrolled.find(x => x.id === promoted) || null : null, ...detail });
    }
    // action === 'promote'
    if (enr.status !== 'waitlist') throw new HttpError(409, enr.status === 'enrolled' ? 'Este aluno já está matriculado.' : 'Esta inscrição já foi cancelada.');
    if (!cls.active) throw new HttpError(409, 'Turma desativada não aceita promoções da lista de espera.');
    const stu = await first(db, 'SELECT id, status FROM students WHERE id = ?', enr.student_id);
    if (!stu || stu.status !== 'ativo') throw new HttpError(409, 'Apenas alunos ativos podem ser promovidos da lista de espera.');
    const clash = await first(db, `SELECT c2.name, c2.start_time, c2.end_time FROM class_enrollments e2 JOIN classes c2 ON c2.id = e2.class_id
      WHERE e2.student_id = ? AND e2.status = 'enrolled' AND c2.active = 1 AND c2.id <> ? AND c2.weekday = ? AND c2.start_time < ? AND c2.end_time > ? LIMIT 1`,
      enr.student_id, classId, cls.weekday, cls.end_time, cls.start_time);
    if (clash) throw new HttpError(409, `Conflito de horário: este aluno já está matriculado em ${clash.name} (${clash.start_time}–${clash.end_time}).`);
    const hasSlot = "((SELECT max_capacity FROM classes WHERE id = ?) IS NULL OR (SELECT count(*) FROM class_enrollments WHERE class_id = ? AND status = 'enrolled') < (SELECT max_capacity FROM classes WHERE id = ?))";
    const noConflict = `NOT EXISTS (SELECT 1 FROM class_enrollments e2 JOIN classes c2 ON c2.id = e2.class_id
      WHERE e2.student_id = ? AND e2.status = 'enrolled' AND c2.active = 1 AND c2.id <> ? AND c2.weekday = ? AND c2.start_time < ? AND c2.end_time > ?)`;
    const pres = await db.batch([
      db.prepare(`UPDATE class_enrollments SET status = 'enrolled', waitlist_pos = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now')
        WHERE id = ? AND class_id = ? AND status = 'waitlist' AND ${hasSlot} AND ${noConflict}`).bind(
        enr.id, classId, classId, classId, classId, enr.student_id, classId, cls.weekday, cls.end_time, cls.start_time
      ),
      audit(db, 'class_enrollment_promoted', { actor: me.id, target: ['class', classId], detail: { matricula: enr.id, aluno: enr.student_id, automatica: false } }, {
        where: "EXISTS (SELECT 1 FROM class_enrollments WHERE id = ? AND status = 'enrolled')", params: [enr.id]
      })
    ]);
    if (pres?.[0]?.meta?.changes !== 1) throw new HttpError(409, 'Não há vaga disponível nesta turma.');
    const detail = await classDetailView(db, classId);
    return json({ ok: true, enrollment: detail.enrolled.find(x => x.id === enr.id), ...detail });
  }

  // ---------- aulas e chamada ----------
  // Agenda V1 (leitura): qualquer pessoa da equipe logada, como a lista de aulas.
  if (path === '/api/agenda' && method === 'GET') {
    const from = url.searchParams.get('from'), to = url.searchParams.get('to');
    if (!isDate(from) || !isDate(to) || to < from) bad('Período inválido.');
    if (dnum(to) - dnum(from) >= AGENDA_MAX_DAYS) bad(`A agenda mostra no máximo ${AGENDA_MAX_DAYS} dias por vez.`);
    return json(await agenda(db, from, to));
  }
  // Cancelamento, feriado e reposição (Agenda V1, depende da migração 004: sem a tabela, 501). Nada é apagado: cancelar grava uma exceção
  // à parte; restaurar a encerra (o registro fica). Regras de acesso REUSADAS: aula gravada = autor + prazo ou admin (como editar/excluir
  // chamada); turma da grade e feriado = só admin (como editar horários).
  if (path === '/api/agenda/exceptions' || /^\/api\/agenda\/exceptions\/[0-9a-f-]{36}\/(restore|makeup)$/.test(path)) {
    if (method !== 'POST') throw new HttpError(405, 'Método não permitido.');
    if (!(await hasAgendaExt(db))) throw new HttpError(501, 'Cancelamento de aulas ainda não está disponível nesta instalação.');
    const noDup = e => { if (/UNIQUE|FOREIGN KEY/.test(String(e && e.message))) throw new HttpError(409, 'Esta aula já está cancelada ou mudou. Atualize a agenda.'); if (/conflito_professor/.test(String(e && e.message))) throw new HttpError(409, 'O professor já tem aula neste horário.'); throw e; };
    const evFields = x => ({ excecao: x.id, tipo: x.kind, data: x.date, turma: x.class_id, aula: x.lesson_id });
    const evTarget = x => x.lesson_id ? ['lesson', x.lesson_id] : x.class_id ? ['class', x.class_id] : null;
    // Quem pode agir sobre uma exceção existente (restaurar, marcar reposição).
    const guard = async x => {
      if (x.kind === 'holiday') return admin('agenda_holiday');
      if (!x.lesson_id) return admin('lesson_cancel', ['class', x.class_id]);
      const l = await first(db, 'SELECT id, created_by, created_at FROM lessons WHERE id = ?', x.lesson_id);
      if (!l) throw new HttpError(404, 'Aula não encontrada.');
      return ownRecent(l.created_by, l.created_at, 'aulas', 'lesson_cancel', ['lesson', l.id]);
    };
    if (path === '/api/agenda/exceptions') {
      const b = await body();
      const kind = oneOf(b.kind, ['cancel', 'holiday'], 'Tipo', null) || bad('Escolha cancelar a aula ou marcar feriado.');
      // Aula gravada: a data vem da própria aula. Turma da grade e feriado: data obrigatória.
      let day = kind === 'cancel' && b.lesson_id ? null : date(b.date, 'Data', true, { future: true });
      if (day && day > addDays(todayStr(), AGENDA_AHEAD_DAYS)) bad('A data está longe demais no futuro.');
      const reason = str(b.reason, { min: 3, max: 200, field: 'Motivo', required: true });
      let classId = null, lessonId = null;
      if (kind === 'holiday') await admin('agenda_holiday');
      else if (b.lesson_id) {
        lessonId = idOf(b.lesson_id, 'Aula', true);
        const l = await first(db, 'SELECT id, class_id, date, created_by, created_at, roll_called, (SELECT count(*) FROM attendance a WHERE a.lesson_id = lessons.id) n FROM lessons WHERE id = ?', lessonId);
        if (!l) throw new HttpError(404, 'Aula não encontrada.');
        await ownRecent(l.created_by, l.created_at, 'aulas', 'lesson_cancel', ['lesson', l.id]);
        if (l.n > 0 || l.roll_called === 1) throw new HttpError(409, 'Esta aula já tem chamada. Corrija a chamada em vez de cancelar: a presença registrada é preservada.');
        classId = l.class_id; day = l.date;
      } else {
        classId = idOf(b.class_id, 'Turma', true);
        await admin('lesson_cancel', ['class', classId]);
        const c = await first(db, 'SELECT id, weekday FROM classes WHERE id = ? AND active = 1', classId);
        if (!c) throw new HttpError(404, 'Turma não encontrada.');
        if (c.weekday !== new Date(day + 'T00:00:00Z').getUTCDay()) bad('Esta turma não tem aula neste dia da semana.');
        if (await first(db, 'SELECT id FROM lessons WHERE class_id = ? AND date = ?', classId, day)) throw new HttpError(409, 'Esta aula já está gravada na agenda. Cancele-a pela própria aula.');
      }
      const x = { id: uuid(), kind, date: day, class_id: classId, lesson_id: lessonId };
      try {
        await db.batch([db.prepare('INSERT INTO agenda_exceptions (id, kind, date, class_id, lesson_id, reason, created_by) VALUES (?,?,?,?,?,?,?)').bind(x.id, kind, day, classId, lessonId, reason, me.id),
          audit(db, 'lesson_cancelled', { actor: me.id, target: evTarget(x), detail: evFields(x) })]);
      } catch (e) { noDup(e); }
      return json({ ...x, reason, status: 'cancelled' }, 201);
    }
    const [, xid, what] = path.match(/^\/api\/agenda\/exceptions\/([0-9a-f-]{36})\/(restore|makeup)$/);
    const x = await first(db, 'SELECT * FROM agenda_exceptions WHERE id = ?', xid);
    if (!x) throw new HttpError(404, 'Cancelamento não encontrado.');
    if (x.restored_at) throw new HttpError(409, 'Esta aula já foi restaurada.');
    await guard(x);
    if (what === 'restore') {
      try {
        await db.batch([audit(db, 'lesson_restored', { actor: me.id, target: evTarget(x), detail: evFields(x) }, { where: 'EXISTS (SELECT 1 FROM agenda_exceptions WHERE id = ? AND restored_at IS NULL)', params: [x.id] }),
          db.prepare("UPDATE agenda_exceptions SET restored_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), restored_by = ? WHERE id = ? AND restored_at IS NULL").bind(me.id, x.id)]);
      } catch (e) { noDup(e); }
      return json({ ok: true });
    }
    // Reposição: uma aula nova (sem chamada) ligada ao cancelamento. Um cancelamento tem no máximo uma reposição.
    if (x.kind !== 'cancel') bad('Reposição só vale para uma aula cancelada, não para feriado.');
    if (x.makeup_lesson_id) throw new HttpError(409, 'Este cancelamento já tem uma reposição marcada.');
    const b = await body();
    const src = x.lesson_id ? await first(db, 'SELECT class_id, start_time, end_time, modality, title, instructor_id FROM lessons WHERE id = ?', x.lesson_id) : null;
    const cls = x.class_id ? await first(db, 'SELECT id, name, weekday, start_time, end_time, modality, instructor_id FROM classes WHERE id = ?', x.class_id) : null;
    const base = src || cls || {};
    const day = date(b.date, 'Data da reposição', true, { future: true });
    if (day < todayStr()) bad('A reposição precisa ser hoje ou em uma data futura.');
    // Com a turma: ajuda "costumam vir"; mas no dia da semana da própria turma a aula já existe na grade, então vai sem turma.
    const keepClass = cls && cls.weekday !== new Date(day + 'T00:00:00Z').getUTCDay() ? cls.id : null;
    const id = await saveLesson(db, me, { class_id: keepClass, date: day, start_time: b.start_time || base.start_time, end_time: b.end_time || base.end_time,
      modality: b.modality || base.modality, instructor_id: b.instructor_id || base.instructor_id || null,
      title: b.title || `Reposição: ${(cls && cls.name) || (src && src.title) || 'aula'}`.slice(0, 120), student_ids: [], technique_ids: [] }, null);
    await run(db, 'UPDATE agenda_exceptions SET makeup_lesson_id = ? WHERE id = ? AND makeup_lesson_id IS NULL AND restored_at IS NULL', id, x.id);
    return json(await lessonOut(db, id), 201);
  }
  if (path === '/api/lessons' && method === 'GET') {
    const from = url.searchParams.get('from') || addDays(todayStr(), -60), to = url.searchParams.get('to') || todayStr();
    if (!isDate(from) || !isDate(to)) bad('Período inválido.');
    const rows = await all(db, `SELECT l.*, c.name class_name, s.name instructor_name, (SELECT count(*) FROM attendance a WHERE a.lesson_id = l.id) attendees,
      (SELECT group_concat(technique_id) FROM lesson_techniques t WHERE t.lesson_id = l.id) techs
      FROM lessons l LEFT JOIN classes c ON c.id = l.class_id LEFT JOIN staff s ON s.id = l.instructor_id WHERE l.date BETWEEN ? AND ? ORDER BY l.date DESC, l.start_time DESC LIMIT 500`, from, to);
    return json(rows.map(r => ({ ...r, notes: isFree ? undefined : r.notes, technique_ids: !isFree && r.techs ? String(r.techs).split(',').map(Number) : [], techs: undefined })));
  }
  if (path === '/api/lessons' && method === 'POST') { const id = await saveLesson(db, me, await body(), null, isFree); return json(await lessonOut(db, id, isFree), 201); }
  if ((m = path.match(/^\/api\/lessons\/([0-9a-f-]{36})$/))) {
    if (method === 'GET') return json(await lessonOut(db, m[1], isFree));
    const ex = await first(db, 'SELECT id, created_by, created_at FROM lessons WHERE id = ?', m[1]);
    if (!ex) throw new HttpError(404, 'Aula não encontrada.');
    // V3: a edição substitui a lista de presença inteira, então segue a MESMA regra da exclusão (autor + menos de OWN_DAYS dias, ou admin).
    if (method === 'PUT') { await ownRecent(ex.created_by, ex.created_at, 'chamadas', 'lesson_update', ['lesson', ex.id]); await saveLesson(db, me, await body(), m[1], isFree); return json(await lessonOut(db, m[1], isFree)); }
    if (method === 'DELETE') {
      await ownRecent(ex.created_by, ex.created_at, 'chamadas', 'lesson_delete', ['lesson', ex.id]);
      const before = await lessonSnapshot(db, m[1]);
      // Evento só se a aula ainda existe no batch (duas exclusões simultâneas: um evento, como uma exclusão).
      await db.batch([audit(db, 'lesson_deleted', { actor: me.id, target: ['lesson', m[1]], detail: { lesson_id: m[1], before: lessonForAudit(before) } }, { where: 'EXISTS (SELECT 1 FROM lessons WHERE id = ?)', params: [m[1]] }),
        db.prepare('DELETE FROM lessons WHERE id = ?').bind(m[1])]);
      return json({ ok: true });
    }
  }

  // ---------- check-in pelo portal (migração 007): a equipe confirma ou recusa ----------
  // Quem decide: a MESMA regra de alterar a chamada (autor da chamada há menos de OWN_DAYS dias, ou administrador). Aula ainda sem
  // chamada: qualquer pessoa da equipe, que passa a ser a autora da chamada aberta pela confirmação (como na tela de Check-in).
  if (path === '/api/checkin/requests' || /^\/api\/checkin\/requests\/[0-9a-f-]{36}\/(confirm|reject)$/.test(path)) {
    if (!(await hasCheckin(db))) throw new HttpError(501, 'O check-in pelo portal ainda não está disponível nesta instalação.');
    const lessonOfReq = async r => r.lesson_id ? first(db, 'SELECT id, class_id, date, created_by, created_at, roll_called FROM lessons WHERE id = ?', r.lesson_id)
      : r.class_id ? first(db, 'SELECT id, class_id, date, created_by, created_at, roll_called FROM lessons WHERE class_id = ? AND date = ?', r.class_id, r.date) : null;
    const canDecide = L => me.role === 'admin' || !L || (L.created_by === me.id && Date.now() - Date.parse(L.created_at) < OWN_DAYS * 864e5);
    if (path === '/api/checkin/requests') {
      if (method !== 'GET') throw new HttpError(405, 'Método não permitido.');
      const day = url.searchParams.get('date') || todayStr();
      if (!isDate(day)) bad('Data inválida.');
      const rows = await all(db, `SELECT r.id, r.student_id, r.date, r.class_id, r.lesson_id, r.slot, r.name, r.start_time, r.end_time, r.status, r.requested_at, r.decided_at,
        s.name student_name, s.nickname, s.belt, s.degrees, st.name decided_by_name, a.kind account_kind
        FROM checkin_requests r JOIN students s ON s.id = r.student_id LEFT JOIN staff st ON st.id = r.decided_by LEFT JOIN portal_accounts a ON a.id = r.account_id
        WHERE r.date = ? AND r.status IN ('pending', 'confirmed', 'rejected') ORDER BY r.requested_at LIMIT 300`, day);
      const lessons = new Map();
      for (const r of rows) { const k = r.lesson_id || r.slot; if (!lessons.has(k)) lessons.set(k, await lessonOfReq(r)); r.can_decide = r.status === 'pending' && canDecide(lessons.get(k)); r.lesson_id = r.lesson_id || (lessons.get(k) || {}).id || null; }
      const finP = await finPendingIds(db, rows.map(r => r.student_id));
      for (const r of rows) r.fin_pending = finP.has(r.student_id);
      return json({ date: day, items: rows });
    }
    if (method !== 'POST') throw new HttpError(405, 'Método não permitido.');
    const [, rid, action] = path.match(/^\/api\/checkin\/requests\/([0-9a-f-]{36})\/(confirm|reject)$/);
    const r = await first(db, 'SELECT * FROM checkin_requests WHERE id = ?', rid);
    if (!r) throw new HttpError(404, 'Solicitação não encontrada.');
    const done = { confirmed: 'Esta presença já foi confirmada.', rejected: 'Esta solicitação já foi recusada.', cancelled: 'O aluno cancelou esta solicitação.' };
    if (r.status !== 'pending') throw new HttpError(409, done[r.status]);
    if (r.date > todayStr()) bad('Aula futura não pode ter presença.');
    let L = await lessonOfReq(r);
    if (r.lesson_id && !L) throw new HttpError(409, 'A aula desta solicitação foi excluída.');
    if (L) await ownRecentGuard(L, 'checkin_decide');
    const at = checkinStamp(), won = { where: 'EXISTS (SELECT 1 FROM checkin_requests WHERE id = ? AND status = ? AND decided_by = ? AND decided_at = ?)' };
    if (action === 'reject') {
      const res = await db.batch([
        db.prepare("UPDATE checkin_requests SET status = 'rejected', decided_by = ?, decided_at = ? WHERE id = ? AND status = 'pending'").bind(me.id, at, rid),
        audit(db, 'checkin_rejected', { actor: me.id, target: ['student', r.student_id], detail: { solicitacao: rid, aula: L ? L.id : null } }, { ...won, params: [rid, 'rejected', me.id, at] })
      ]);
      if (!res[0].meta.changes) throw new HttpError(409, 'Outra pessoa decidiu esta solicitação agora há pouco. A tela foi atualizada.');
      return json({ ok: true, status: 'rejected' });
    }
    // Confirmar. Aula cancelada não recebe presença (mesma regra da chamada; presença já registrada nunca é apagada por isso).
    const realized = !!L && (L.roll_called === 1 || (await first(db, 'SELECT 1 x FROM attendance WHERE lesson_id = ? LIMIT 1', L.id)));
    if (!realized && await hasAgendaExt(db) && await activeException(db, L ? L.id : null, r.class_id, r.date)) throw new HttpError(409, 'Esta aula está cancelada. Restaure a aula na Agenda antes de confirmar.');
    if (!L) {
      // Aula prevista sem chamada: a confirmação abre a chamada pela regra existente (saveLesson). Outra confirmação simultânea pode ter
      // aberto a mesma chamada: o 409 de duplicidade da turma no dia leva a usar a que já existe.
      try { await saveLesson(db, me, { class_id: r.class_id, date: r.date, student_ids: [], technique_ids: [], roll_called: false }, null); }
      catch (e) { if (!(e instanceof HttpError && e.status === 409 && /chamada desta turma/.test(e.message))) throw e; }
      L = await lessonOfReq(r);
      if (!L) throw new HttpError(409, 'Não foi possível abrir a chamada desta aula. Tente de novo.');
      await ownRecentGuard(L, 'checkin_decide');
    }
    const p = [rid, 'confirmed', me.id, at], wonSql = won.where;
    // Tudo num batch (transação): a solicitação muda de pendente para confirmada UMA vez; só quem fez essa mudança grava a presença,
    // o marcador de chamada e "vista em aula" das técnicas. A chave (aula, aluno) de attendance segura qualquer sobra.
    const res = await db.batch([
      db.prepare("UPDATE checkin_requests SET status = 'confirmed', decided_by = ?, decided_at = ?, lesson_id = ? WHERE id = ? AND status = 'pending'").bind(me.id, at, L.id, rid),
      db.prepare(`INSERT OR IGNORE INTO attendance (lesson_id, student_id) SELECT ?, ? WHERE ${wonSql}`).bind(L.id, r.student_id, ...p),
      db.prepare(`UPDATE lessons SET roll_called = 1 WHERE id = ? AND ${wonSql}`).bind(L.id, ...p),
      db.prepare(`INSERT INTO skills (student_id, technique_id, level, updated_by) SELECT ?, t.technique_id, 1, ? FROM lesson_techniques t WHERE t.lesson_id = ? AND ${wonSql}
        ON CONFLICT (student_id, technique_id) DO UPDATE SET level = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), updated_by = excluded.updated_by WHERE skills.level < 1`).bind(r.student_id, me.id, L.id, ...p),
      audit(db, 'checkin_confirmed', { actor: me.id, target: ['student', r.student_id], detail: { solicitacao: rid, aula: L.id } }, { where: wonSql, params: p })
    ]);
    if (!res[0].meta.changes) throw new HttpError(409, 'Outra pessoa decidiu esta solicitação agora há pouco. A tela foi atualizada.');
    return json({ ok: true, status: 'confirmed', lesson: await lessonOut(db, L.id) });
  }

  // ---------- técnicas ----------
  const TECH = b => ({
    name: str(b.name, { min: 2, max: 80, field: 'Nome da técnica', required: true }),
    category: oneOf(b.category, CATEGORIES, 'Categoria', null) || bad('Escolha a categoria.'),
    min_belt: oneOf(b.min_belt, ADULT, 'Faixa', 'branca'),
    difficulty: int(b.difficulty ?? 2, 1, 5, 'Dificuldade'),
    description: str(b.description, { max: 500, field: 'Descrição' }),
    active: flag(b.active, 'Ativa', 1)
  });
  if (path === '/api/techniques' && method === 'POST') {
    await admin('technique_create');
    const o = TECH(await body());
    if (await first(db, 'SELECT id FROM techniques WHERE name = ? COLLATE NOCASE', o.name)) throw new HttpError(409, 'Já existe uma técnica com esse nome.');
    // O id (autoincremento) só existe depois do INSERT: o evento, no mesmo batch, busca-o pelo nome (UNIQUE) logo em seguida.
    await db.batch([
      db.prepare('INSERT INTO techniques (name, category, min_belt, difficulty, description, active) VALUES (?,?,?,?,?,?)').bind(o.name, o.category, o.min_belt, o.difficulty, o.description, o.active),
      audit(db, 'technique_created', { actor: me.id, target: ['technique', null], detail: { categoria: o.category, faixa_minima: o.min_belt, ativa: o.active } },
        { targetSql: 'SELECT CAST(id AS TEXT) FROM techniques WHERE name = ?', targetParams: [o.name] })
    ]);
    return json(await first(db, 'SELECT * FROM techniques WHERE name = ?', o.name), 201);
  }
  if ((m = path.match(/^\/api\/techniques\/(\d+)$/))) {
    await admin(method === 'DELETE' ? 'technique_delete' : 'technique_update', /^\d{1,10}$/.test(m[1]) ? ['technique', m[1]] : null);
    const ex = await first(db, 'SELECT * FROM techniques WHERE id = ?', +m[1]);
    if (!ex) throw new HttpError(404, 'Técnica não encontrada.');
    const T = ['technique', String(ex.id)], alive = { where: 'EXISTS (SELECT 1 FROM techniques WHERE id = ?)', params: [ex.id] };
    if (method === 'PUT') {
      const o = TECH(await body());
      if (await first(db, 'SELECT id FROM techniques WHERE name = ? COLLATE NOCASE AND id <> ?', o.name, ex.id)) throw new HttpError(409, 'Já existe uma técnica com esse nome.');
      const campos = TECH_EDIT_FIELDS.filter(k => (o[k] ?? null) !== (ex[k] ?? null));
      await db.batch([
        db.prepare('UPDATE techniques SET name=?, category=?, min_belt=?, difficulty=?, description=?, active=? WHERE id=?').bind(o.name, o.category, o.min_belt, o.difficulty, o.description, o.active, ex.id),
        ...(campos.length ? [audit(db, 'technique_updated', { actor: me.id, target: T, detail: { campos } }, alive)] : [])
      ]);
      return json(await first(db, 'SELECT * FROM techniques WHERE id = ?', ex.id));
    }
    if (method === 'DELETE') {
      const used = await first(db, 'SELECT (SELECT count(*) FROM lesson_techniques WHERE technique_id = ?) + (SELECT count(*) FROM skills WHERE technique_id = ?) n', ex.id, ex.id);
      if (used.n) bad('Essa técnica já tem aulas ou avaliações. Desative em vez de excluir.');
      await db.batch([audit(db, 'technique_deleted', { actor: me.id, target: T }, alive), db.prepare('DELETE FROM techniques WHERE id = ?').bind(ex.id)]);
      return json({ ok: true });
    }
  }

  // ---------- critérios, ajustes e equipe (administrador) ----------
  if (path === '/api/rules' && method === 'PUT') {
    await admin('rules_update', ['rules', null]);
    const b = await body();
    if (!Array.isArray(b.rules) || !b.rules.length) bad('Nada para salvar.');
    if (b.rules.length > RULES_MAX) bad(`No máximo ${RULES_MAX} regras (uma por faixa).`);
    const stmts = [], seen = new Set(), RCOLS = ['degree_months', 'degree_classes', 'belt_months', 'belt_classes', 'curriculum_pct', 'next_min_age'];
    const current = new Map((await all(db, 'SELECT * FROM rules')).map(r => [r.belt, r])), changed = [];
    for (const r of b.rules) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) bad('Regra inválida.');
      const belt = oneOf(r.belt, BELTS, 'Faixa'); if (!belt) bad('Faixa inválida.');
      if (seen.has(belt)) bad(`A faixa ${belt} aparece mais de uma vez.`); seen.add(belt);
      const isBlack = belt === 'preta';
      const vals = [
        real(r.degree_months, 0, 120, `Meses entre graus (${belt})`) ?? bad(`Meses entre graus (${belt}) é obrigatório.`),
        int(r.degree_classes ?? 0, 0, 1000, `Aulas entre graus (${belt})`),
        isBlack ? null : real(r.belt_months, 0, 240, `Meses na faixa (${belt})`),
        isBlack ? null : int(r.belt_classes, 0, 5000, `Aulas na faixa (${belt})`),
        isBlack ? null : int(r.curriculum_pct, 0, 100, `Currículo % (${belt})`),
        isBlack ? null : int(r.next_min_age, 0, 100, `Idade mínima (${belt})`)];
      const cur = current.get(belt);
      if (!cur || RCOLS.some((c, i) => (cur[c] ?? null) !== vals[i])) changed.push(belt);
      stmts.push(db.prepare('UPDATE rules SET degree_months=?, degree_classes=?, belt_months=?, belt_classes=?, curriculum_pct=?, next_min_age=? WHERE belt=?').bind(...vals, belt));
    }
    if (!stmts.length) bad('Nada para salvar.');
    // Um evento por gravação de critérios, com as faixas cujos valores mudaram (comparadas com o que estava no banco ao ler).
    if (changed.length) stmts.push(audit(db, 'rules_updated', { actor: me.id, target: ['rules', null], detail: { faixas: changed } }));
    await db.batch(stmts);
    return json({ ok: true });
  }
  if (path === '/api/settings' && method === 'PUT') {
    await admin('settings_update', ['settings', 'academy_name']);
    const b = await body();
    const name = str(b.academy_name, { min: 2, max: 80, field: 'Nome da academia', required: true });
    // Evento só quando o valor muda de fato (condição avaliada no batch, antes da gravação). O nome em si não vai para a auditoria.
    const stmts = [
      audit(db, 'settings_updated', { actor: me.id, target: ['settings', 'academy_name'] }, { where: "NOT EXISTS (SELECT 1 FROM settings WHERE key = 'academy_name' AND value IS ?)", params: [name] }),
      db.prepare("INSERT INTO settings (key, value) VALUES ('academy_name', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(name)
    ];
    if (hasAcad) stmts.push(rawDb.prepare("UPDATE academies SET name = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?").bind(name, academyId));
    await db.batch(stmts);
    return json({ ok: true });
  }
  // Cadastro de membro da equipe. Administrador cadastra professor ou administrador; professor cadastra só professor (nunca
  // administrador: 403 e action_denied staff_create). Não existe cadastro público: só alguém da equipe logado cadastra.
  // Editar, trocar papel, senha ou desativar (PUT /api/staff/:id) continua só do administrador.
  if (path === '/api/staff' && method === 'POST') {
    const b = await body();
    // Papel validado explicitamente: ausente = professor; qualquer outro valor = 400. Pedir administrador exige ser administrador.
    const role = oneOf(b.role, ['admin', 'professor'], 'Função', 'professor');
    if (role === 'admin') await admin('staff_create');
    const email = checkEmail(b.email);
    const name = str(b.name, { min: 2, max: 80, field: 'Nome', required: true }), belt = oneOf(b.belt, BELTS, 'Faixa', null);
    if (await first(rawDb, 'SELECT id FROM staff WHERE email = ?', email)) throw new HttpError(409, 'Já existe alguém da equipe com esse e-mail.');
    const { hash, salt } = await hashPassword(checkPassword(b.password, { email, name }));
    const id = uuid();
    // Guarda no próprio INSERT (padrão V8 do PUT): quem cadastra ainda está ATIVO e com o MESMO papel lido no começo da
    // requisição, e administrador só nasce de administrador. Desativado ou rebaixado no meio do caminho: nada é gravado.
    // O evento entra no mesmo batch, só se a conta nova existe (ator = quem cadastrou; ator_papel = o papel conferido).
    const guard = "EXISTS (SELECT 1 FROM staff WHERE id = ? AND active = 1 AND role = ? AND (? = 'professor' OR role = 'admin'))", G = [me.id, me.role, role];
    let res;
    try {
      res = await db.batch([
        db.prepare(`INSERT INTO staff (id, name, email, pass_hash, pass_salt, role, belt) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${guard}`).bind(id, name, email, hash, salt, role, belt, ...G),
        audit(db, 'staff_created', { actor: me.id, target: ['staff', id], detail: { papel: role, ator_papel: me.role } }, { where: 'EXISTS (SELECT 1 FROM staff WHERE id = ?)', params: [id] })
      ]);
    } catch (e) { if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, 'Já existe alguém da equipe com esse e-mail.'); throw e; }
    if (res?.[0]?.meta?.changes !== 1) {
      const now = await first(db, 'SELECT role, active FROM staff WHERE id = ?', me.id);
      if (!now || !now.active) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
      if (role === 'admin' && now.role !== 'admin') { await auditDenied(db, me.id, 'staff_create', 'requer_admin', null); throw new HttpError(403, 'Apenas o administrador pode fazer isso.'); }
      throw new HttpError(409, 'Seu perfil de acesso mudou enquanto você cadastrava. Recarregue e tente de novo.');
    }
    // Professor não vê e-mail da equipe (como em /api/state): a resposta para ele vem sem o e-mail.
    const out = await first(db, 'SELECT id, name, email, role, belt, active FROM staff WHERE id = ?', id);
    if (me.role !== 'admin') delete out.email;
    return json(out, 201);
  }
  if ((m = path.match(/^\/api\/staff\/([0-9a-f-]{36})$/)) && method === 'PUT') {
    await admin('staff_update', UUID_RE.test(m[1]) ? ['staff', m[1]] : null);
    const b = await body();
    const ex = await first(db, 'SELECT * FROM staff WHERE id = ?', m[1]);
    if (!ex) throw new HttpError(404, 'Pessoa não encontrada.');
    // Campo ausente = mantém o valor atual (antes: sem `active` a conta era REATIVADA; sem `belt` a faixa era apagada).
    // `belt` presente e vazio/null continua limpando a faixa, como antes.
    const has = k => Object.prototype.hasOwnProperty.call(b, k);
    const role = oneOf(b.role, ['admin', 'professor'], 'Função', ex.role), active = has('active') ? flag(b.active, 'Ativo', ex.active) : ex.active;
    const belt = has('belt') ? oneOf(b.belt, BELTS, 'Faixa', null) : ex.belt;
    if (ex.id === me.id && (role !== 'admin' || !active)) bad('Você não pode remover seu próprio acesso de administrador.');
    // V8: a autorização e o "sempre um administrador ativo" são conferidos DENTRO de cada comando de escrita, no estado do
    // banco naquele instante (não no `me` lido no começo da requisição): (1) quem faz a ação ainda é admin ativo; (2) o alvo
    // existe; (3) se o alvo é admin ativo e vai deixar de ser, existe OUTRO admin ativo. Dois admins rebaixando um ao outro
    // ao mesmo tempo: o segundo comando já encontra o seu autor rebaixado e não muda nada.
    const guard = `EXISTS (SELECT 1 FROM staff WHERE id = ? AND role = 'admin' AND active = 1)
      AND EXISTS (SELECT 1 FROM staff WHERE id = ?)
      AND ((? = 'admin' AND ? = 1) OR NOT EXISTS (SELECT 1 FROM staff WHERE id = ? AND role = 'admin' AND active = 1)
        OR EXISTS (SELECT 1 FROM staff WHERE role = 'admin' AND active = 1 AND id <> ?))`;
    const G = [me.id, ex.id, role, active, ex.id, ex.id];
    const stmts = [];
    // Senha definida pelo administrador: no mesmo batch, fim das sessões da pessoa, códigos de recuperação pendentes e auditoria.
    // Todos os comandos levam a mesma condição e a alteração principal é o ÚLTIMO: os anteriores não mexem em papel/ativo,
    // então a condição dá o mesmo resultado em todos; se ela falhar, nada do batch muda.
    if (b.password) { const { hash, salt } = await hashPassword(checkPassword(b.password, { email: ex.email, name: b.name ?? ex.name })); stmts.push(db.prepare(`UPDATE staff SET pass_hash=?, pass_salt=? WHERE id=? AND ${guard}`).bind(hash, salt, ex.id, ...G), db.prepare(`DELETE FROM auth_sessions WHERE staff_id = ? AND ${guard}`).bind(ex.id, ...G), db.prepare(`DELETE FROM password_resets WHERE staff_id = ? AND ${guard}`).bind(ex.id, ...G), audit(db, 'staff_password_reset', { actor: me.id, target: ['staff', ex.id], detail: { conta: ex.id, sessoes_encerradas: true, codigos_de_recuperacao_invalidados: true } }, { where: guard, params: G })); }
    // Desativar: sessões caem e códigos de recuperação pendentes são apagados (senão voltariam a valer se a conta fosse
    // reativada dentro dos 30 minutos). Mesmo batch da desativação.
    if (!active) stmts.push(db.prepare(`DELETE FROM auth_sessions WHERE staff_id = ? AND ${guard}`).bind(ex.id, ...G), db.prepare(`DELETE FROM password_resets WHERE staff_id = ? AND ${guard}`).bind(ex.id, ...G));
    const name = str(b.name ?? ex.name, { min: 2, max: 80, field: 'Nome', required: true });
    // V6: eventos com a MESMA condição V8 (gravados se e somente se a alteração principal acontece) e antes dela, olhando o estado
    // anterior. Papel e ativo só têm dois valores: "mudou no banco" (role <> novo) equivale a "de = o outro valor", sem ambiguidade.
    const T = ['staff', ex.id], W = (extra = '', p = []) => ({ where: guard + extra, params: [...G, ...p] });
    if (role !== ex.role) stmts.push(audit(db, 'staff_role_changed', { actor: me.id, target: T, detail: { de: ex.role, para: role } }, W(' AND EXISTS (SELECT 1 FROM staff WHERE id = ? AND role <> ?)', [ex.id, role])));
    if (active !== ex.active) stmts.push(active
      ? audit(db, 'staff_reactivated', { actor: me.id, target: T }, W(' AND EXISTS (SELECT 1 FROM staff WHERE id = ? AND active <> ?)', [ex.id, active]))
      : audit(db, 'staff_deactivated', { actor: me.id, target: T, detail: { sessoes_encerradas: true, codigos_de_recuperacao_invalidados: true } }, W(' AND EXISTS (SELECT 1 FROM staff WHERE id = ? AND active <> ?)', [ex.id, active])));
    const campos = [...(name !== ex.name ? ['name'] : []), ...((belt ?? null) !== (ex.belt ?? null) ? ['belt'] : [])];
    if (campos.length) stmts.push(audit(db, 'staff_updated', { actor: me.id, target: T, detail: { campos } }, W()));
    stmts.push(db.prepare(`UPDATE staff SET name=?, role=?, belt=?, active=? WHERE id=? AND ${guard}`).bind(name, role, belt, active, ex.id, ...G));
    const res = await db.batch(stmts);
    if (res?.[stmts.length - 1]?.meta?.changes !== 1) {
      // Só classifica a recusa (a proteção já foi a condição acima): alvo sumiu, autor perdeu o acesso, ou último admin.
      if (!(await first(db, 'SELECT 1 x FROM staff WHERE id = ?', ex.id))) throw new HttpError(404, 'Pessoa não encontrada.');
      if (!(await first(db, "SELECT 1 x FROM staff WHERE id = ? AND role = 'admin' AND active = 1", me.id))) { await auditDenied(db, me.id, 'staff_update', 'requer_admin', T); throw new HttpError(403, 'Apenas o administrador pode fazer isso.'); }
      await auditDenied(db, me.id, 'staff_update', 'ultimo_admin', T);
      throw new HttpError(409, 'É preciso manter pelo menos um administrador ativo.');
    }
    return json(await first(db, 'SELECT id, name, email, role, belt, active FROM staff WHERE id = ?', ex.id));
  }

  // ---------- exportação ----------
  // ---------- CRM: interessados (CRM-02) ----------
  // Professor e administrador fazem o dia a dia: ver, cadastrar, editar, arquivar e restaurar. Exclusão definitiva: só o
  // administrador, e só de interessado NÃO convertido (o histórico de um convertido pertence à ficha do aluno; o gatilho
  // crm_leads_converted_no_delete garante o mesmo no banco). Nada aqui grava presença.
  // ---------- mural de avisos (migração 011): professor e administrador publicam; editar e excluir = autor em até OWN_DAYS dias ou admin ----------
  if (path === '/api/notices' || /^\/api\/notices\/[0-9a-f-]{36}$/.test(path)) {
    if (!(await hasNotices(db))) throw new HttpError(501, 'O mural de avisos ainda não está disponível nesta instalação.');
    const today = todayStr();
    if (path === '/api/notices' && method === 'GET') {
      const rows = await all(db, `${NOTICE_SELECT} ORDER BY n.pinned DESC, n.starts_on DESC, n.created_at DESC LIMIT ${NOTICE_LIST_MAX}`);
      return json({ notices: rows.map(n => noticeOut(n, me, OWN_DAYS, today)), today });
    }
    if (path === '/api/notices' && method === 'POST') {
      const o = await noticeFields(db, await body()), id = uuid();
      const cond = o.class_id ? 'EXISTS (SELECT 1 FROM classes WHERE id = ?)' : '1 = 1', cp = o.class_id ? [o.class_id] : [];
      const res = await db.batch([
        audit(db, 'notice_created', { actor: me.id, detail: { aviso: id, publico: o.audience, turma: !!o.class_id, fixado: !!o.pinned } }, { where: cond, params: cp }),
        db.prepare(`INSERT INTO notices (id, title, body, audience, class_id, pinned, starts_on, ends_on, created_by) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${cond}`)
          .bind(id, o.title, o.body, o.audience, o.class_id, o.pinned, o.starts_on, o.ends_on, me.id, ...cp)
      ]);
      if (res[1].meta?.changes !== 1) throw new HttpError(409, 'A turma escolhida não existe mais. Recarregue e tente de novo.');
      return json({ notice: noticeOut(await first(db, `${NOTICE_SELECT} WHERE n.id = ?`, id), me, OWN_DAYS, today) }, 201);
    }
    const nid = path.slice('/api/notices/'.length);
    const ex = await first(db, 'SELECT * FROM notices WHERE id = ?', nid);
    if (!ex) throw new HttpError(404, 'Aviso não encontrado.');
    if (method === 'PUT') {
      await ownRecent(ex.created_by, ex.created_at, 'avisos', 'notice_update', null);
      const b = await body(), o = await noticeFields(db, b, ex);
      const campos = NOTICE_FIELDS.filter(k => Object.prototype.hasOwnProperty.call(b, k) && String(o[k] ?? '') !== String(ex[k] ?? ''));
      if (!campos.length) return json({ notice: noticeOut(await first(db, `${NOTICE_SELECT} WHERE n.id = ?`, nid), me, OWN_DAYS, today) });
      await db.batch([
        audit(db, 'notice_updated', { actor: me.id, detail: { aviso: nid, campos } }, { where: 'EXISTS (SELECT 1 FROM notices WHERE id = ?)', params: [nid] }),
        db.prepare(`UPDATE notices SET title = ?, body = ?, audience = ?, class_id = ?, pinned = ?, starts_on = ?, ends_on = ?, updated_at = ${nowIsoSql} WHERE id = ?`)
          .bind(o.title, o.body, o.audience, o.class_id, o.pinned, o.starts_on, o.ends_on, nid)
      ]);
      return json({ notice: noticeOut(await first(db, `${NOTICE_SELECT} WHERE n.id = ?`, nid), me, OWN_DAYS, today) });
    }
    if (method === 'DELETE') {
      await ownRecent(ex.created_by, ex.created_at, 'avisos', 'notice_delete', null);
      const res = await db.batch([
        audit(db, 'notice_deleted', { actor: me.id, detail: { aviso: nid, estava: noticePhase(ex, today) } }, { where: 'EXISTS (SELECT 1 FROM notices WHERE id = ?)', params: [nid] }),
        db.prepare('DELETE FROM notices WHERE id = ?').bind(nid)
      ]);
      if (res[1].meta?.changes !== 1) throw new HttpError(404, 'Aviso não encontrado.');
      return json({ ok: true });
    }
    throw new HttpError(405, 'Método não permitido.');
  }
  if (path === '/api/crm/leads' && method === 'GET') {
    const q = url.searchParams;
    const status = oneOf(q.get('status'), ['aberto', 'convertido', 'perdido', 'todos'], 'Situação', 'aberto');
    const archived = oneOf(q.get('archived'), ['0', '1'], 'Arquivados', '0');
    const stage = idOf(q.get('stage'), 'Etapa');
    const common = crmCommonFilter(q, me);
    const limit = int(q.get('limit') || 50, 1, 100, 'Limite');
    const where = [archived === '1' ? 'l.archived_at IS NOT NULL' : 'l.archived_at IS NULL'], p = [];
    if (status !== 'todos') { where.push('l.status = ?'); p.push(status); }
    if (stage) { where.push('l.stage_id = ?'); p.push(stage); }
    where.push(...common.where); p.push(...common.p);
    const cur = q.get('cursor') ? crmCursorRead(q.get('cursor')) : null;
    if (cur) { where.push('(l.created_at < ? OR (l.created_at = ? AND l.id < ?))'); p.push(cur[0], cur[0], cur[1]); }
    const rows = await all(db, `${CRM_LEAD_SELECT} WHERE ${where.join(' AND ')} ORDER BY l.created_at DESC, l.id DESC LIMIT ?`, ...p, limit + 1);
    const page = rows.slice(0, limit);
    return json({ items: page.map(crmLeadOut), next_cursor: rows.length > limit ? crmCursor(page[page.length - 1]) : null,
      stages: await all(db, 'SELECT id, name, position, outcome FROM crm_stages WHERE active = 1 ORDER BY position, id') });
  }
  if (path === '/api/crm/leads' && method === 'POST') {
    const o = await crmLeadFields(db, await body());
    if (o.stage_id === undefined) {
      const st = await first(db, "SELECT id FROM crm_stages WHERE active = 1 AND outcome = 'aberto' ORDER BY position, id LIMIT 1");
      if (!st) throw new HttpError(409, 'O funil não tem nenhuma etapa aberta ativa. Peça ao administrador para revisar as etapas.');
      o.stage_id = st.id;
    }
    if (o.owner_id === undefined) o.owner_id = me.id;   // padrão: quem cadastrou atende
    const dups = await crmDuplicates(db, o);
    const id = uuid();
    await db.batch([
      db.prepare(`INSERT INTO crm_leads (id, name, birth_date, phone, phone_digits, email, interest, contact_name, contact_relation, source, source_detail,
          referred_student_id, stage_id, owner_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, o.name, o.birth_date, o.phone, o.phone_digits, o.email, o.interest, o.contact_name, o.contact_relation, o.source, o.source_detail,
          o.referred_student_id, o.stage_id, o.owner_id, me.id),
      audit(db, 'crm_lead_created', { actor: me.id, detail: { lead: id, origem: o.source, duplicatas: Math.min(100, dups.leads.length + dups.students.length) } })
    ]);
    return json({ lead: crmLeadOut(await first(db, `${CRM_LEAD_SELECT} WHERE l.id = ?`, id)), possible_duplicates: dups }, 201);
  }
  if (path === '/api/crm/duplicates' && method === 'GET') {
    const q = url.searchParams;
    const name = str(q.get('name'), { max: 80, field: 'Nome' }), rawEmail = str(q.get('email'), { max: 120, field: 'E-mail' }), rawPhone = str(q.get('phone'), { max: 30, field: 'Telefone' });
    const exclude = idOf(q.get('exclude'), 'Interessado');
    // Consulta enquanto a pessoa digita: valores incompletos são ignorados (não é erro).
    const digits = rawPhone ? rawPhone.replace(/\D/g, '') : '';
    return json(await crmDuplicates(db, { phone_digits: digits.length >= 8 ? digits : null, email: rawEmail && rawEmail.includes('@') ? rawEmail.toLowerCase() : null,
      name: name && name.length >= 2 ? name : null }, exclude));
  }
  if ((m = path.match(/^\/api\/crm\/leads\/([0-9a-f-]{36})$/)) && ['GET', 'PUT', 'DELETE'].includes(method)) {
    const id = m[1];
    const lead = await first(db, `${CRM_LEAD_SELECT} WHERE l.id = ?`, id);
    if (method === 'DELETE') await admin('crm_lead_delete');   // a negação vem antes do 404: o professor não descobre o que existe
    if (!lead) throw new HttpError(404, 'Interessado não encontrado.');
    if (method === 'GET') {
      const [referred, student, creator, interactions, tasks] = await Promise.all([
        lead.referred_student_id ? first(db, 'SELECT id, name, status FROM students WHERE id = ?', lead.referred_student_id) : null,
        lead.student_id ? first(db, 'SELECT id, name, status FROM students WHERE id = ?', lead.student_id) : null,
        lead.created_by ? first(db, 'SELECT id, name FROM staff WHERE id = ?', lead.created_by) : null,
        all(db, `SELECT i.id, i.kind, i.body, i.occurred_at, i.lesson_id, i.staff_id, s.name staff_name FROM crm_interactions i LEFT JOIN staff s ON s.id = i.staff_id
          WHERE i.lead_id = ? ORDER BY i.occurred_at DESC, i.id DESC LIMIT 200`, id),
        all(db, `SELECT t.id, t.title, t.due_date, t.done_at, t.assignee_id, s.name assignee_name FROM crm_tasks t LEFT JOIN staff s ON s.id = t.assignee_id
          WHERE t.lead_id = ? ORDER BY (t.done_at IS NOT NULL), t.due_date, t.id LIMIT 200`, id)
      ]);
      return json({ lead: crmLeadOut(lead), referred_student: referred || null, student: student || null, created_by: creator || null, interactions, tasks });
    }
    if (method === 'PUT') {
      if (lead.archived_at) throw new HttpError(409, 'Interessado arquivado: restaure antes de editar.');
      if (lead.status !== 'aberto') throw new HttpError(409, lead.status === 'convertido' ? 'Interessado já convertido em aluno: os dados agora ficam na ficha do aluno.' : 'Interessado marcado como perdido não é editado.');
      const o = await crmLeadFields(db, await body());
      if (o.stage_id === undefined) o.stage_id = lead.stage_id;
      if (o.owner_id === undefined) o.owner_id = lead.owner_id;
      const changed = CRM_LEAD_FIELDS.filter(k => (o[k] ?? null) !== (lead[k] ?? null));
      if (!changed.length) return json({ lead: crmLeadOut(lead) });
      // Mesma condição no evento e na escrita: arquivado, convertido ou perdido no meio do caminho = nada muda e nada é registrado.
      const cond = "id = ? AND status = 'aberto' AND archived_at IS NULL";
      const res = await db.batch([
        audit(db, 'crm_lead_updated', { actor: me.id, detail: { lead: id, campos: changed } }, { where: `EXISTS (SELECT 1 FROM crm_leads WHERE ${cond})`, params: [id] }),
        db.prepare(`UPDATE crm_leads SET name = ?, birth_date = ?, phone = ?, phone_digits = ?, email = ?, interest = ?, contact_name = ?, contact_relation = ?, source = ?,
            source_detail = ?, referred_student_id = ?, stage_id = ?, owner_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE ${cond}`)
          .bind(o.name, o.birth_date, o.phone, o.phone_digits, o.email, o.interest, o.contact_name, o.contact_relation, o.source, o.source_detail,
            o.referred_student_id, o.stage_id, o.owner_id, id)
      ]);
      if (res[1].meta?.changes !== 1) throw new HttpError(409, 'O interessado mudou enquanto você editava. Recarregue e tente de novo.');
      return json({ lead: crmLeadOut(await first(db, `${CRM_LEAD_SELECT} WHERE l.id = ?`, id)) });
    }
    // DELETE (administrador): só sem conversão. Interações e tarefas do interessado vão junto (ON DELETE CASCADE).
    if (lead.status === 'convertido') throw new HttpError(409, 'Interessado convertido em aluno não é excluído: o histórico pertence à ficha do aluno. Arquive, se quiser tirá-lo da lista.');
    const counts = await first(db, 'SELECT (SELECT count(*) FROM crm_interactions WHERE lead_id = ?1) i, (SELECT count(*) FROM crm_tasks WHERE lead_id = ?1) t', id);
    const cond = "id = ? AND status <> 'convertido'";
    const res = await db.batch([
      audit(db, 'crm_lead_deleted', { actor: me.id, detail: { lead: id, interacoes: counts.i, tarefas: counts.t } }, { where: `EXISTS (SELECT 1 FROM crm_leads WHERE ${cond})`, params: [id] }),
      db.prepare(`DELETE FROM crm_leads WHERE ${cond}`).bind(id)
    ]);
    if (res[1].meta?.changes !== 1) throw new HttpError(409, 'O interessado mudou enquanto você excluía. Recarregue e tente de novo.');
    return json({ ok: true });
  }
  if ((m = path.match(/^\/api\/crm\/leads\/([0-9a-f-]{36})\/archive$/)) && method === 'POST') {
    const id = m[1];
    // Corpo opcional: { archived: false } restaura; sem corpo (ou true) arquiva.
    const b = (await req.clone().text()).trim() ? await body() : {};
    const archive = flag(b.archived, 'Arquivar', 1) === 1;
    if (!(await first(db, 'SELECT 1 x FROM crm_leads WHERE id = ?', id))) throw new HttpError(404, 'Interessado não encontrado.');
    const cond = archive ? 'id = ? AND archived_at IS NULL' : 'id = ? AND archived_at IS NOT NULL';
    const res = await db.batch([
      audit(db, 'crm_lead_archived', { actor: me.id, detail: { lead: id, arquivado: archive } }, { where: `EXISTS (SELECT 1 FROM crm_leads WHERE ${cond})`, params: [id] }),
      db.prepare(archive ? `UPDATE crm_leads SET archived_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), archived_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE ${cond}`
        : `UPDATE crm_leads SET archived_at = NULL, archived_by = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE ${cond}`).bind(...(archive ? [me.id, id] : [id]))
    ]);
    if (res[1].meta?.changes !== 1) throw new HttpError(409, archive ? 'Este interessado já está arquivado.' : 'Este interessado não está arquivado.');
    return json({ lead: crmLeadOut(await first(db, `${CRM_LEAD_SELECT} WHERE l.id = ?`, id)) });
  }

  // ---------- CRM-04: funil, perda e histórico de interações ----------
  // Nada aqui grava presença: a aula experimental é uma interação que pode apontar para uma aula, e attendance continua sendo
  // só a chamada do professor. Movimentações e perdas deixam um registro 'sistema' no histórico, na mesma transação.
  // Contadores por etapa (não arquivados), com os filtros da lista (responsável, origem, busca). Cada etapa conta a situação
  // que representa: abertas = em aberto, perda = perdidos, ganho = convertidos.
  if (path === '/api/crm/funnel' && method === 'GET') {
    const f = crmCommonFilter(url.searchParams, me);
    const rows = await all(db, `SELECT l.stage_id, l.status, count(*) n FROM crm_leads l WHERE l.archived_at IS NULL${f.where.map(w => ' AND ' + w).join('')}
      GROUP BY l.stage_id, l.status`, ...f.p);
    const stages = await all(db, 'SELECT id, name, position, outcome FROM crm_stages WHERE active = 1 ORDER BY position, id');
    const want = { aberto: 'aberto', perdido: 'perdido', ganho: 'convertido' }, totals = { aberto: 0, perdido: 0, convertido: 0 };
    for (const r of rows) totals[r.status] += r.n;
    return json({ stages: stages.map(s => ({ ...s, count: rows.filter(r => r.stage_id === s.id && r.status === want[s.outcome]).reduce((a, r) => a + r.n, 0) })), totals });
  }
  // Mover de etapa (só para etapas abertas e ativas). Perdido que volta para uma etapa aberta = reaberto: os dados da perda saem
  // da ficha e ficam no histórico. Ganho é a conversão (CRM-06); perda exige motivo (rota /lose).
  if ((m = path.match(/^\/api\/crm\/leads\/([0-9a-f-]{36})\/stage$/)) && method === 'POST') {
    const id = m[1], to = idOf((await body()).stage_id, 'Etapa', true);
    const lead = await first(db, 'SELECT l.id, l.status, l.stage_id, l.archived_at, st.name stage_name FROM crm_leads l JOIN crm_stages st ON st.id = l.stage_id WHERE l.id = ?', id);
    if (!lead) throw new HttpError(404, 'Interessado não encontrado.');
    const st = await first(db, 'SELECT id, name, outcome, active FROM crm_stages WHERE id = ?', to);
    if (!st) bad('Etapa não encontrada.');
    if (!st.active) bad('Etapa inativa: escolha uma etapa ativa do funil.');
    if (st.outcome === 'perdido') bad('Para marcar como perdido, informe o motivo (Marcar como perdido).');
    if (st.outcome === 'ganho') bad('A matrícula (conversão em aluno) tem fluxo próprio, ainda não disponível.');
    if (lead.archived_at) throw new HttpError(409, 'Interessado arquivado: restaure antes de mover.');
    if (lead.status === 'convertido') throw new HttpError(409, 'Interessado já convertido em aluno.');
    if (lead.status === 'aberto' && lead.stage_id === to) throw new HttpError(409, 'O interessado já está nesta etapa.');
    const reopen = lead.status === 'perdido', iid = uuid();
    // Mesma condição (o estado lido) no evento, no histórico e na escrita: se alguém mexeu no meio do caminho, nada é gravado.
    const cond = 'id = ? AND status = ? AND stage_id = ? AND archived_at IS NULL', cp = [id, lead.status, lead.stage_id];
    const res = await db.batch([
      audit(db, 'crm_lead_stage_moved', { actor: me.id, detail: { lead: id, de: lead.stage_id, para: to, reaberto: reopen } }, { where: `EXISTS (SELECT 1 FROM crm_leads WHERE ${cond})`, params: cp }),
      db.prepare(`INSERT INTO crm_interactions (id, lead_id, kind, body, occurred_at, staff_id, from_stage_id, to_stage_id)
          SELECT ?, ?, 'sistema', ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?, ?, ? WHERE EXISTS (SELECT 1 FROM crm_leads WHERE ${cond})`)
        .bind(iid, id, `${reopen ? 'Reaberto' : 'Etapa'}: ${lead.stage_name} → ${st.name}`, me.id, lead.stage_id, to, ...cp),
      db.prepare(`UPDATE crm_leads SET stage_id = ?, status = 'aberto', lost_category = NULL, lost_reason = NULL, lost_at = NULL, lost_by = NULL, lost_stage_id = NULL,
          updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE ${cond}`).bind(to, ...cp)
    ]);
    if (res[2].meta?.changes !== 1) throw new HttpError(409, 'O interessado mudou enquanto você movia. Recarregue e tente de novo.');
    return json({ lead: crmLeadOut(await first(db, `${CRM_LEAD_SELECT} WHERE l.id = ?`, id)) });
  }
  // Marcar como perdido: motivo da lista fechada (detalhe livre opcional; obrigatório em "outro"). Vai para a etapa de perda ativa;
  // quando, quem e de qual etapa saiu ficam na ficha (relatórios da CRM-08) e no histórico. Nada é apagado.
  if ((m = path.match(/^\/api\/crm\/leads\/([0-9a-f-]{36})\/lose$/)) && method === 'POST') {
    const id = m[1], b = await body();
    const category = oneOf(b.category, Object.keys(CRM_LOST), 'Motivo da perda', null);
    const reason = str(b.reason, { max: 300, field: 'Detalhe do motivo' });
    if (!category) bad('Escolha o motivo da perda.');
    if (category === 'outro' && !reason) bad('Descreva o motivo da perda.');
    const lead = await first(db, 'SELECT l.id, l.status, l.stage_id, l.archived_at, st.name stage_name FROM crm_leads l JOIN crm_stages st ON st.id = l.stage_id WHERE l.id = ?', id);
    if (!lead) throw new HttpError(404, 'Interessado não encontrado.');
    if (lead.archived_at) throw new HttpError(409, 'Interessado arquivado: restaure antes de marcar como perdido.');
    if (lead.status === 'convertido') throw new HttpError(409, 'Interessado já convertido em aluno.');
    if (lead.status === 'perdido') throw new HttpError(409, 'Este interessado já está marcado como perdido.');
    const lostStage = await first(db, "SELECT id, name FROM crm_stages WHERE active = 1 AND outcome = 'perdido' LIMIT 1");
    if (!lostStage) throw new HttpError(409, 'O funil não tem etapa de perda ativa. Peça ao administrador para revisar as etapas.');
    const iid = uuid(), cond = "id = ? AND status = 'aberto' AND stage_id = ? AND archived_at IS NULL", cp = [id, lead.stage_id];
    const res = await db.batch([
      audit(db, 'crm_lead_lost', { actor: me.id, detail: { lead: id, motivo: category, etapa: lead.stage_id } }, { where: `EXISTS (SELECT 1 FROM crm_leads WHERE ${cond})`, params: cp }),
      db.prepare(`INSERT INTO crm_interactions (id, lead_id, kind, body, occurred_at, staff_id, from_stage_id, to_stage_id)
          SELECT ?, ?, 'sistema', ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?, ?, ? WHERE EXISTS (SELECT 1 FROM crm_leads WHERE ${cond})`)
        .bind(iid, id, `Perdido: ${CRM_LOST[category]}${reason ? ` (${reason})` : ''}`, me.id, lead.stage_id, lostStage.id, ...cp),
      db.prepare(`UPDATE crm_leads SET status = 'perdido', stage_id = ?, lost_category = ?, lost_reason = ?, lost_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
          lost_by = ?, lost_stage_id = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE ${cond}`).bind(lostStage.id, category, reason, me.id, lead.stage_id, ...cp)
    ]);
    if (res[2].meta?.changes !== 1) throw new HttpError(409, 'O interessado mudou enquanto você registrava a perda. Recarregue e tente de novo.');
    return json({ lead: crmLeadOut(await first(db, `${CRM_LEAD_SELECT} WHERE l.id = ?`, id)) });
  }
  // Histórico do interessado: interações e movimentações, da mais recente para a mais antiga pela data e hora da ocorrência,
  // com cursor (D4). Traz o autor de cada registro e o que ESTA pessoa pode editar (autoria e 7 dias, ou administrador).
  if ((m = path.match(/^\/api\/crm\/leads\/([0-9a-f-]{36})\/interactions$/)) && ['GET', 'POST'].includes(method)) {
    const id = m[1];
    const lead = await first(db, 'SELECT id, status, archived_at FROM crm_leads WHERE id = ?', id);
    if (!lead) throw new HttpError(404, 'Interessado não encontrado.');
    const open = !lead.archived_at && lead.status !== 'convertido';
    const mayEdit = r => open && r.kind !== 'sistema' && (me.role === 'admin' || (r.staff_id === me.id && Date.now() - Date.parse(r.created_at) < OWN_DAYS * 864e5));
    if (method === 'GET') {
      const q = url.searchParams, limit = int(q.get('limit') || 50, 1, 100, 'Limite');
      const cur = q.get('cursor') ? crmCursorRead(q.get('cursor')) : null;
      const rows = await all(db, `${CRM_INTERACTION_SELECT} WHERE i.lead_id = ?${cur ? ' AND (i.occurred_at < ? OR (i.occurred_at = ? AND i.id < ?))' : ''}
        ORDER BY i.occurred_at DESC, i.id DESC LIMIT ?`, id, ...(cur ? [cur[0], cur[0], cur[1]] : []), limit + 1);
      const page = rows.slice(0, limit), last = page[page.length - 1];
      return json({ items: page.map(r => crmInteractionOut(r, mayEdit(r))), next_cursor: rows.length > limit ? crmCursorAt(last.occurred_at, last.id) : null });
    }
    if (lead.archived_at) throw new HttpError(409, 'Interessado arquivado: restaure antes de registrar interações.');
    if (lead.status === 'convertido') throw new HttpError(409, 'Interessado já convertido em aluno: o histórico segue na ficha do aluno.');
    const o = await crmInteractionFields(db, await body()), iid = uuid();
    const cond = "id = ? AND archived_at IS NULL AND status <> 'convertido'";
    const res = await db.batch([
      audit(db, 'crm_interaction_created', { actor: me.id, detail: { lead: id, interacao: iid, tipo: o.kind, aula: !!o.lesson_id } }, { where: `EXISTS (SELECT 1 FROM crm_leads WHERE ${cond})`, params: [id] }),
      db.prepare(`INSERT INTO crm_interactions (id, lead_id, kind, body, occurred_at, staff_id, lesson_id)
          SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM crm_leads WHERE ${cond})`).bind(iid, id, o.kind, o.body, o.occurred_at, me.id, o.lesson_id, id)
    ]);
    if (res[1].meta?.changes !== 1) throw new HttpError(409, 'O interessado mudou enquanto você registrava. Recarregue e tente de novo.');
    const r = await first(db, `${CRM_INTERACTION_SELECT} WHERE i.id = ?`, iid);
    return json({ interaction: crmInteractionOut(r, mayEdit(r)) }, 201);
  }
  // Editar ou excluir uma interação: o autor em até OWN_DAYS dias ou o administrador (ownRecent, com action_denied).
  // Registros automáticos do funil ('sistema') não são alterados nem apagados: são a trilha das movimentações.
  if ((m = path.match(/^\/api\/crm\/interactions\/([0-9a-f-]{36})$/)) && ['PUT', 'DELETE'].includes(method)) {
    const iid = m[1];
    const it = await first(db, 'SELECT i.*, l.status lead_status, l.archived_at lead_archived FROM crm_interactions i LEFT JOIN crm_leads l ON l.id = i.lead_id WHERE i.id = ?', iid);
    if (!it) throw new HttpError(404, 'Interação não encontrada.');
    if (it.kind === 'sistema') throw new HttpError(409, 'Registros automáticos do funil não são alterados nem apagados.');
    await ownRecent(it.staff_id, it.created_at, 'interações', method === 'PUT' ? 'crm_interaction_update' : 'crm_interaction_delete', null);
    if (it.lead_id && it.lead_archived) throw new HttpError(409, 'Interessado arquivado: restaure antes de alterar o histórico.');
    if (it.lead_id && it.lead_status === 'convertido') throw new HttpError(409, 'Interessado já convertido em aluno.');
    // Mesma condição no evento e na escrita. updated_at lido protege contra duas edições ao mesmo tempo.
    // CRM-07: interação de aluno (acompanhamento e retenção) segue as mesmas regras de autoria e prazo.
    const cond = it.lead_id ? "id = ? AND kind <> 'sistema' AND updated_at IS ? AND EXISTS (SELECT 1 FROM crm_leads WHERE id = ? AND archived_at IS NULL AND status <> 'convertido')"
      : "id = ? AND kind <> 'sistema' AND updated_at IS ? AND EXISTS (SELECT 1 FROM students WHERE id = ?)";
    const cp = [iid, it.updated_at, it.lead_id || it.student_id], who = it.lead_id ? { lead: it.lead_id } : { aluno: it.student_id };
    if (method === 'DELETE') {
      const res = await db.batch([
        audit(db, 'crm_interaction_deleted', { actor: me.id, detail: { ...who, interacao: iid, tipo: it.kind } }, { where: `EXISTS (SELECT 1 FROM crm_interactions WHERE ${cond})`, params: cp }),
        db.prepare(`DELETE FROM crm_interactions WHERE ${cond}`).bind(...cp)
      ]);
      if (res[1].meta?.changes !== 1) throw new HttpError(409, 'A interação mudou enquanto você excluía. Recarregue e tente de novo.');
      return json({ ok: true });
    }
    const o = await crmInteractionFields(db, await body(), !!it.student_id);
    const changed = CRM_INTERACTION_FIELDS.filter(k => (o[k] ?? null) !== (it[k] ?? null));
    if (changed.length) {
      const res = await db.batch([
        audit(db, 'crm_interaction_updated', { actor: me.id, detail: { ...who, interacao: iid, campos: changed } }, { where: `EXISTS (SELECT 1 FROM crm_interactions WHERE ${cond})`, params: cp }),
        db.prepare(`UPDATE crm_interactions SET kind = ?, body = ?, occurred_at = ?, lesson_id = ?, outcome = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE ${cond}`)
          .bind(o.kind, o.body, o.occurred_at, o.lesson_id, o.outcome, ...cp)
      ]);
      if (res[1].meta?.changes !== 1) throw new HttpError(409, 'A interação mudou enquanto você editava. Recarregue e tente de novo.');
    }
    return json({ interaction: crmInteractionOut(await first(db, `${CRM_INTERACTION_SELECT} WHERE i.id = ?`, iid), true) });
  }

  // ---------- CRM-07: retenção e recuperação de alunos (docs/crm.md §13) ----------
  // Painel: alunos sem presença oficial há 7+ dias, por faixa, professor, situação e nome, e os indicadores do período.
  // Os dois perfis veem; só leitura. Nada aqui grava presença.
  if (path === '/api/crm/retention' && method === 'GET') {
    const q = url.searchParams;
    const view = oneOf(q.get('bucket'), ['todos', '7', '14', '21', '30', 'risco', 'retornaram'], 'Faixa', 'todos');
    const cadastro = oneOf(q.get('cadastro'), ['ativo', 'afastado'], 'Cadastro', 'ativo');
    const sit = oneOf(q.get('situacao'), RET_SITUATIONS, 'Situação', null);
    const prof = q.get('professor') || null;
    if (prof && prof !== 'nenhum') idOf(prof, 'Professor');
    const term = retNorm(str(q.get('q'), { max: 80, field: 'Busca' }) || '').trim();
    const to = date(q.get('to') || todayStr(), 'Fim do período', true);
    const from = date(q.get('from') || addDays(to, -29), 'Início do período', true);
    if (from > to) bad('O início do período deve ser antes do fim.');
    if (daysBetween(from, to) > 366) bad('Período de no máximo 1 ano.');
    const R = await retentionData(db, await computeAll(db)), rows = [...R.rows.values()], K = retentionKpis(R, from, to);
    const match = r => (!prof || (prof === 'nenhum' ? !r.instructors.length : r.instructors.some(i => i.id === prof)))
      && (!term || retNorm(`${r.name} ${r.nickname || ''}`).includes(term));
    const pool = rows.filter(r => (cadastro === 'ativo' ? r.status === 'ativo' : r.status !== 'ativo') && r.bucket && match(r) && (!sit || r.situacao === sit));
    const risky = r => r.days_absent >= R.riskDays, back = rows.filter(r => K.returned.has(r.id) && match(r));
    const counts = { todos: pool.length, risco: pool.filter(risky).length, retornaram: back.length };
    for (const b of ['7', '14', '21', '30']) counts[b] = pool.filter(r => r.bucket === b).length;
    const items = view === 'retornaram'
      ? back.map(r => ({ ...retOut(r), ...K.returned.get(r.id) })).sort((a, b) => a.returned_on < b.returned_on ? 1 : a.returned_on > b.returned_on ? -1 : a.name.localeCompare(b.name, 'pt-BR'))
      : pool.filter(r => view === 'todos' || (view === 'risco' ? risky(r) : r.bucket === view))
        .sort((a, b) => b.days_absent - a.days_absent || a.name.localeCompare(b.name, 'pt-BR')).map(retOut);
    return json({ risk_days: R.riskDays, today: R.today, period: { from, to }, kpis: K.kpis, counts, items: items.slice(0, 300), total: items.length });
  }
  // Limite de dias para "em risco" (o at_risk de sempre). Só o administrador; padrão 14.
  if (path === '/api/settings/retention' && method === 'PUT') {
    await admin('settings_update', ['settings', 'risk_days']);
    const b = await body();
    const v = int(b.risk_days, RISK_DAYS_MIN, RISK_DAYS_MAX, 'Limite de dias sem treinar', true);
    const cur = riskDaysOf((await first(db, "SELECT value FROM settings WHERE key = 'risk_days'"))?.value);
    await db.batch([
      ...(v !== cur ? [audit(db, 'settings_updated', { actor: me.id, target: ['settings', 'risk_days'], detail: { de: cur, para: v } },
        { where: "NOT EXISTS (SELECT 1 FROM settings WHERE key = 'risk_days' AND value IS ?)", params: [String(v)] })] : []),
      db.prepare("INSERT INTO settings (key, value) VALUES ('risk_days', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(String(v))
    ]);
    return json({ risk_days: v });
  }
  // Histórico de acompanhamento do ALUNO (contatos de retenção, notas e reativações). O histórico comercial de quando ele era
  // interessado continua no interessado (CRM-06) e não é copiado. A primeira página traz o resumo de retenção.
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/interactions$/)) && ['GET', 'POST'].includes(method)) {
    const sid = m[1];
    if (!(await first(db, 'SELECT 1 x FROM students WHERE id = ?', sid))) throw new HttpError(404, 'Aluno não encontrado.');
    const mayEdit = r => r.kind !== 'sistema' && (me.role === 'admin' || (r.staff_id === me.id && Date.now() - Date.parse(r.created_at) < OWN_DAYS * 864e5));
    if (method === 'GET') {
      const q = url.searchParams, limit = int(q.get('limit') || 50, 1, 100, 'Limite');
      const cur = q.get('cursor') ? crmCursorRead(q.get('cursor')) : null;
      const rows = await all(db, `${CRM_INTERACTION_SELECT} WHERE i.student_id = ?${cur ? ' AND (i.occurred_at < ? OR (i.occurred_at = ? AND i.id < ?))' : ''}
        ORDER BY i.occurred_at DESC, i.id DESC LIMIT ?`, sid, ...(cur ? [cur[0], cur[0], cur[1]] : []), limit + 1);
      const page = rows.slice(0, limit), last = page[page.length - 1];
      let retention = null;
      if (!cur) { const R = await retentionData(db, await computeAll(db)); retention = { risk_days: R.riskDays, ...retOut(R.rows.get(sid)) }; }
      return json({ items: page.map(r => crmInteractionOut(r, mayEdit(r))), next_cursor: rows.length > limit ? crmCursorAt(last.occurred_at, last.id) : null, retention });
    }
    // Registrar um contato (com resultado) e, se pedido, a tarefa de retorno: tudo numa transação.
    const b = await body(), o = await crmInteractionFields(db, b, true), iid = uuid(), now = crmNowLocal();
    let task = null;
    if (b.task != null) {
      if (typeof b.task !== 'object' || Array.isArray(b.task)) bad('Tarefa inválida.');
      task = { ...(await crmTaskFields(db, b.task, now)), id: uuid() };
    }
    const cond = 'EXISTS (SELECT 1 FROM students WHERE id = ?)';
    const stmts = [
      audit(db, 'crm_interaction_created', { actor: me.id, detail: { aluno: sid, interacao: iid, tipo: o.kind, aula: false, ...(o.outcome ? { resultado: o.outcome } : {}), ...(task ? { tarefa: task.id } : {}) } }, { where: cond, params: [sid] }),
      db.prepare(`INSERT INTO crm_interactions (id, student_id, kind, body, occurred_at, staff_id, outcome) SELECT ?, ?, ?, ?, ?, ?, ? WHERE ${cond}`).bind(iid, sid, o.kind, o.body, o.occurred_at, me.id, o.outcome, sid)
    ];
    if (task) stmts.push(
      audit(db, 'crm_task_created', { actor: me.id, detail: { tarefa: task.id, aluno: sid, responsavel: task.assignee_id, horario: !!task.due_time } }, { where: cond, params: [sid] }),
      db.prepare(`INSERT INTO crm_tasks (id, student_id, title, notes, due_date, due_time, assignee_id, created_by) SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${cond}`)
        .bind(task.id, sid, task.title, task.notes, task.due_date, task.due_time, task.assignee_id, me.id, sid));
    const res = await db.batch(stmts);
    if (res[1].meta?.changes !== 1 || (task && res[3].meta?.changes !== 1)) throw new HttpError(409, 'O aluno mudou enquanto você registrava. Recarregue e tente de novo.');
    const r = await first(db, `${CRM_INTERACTION_SELECT} WHERE i.id = ?`, iid);
    return json({ interaction: crmInteractionOut(r, mayEdit(r)), task: task ? crmTaskOut(await first(db, `${CRM_TASK_SELECT} WHERE t.id = ?`, task.id), me, now, OWN_DAYS) : null }, 201);
  }
  // Reativar o cadastro de um aluno trancado ou inativo: o MESMO cadastro volta a ativo (nenhum aluno novo) e fica um registro
  // no histórico. Não é retorno: ele aparece entre os ausentes até a primeira presença confirmada na chamada.
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/reactivate$/)) && method === 'POST') {
    const sid = m[1], st = await first(db, 'SELECT id, status FROM students WHERE id = ?', sid);
    if (!st) throw new HttpError(404, 'Aluno não encontrado.');
    if (st.status === 'ativo') throw new HttpError(409, 'O cadastro já está ativo.');
    const cond = 'EXISTS (SELECT 1 FROM students WHERE id = ? AND status = ?)', cp = [sid, st.status];
    const res = await db.batch([
      audit(db, 'student_status_changed', { actor: me.id, target: ['student', sid], detail: { de: st.status, para: 'ativo' } }, { where: cond, params: cp }),
      ...(isFree ? [] : [db.prepare(`INSERT INTO crm_interactions (id, student_id, kind, body, occurred_at, staff_id) SELECT ?, ?, 'sistema', ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ? WHERE ${cond}`)
        .bind(uuid(), sid, `Cadastro reativado (estava ${st.status}). O retorno conta com a presença confirmada na chamada.`, me.id, ...cp)]),
      db.prepare("UPDATE students SET status = 'ativo', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = ?").bind(...cp)
    ]);
    if (res.at(-1).meta?.changes !== 1) throw new HttpError(409, 'O cadastro mudou enquanto você reativava. Recarregue e tente de novo.');
    return json({ ok: true, status: 'ativo' });
  }

  // ---------- EST-01: produtos e estoque (docs/estoque.md) ----------
  // Matriz: consultar = os dois perfis; entrada (compra, devolução), saída (uso interno, perda) e entrega a aluno = os dois
  // perfis; catálogo (categorias, produtos, variações, saldo inicial), ajustes e correções = só administrador (action_denied).
  // FIN-01: financeiro (só administrador; sem a migração 015, 501). Ver finRoute.
  if (path.startsWith('/api/fin/')) return finRoute({ db, me, path, method, url, body, admin });

  if (path.startsWith('/api/stock/')) {
    const isAdm = me.role === 'admin';
    // ----- categorias -----
    if (path === '/api/stock/categories' && method === 'GET') {
      return json({ items: (await all(db, `SELECT c.*, (SELECT count(*) FROM stock_products p WHERE p.category_id = c.id) products FROM stock_categories c ORDER BY c.active DESC, c.name COLLATE NOCASE`))
        .map(c => ({ id: c.id, name: c.name, active: !!c.active, products: c.products })) });
    }
    if (path === '/api/stock/categories' && method === 'POST') {
      await admin('stock_admin');
      const name = str((await body()).name, { min: 2, max: 40, field: 'Nome da categoria', required: true }), id = uuid();
      if (await first(db, 'SELECT 1 x FROM stock_categories WHERE name = ? COLLATE NOCASE', name)) throw new HttpError(409, 'Já existe uma categoria com esse nome.');
      try {
        await db.batch([audit(db, 'stock_category_created', { actor: me.id, detail: { categoria: id } }), db.prepare('INSERT INTO stock_categories (id, name) VALUES (?, ?)').bind(id, name)]);
      } catch (e) { if (stkUnique(e)) throw new HttpError(409, 'Já existe uma categoria com esse nome.'); throw e; }
      return json({ category: { id, name, active: true, products: 0 } }, 201);
    }
    if ((m = path.match(/^\/api\/stock\/categories\/([0-9a-f-]{36})$/)) && method === 'PUT') {
      await admin('stock_admin');
      const id = m[1], c = await first(db, 'SELECT * FROM stock_categories WHERE id = ?', id);
      if (!c) throw new HttpError(404, 'Categoria não encontrada.');
      const b = await body(), o = { name: str(b.name ?? c.name, { min: 2, max: 40, field: 'Nome da categoria', required: true }), active: flag(b.active, 'Ativa', c.active) };
      const campos = ['name', 'active'].filter(k => o[k] !== c[k]);
      if (campos.length) {
        try {
          await db.batch([audit(db, 'stock_category_updated', { actor: me.id, detail: { categoria: id, campos } }),
            db.prepare(`UPDATE stock_categories SET name = ?, active = ?, updated_at = ${STK_NOW} WHERE id = ?`).bind(o.name, o.active, id)]);
        } catch (e) { if (stkUnique(e)) throw new HttpError(409, 'Já existe uma categoria com esse nome.'); throw e; }
      }
      return json({ category: { id, name: o.name, active: !!o.active } });
    }
    // ----- produtos -----
    if (path === '/api/stock/products' && method === 'GET') {
      const q = url.searchParams, st = oneOf(q.get('status'), ['ativos', 'inativos', 'todos'], 'Situação', 'ativos');
      const cat = q.get('category') || null; if (cat && cat !== 'nenhuma') idOf(cat, 'Categoria');
      const level = oneOf(q.get('stock'), ['baixo', 'zerado', 'alerta'], 'Estoque', null);
      const term = str(q.get('q'), { max: 80, field: 'Busca' });
      const w = [], p = [];
      if (st !== 'todos') { w.push('p.active = ?'); p.push(st === 'ativos' ? 1 : 0); }
      if (cat) { if (cat === 'nenhuma') w.push('p.category_id IS NULL'); else { w.push('p.category_id = ?'); p.push(cat); } }
      if (term) { w.push("(p.name LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM stock_variants x WHERE x.product_id = p.id AND (x.name LIKE ? ESCAPE '\\' OR x.sku LIKE ? ESCAPE '\\')))"); const l = likeOf(term); p.push(l, l, l); }
      const rows = await all(db, `SELECT p.*, c.name category_name,
          (SELECT count(*) FROM stock_variants v WHERE v.product_id = p.id AND v.active = 1) variants,
          (SELECT coalesce(sum(v.qty), 0) FROM stock_variants v WHERE v.product_id = p.id AND v.active = 1) total_qty,
          (SELECT count(*) FROM stock_variants v WHERE v.product_id = p.id AND v.active = 1 AND v.qty = 0) zero,
          (SELECT count(*) FROM stock_variants v WHERE v.product_id = p.id AND v.active = 1 AND v.qty > 0 AND v.min_qty > 0 AND v.qty <= v.min_qty) low
        FROM stock_products p LEFT JOIN stock_categories c ON c.id = p.category_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY p.name COLLATE NOCASE`, ...p);
      const items = rows.map(r => ({ id: r.id, name: r.name, description: r.description, category: r.category_id ? { id: r.category_id, name: r.category_name } : null, active: !!r.active,
        variants: r.variants, total_qty: r.total_qty, low: r.low, zero: r.zero, updated_at: r.updated_at }))
        .filter(r => !level || (level === 'baixo' ? r.low : level === 'zerado' ? r.zero : r.low || r.zero));
      return json({ items });
    }
    if (path === '/api/stock/products' && method === 'POST') {
      await admin('stock_admin');
      const b = await body(), o = await stkProductFields(db, b), pid = uuid();
      const vs = Array.isArray(b.variants) ? b.variants : [];
      if (vs.length > 60) bad('No máximo 60 variações por vez.');
      const variants = vs.map(x => ({ ...stkVariantFields(x || {}), id: uuid(), initial: int((x || {}).initial_qty ?? 0, 0, 1000000, 'Saldo inicial') ?? 0 }));
      if (!variants.length) variants.push({ name: 'Único', size: null, color: null, sku: null, min_qty: 0, id: uuid(), initial: 0 });   // produto sem variação: uma, "Único"
      const dupe = (list, k) => { const seen = new Set(); for (const v of list) { const key = v[k] && v[k].toLowerCase(); if (key && seen.has(key)) return v[k]; seen.add(key); } return null; };
      if (dupe(variants, 'name')) bad(`Variação repetida: ${dupe(variants, 'name')}.`);
      if (dupe(variants, 'sku')) bad(`Código (SKU) repetido: ${dupe(variants, 'sku')}.`);
      if (await first(db, 'SELECT 1 x FROM stock_products WHERE name = ? COLLATE NOCASE', o.name)) throw new HttpError(409, 'Já existe um produto com esse nome. Abra o produto e acrescente a variação.');
      for (const v of variants) if (v.sku && await first(db, 'SELECT 1 x FROM stock_variants WHERE sku = ? COLLATE NOCASE', v.sku)) throw new HttpError(409, `O código ${v.sku} já é de outra variação.`);
      const stmts = [audit(db, 'stock_product_created', { actor: me.id, detail: { produto: pid, variacoes: variants.length, categoria: o.category_id } }),
        db.prepare('INSERT INTO stock_products (id, name, description, category_id, created_by) VALUES (?, ?, ?, ?, ?)').bind(pid, o.name, o.description, o.category_id, me.id)];
      for (const v of variants) {
        stmts.push(db.prepare('INSERT INTO stock_variants (id, product_id, name, size, color, sku, min_qty) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(v.id, pid, v.name, v.size, v.color, v.sku, v.min_qty));
        if (v.initial) stmts.push(...stkMoveStmts(db, { id: uuid(), variant_id: v.id, direction: 'entrada', kind: 'saldo_inicial', quantity: v.initial, staff_id: me.id }));
      }
      try { await db.batch(stmts); }
      catch (e) { const u = stkUnique(e); if (u) throw new HttpError(409, /sku/.test(u) ? 'Código (SKU) já usado por outra variação.' : 'Já existe um produto com esse nome.'); throw e; }
      return json({ product_id: pid }, 201);
    }
    if ((m = path.match(/^\/api\/stock\/products\/([0-9a-f-]{36})$/)) && ['GET', 'PUT'].includes(method)) {
      const id = m[1], p = await first(db, 'SELECT p.*, c.name category_name FROM stock_products p LEFT JOIN stock_categories c ON c.id = p.category_id WHERE p.id = ?', id);
      if (!p) throw new HttpError(404, 'Produto não encontrado.');
      if (method === 'PUT') {
        await admin('stock_admin');
        const b = await body(), o = { ...(await stkProductFields(db, b)), active: flag(b.active, 'Ativo', p.active) };
        const campos = STK_PRODUCT_FIELDS.filter(k => (o[k] ?? null) !== (p[k] ?? null));
        if (campos.length) {
          if (o.name.toLowerCase() !== p.name.toLowerCase() && await first(db, 'SELECT 1 x FROM stock_products WHERE name = ? COLLATE NOCASE AND id <> ?', o.name, id)) throw new HttpError(409, 'Já existe um produto com esse nome.');
          try {
            await db.batch([audit(db, 'stock_product_updated', { actor: me.id, detail: { produto: id, campos } }),
              db.prepare(`UPDATE stock_products SET name = ?, description = ?, category_id = ?, active = ?, updated_at = ${STK_NOW} WHERE id = ?`).bind(o.name, o.description, o.category_id, o.active, id)]);
          } catch (e) { if (stkUnique(e)) throw new HttpError(409, 'Já existe um produto com esse nome.'); throw e; }
        }
      }
      const r = await first(db, 'SELECT p.*, c.name category_name, s.name creator FROM stock_products p LEFT JOIN stock_categories c ON c.id = p.category_id LEFT JOIN staff s ON s.id = p.created_by WHERE p.id = ?', id);
      const variants = await all(db, 'SELECT * FROM stock_variants WHERE product_id = ? ORDER BY active DESC, created_at, name COLLATE NOCASE', id);
      return json({ product: { id: r.id, name: r.name, description: r.description, category: r.category_id ? { id: r.category_id, name: r.category_name } : null, active: !!r.active,
        created_by: r.creator || null, created_at: r.created_at, updated_at: r.updated_at }, variants: variants.map(stkVariantOut) });
    }
    // ----- variações -----
    if ((m = path.match(/^\/api\/stock\/products\/([0-9a-f-]{36})\/variants$/)) && method === 'POST') {
      await admin('stock_admin');
      const pid = m[1];
      if (!(await first(db, 'SELECT 1 x FROM stock_products WHERE id = ?', pid))) throw new HttpError(404, 'Produto não encontrado.');
      const b = await body(), v = stkVariantFields(b), vid = uuid(), initial = int(b.initial_qty ?? 0, 0, 1000000, 'Saldo inicial') ?? 0;
      if (await first(db, 'SELECT 1 x FROM stock_variants WHERE product_id = ? AND name = ? COLLATE NOCASE', pid, v.name)) throw new HttpError(409, `Este produto já tem a variação ${v.name}.`);
      if (v.sku && await first(db, 'SELECT 1 x FROM stock_variants WHERE sku = ? COLLATE NOCASE', v.sku)) throw new HttpError(409, `O código ${v.sku} já é de outra variação.`);
      const stmts = [audit(db, 'stock_variant_created', { actor: me.id, detail: { produto: pid, variacao: vid, saldo_inicial: initial } }),
        db.prepare('INSERT INTO stock_variants (id, product_id, name, size, color, sku, min_qty) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(vid, pid, v.name, v.size, v.color, v.sku, v.min_qty)];
      if (initial) stmts.push(...stkMoveStmts(db, { id: uuid(), variant_id: vid, direction: 'entrada', kind: 'saldo_inicial', quantity: initial, staff_id: me.id }, { active: false }));
      try { await db.batch(stmts); }
      catch (e) { const u = stkUnique(e); if (u) throw new HttpError(409, /sku/.test(u) ? 'Código (SKU) já usado por outra variação.' : 'Este produto já tem essa variação.'); throw e; }
      return json({ variant: stkVariantOut(await first(db, 'SELECT * FROM stock_variants WHERE id = ?', vid)) }, 201);
    }
    // Editar a variação não mexe no saldo (saldo só muda por movimentação).
    if ((m = path.match(/^\/api\/stock\/variants\/([0-9a-f-]{36})$/)) && method === 'PUT') {
      await admin('stock_admin');
      const vid = m[1], cur = await first(db, 'SELECT * FROM stock_variants WHERE id = ?', vid);
      if (!cur) throw new HttpError(404, 'Variação não encontrada.');
      const b = await body();
      if (b.qty !== undefined || b.initial_qty !== undefined) bad('O saldo não se edita: registre uma entrada, saída ou ajuste.');
      const o = { ...stkVariantFields(b), active: flag(b.active, 'Ativa', cur.active) };
      const campos = STK_VARIANT_FIELDS.filter(k => (o[k] ?? null) !== (cur[k] ?? null));
      if (campos.length) {
        if (o.name.toLowerCase() !== cur.name.toLowerCase() && await first(db, 'SELECT 1 x FROM stock_variants WHERE product_id = ? AND name = ? COLLATE NOCASE AND id <> ?', cur.product_id, o.name, vid)) throw new HttpError(409, `Este produto já tem a variação ${o.name}.`);
        if (o.sku && await first(db, 'SELECT 1 x FROM stock_variants WHERE sku = ? COLLATE NOCASE AND id <> ?', o.sku, vid)) throw new HttpError(409, `O código ${o.sku} já é de outra variação.`);
        try {
          await db.batch([audit(db, 'stock_variant_updated', { actor: me.id, detail: { produto: cur.product_id, variacao: vid, campos } }),
            db.prepare(`UPDATE stock_variants SET name = ?, size = ?, color = ?, sku = ?, min_qty = ?, active = ?, updated_at = ${STK_NOW} WHERE id = ?`).bind(o.name, o.size, o.color, o.sku, o.min_qty, o.active, vid)]);
        } catch (e) { const u = stkUnique(e); if (u) throw new HttpError(409, /sku/.test(u) ? 'Código (SKU) já usado por outra variação.' : 'Este produto já tem essa variação.'); throw e; }
      }
      return json({ variant: stkVariantOut(await first(db, 'SELECT * FROM stock_variants WHERE id = ?', vid)) });
    }
    // ----- movimentações -----
    if (path === '/api/stock/movements' && method === 'GET') {
      const q = url.searchParams, w = [], p = [];
      const idf = (k, col, field) => { const v = idOf(q.get(k), field); if (v) { w.push(`${col} = ?`); p.push(v); } };
      idf('product', 'p.id', 'Produto'); idf('variant', 'm.variant_id', 'Variação'); idf('category', 'p.category_id', 'Categoria'); idf('student', 'm.student_id', 'Aluno');
      const staff = q.get('staff'); if (staff) { idOf(staff, 'Responsável'); w.push('m.staff_id = ?'); p.push(staff); }
      const dir = oneOf(q.get('direction'), ['entrada', 'saida'], 'Tipo', null); if (dir) { w.push('m.direction = ?'); p.push(dir); }
      const kind = oneOf(q.get('kind'), ['saldo_inicial', ...STK_IN, ...STK_OUT, 'correcao'], 'Motivo', null); if (kind) { w.push('m.kind = ?'); p.push(kind); }
      const from = date(q.get('from'), 'Início do período'), to = date(q.get('to'), 'Fim do período');
      if (from && to && from > to) bad('O início do período deve ser antes do fim.');
      if (from) { w.push("date(m.occurred_at, '-3 hours') >= ?"); p.push(from); }
      if (to) { w.push("date(m.occurred_at, '-3 hours') <= ?"); p.push(to); }
      const limit = int(q.get('limit') || 50, 1, 200, 'Limite'), offset = int(q.get('offset') || 0, 0, 1000000, 'Início') || 0;
      const rows = await all(db, `${STK_MOV_SELECT} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY m.occurred_at DESC, m.id DESC LIMIT ? OFFSET ?`, ...p, limit + 1, offset);
      return json({ items: rows.slice(0, limit).map(r => stkMovOut(r, me)), next_offset: rows.length > limit ? offset + limit : null });
    }
    // Entrada, saída, entrega ou ajuste. request_id (gerado pela tela ao abrir o formulário) torna a operação idempotente:
    // repetir a mesma requisição devolve a movimentação já gravada, sem mexer no saldo de novo.
    if (path === '/api/stock/movements' && method === 'POST') {
      const b = await body();
      const kind = oneOf(b.kind, [...STK_IN, ...STK_OUT], 'Motivo da movimentação', null);
      if (!kind) bad('Escolha o motivo da movimentação.');
      if (STK_ADJUST.includes(kind)) await admin('stock_adjust');
      const rid = str(b.request_id, { min: 8, max: 64, field: 'Identificador da requisição', required: true });
      const mv = { id: uuid(), variant_id: idOf(b.variant_id, 'Variação', true), direction: STK_IN.includes(kind) ? 'entrada' : 'saida', kind,
        quantity: int(b.quantity, 1, 100000, 'Quantidade', true), note: str(b.note, { max: 500, field: 'Observação' }) || null,
        student_id: kind === 'entrega' ? idOf(b.student_id, 'Aluno', true) : null, request_id: rid, staff_id: me.id };
      if (kind !== 'entrega' && b.student_id) bad('Aluno só vale para entrega.');
      if (STK_ADJUST.includes(kind) && !mv.note) bad('Ajuste precisa de justificativa (observação).');
      const expected = b.expected_qty === undefined || b.expected_qty === null || b.expected_qty === '' ? null : int(b.expected_qty, 0, 1000000, 'Saldo esperado');
      const replay = async () => {
        const r = await first(db, `${STK_MOV_SELECT} WHERE m.request_id = ?`, rid);
        if (!r) return null;
        if (r.staff_id !== me.id || r.variant_id !== mv.variant_id || r.kind !== kind || r.quantity !== mv.quantity || (r.student_id || null) !== mv.student_id)
          throw new HttpError(409, 'Esta requisição já foi usada para outra movimentação.');
        return json({ movement: stkMovOut(r, me), replay: true });
      };
      const prev = await replay(); if (prev) return prev;
      if (mv.student_id && !(await first(db, 'SELECT 1 x FROM students WHERE id = ?', mv.student_id))) throw new HttpError(404, 'Aluno não encontrado.');
      const stmts = stkMoveStmts(db, mv, { expected, ...(mv.student_id ? { extra: ' AND EXISTS (SELECT 1 FROM students WHERE id = ?)', extraP: [mv.student_id] } : {}) });
      if (STK_ADJUST.includes(kind)) stmts.push(audit(db, 'stock_adjusted', { actor: me.id, detail: { movimento: mv.id, variacao: mv.variant_id, motivo: kind, quantidade: mv.quantity } },
        { where: 'EXISTS (SELECT 1 FROM stock_movements WHERE id = ?)', params: [mv.id] }));
      let res;
      try { res = await db.batch(stmts); }
      catch (e) { if (stkUnique(e)) { const again = await replay(); if (again) return again; } throw e; }
      if (res[0].meta?.changes !== 1) {
        if (mv.student_id && !(await first(db, 'SELECT 1 x FROM students WHERE id = ?', mv.student_id))) throw new HttpError(404, 'Aluno não encontrado.');
        await stkWhyNot(db, mv.variant_id, mv, expected);
      }
      return json({ movement: stkMovOut(await first(db, `${STK_MOV_SELECT} WHERE m.id = ?`, mv.id), me) }, 201);
    }
    // Correção (só administrador): movimentação oposta, mesma quantidade, apontando para a original. A original fica.
    if ((m = path.match(/^\/api\/stock\/movements\/([0-9a-f-]{36})\/correct$/)) && method === 'POST') {
      await admin('stock_adjust');
      const oid = m[1], o = await first(db, 'SELECT * FROM stock_movements WHERE id = ?', oid);
      if (!o) throw new HttpError(404, 'Movimentação não encontrada.');
      if (o.kind === 'correcao') throw new HttpError(409, 'Correção não se corrige: registre uma nova movimentação.');
      if (o.kind === 'saldo_inicial') throw new HttpError(409, 'Saldo inicial não se corrige: registre um ajuste com justificativa.');
      const b = await body(), rid = str(b.request_id, { min: 8, max: 64, field: 'Identificador da requisição', required: true });
      const note = str(b.note, { min: 3, max: 500, field: 'Motivo da correção', required: true });
      const done = await first(db, `${STK_MOV_SELECT} WHERE m.request_id = ?`, rid);
      if (done) { if (done.corrects_id !== oid || done.staff_id !== me.id) throw new HttpError(409, 'Esta requisição já foi usada para outra movimentação.'); return json({ movement: stkMovOut(done, me), replay: true }); }
      if (await first(db, 'SELECT 1 x FROM stock_movements WHERE corrects_id = ?', oid)) throw new HttpError(409, 'Esta movimentação já foi corrigida.');
      const mv = { id: uuid(), variant_id: o.variant_id, direction: o.direction === 'entrada' ? 'saida' : 'entrada', kind: 'correcao', quantity: o.quantity, note,
        student_id: o.student_id, corrects_id: oid, request_id: rid, staff_id: me.id };
      const stmts = [...stkMoveStmts(db, mv, { active: false, extra: ' AND NOT EXISTS (SELECT 1 FROM stock_movements WHERE corrects_id = ?)', extraP: [oid] }),
        audit(db, 'stock_adjusted', { actor: me.id, detail: { movimento: mv.id, variacao: mv.variant_id, motivo: 'correcao', quantidade: mv.quantity, corrige: oid } },
          { where: 'EXISTS (SELECT 1 FROM stock_movements WHERE id = ?)', params: [mv.id] })];
      let res;
      try { res = await db.batch(stmts); }
      catch (e) { if (stkUnique(e)) throw new HttpError(409, 'Esta movimentação já foi corrigida.'); throw e; }
      if (res[0].meta?.changes !== 1) {
        if (await first(db, 'SELECT 1 x FROM stock_movements WHERE corrects_id = ?', oid)) throw new HttpError(409, 'Esta movimentação já foi corrigida.');
        await stkWhyNot(db, mv.variant_id, mv, null, false);
      }
      return json({ movement: stkMovOut(await first(db, `${STK_MOV_SELECT} WHERE m.id = ?`, mv.id), me) }, 201);
    }
    // ----- painel -----
    if (path === '/api/stock/overview' && method === 'GET') {
      const q = url.searchParams, to = date(q.get('to') || todayStr(), 'Fim do período', true), from = date(q.get('from') || addDays(to, -29), 'Início do período', true);
      if (from > to) bad('O início do período deve ser antes do fim.');
      const live = 'v.active = 1 AND p.active = 1';
      const [k, flow, low, recent] = await Promise.all([
        first(db, `SELECT (SELECT count(*) FROM stock_products WHERE active = 1) produtos,
            (SELECT count(*) FROM stock_variants v JOIN stock_products p ON p.id = v.product_id WHERE ${live}) variacoes,
            (SELECT count(*) FROM stock_variants v JOIN stock_products p ON p.id = v.product_id WHERE ${live} AND v.qty > 0 AND v.min_qty > 0 AND v.qty <= v.min_qty) baixo,
            (SELECT count(*) FROM stock_variants v JOIN stock_products p ON p.id = v.product_id WHERE ${live} AND v.qty = 0) zerado,
            (SELECT count(DISTINCT p.id) FROM stock_variants v JOIN stock_products p ON p.id = v.product_id WHERE ${live} AND (v.qty = 0 OR (v.min_qty > 0 AND v.qty <= v.min_qty))) produtos_alerta`),
        all(db, `SELECT m.direction d, m.kind k, count(*) n, sum(m.quantity) q FROM stock_movements m WHERE date(m.occurred_at, '-3 hours') BETWEEN ? AND ? GROUP BY m.direction, m.kind`, from, to),
        all(db, `SELECT v.*, p.name product_name FROM stock_variants v JOIN stock_products p ON p.id = v.product_id WHERE ${live} AND (v.qty = 0 OR (v.min_qty > 0 AND v.qty <= v.min_qty))
          ORDER BY v.qty, p.name COLLATE NOCASE, v.name COLLATE NOCASE LIMIT 50`),
        all(db, `${STK_MOV_SELECT} ORDER BY m.occurred_at DESC, m.id DESC LIMIT 10`)
      ]);
      const sum = d => ({ movimentos: flow.filter(r => r.d === d).reduce((t, r) => t + r.n, 0), unidades: flow.filter(r => r.d === d).reduce((t, r) => t + r.q, 0) });
      return json({ period: { from, to }, kpis: { ...k, entradas: sum('entrada'), saidas: sum('saida') },
        por_motivo: flow.map(r => ({ direction: r.d, kind: r.k, movimentos: r.n, unidades: r.q })),
        alerta: low.map(v => ({ ...stkVariantOut(v), product_name: v.product_name })), recentes: recent.map(r => stkMovOut(r, me)) });
    }
    throw new HttpError(404, 'Rota não encontrada.');
  }
  // Materiais recebidos pelo aluno (entregas e as correções delas). Separado de presença, tarefas e CRM.
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/terms$/)) && method === 'GET') {
    const stu = await first(db, 'SELECT id, name, birth_date FROM students WHERE id = ?', m[1]);
    if (!stu) throw new HttpError(404, 'Aluno não encontrado.');
    const required = await termsRequired(db);
    if (!(await hasTerms(db))) return json({ available: false, required: false, version: TERMS_VERSION, accepted: null, history: [] });
    const rows = await all(db, 'SELECT terms_version, accepted_name, accepted_role, health_status, health_notes, parq_answers, accepted_at FROM terms_acceptances WHERE student_id = ? ORDER BY accepted_at DESC LIMIT 10', m[1]);
    const out = r => ({ version: r.terms_version, accepted_by: r.accepted_name, role: r.accepted_role, health_status: r.health_status, health_notes: r.health_notes, answers: JSON.parse(r.parq_answers), accepted_at: r.accepted_at });
    const cur = rows.find(r => r.terms_version === TERMS_VERSION);
    return json({ available: true, required, version: TERMS_VERSION, minor: ageOn(stu.birth_date, todayStr()) !== null && ageOn(stu.birth_date, todayStr()) < 18, accepted: cur ? out(cur) : null, history: rows.map(out), questions: TERMS_DOC.parq });
  }
  if (path === '/api/settings/terms' && method === 'PUT') {
    await admin('settings_update', ['settings', 'portal_terms_required']);
    const b = await body();
    if (typeof b.required !== 'boolean') bad('Informe se o termo é exigido (verdadeiro ou falso).');
    await db.batch([
      db.prepare("INSERT INTO settings (key, value) VALUES ('portal_terms_required', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(b.required ? '1' : '0'),
      audit(db, 'terms_setting_updated', { actor: me.id, target: ['settings', 'portal_terms_required'], detail: { ativo: b.required } })
    ]);
    return json({ required: b.required });
  }
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/materials$/)) && method === 'GET') {
    if (!(await first(db, 'SELECT 1 x FROM students WHERE id = ?', m[1]))) throw new HttpError(404, 'Aluno não encontrado.');
    const rows = await all(db, `${STK_MOV_SELECT} WHERE m.student_id = ? ORDER BY m.occurred_at DESC, m.id DESC LIMIT 200`, m[1]);
    return json({ items: rows.map(r => stkMovOut(r, me)) });
  }

  // ---------- GRD-01: graduação e evolução técnica (docs/graduacao.md) ----------
  // Matriz: consultar, incluir aluno em um sistema, promover, observações técnicas, agendar, registrar e cancelar avaliação
  // agendada = os dois perfis; configurar sistemas, faixas e critérios, corrigir registro e anular avaliação realizada = só
  // administrador (action_denied). Nada aqui cria presença, aluno, conta ou acesso, nem mexe na graduação de jiu-jitsu antiga.
  if (path.startsWith('/api/grad/')) {
    const NOW = STK_NOW;
    // ----- sistemas -----
    if (path === '/api/grad/systems' && method === 'GET') {
      const st = oneOf(url.searchParams.get('status'), ['ativos', 'inativos', 'todos'], 'Situação', 'todos');
      const rows = await all(db, `SELECT id FROM grad_systems ${st === 'todos' ? '' : `WHERE active = ${st === 'ativos' ? 1 : 0}`} ORDER BY active DESC, modality COLLATE NOCASE, name COLLATE NOCASE`);
      return json({ items: await Promise.all(rows.map(r => grdSystemFull(db, r.id))) });
    }
    if (path === '/api/grad/systems' && method === 'POST') {
      await admin('grad_admin');
      const b = await body(), o = grdSystemFields(b), sid = uuid();
      const lv = list(b.levels, 'Faixas'), cr = list(b.criteria, 'Critérios');
      if (!lv.length) bad('Cadastre pelo menos uma faixa ou nível.');
      if (lv.length > GRD_LEVELS_MAX) bad(`No máximo ${GRD_LEVELS_MAX} faixas por sistema.`);
      if (cr.length > GRD_CRITERIA_MAX) bad(`No máximo ${GRD_CRITERIA_MAX} critérios por sistema.`);
      const levels = lv.map((x, i) => ({ ...grdLevelFields(x || {}), id: uuid(), position: i + 1 })), criteria = cr.map((x, i) => ({ ...grdCriterionFields(x || {}), id: uuid(), position: i + 1 }));
      const dupe = arr => arr.find((x, i) => arr.findIndex(y => y.name.toLowerCase() === x.name.toLowerCase()) !== i);
      if (dupe(levels)) bad(`A faixa ${dupe(levels).name} aparece duas vezes.`);
      if (dupe(criteria)) bad(`O critério ${dupe(criteria).name} aparece duas vezes.`);
      if (await first(db, 'SELECT 1 x FROM grad_systems WHERE modality = ? COLLATE NOCASE AND name = ? COLLATE NOCASE', o.modality, o.name)) throw new HttpError(409, 'Já existe um sistema com esse nome nesta modalidade.');
      const stmts = [audit(db, 'grad_system_created', { actor: me.id, detail: { sistema: sid, faixas: levels.length, criterios: criteria.length } }),
        db.prepare('INSERT INTO grad_systems (id, modality, name, description, created_by) VALUES (?, ?, ?, ?, ?)').bind(sid, o.modality, o.name, o.description, me.id),
        ...levels.map(l => db.prepare('INSERT INTO grad_levels (id, system_id, name, position, degrees, color, color2) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(l.id, sid, l.name, l.position, l.degrees, l.color, l.color2)),
        ...criteria.map(c => db.prepare('INSERT INTO grad_criteria (id, system_id, name, description, position) VALUES (?, ?, ?, ?, ?)').bind(c.id, sid, c.name, c.description, c.position))];
      try { await db.batch(stmts); } catch (e) { if (grdUnique(e)) throw new HttpError(409, 'Já existe um sistema com esse nome nesta modalidade.'); throw e; }
      return json({ system: await grdSystemFull(db, sid) }, 201);
    }
    if ((m = path.match(/^\/api\/grad\/systems\/([0-9a-f-]{36})$/)) && ['GET', 'PUT'].includes(method)) {
      const sid = m[1], g = await first(db, 'SELECT * FROM grad_systems WHERE id = ?', sid);
      if (!g) throw new HttpError(404, 'Sistema de graduação não encontrado.');
      if (method === 'PUT') {
        await admin('grad_admin');
        const b = await body(), o = { ...grdSystemFields(b), active: flag(b.active, 'Ativo', g.active) };
        const campos = GRD_SYSTEM_FIELDS.filter(k => (o[k] ?? null) !== (g[k] ?? null));
        if (campos.length) {
          if (await first(db, 'SELECT 1 x FROM grad_systems WHERE modality = ? COLLATE NOCASE AND name = ? COLLATE NOCASE AND id <> ?', o.modality, o.name, sid)) throw new HttpError(409, 'Já existe um sistema com esse nome nesta modalidade.');
          try {
            await db.batch([audit(db, 'grad_system_updated', { actor: me.id, detail: { sistema: sid, campos } }),
              db.prepare(`UPDATE grad_systems SET modality = ?, name = ?, description = ?, active = ?, updated_at = ${NOW} WHERE id = ?`).bind(o.modality, o.name, o.description, o.active, sid)]);
          } catch (e) { if (grdUnique(e)) throw new HttpError(409, 'Já existe um sistema com esse nome nesta modalidade.'); throw e; }
        }
      }
      return json({ system: await grdSystemFull(db, sid) });
    }
    // ----- faixas -----
    if ((m = path.match(/^\/api\/grad\/systems\/([0-9a-f-]{36})\/levels$/)) && method === 'POST') {
      await admin('grad_admin');
      const sid = m[1];
      if (!(await first(db, 'SELECT 1 x FROM grad_systems WHERE id = ?', sid))) throw new HttpError(404, 'Sistema de graduação não encontrado.');
      const b = await body(), o = grdLevelFields(b), lid = uuid();
      const k = await first(db, 'SELECT count(*) n, coalesce(max(position), 0) p FROM grad_levels WHERE system_id = ?', sid);
      if (k.n >= GRD_LEVELS_MAX) bad(`No máximo ${GRD_LEVELS_MAX} faixas por sistema.`);
      if (k.p >= 100) bad('Reorganize as faixas antes de acrescentar outra.');
      if (await first(db, 'SELECT 1 x FROM grad_levels WHERE system_id = ? AND name = ? COLLATE NOCASE', sid, o.name)) throw new HttpError(409, `Este sistema já tem a faixa ${o.name}.`);
      // Entra no fim da sequência (a posição é calculada no próprio INSERT); a ordem se ajusta depois, se precisar.
      try {
        await db.batch([audit(db, 'grad_level_created', { actor: me.id, detail: { sistema: sid, faixa: lid } }),
          db.prepare(`INSERT INTO grad_levels (id, system_id, name, position, degrees, color, color2) SELECT ?, ?, ?, coalesce(max(position), 0) + 1, ?, ?, ? FROM grad_levels WHERE system_id = ?`)
            .bind(lid, sid, o.name, o.degrees, o.color, o.color2, sid)]);
      } catch (e) { if (grdUnique(e)) throw new HttpError(409, 'Este sistema já tem essa faixa (ou a ordem mudou ao mesmo tempo). Tente de novo.'); throw e; }
      return json({ system: await grdSystemFull(db, sid) }, 201);
    }
    // Nova ordem de progressão: a lista completa das faixas do sistema. Os registros antigos guardam a ordem de quando foram
    // feitos (from_position/to_position): reordenar não reescreve o histórico; vale para as próximas promoções.
    if ((m = path.match(/^\/api\/grad\/systems\/([0-9a-f-]{36})\/order$/)) && method === 'PUT') {
      await admin('grad_admin');
      const sid = m[1];
      if (!(await first(db, 'SELECT 1 x FROM grad_systems WHERE id = ?', sid))) throw new HttpError(404, 'Sistema de graduação não encontrado.');
      const b = await body(), ids = list(b.level_ids, 'Ordem das faixas').map(v => idOf(v, 'Faixa', true));
      const cur = await grdLevels(db, sid);
      if (ids.length !== cur.length || new Set(ids).size !== ids.length || !ids.every(id => cur.some(l => l.id === id))) bad('Envie todas as faixas do sistema, cada uma uma vez.');
      const same = `(SELECT group_concat(id, ',') FROM (SELECT id FROM grad_levels WHERE system_id = ? ORDER BY id)) = ?`, sameP = [sid, cur.map(l => l.id).sort().join(',')];
      const res = await db.batch([
        audit(db, 'grad_levels_reordered', { actor: me.id, detail: { sistema: sid, faixas: ids.length } }, { where: same, params: sameP }),
        db.prepare(`UPDATE grad_levels SET position = position + 100 WHERE system_id = ? AND ${same}`).bind(sid, ...sameP),
        ...ids.map((id, i) => db.prepare(`UPDATE grad_levels SET position = ?, updated_at = ${NOW} WHERE id = ? AND system_id = ? AND position > 100`).bind(i + 1, id, sid))
      ]);
      if (res[1].meta?.changes !== cur.length) throw new HttpError(409, 'As faixas mudaram enquanto você reorganizava. Recarregue e tente de novo.');
      return json({ system: await grdSystemFull(db, sid) });
    }
    if ((m = path.match(/^\/api\/grad\/levels\/([0-9a-f-]{36})$/)) && ['PUT', 'DELETE'].includes(method)) {
      await admin('grad_admin');
      const lid = m[1], cur = await first(db, 'SELECT * FROM grad_levels WHERE id = ?', lid);
      if (!cur) throw new HttpError(404, 'Faixa não encontrada.');
      const inUse = `EXISTS (SELECT 1 FROM grad_enrollments WHERE level_id = ?) OR EXISTS (SELECT 1 FROM grad_records WHERE to_level_id = ? OR from_level_id = ?) OR EXISTS (SELECT 1 FROM grad_evaluations WHERE level_id = ?)`;
      if (method === 'DELETE') {
        // Só sai faixa que nunca foi usada. Com aluno, registro ou avaliação: 409 (o caminho é inativar).
        const res = await db.batch([
          audit(db, 'grad_level_deleted', { actor: me.id, detail: { sistema: cur.system_id, faixa: lid } }, { where: `EXISTS (SELECT 1 FROM grad_levels WHERE id = ?) AND NOT (${inUse})`, params: [lid, lid, lid, lid, lid] }),
          db.prepare(`DELETE FROM grad_levels WHERE id = ? AND NOT (${inUse})`).bind(lid, lid, lid, lid, lid)
        ]);
        if (res[1].meta?.changes !== 1) throw new HttpError(409, 'Esta faixa já tem alunos ou histórico de graduação e não pode ser excluída. Inative a faixa para ela não ser mais usada.');
        return json({ system: await grdSystemFull(db, cur.system_id) });
      }
      const b = await body(), o = { ...grdLevelFields(b), active: flag(b.active, 'Ativa', cur.active) };
      const campos = GRD_LEVEL_FIELDS.filter(k => (o[k] ?? null) !== (cur[k] ?? null));
      if (campos.length) {
        if (o.name.toLowerCase() !== cur.name.toLowerCase() && await first(db, 'SELECT 1 x FROM grad_levels WHERE system_id = ? AND name = ? COLLATE NOCASE AND id <> ?', cur.system_id, o.name, lid)) throw new HttpError(409, `Este sistema já tem a faixa ${o.name}.`);
        const over = await first(db, 'SELECT max(degree) d FROM grad_enrollments WHERE level_id = ?', lid);
        if (over && over.d != null && o.degrees < over.d) throw new HttpError(409, `Há aluno com ${over.d} grau(s) nesta faixa: ela não pode ter menos graus que isso.`);
        try {
          await db.batch([audit(db, 'grad_level_updated', { actor: me.id, detail: { sistema: cur.system_id, faixa: lid, campos } }),
            db.prepare(`UPDATE grad_levels SET name = ?, degrees = ?, color = ?, color2 = ?, active = ?, updated_at = ${NOW} WHERE id = ?`).bind(o.name, o.degrees, o.color, o.color2, o.active, lid)]);
        } catch (e) {
          if (grdUnique(e)) throw new HttpError(409, 'Este sistema já tem essa faixa.');
          if (grdTrig(e)) throw new HttpError(409, 'Há aluno com mais graus do que isso nesta faixa.');
          throw e;
        }
      }
      return json({ system: await grdSystemFull(db, cur.system_id) });
    }
    // ----- critérios de avaliação -----
    if ((m = path.match(/^\/api\/grad\/systems\/([0-9a-f-]{36})\/criteria$/)) && method === 'POST') {
      await admin('grad_admin');
      const sid = m[1];
      if (!(await first(db, 'SELECT 1 x FROM grad_systems WHERE id = ?', sid))) throw new HttpError(404, 'Sistema de graduação não encontrado.');
      const b = await body(), o = grdCriterionFields(b), cid = uuid();
      if ((await first(db, 'SELECT count(*) n FROM grad_criteria WHERE system_id = ?', sid)).n >= GRD_CRITERIA_MAX) bad(`No máximo ${GRD_CRITERIA_MAX} critérios por sistema.`);
      if (await first(db, 'SELECT 1 x FROM grad_criteria WHERE system_id = ? AND name = ? COLLATE NOCASE', sid, o.name)) throw new HttpError(409, `Este sistema já tem o critério ${o.name}.`);
      try {
        await db.batch([audit(db, 'grad_criterion_created', { actor: me.id, detail: { sistema: sid, criterio: cid } }),
          db.prepare('INSERT INTO grad_criteria (id, system_id, name, description, position) SELECT ?, ?, ?, ?, coalesce(max(position), 0) + 1 FROM grad_criteria WHERE system_id = ?').bind(cid, sid, o.name, o.description, sid)]);
      } catch (e) { if (grdUnique(e)) throw new HttpError(409, 'Este sistema já tem esse critério.'); throw e; }
      return json({ system: await grdSystemFull(db, sid) }, 201);
    }
    if ((m = path.match(/^\/api\/grad\/criteria\/([0-9a-f-]{36})$/)) && method === 'PUT') {
      await admin('grad_admin');
      const cid = m[1], cur = await first(db, 'SELECT * FROM grad_criteria WHERE id = ?', cid);
      if (!cur) throw new HttpError(404, 'Critério não encontrado.');
      const b = await body(), o = { ...grdCriterionFields(b), active: flag(b.active, 'Ativo', cur.active) };
      const campos = GRD_CRITERION_FIELDS.filter(k => (o[k] ?? null) !== (cur[k] ?? null));
      if (campos.length) {
        if (o.name.toLowerCase() !== cur.name.toLowerCase() && await first(db, 'SELECT 1 x FROM grad_criteria WHERE system_id = ? AND name = ? COLLATE NOCASE AND id <> ?', cur.system_id, o.name, cid)) throw new HttpError(409, `Este sistema já tem o critério ${o.name}.`);
        try {
          await db.batch([audit(db, 'grad_criterion_updated', { actor: me.id, detail: { sistema: cur.system_id, criterio: cid, campos } }),
            db.prepare(`UPDATE grad_criteria SET name = ?, description = ?, active = ?, updated_at = ${NOW} WHERE id = ?`).bind(o.name, o.description, o.active, cid)]);
        } catch (e) { if (grdUnique(e)) throw new HttpError(409, 'Este sistema já tem esse critério.'); throw e; }
      }
      return json({ system: await grdSystemFull(db, cur.system_id) });
    }
    // Repetição de um request_id de registro (promoção, correção): se já existe, tem que ser do mesmo autor e da mesma intenção
    // (same); aí devolve o registro e a trajetória como estão. Outro autor ou outro conteúdo: 409, nada gravado.
    // withRecord = false: a resposta da rota não leva o registro (inclusão no sistema devolve só a trajetória, como no 201).
    const grdReplayRec = async (rid, same, withRecord = true) => {
      const r = await first(db, `${GRD_REC_SELECT} WHERE r.request_id = ?`, rid);
      if (!r) return null;
      if (r.staff_id !== me.id || !same(r)) throw new HttpError(409, 'Esta requisição já foi usada para outro registro.');
      const enrollment = grdEnrOut(await first(db, `${GRD_ENR_SELECT} WHERE e.id = ?`, r.enrollment_id));
      return json(withRecord ? { record: grdRecOut(r, me), enrollment, replay: true } : { enrollment, replay: true });
    };
    // ----- trajetórias (aluno em um sistema) -----
    // Inclui o aluno num sistema com a graduação que ele já tem (registro 'inicial'). Pode ser qualquer faixa ativa: é o ponto
    // de partida (aluno que chega de outra academia), não uma promoção.
    if (path === '/api/grad/enrollments' && method === 'POST') {
      const b = await body(), rid = grdRid(b);
      const o = { student_id: idOf(b.student_id, 'Aluno', true), system_id: idOf(b.system_id, 'Sistema', true), level_id: idOf(b.level_id, 'Faixa', true),
        degree: int(b.degree ?? 0, 0, 10, 'Grau') ?? 0, since: date(b.since, 'Data da graduação atual', true), note: str(b.note, { max: 500, field: 'Observação' }) || null };
      // Idempotência como na promoção e na correção: mesma pessoa e a intenção inteira (aluno, sistema, faixa, grau, data e
      // observação) = devolve a trajetória já criada; qualquer diferença = 409. Duas iguais ao mesmo tempo: a segunda esbarra no
      // índice único (aluno, sistema) ou no do request_id e devolve a da primeira.
      const replay = () => grdReplayRec(rid, r => r.kind === 'inicial' && r.student_id === o.student_id && r.system_id === o.system_id && r.to_level_id === o.level_id
        && r.to_degree === o.degree && r.effective_date === o.since && (r.note ?? null) === o.note, false);
      const done = await replay(); if (done) return done;
      const [stu, g, l] = await Promise.all([first(db, 'SELECT id FROM students WHERE id = ?', o.student_id), first(db, 'SELECT * FROM grad_systems WHERE id = ?', o.system_id),
        first(db, 'SELECT * FROM grad_levels WHERE id = ?', o.level_id)]);
      if (!stu) throw new HttpError(404, 'Aluno não encontrado.');
      if (!g) throw new HttpError(404, 'Sistema de graduação não encontrado.');
      if (!g.active) throw new HttpError(409, 'Sistema inativo: reative antes de incluir alunos.');
      if (!l || l.system_id !== g.id) bad('A faixa não é deste sistema.');
      if (!l.active) throw new HttpError(409, 'Faixa inativa: escolha uma faixa ativa.');
      if (o.degree > l.degrees) bad(`A faixa ${l.name} tem ${l.degrees} grau(s).`);
      if (await first(db, 'SELECT 1 x FROM grad_enrollments WHERE student_id = ? AND system_id = ?', o.student_id, o.system_id)) throw new HttpError(409, 'O aluno já está neste sistema de graduação.');
      const eid = uuid(), recId = uuid(), alive = `EXISTS (SELECT 1 FROM grad_records WHERE id = ?)`;
      const stmts = [
        db.prepare(`INSERT INTO grad_enrollments (id, student_id, system_id, level_id, degree, since, record_id, created_by)
            SELECT ?, s.id, g.id, l.id, ?, ?, ?, ? FROM students s JOIN grad_systems g ON g.id = ? AND g.active = 1 JOIN grad_levels l ON l.id = ? AND l.system_id = g.id AND l.active = 1 AND l.degrees >= ?
            WHERE s.id = ?`).bind(eid, o.degree, o.since, recId, me.id, o.system_id, o.level_id, o.degree, o.student_id),
        db.prepare(`INSERT INTO grad_records (id, enrollment_id, student_id, system_id, kind, to_level_id, to_degree, to_label, to_position, note, effective_date, request_id, staff_id)
            SELECT ?, e.id, e.student_id, e.system_id, 'inicial', l.id, e.degree, l.name, l.position, ?, e.since, ?, ? FROM grad_enrollments e JOIN grad_levels l ON l.id = e.level_id WHERE e.id = ?`)
          .bind(recId, o.note, rid, me.id, eid),
        audit(db, 'grad_enrolled', { actor: me.id, target: ['student', o.student_id], detail: { sistema: o.system_id, trajetoria: eid, registro: recId } }, { where: alive, params: [recId] })
      ];
      let res;
      try { res = await db.batch(stmts); }
      catch (e) {
        if (grdUnique(e)) { const again = await replay(); if (again) return again; throw new HttpError(409, 'O aluno já está neste sistema de graduação.'); }
        throw e;
      }
      if (res[0].meta?.changes !== 1) { const again = await replay(); if (again) return again; throw new HttpError(409, 'O sistema ou a faixa mudou enquanto você registrava. Recarregue e tente de novo.'); }
      return json({ enrollment: grdEnrOut(await first(db, `${GRD_ENR_SELECT} WHERE e.id = ?`, eid)) }, 201);
    }
    if ((m = path.match(/^\/api\/grad\/enrollments\/([0-9a-f-]{36})$/)) && method === 'GET') {
      const e = await first(db, `${GRD_ENR_SELECT} WHERE e.id = ?`, m[1]);
      if (!e) throw new HttpError(404, 'Trajetória não encontrada.');
      const [levels, criteria, support, records, evaluations] = await Promise.all([grdLevels(db, e.system_id),
        all(db, `SELECT * FROM grad_criteria WHERE system_id = ? AND active = 1 ${grdOrder}`, e.system_id), grdSupport(db, e),
        all(db, `${GRD_REC_SELECT} WHERE r.enrollment_id = ? ORDER BY r.created_at DESC, r.id DESC`, e.id),
        all(db, `${GRD_EVAL_SELECT} WHERE v.enrollment_id = ? ORDER BY coalesce(v.date, v.scheduled_for) DESC, v.created_at DESC`, e.id)]);
      return json({ enrollment: grdEnrOut(e), levels: levels.map(grdLevelOut), criteria: criteria.map(grdCriterionOut), ahead: grdAhead(levels, e), support,
        records: records.map(r => grdRecOut(r, me)), evaluations: evaluations.map(v => grdEvalOut(v, me)) });
    }
    if ((m = path.match(/^\/api\/grad\/enrollments\/([0-9a-f-]{36})\/notes$/)) && method === 'PUT') {
      const e = await first(db, 'SELECT * FROM grad_enrollments WHERE id = ?', m[1]);
      if (!e) throw new HttpError(404, 'Trajetória não encontrada.');
      const notes = str((await body()).notes, { max: 2000, field: 'Observações técnicas' }) || null;
      if (notes !== (e.notes ?? null)) await db.batch([audit(db, 'grad_notes_updated', { actor: me.id, target: ['student', e.student_id], detail: { sistema: e.system_id, trajetoria: e.id } }),
        db.prepare(`UPDATE grad_enrollments SET notes = ?, updated_at = ${NOW} WHERE id = ?`).bind(notes, e.id)]);
      return json({ enrollment: grdEnrOut(await first(db, `${GRD_ENR_SELECT} WHERE e.id = ?`, e.id)) });
    }
    // Promoção: sempre para cima na ordem configurada. Passo normal = a próxima etapa; mais que isso = salto, com justificativa.
    // A data efetiva não pode estar no futuro nem antes da graduação atual. Nada aqui olha frequência ou avaliação.
    if ((m = path.match(/^\/api\/grad\/enrollments\/([0-9a-f-]{36})\/promote$/)) && method === 'POST') {
      const eid = m[1], b = await body(), rid = grdRid(b);
      const t = { level_id: idOf(b.level_id, 'Nova faixa', true), degree: int(b.degree ?? 0, 0, 10, 'Novo grau') ?? 0 };
      // A intenção inteira (destino, data, justificativa, observação) é lida ANTES de olhar o request_id: repetir a requisição
      // devolve o registro já gravado; o mesmo request_id com outro conteúdo é 409 (nunca devolve um registro que não é o pedido).
      const when = date(b.effective_date || todayStr(), 'Data efetiva', true);
      const note = str(b.note, { max: 500, field: 'Observação' }) || null, justIn = str(b.justification, { max: 500, field: 'Justificativa' }) || null;
      const replay = () => grdReplayRec(rid, r => r.kind === 'promocao' && r.enrollment_id === eid && r.to_level_id === t.level_id && r.to_degree === t.degree
        && r.effective_date === when && (r.justification ?? null) === justIn && (r.note ?? null) === note);
      const done = await replay(); if (done) return done;
      const e = await first(db, `${GRD_ENR_SELECT} WHERE e.id = ?`, eid);
      if (!e) throw new HttpError(404, 'Trajetória não encontrada.');
      if (!e.system_active) throw new HttpError(409, 'Sistema inativo: reative antes de registrar promoções.');
      const expected = b.expected_version === undefined || b.expected_version === null ? e.version : int(b.expected_version, 1, 1e9, 'Versão');
      if (expected !== e.version) throw new HttpError(409, 'A graduação deste aluno mudou depois que você abriu a tela. Confira a graduação atual e tente de novo.');
      const levels = await grdLevels(db, e.system_id), tl = levels.find(l => l.id === t.level_id);
      if (!tl) bad('A nova faixa não é deste sistema.');
      if (t.degree > tl.degrees) bad(`A faixa ${tl.name} tem ${tl.degrees} grau(s).`);
      const cur = levels.find(l => l.id === e.level_id);
      const back = tl.position < cur.position || (tl.id === cur.id && t.degree <= e.degree);
      if (back) throw new HttpError(409, 'A promoção não volta nem repete a graduação atual. Se um registro está errado, o administrador faz a correção.');
      if (!tl.active) throw new HttpError(409, 'Faixa inativa: escolha uma faixa ativa.');
      const step = grdAhead(levels, e).find(s => s.level_id === t.level_id && s.degree === t.degree);
      if (!step) bad('Graduação fora da sequência configurada.');
      const skipped = step.steps > 1;
      const justification = str(b.justification, { min: skipped ? 5 : 0, max: 500, field: 'Justificativa' }) || null;
      if (skipped && !justification) bad(`Esta promoção pula ${step.steps - 1} etapa(s) da sequência: a justificativa é obrigatória.`);
      if (when < e.since) bad('A data efetiva não pode ser anterior à graduação atual.');
      const recId = uuid(), alive = 'EXISTS (SELECT 1 FROM grad_records WHERE id = ?)';
      const stmts = [
        db.prepare(`INSERT INTO grad_records (id, enrollment_id, student_id, system_id, kind, from_level_id, from_degree, from_label, from_position, to_level_id, to_degree, to_label, to_position,
              skipped, justification, note, effective_date, prev_id, request_id, staff_id)
            SELECT ?, e.id, e.student_id, e.system_id, 'promocao', fl.id, e.degree, fl.name, fl.position, tl.id, ?, tl.name, tl.position, ?, ?, ?, ?, e.record_id, ?, ?
            FROM grad_enrollments e JOIN grad_levels fl ON fl.id = e.level_id JOIN grad_systems g ON g.id = e.system_id AND g.active = 1
              JOIN grad_levels tl ON tl.id = ? AND tl.system_id = e.system_id AND tl.active = 1 AND tl.degrees >= ?
            WHERE e.id = ? AND e.version = ? AND fl.position = ? AND tl.position = ?`)
          .bind(recId, t.degree, skipped ? 1 : 0, justification, note, when, rid, me.id, t.level_id, t.degree, eid, expected, cur.position, tl.position),
        db.prepare(`UPDATE grad_enrollments SET level_id = ?, degree = ?, since = ?, record_id = ?, version = version + 1, updated_at = ${NOW} WHERE id = ? AND version = ? AND ${alive}`)
          .bind(t.level_id, t.degree, when, recId, eid, expected, recId),
        audit(db, 'grad_promoted', { actor: me.id, target: ['student', e.student_id], detail: { sistema: e.system_id, trajetoria: eid, registro: recId, etapas: step.steps, salto: skipped } },
          { where: alive, params: [recId] })
      ];
      // Duas requisições iguais ao mesmo tempo: a segunda esbarra no índice único do request_id (UNIQUE) ou, se chegou depois
      // de a primeira gravar, na versão (nada inserido). Nos dois casos ela devolve o registro da primeira, sem gravar outro.
      let res;
      try { res = await db.batch(stmts); }
      catch (x) { if (grdUnique(x)) { const again = await replay(); if (again) return again; } throw x; }
      if (res[0].meta?.changes !== 1) { const again = await replay(); if (again) return again; }
      if (res[0].meta?.changes !== 1) throw new HttpError(409, 'A graduação deste aluno ou a configuração do sistema mudou enquanto você registrava (outra promoção ao mesmo tempo?). Confira e tente de novo.');
      return json({ record: grdRecOut(await first(db, `${GRD_REC_SELECT} WHERE r.id = ?`, recId), me), enrollment: grdEnrOut(await first(db, `${GRD_ENR_SELECT} WHERE e.id = ?`, eid)) }, 201);
    }
    // Correção histórica (só administrador): um registro novo, vinculado ao registro vigente que está errado, com a graduação
    // e a data certas e justificativa. O original fica como estava, marcado como corrigido. A correção pode voltar a faixa
    // (ex.: promoção lançada por engano volta à graduação anterior). Só o registro vigente se corrige (o histórico depois
    // dele dependeria do erro); cada registro, uma vez.
    if ((m = path.match(/^\/api\/grad\/records\/([0-9a-f-]{36})\/correct$/)) && method === 'POST') {
      await admin('grad_correct');
      const oid = m[1], b = await body(), rid = grdRid(b);
      const o = await first(db, `${GRD_REC_SELECT} WHERE r.id = ?`, oid);
      if (!o) throw new HttpError(404, 'Registro de graduação não encontrado.');
      const t = { level_id: idOf(b.level_id, 'Faixa correta', true), degree: int(b.degree ?? 0, 0, 10, 'Grau correto') ?? 0 };
      const justification = str(b.justification, { min: 5, max: 500, field: 'Justificativa da correção', required: true });
      const when = date(b.effective_date, 'Data efetiva correta', true), note = str(b.note, { max: 500, field: 'Observação' }) || null;
      // Como na promoção: mesmo request_id + mesmo conteúdo = devolve a correção já gravada; conteúdo diferente = 409. Vem antes
      // de "já foi corrigido": a repetição da correção que corrigiu este registro é a própria correção, não um erro.
      const replay = () => grdReplayRec(rid, r => r.kind === 'correcao' && r.corrects_id === oid && r.to_level_id === t.level_id && r.to_degree === t.degree
        && r.effective_date === when && (r.justification ?? null) === justification && (r.note ?? null) === note);
      const done = await replay(); if (done) return done;
      if (o.corrected_by) throw new HttpError(409, 'Este registro já foi corrigido.');
      if (o.current_id !== oid) throw new HttpError(409, 'Só o registro vigente (o último da trajetória) pode ser corrigido.');
      const e = await first(db, `${GRD_ENR_SELECT} WHERE e.id = ?`, o.enrollment_id);
      const tl = await first(db, 'SELECT * FROM grad_levels WHERE id = ?', t.level_id);
      if (!tl || tl.system_id !== e.system_id) bad('A faixa não é deste sistema.');
      if (t.degree > tl.degrees) bad(`A faixa ${tl.name} tem ${tl.degrees} grau(s).`);
      const prev = o.prev_id ? await first(db, 'SELECT effective_date FROM grad_records WHERE id = ?', o.prev_id) : null;
      if (prev && when < prev.effective_date) bad('A data não pode ser anterior à graduação que vinha antes deste registro.');
      if (t.level_id === o.to_level_id && t.degree === o.to_degree && when === o.effective_date) bad('Nada a corrigir: a graduação e a data são as mesmas do registro.');
      const expected = b.expected_version === undefined || b.expected_version === null ? e.version : int(b.expected_version, 1, 1e9, 'Versão');
      if (expected !== e.version) throw new HttpError(409, 'A graduação deste aluno mudou depois que você abriu a tela. Confira e tente de novo.');
      const recId = uuid(), alive = 'EXISTS (SELECT 1 FROM grad_records WHERE id = ?)';
      const stmts = [
        db.prepare(`INSERT INTO grad_records (id, enrollment_id, student_id, system_id, kind, from_level_id, from_degree, from_label, from_position, to_level_id, to_degree, to_label, to_position,
              justification, note, effective_date, prev_id, corrects_id, request_id, staff_id)
            SELECT ?, e.id, e.student_id, e.system_id, 'correcao', o.from_level_id, o.from_degree, o.from_label, o.from_position, tl.id, ?, tl.name, tl.position, ?, ?, ?, o.prev_id, o.id, ?, ?
            FROM grad_enrollments e JOIN grad_records o ON o.id = ? AND o.enrollment_id = e.id JOIN grad_levels tl ON tl.id = ? AND tl.system_id = e.system_id AND tl.degrees >= ?
            WHERE e.id = ? AND e.version = ? AND e.record_id = o.id AND NOT EXISTS (SELECT 1 FROM grad_records x WHERE x.corrects_id = o.id)`)
          .bind(recId, t.degree, justification, note, when, rid, me.id, oid, t.level_id, t.degree, e.id, expected),
        db.prepare(`UPDATE grad_enrollments SET level_id = ?, degree = ?, since = ?, record_id = ?, version = version + 1, updated_at = ${NOW} WHERE id = ? AND version = ? AND ${alive}`)
          .bind(t.level_id, t.degree, when, recId, e.id, expected, recId),
        audit(db, 'grad_corrected', { actor: me.id, target: ['student', e.student_id], detail: { sistema: e.system_id, trajetoria: e.id, registro: recId, corrige: oid } }, { where: alive, params: [recId] })
      ];
      let res;
      try { res = await db.batch(stmts); }
      catch (x) { if (grdUnique(x)) { const again = await replay(); if (again) return again; throw new HttpError(409, 'Este registro já foi corrigido.'); } throw x; }
      if (res[0].meta?.changes !== 1) {
        const again = await replay(); if (again) return again;
        if (await first(db, 'SELECT 1 x FROM grad_records WHERE corrects_id = ?', oid)) throw new HttpError(409, 'Este registro já foi corrigido.');
        throw new HttpError(409, 'A graduação deste aluno mudou enquanto você corrigia. Recarregue e tente de novo.');
      }
      return json({ record: grdRecOut(await first(db, `${GRD_REC_SELECT} WHERE r.id = ?`, recId), me), enrollment: grdEnrOut(await first(db, `${GRD_ENR_SELECT} WHERE e.id = ?`, e.id)) }, 201);
    }
    // Histórico de graduações com filtros (modalidade/sistema, faixa de destino, responsável, aluno, tipo, período da data efetiva).
    if (path === '/api/grad/records' && method === 'GET') {
      const q = url.searchParams, w = [], p = [];
      const idf = (k, col, field) => { const v = idOf(q.get(k), field); if (v) { w.push(`${col} = ?`); p.push(v); } };
      idf('system', 'r.system_id', 'Sistema'); idf('level', 'r.to_level_id', 'Faixa'); idf('staff', 'r.staff_id', 'Responsável'); idf('student', 'r.student_id', 'Aluno');
      const mod = str(q.get('modality'), { max: 40, field: 'Modalidade' }); if (mod) { w.push('g.modality = ? COLLATE NOCASE'); p.push(mod); }
      const kind = oneOf(q.get('kind'), GRD_KINDS, 'Tipo', null); if (kind) { w.push('r.kind = ?'); p.push(kind); }
      const from = date(q.get('from'), 'Início do período'), to = date(q.get('to'), 'Fim do período');
      if (from && to && from > to) bad('O início do período deve ser antes do fim.');
      if (from) { w.push('r.effective_date >= ?'); p.push(from); }
      if (to) { w.push('r.effective_date <= ?'); p.push(to); }
      const limit = int(q.get('limit') || 50, 1, 200, 'Limite'), offset = int(q.get('offset') || 0, 0, 1000000, 'Início') || 0;
      const rows = await all(db, `${GRD_REC_SELECT} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY r.effective_date DESC, r.created_at DESC, r.id DESC LIMIT ? OFFSET ?`, ...p, limit + 1, offset);
      return json({ items: rows.slice(0, limit).map(r => grdRecOut(r, me)), next_offset: rows.length > limit ? offset + limit : null });
    }
    // ----- avaliações -----
    if (path === '/api/grad/evaluations' && method === 'GET') {
      const q = url.searchParams, w = [], p = [];
      const idf = (k, col, field) => { const v = idOf(q.get(k), field); if (v) { w.push(`${col} = ?`); p.push(v); } };
      idf('system', 'v.system_id', 'Sistema'); idf('staff', 'v.evaluator_id', 'Avaliador'); idf('student', 'v.student_id', 'Aluno'); idf('level', GRD_EVAL_LEVEL, 'Faixa');
      const mod = str(q.get('modality'), { max: 40, field: 'Modalidade' }); if (mod) { w.push('g.modality = ? COLLATE NOCASE'); p.push(mod); }
      const st = oneOf(q.get('status'), GRD_EVAL_STATUS, 'Situação', null); if (st) { w.push('v.status = ?'); p.push(st); }
      const result = oneOf(q.get('result'), GRD_RESULTS, 'Resultado', null); if (result) { w.push('v.result = ?'); p.push(result); }
      const from = date(q.get('from'), 'Início do período', false, { future: true }), to = date(q.get('to'), 'Fim do período', false, { future: true });
      if (from && to && from > to) bad('O início do período deve ser antes do fim.');
      if (from) { w.push('coalesce(v.date, v.scheduled_for) >= ?'); p.push(from); }
      if (to) { w.push('coalesce(v.date, v.scheduled_for) <= ?'); p.push(to); }
      const limit = int(q.get('limit') || 50, 1, 200, 'Limite'), offset = int(q.get('offset') || 0, 0, 1000000, 'Início') || 0;
      const order = st === 'agendada' ? 'v.scheduled_for, v.created_at' : 'coalesce(v.date, v.scheduled_for) DESC, v.created_at DESC';
      const rows = await all(db, `${GRD_EVAL_SELECT} ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY ${order}, v.id LIMIT ? OFFSET ?`, ...p, limit + 1, offset);
      return json({ items: rows.slice(0, limit).map(v => grdEvalOut(v, me)), next_offset: rows.length > limit ? offset + limit : null });
    }
    // Avaliação nova: agendada (data prevista, pode ser futura) ou já realizada (data, avaliador, resultado, critérios, notas).
    // Registrar uma agendada: POST /api/grad/evaluations/:id/record. Avaliação NUNCA promove: a promoção é outra ação.
    const evalFields = async (b, systemId) => {
      const ev = idOf(b.evaluator_id || me.id, 'Avaliador', true);
      if (!(await first(db, 'SELECT 1 x FROM staff WHERE id = ? AND active = 1', ev))) bad('Avaliador não encontrado na equipe ativa.');
      const result = oneOf(b.result, GRD_RESULTS, 'Resultado', null);
      if (!result) bad('Escolha o resultado da avaliação.');
      return { evaluator_id: ev, date: date(b.date || todayStr(), 'Data da avaliação', true), result, scores: await grdScores(db, systemId, b.scores),
        notes: str(b.notes, { max: 2000, field: 'Observações' }) || null, next_steps: str(b.next_steps, { max: 1000, field: 'Próximos pontos de desenvolvimento' }) || null };
    };
    // onlyIfCreated: na avaliação NOVA, cada nota só entra se a avaliação entrou no mesmo batch (o id é novo, só este batch o
    // cria). Sem isso, sistema inativado entre a leitura e a escrita = INSERT da avaliação com 0 linhas, nota sem avaliação,
    // gatilho aborta e a API respondia 500. No registro de uma agendada (/record) as notas ficam incondicionais: lá, se a
    // avaliação já foi registrada por outra pessoa, o gatilho aborta o batch inteiro (409) em vez de anexar notas à dela.
    const scoreStmts = (evId, scores, onlyIfCreated = false) => scores.map(s => onlyIfCreated
      ? db.prepare('INSERT INTO grad_evaluation_scores (evaluation_id, criterion_id, criterion_name, score, comment) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM grad_evaluations WHERE id = ?)')
        .bind(evId, s.criterion_id, s.name, s.score, s.comment, evId)
      : db.prepare('INSERT INTO grad_evaluation_scores (evaluation_id, criterion_id, criterion_name, score, comment) VALUES (?, ?, ?, ?, ?)')
        .bind(evId, s.criterion_id, s.name, s.score, s.comment));
    if (path === '/api/grad/evaluations' && method === 'POST') {
      const b = await body(), rid = grdRid(b), eid = idOf(b.enrollment_id, 'Trajetória', true);
      const status = oneOf(b.status, ['agendada', 'realizada'], 'Situação', 'realizada');
      // Idempotência: a intenção (trajetória, situação, datas, avaliador, resultado, textos e notas) é comparada com a avaliação
      // já gravada com este request_id; igual = devolve a gravada, diferente = 409. Duas iguais ao mesmo tempo: o índice único
      // do request_id barra a segunda, que devolve a primeira.
      const want = grdEvalIntent(b, status, me.id), replay = async () => {
        const v = await first(db, `${GRD_EVAL_SELECT} WHERE v.request_id = ?`, rid);
        if (!v) return null;
        if (v.enrollment_id !== eid || v.created_by !== me.id || !grdEvalSame(want, v)) throw new HttpError(409, 'Esta requisição já foi usada para outra avaliação.');
        return json({ evaluation: grdEvalOut(v, me), replay: true });
      };
      const done = await replay(); if (done) return done;
      const e = await first(db, `${GRD_ENR_SELECT} WHERE e.id = ?`, eid);
      if (!e) throw new HttpError(404, 'Trajetória não encontrada.');
      if (!e.system_active) throw new HttpError(409, 'Sistema inativo: reative antes de registrar avaliações.');
      const vid = uuid();
      let ins, f = null;
      if (status === 'agendada') {
        const when = date(b.scheduled_for, 'Data prevista', true, { future: true });
        const ev = b.evaluator_id ? idOf(b.evaluator_id, 'Avaliador') : null;
        if (ev && !(await first(db, 'SELECT 1 x FROM staff WHERE id = ? AND active = 1', ev))) bad('Avaliador não encontrado na equipe ativa.');
        const notes = str(b.notes, { max: 2000, field: 'Observações' }) || null;
        ins = db.prepare(`INSERT INTO grad_evaluations (id, enrollment_id, student_id, system_id, status, scheduled_for, evaluator_id, notes, request_id, created_by)
            SELECT ?, e.id, e.student_id, e.system_id, 'agendada', ?, ?, ?, ?, ? FROM grad_enrollments e JOIN grad_systems g ON g.id = e.system_id AND g.active = 1 WHERE e.id = ?`)
          .bind(vid, when, ev, notes, rid, me.id, eid);
      } else {
        f = await evalFields(b, e.system_id);
        ins = db.prepare(`INSERT INTO grad_evaluations (id, enrollment_id, student_id, system_id, status, date, evaluator_id, level_id, degree, level_label, result, notes, next_steps, criteria_count,
              request_id, created_by, recorded_by, recorded_at)
            SELECT ?, e.id, e.student_id, e.system_id, 'realizada', ?, ?, e.level_id, e.degree, l.name, ?, ?, ?, ?, ?, ?, ?, ${NOW}
            FROM grad_enrollments e JOIN grad_levels l ON l.id = e.level_id JOIN grad_systems g ON g.id = e.system_id AND g.active = 1 WHERE e.id = ?`)
          .bind(vid, f.date, f.evaluator_id, f.result, f.notes, f.next_steps, f.scores.length, rid, me.id, me.id, eid);
      }
      const alive = 'EXISTS (SELECT 1 FROM grad_evaluations WHERE id = ?)';
      let res;
      try {
        res = await db.batch([ins, ...(f ? scoreStmts(vid, f.scores, true) : []),
          audit(db, 'grad_evaluation_saved', { actor: me.id, target: ['student', e.student_id], detail: { sistema: e.system_id, avaliacao: vid, situacao: status, resultado: f ? f.result : null, criterios: f ? f.scores.length : 0 } },
            { where: alive, params: [vid] })]);
      } catch (x) {
        if (grdUnique(x)) { const again = await replay(); if (again) return again; }
        // Rede de segurança: qualquer gatilho de integridade da graduação (o batch inteiro já foi desfeito) é conflito, não 500.
        if (grdTrig(x)) throw new HttpError(409, 'O sistema ou os critérios mudaram enquanto você registrava. Recarregue e tente de novo.');
        throw x;
      }
      if (res[0].meta?.changes !== 1) throw new HttpError(409, 'O sistema mudou enquanto você registrava. Recarregue e tente de novo.');
      return json({ evaluation: grdEvalOut(await first(db, `${GRD_EVAL_SELECT} WHERE v.id = ?`, vid), me) }, 201);
    }
    if ((m = path.match(/^\/api\/grad\/evaluations\/([0-9a-f-]{36})\/(record|cancel)$/)) && method === 'POST') {
      const vid = m[1], v = await first(db, `${GRD_EVAL_SELECT} WHERE v.id = ?`, vid);
      if (!v) throw new HttpError(404, 'Avaliação não encontrada.');
      const b = await body();
      if (m[2] === 'record') {
        if (v.status !== 'agendada') throw new HttpError(409, v.status === 'realizada' ? 'Esta avaliação já foi registrada.' : 'Esta avaliação foi cancelada.');
        const f = await evalFields(b, v.system_id), cond = "status = 'agendada'";
        const res = await db.batch([
          audit(db, 'grad_evaluation_saved', { actor: me.id, target: ['student', v.student_id], detail: { sistema: v.system_id, avaliacao: vid, situacao: 'realizada', resultado: f.result, criterios: f.scores.length } },
            { where: "EXISTS (SELECT 1 FROM grad_evaluations WHERE id = ? AND status = 'agendada')", params: [vid] }),
          db.prepare(`UPDATE grad_evaluations SET status = 'realizada', date = ?, evaluator_id = ?, result = ?, notes = ?, next_steps = ?, criteria_count = ?, recorded_by = ?, recorded_at = ${NOW},
              level_id = (SELECT e.level_id FROM grad_enrollments e WHERE e.id = grad_evaluations.enrollment_id), degree = (SELECT e.degree FROM grad_enrollments e WHERE e.id = grad_evaluations.enrollment_id),
              level_label = (SELECT l.name FROM grad_enrollments e JOIN grad_levels l ON l.id = e.level_id WHERE e.id = grad_evaluations.enrollment_id)
            WHERE id = ? AND ${cond}`).bind(f.date, f.evaluator_id, f.result, f.notes, f.next_steps, f.scores.length, me.id, vid),
          ...scoreStmts(vid, f.scores)
        ]).catch(x => { if (grdTrig(x)) throw new HttpError(409, 'Esta avaliação já foi registrada ou cancelada.'); throw x; });
        if (res[1].meta?.changes !== 1) throw new HttpError(409, 'Esta avaliação já foi registrada ou cancelada.');
      } else {
        const reason = str(b.reason, { min: 3, max: 300, field: 'Motivo', required: true });
        if (v.status === 'realizada') await admin('grad_evaluation_annul', ['student', v.student_id]);
        else if (v.status !== 'agendada') throw new HttpError(409, 'Esta avaliação já foi cancelada ou anulada.');
        const to = v.status === 'agendada' ? 'cancelada' : 'anulada';
        const res = await db.batch([
          audit(db, 'grad_evaluation_cancelled', { actor: me.id, target: ['student', v.student_id], detail: { sistema: v.system_id, avaliacao: vid, de: v.status } },
            { where: 'EXISTS (SELECT 1 FROM grad_evaluations WHERE id = ? AND status = ?)', params: [vid, v.status] }),
          db.prepare(`UPDATE grad_evaluations SET status = ?, cancel_reason = ?, cancelled_by = ?, cancelled_at = ${NOW} WHERE id = ? AND status = ?`).bind(to, reason, me.id, vid, v.status)
        ]);
        if (res[1].meta?.changes !== 1) throw new HttpError(409, 'A avaliação mudou enquanto você registrava. Recarregue e tente de novo.');
      }
      return json({ evaluation: grdEvalOut(await first(db, `${GRD_EVAL_SELECT} WHERE v.id = ?`, vid), me) });
    }
    // ----- indicadores -----
    // Alunos por modalidade e faixa (graduação vigente), promoções no período (data efetiva), últimas graduações, avaliações
    // realizadas no período e pendentes (agendadas). Filtros: sistema, modalidade, faixa, professor e período. Sem previsão de
    // graduação e sem classificar ninguém como apto.
    if (path === '/api/grad/overview' && method === 'GET') {
      const q = url.searchParams, to = date(q.get('to') || todayStr(), 'Fim do período', true), from = date(q.get('from') || addDays(to, -89), 'Início do período', true);
      if (from > to) bad('O início do período deve ser antes do fim.');
      const sys = idOf(q.get('system'), 'Sistema'), level = idOf(q.get('level'), 'Faixa'), staff = idOf(q.get('staff'), 'Professor');
      const mod = str(q.get('modality'), { max: 40, field: 'Modalidade' });
      const gw = [], gp = [];
      if (sys) { gw.push('g.id = ?'); gp.push(sys); } else if (!mod) gw.push('g.active = 1');
      if (mod) { gw.push('g.modality = ? COLLATE NOCASE'); gp.push(mod); }
      const G = gw.length ? ' AND ' + gw.join(' AND ') : '';
      const rw = [...(level ? ['r.to_level_id = ?'] : []), ...(staff ? ['r.staff_id = ?'] : [])], rp = [...(level ? [level] : []), ...(staff ? [staff] : [])];
      const R = rw.length ? ' AND ' + rw.join(' AND ') : '';
      const vw = [...(level ? [`${GRD_EVAL_LEVEL} = ?`] : []), ...(staff ? ['v.evaluator_id = ?'] : [])], vp = rp;
      const V = vw.length ? ' AND ' + vw.join(' AND ') : '';
      const today = todayStr();
      const [dist, recK, recent, evK, pend, pendK] = await Promise.all([
        all(db, `SELECT g.id system_id, g.modality, g.name system_name, g.active system_active, l.id level_id, l.name level_name, l.position, l.color, l.color2, l.active level_active,
            count(e.id) total, coalesce(sum(CASE WHEN st.status = 'ativo' THEN 1 ELSE 0 END), 0) ativos
          FROM grad_levels l JOIN grad_systems g ON g.id = l.system_id LEFT JOIN grad_enrollments e ON e.level_id = l.id LEFT JOIN students st ON st.id = e.student_id
          WHERE 1 ${G}${level ? ' AND l.id = ?' : ''} GROUP BY l.id ORDER BY g.modality COLLATE NOCASE, g.name COLLATE NOCASE, l.position`, ...gp, ...(level ? [level] : [])),
        first(db, `SELECT coalesce(sum(CASE WHEN r.kind = 'promocao' THEN 1 ELSE 0 END), 0) promocoes, coalesce(sum(CASE WHEN r.kind = 'promocao' AND r.skipped = 1 THEN 1 ELSE 0 END), 0) saltos,
            coalesce(sum(CASE WHEN r.kind = 'correcao' THEN 1 ELSE 0 END), 0) correcoes, coalesce(sum(CASE WHEN r.kind = 'inicial' THEN 1 ELSE 0 END), 0) iniciais,
            count(DISTINCT CASE WHEN r.kind = 'promocao' THEN r.student_id END) alunos_promovidos
          FROM grad_records r JOIN grad_systems g ON g.id = r.system_id WHERE r.effective_date BETWEEN ? AND ? ${G}${R}`, from, to, ...gp, ...rp),
        all(db, `${GRD_REC_SELECT} WHERE r.kind IN ('promocao', 'correcao') AND r.effective_date BETWEEN ? AND ? ${G}${R} ORDER BY r.effective_date DESC, r.created_at DESC LIMIT 10`, from, to, ...gp, ...rp),
        all(db, `SELECT v.result, count(*) n FROM grad_evaluations v JOIN grad_systems g ON g.id = v.system_id WHERE v.status = 'realizada' AND v.date BETWEEN ? AND ? ${G}${V} GROUP BY v.result`, from, to, ...gp, ...vp),
        all(db, `${GRD_EVAL_SELECT} WHERE v.status = 'agendada' ${G}${V} ORDER BY v.scheduled_for, v.created_at LIMIT 10`, ...gp, ...vp),
        first(db, `SELECT count(*) n, coalesce(sum(CASE WHEN v.scheduled_for < ? THEN 1 ELSE 0 END), 0) late FROM grad_evaluations v JOIN grad_systems g ON g.id = v.system_id WHERE v.status = 'agendada' ${G}${V}`, today, ...gp, ...vp)
      ]);
      const systems = [];
      for (const r of dist) {
        let s = systems.find(x => x.id === r.system_id);
        if (!s) systems.push(s = { id: r.system_id, modality: r.modality, name: r.system_name, active: !!r.system_active, total: 0, ativos: 0, levels: [] });
        s.total += r.total; s.ativos += r.ativos;
        s.levels.push({ id: r.level_id, name: r.level_name, position: r.position, color: r.color, color2: r.color2, active: !!r.level_active, total: r.total, ativos: r.ativos });
      }
      const modalities = [];
      for (const s of systems) { let x = modalities.find(y => y.modality.toLowerCase() === s.modality.toLowerCase()); if (!x) modalities.push(x = { modality: s.modality, total: 0, ativos: 0, sistemas: 0 }); x.total += s.total; x.ativos += s.ativos; x.sistemas++; }
      const byRes = Object.fromEntries(GRD_RESULTS.map(k => [k, (evK.find(r => r.result === k) || { n: 0 }).n]));
      return json({ period: { from, to }, today, modalities, systems,
        kpis: { ...recK, alunos: systems.reduce((t, s) => t + s.total, 0), alunos_ativos: systems.reduce((t, s) => t + s.ativos, 0),
          avaliacoes: Object.values(byRes).reduce((t, n) => t + n, 0), pendentes: pendK.n, atrasadas: pendK.late },
        avaliacoes_por_resultado: byRes, recentes: recent.map(r => grdRecOut(r, me)), pendentes: pend.map(v => grdEvalOut(v, me)) });
    }
    throw new HttpError(404, 'Rota não encontrada.');
  }
  // Graduação do aluno em cada sistema (GRD-01): trajetórias com apoio ao professor, histórico de registros e avaliações, e os
  // sistemas ativos em que ele ainda não está. Separado da graduação de jiu-jitsu antiga da ficha (aba Graduação).
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/evolution$/)) && method === 'GET') {
    const sid = m[1];
    if (!(await first(db, 'SELECT 1 x FROM students WHERE id = ?', sid))) throw new HttpError(404, 'Aluno não encontrado.');
    const [enr, records, evaluations, systems] = await Promise.all([
      all(db, `${GRD_ENR_SELECT} WHERE e.student_id = ? ORDER BY g.modality COLLATE NOCASE, g.name COLLATE NOCASE`, sid),
      all(db, `${GRD_REC_SELECT} WHERE r.student_id = ? ORDER BY r.created_at DESC, r.id DESC LIMIT 500`, sid),
      all(db, `${GRD_EVAL_SELECT} WHERE v.student_id = ? ORDER BY coalesce(v.date, v.scheduled_for) DESC, v.created_at DESC LIMIT 500`, sid),
      all(db, 'SELECT id, modality, name FROM grad_systems g WHERE active = 1 AND NOT EXISTS (SELECT 1 FROM grad_enrollments e WHERE e.system_id = g.id AND e.student_id = ?) ORDER BY modality COLLATE NOCASE, name COLLATE NOCASE', sid)
    ]);
    const items = await Promise.all(enr.map(async e => ({ ...grdEnrOut(e), support: await grdSupport(db, e),
      records: records.filter(r => r.enrollment_id === e.id).map(r => grdRecOut(r, me)), evaluations: evaluations.filter(v => v.enrollment_id === e.id).map(v => grdEvalOut(v, me)) })));
    return json({ items, available: systems });
  }

  // ---------- CRM-08: relatórios do CRM (docs/crm.md §14) ----------
  // Só o administrador (professor: 403 e action_denied). Leitura agregada; o CSV respeita os mesmos filtros e fica na auditoria.
  if ((path === '/api/crm/reports' || path === '/api/crm/reports.csv') && method === 'GET') {
    const csvOut = path.endsWith('.csv');
    await admin(csvOut ? 'crm_reports_export' : 'crm_reports', csvOut ? ['export', 'crm_relatorio.csv'] : null);
    const f = crmReportFilters(url.searchParams);
    const stage = f.stage ? await first(db, 'SELECT name FROM crm_stages WHERE id = ?', f.stage) : null;
    if (f.stage && !stage) bad('Etapa não encontrada.');
    const owner = f.owner && f.owner !== 'nenhum' ? await first(db, 'SELECT name FROM staff WHERE id = ?', f.owner) : null;
    if (f.owner && f.owner !== 'nenhum' && !owner) bad('Responsável não encontrado.');
    const r = await crmReport(db, f);
    if (!csvOut) return json(r);
    const { csv, linhas } = crmReportCsv(r, {
      owner: f.owner === 'nenhum' ? 'Sem responsável' : owner ? owner.name : 'Toda a equipe', stage: stage ? stage.name : 'Todas', status: f.status ? CRM_STATUS_LABEL[f.status] : 'Todas',
      src: k => RPT_SRC[k] || k, kind: k => RPT_KIND[k] || k, out: k => RPT_OUT[k] || k
    });
    // Como em alunos.csv: o evento é gravado ANTES de o arquivo sair (sem registro, sem arquivo). Só contagem e quais filtros.
    await audit(db, 'crm_report_exported', { actor: me.id, target: ['export', 'crm_relatorio.csv'],
      detail: { linhas, todo_periodo: !f.from, filtros: [...(f.owner ? ['responsavel'] : []), ...(f.stage ? ['etapa'] : []), ...(f.status ? ['situacao'] : [])] } }).run();
    const name = `crm-relatorio-${f.from || 'inicio'}-a-${f.to}.csv`;
    return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' } });
  }

  // ---------- CRM-06: conversão do interessado em aluno ----------
  // Dois modos: 'novo' cria o aluno pelo MESMO cadastro de alunos (STUDENT_FIELDS: validação, faixa, datas) e 'vincular' aponta
  // para um aluno que já existe (nenhum segundo cadastro da mesma pessoa). Uma transação só, condicionada ao estado lido do
  // interessado: auditoria, aluno novo (se for o caso), registro 'sistema' no histórico e o interessado convertido, na etapa de
  // ganho. Se outra conversão (ou qualquer mudança) chegou antes, nada é gravado: 409. A conversão é definitiva (gatilho
  // crm_leads_conversion_final; as rotas de etapa, edição e exclusão recusam convertido). Interações e tarefas ficam no
  // interessado e a ficha do aluno as encontra por crm_leads.student_id. Não cria conta no Portal nem acesso de responsável,
  // não grava presença, e o contato do interessado (pai, mãe, outra pessoa) não vira responsável legal nem financeiro.
  if ((m = path.match(/^\/api\/crm\/leads\/([0-9a-f-]{36})\/convert$/)) && method === 'POST') {
    const id = m[1], b = await body();
    const mode = oneOf(b.mode, ['novo', 'vincular'], 'Modo da conversão', null);
    if (!mode) bad('Escolha criar um aluno novo ou vincular a um aluno existente.');
    const lead = await first(db, 'SELECT l.*, st.name stage_name FROM crm_leads l JOIN crm_stages st ON st.id = l.stage_id WHERE l.id = ?', id);
    if (!lead) throw new HttpError(404, 'Interessado não encontrado.');
    if (lead.status === 'convertido') {
      const s = await first(db, 'SELECT name FROM students WHERE id = ?', lead.student_id);
      throw new HttpError(409, `Este interessado já foi convertido${s ? ` no aluno ${s.name}` : ''}. A conversão não se desfaz.`);
    }
    if (lead.archived_at) throw new HttpError(409, 'Interessado arquivado: restaure antes de converter.');
    const won = await first(db, "SELECT id, name FROM crm_stages WHERE active = 1 AND outcome = 'ganho' LIMIT 1");
    if (!won) throw new HttpError(409, 'Não há etapa de ganho ativa no funil.');
    let sid, o = null, studentName;
    if (mode === 'novo') {
      if (!b.student || typeof b.student !== 'object' || Array.isArray(b.student)) bad('Informe os dados do aluno.');
      o = await STUDENT_FIELDS(b.student, null); sid = uuid(); studentName = o.name;
    } else {
      sid = idOf(b.student_id, 'Aluno', true);
      const s = await first(db, 'SELECT id, name FROM students WHERE id = ?', sid);
      if (!s) throw new HttpError(404, 'Aluno não encontrado.');
      const other = await first(db, 'SELECT name FROM crm_leads WHERE student_id = ?', sid);
      if (other) throw new HttpError(409, `Este aluno já está vinculado a outro interessado (${other.name}).`);
      studentName = s.name;
    }
    // Estado lido: situação e etapa iguais, fora do arquivo e ainda sem aluno. Vale para TODOS os comandos do batch.
    const cond = 'id = ? AND status = ? AND stage_id = ? AND archived_at IS NULL AND student_id IS NULL', cp = [id, lead.status, lead.stage_id];
    const ex = { where: `EXISTS (SELECT 1 FROM crm_leads WHERE ${cond})`, params: cp };
    const iid = uuid(), stmts = [
      audit(db, 'crm_lead_converted', { actor: me.id, detail: { lead: id, aluno: sid, modo: mode, etapa: lead.stage_id, perdido: lead.status === 'perdido' } }, ex)];
    if (o) {
      const cols = Object.keys(o);
      stmts.push(db.prepare(`INSERT INTO students (id, ${cols.join(',')}) SELECT ?, ${cols.map(() => '?').join(',')} WHERE ${ex.where}`).bind(sid, ...cols.map(c => o[c]), ...cp),
        audit(db, 'student_created', { actor: me.id, target: ['student', sid], detail: { situacao: o.status, faixa: o.belt, graus: o.degrees } }, ex));
    }
    stmts.push(
      db.prepare(`INSERT INTO crm_interactions (id, lead_id, kind, body, occurred_at, staff_id, from_stage_id, to_stage_id)
          SELECT ?, ?, 'sistema', ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?, ?, ? WHERE ${ex.where}`)
        .bind(iid, id, `Convertido em aluno: ${studentName}${mode === 'novo' ? ' (cadastro novo)' : ' (aluno já cadastrado)'}`, me.id, lead.stage_id, won.id, ...cp),
      db.prepare(`UPDATE crm_leads SET status = 'convertido', student_id = ?, converted_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), converted_by = ?, stage_id = ?,
          lost_category = NULL, lost_reason = NULL, lost_at = NULL, lost_by = NULL, lost_stage_id = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE ${cond}`)
        .bind(sid, me.id, won.id, ...cp));
    let res;
    try { res = await db.batch(stmts); }
    catch (e) {   // corrida: o mesmo aluno vinculado a outro interessado no meio do caminho (índice único) ou o aluno sumiu (chave estrangeira)
      if (/UNIQUE|FOREIGN KEY/i.test(String(e && e.message))) throw new HttpError(409, 'O aluno escolhido mudou enquanto você convertia (vinculado a outro interessado ou excluído). Recarregue e tente de novo.');
      throw e;
    }
    if (res[res.length - 1].meta?.changes !== 1) throw new HttpError(409, 'O interessado mudou enquanto você convertia (outra conversão ou mudança no funil). Recarregue para ver o estado atual.');
    return json({ lead: crmLeadOut(await first(db, `${CRM_LEAD_SELECT} WHERE l.id = ?`, id)), student: await first(db, 'SELECT id, name, status FROM students WHERE id = ?', sid), mode }, 201);
  }

  // ---------- CRM-05: tarefas e lembretes ----------
  // Os dois perfis veem as tarefas de toda a equipe (o CRM é trabalho comum, como os interessados) e criam para si ou para outra
  // pessoa. Editar e excluir: o autor em até OWN_DAYS dias ou o administrador (ownRecent). Concluir: o responsável, o autor ou o
  // administrador. Reabrir: quem concluiu, em até OWN_DAYS dias, ou o administrador. Nada aqui toca em attendance.
  if (path === '/api/crm/tasks' && method === 'GET') {
    const q = url.searchParams, now = crmNowLocal();
    const status = oneOf(q.get('status'), CRM_TASK_STATUS, 'Situação', 'pendentes');
    const a = q.get('assignee'), assignee = a === 'eu' ? me.id : a === 'nenhum' ? 'nenhum' : idOf(a, 'Responsável');
    const leadId = idOf(q.get('lead'), 'Interessado'), studentId = idOf(q.get('student'), 'Aluno');
    if (leadId && studentId) bad('Filtre por interessado ou por aluno, não pelos dois.');
    const from = date(q.get('from'), 'Início do período', false, { future: true }), to = date(q.get('to'), 'Fim do período', false, { future: true });
    if (from && to && from > to) bad('Período inválido: o início é depois do fim.');
    const term = str(q.get('q'), { max: 80, field: 'Busca' });
    const limit = int(q.get('limit') || 50, 1, 100, 'Limite'), offset = int(q.get('offset') || 0, 0, 100000, 'Posição');
    // Base: de quem (responsável), de qual ficha e a busca. Sem ficha escolhida, a central deixa de fora interessados arquivados.
    // A ficha do aluno inclui as tarefas de quando ele era interessado (crm_leads.student_id): nada é copiado nem duplicado.
    const base = [], bp = [];
    if (assignee === 'nenhum') base.push('t.assignee_id IS NULL'); else if (assignee) { base.push('t.assignee_id = ?'); bp.push(assignee); }
    if (leadId) { base.push('t.lead_id = ?'); bp.push(leadId); }
    else if (studentId) { base.push('(t.student_id = ? OR t.lead_id IN (SELECT id FROM crm_leads WHERE student_id = ?))'); bp.push(studentId, studentId); }
    else base.push('(t.lead_id IS NULL OR l.archived_at IS NULL)');
    if (term) { base.push(`(t.title LIKE ? ESCAPE '\\' OR l.name LIKE ? ESCAPE '\\' OR s.name LIKE ? ESCAPE '\\')`); bp.push(likeOf(term), likeOf(term), likeOf(term)); }
    const where = [...base], p = [...bp];
    if (status === 'pendentes') where.push('t.done_at IS NULL');
    else if (status === 'concluidas') where.push('t.done_at IS NOT NULL');
    else if (status === 'atrasadas') { where.push(CRM_TASK_LATE); p.push(...crmLateP(now)); }
    else if (status === 'hoje') { where.push('t.done_at IS NULL AND t.due_date = ?'); p.push(now.date); }
    else if (status === 'proximas') { where.push('t.done_at IS NULL AND t.due_date > ?'); p.push(now.date); }
    if (from) { where.push('t.due_date >= ?'); p.push(from); }
    if (to) { where.push('t.due_date <= ?'); p.push(to); }
    const wh = list => list.length ? ' WHERE ' + list.join(' AND ') : '';
    const rows = await all(db, `${CRM_TASK_SELECT}${wh(where)} ORDER BY ${CRM_TASK_ORDER} LIMIT ? OFFSET ?`, ...p, limit + 1, offset);
    // Contadores com os mesmos filtros de pessoa, ficha e busca (sem situação nem período): as abas da central e o Painel.
    const counts = await first(db, `SELECT count(CASE WHEN ${CRM_TASK_LATE} THEN 1 END) atrasadas, count(CASE WHEN t.done_at IS NULL AND t.due_date = ? THEN 1 END) hoje,
        count(CASE WHEN t.done_at IS NULL AND t.due_date > ? THEN 1 END) proximas, count(CASE WHEN t.done_at IS NULL THEN 1 END) pendentes,
        count(CASE WHEN t.done_at IS NOT NULL THEN 1 END) concluidas
      FROM crm_tasks t LEFT JOIN crm_leads l ON l.id = t.lead_id LEFT JOIN students s ON s.id = t.student_id${wh(base)}`, ...crmLateP(now), now.date, now.date, ...bp);
    return json({ items: rows.slice(0, limit).map(r => crmTaskOut(r, me, now, OWN_DAYS)), next_offset: rows.length > limit ? offset + limit : null, counts, today: now.date, now: now.hm });
  }
  // Criar: de um interessado (aberto ou perdido, fora do arquivo e não convertido) OU de um aluno, nunca dos dois.
  if (path === '/api/crm/tasks' && method === 'POST') {
    const b = await body(), now = crmNowLocal();
    const leadId = idOf(b.lead_id, 'Interessado'), studentId = idOf(b.student_id, 'Aluno');
    if (!leadId === !studentId) bad('A tarefa é de um interessado ou de um aluno: escolha um dos dois.');
    const o = await crmTaskFields(db, b, now), tid = uuid();
    let cond, cp;
    if (leadId) {
      const l = await first(db, 'SELECT status, archived_at FROM crm_leads WHERE id = ?', leadId);
      if (!l) throw new HttpError(404, 'Interessado não encontrado.');
      if (l.archived_at) throw new HttpError(409, 'Interessado arquivado: restaure antes de criar tarefas.');
      if (l.status === 'convertido') throw new HttpError(409, 'Interessado já convertido em aluno: crie a tarefa na ficha do aluno.');
      cond = "EXISTS (SELECT 1 FROM crm_leads WHERE id = ? AND archived_at IS NULL AND status <> 'convertido')"; cp = [leadId];
    } else {
      if (!(await first(db, 'SELECT 1 x FROM students WHERE id = ?', studentId))) throw new HttpError(404, 'Aluno não encontrado.');
      cond = 'EXISTS (SELECT 1 FROM students WHERE id = ?)'; cp = [studentId];
    }
    const res = await db.batch([
      audit(db, 'crm_task_created', { actor: me.id, detail: { tarefa: tid, ...(leadId ? { lead: leadId } : { aluno: studentId }), responsavel: o.assignee_id, horario: !!o.due_time } }, { where: cond, params: cp }),
      db.prepare(`INSERT INTO crm_tasks (id, lead_id, student_id, title, notes, due_date, due_time, assignee_id, created_by) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${cond}`)
        .bind(tid, leadId, studentId, o.title, o.notes, o.due_date, o.due_time, o.assignee_id, me.id, ...cp)
    ]);
    if (res[1].meta?.changes !== 1) throw new HttpError(409, 'A ficha mudou enquanto você criava a tarefa. Recarregue e tente de novo.');
    return json({ task: crmTaskOut(await first(db, `${CRM_TASK_SELECT} WHERE t.id = ?`, tid), me, now, OWN_DAYS) }, 201);
  }
  // Ver, editar, excluir (/api/crm/tasks/:id) e concluir ou reabrir (/api/crm/tasks/:id/done).
  if ((m = path.match(/^\/api\/crm\/tasks\/([0-9a-f-]{36})(\/done)?$/)) && (m[2] ? method === 'POST' : ['GET', 'PUT', 'DELETE'].includes(method))) {
    const tid = m[1], now = crmNowLocal();
    const t = await first(db, `${CRM_TASK_SELECT} WHERE t.id = ?`, tid);
    if (!t) throw new HttpError(404, 'Tarefa não encontrada.');
    const out = async () => json({ task: crmTaskOut(await first(db, `${CRM_TASK_SELECT} WHERE t.id = ?`, tid), me, now, OWN_DAYS) });
    if (method === 'GET') return out();
    const deny = async msg => { await auditDenied(db, me.id, 'crm_task_done', 'autoria_ou_prazo', null); throw new HttpError(403, msg); };
    let done = null;
    if (m[2]) {
      done = flag((await body()).done, 'Concluída', 1) === 1;
      if (done && me.role !== 'admin' && t.assignee_id !== me.id && t.created_by !== me.id) await deny('Só o responsável, quem criou a tarefa ou o administrador a conclui.');
      if (!done && t.done_at && me.role !== 'admin' && (t.done_by !== me.id || !(Date.now() - Date.parse(t.done_at) < OWN_DAYS * 864e5))) await deny(`Só quem concluiu (em até ${OWN_DAYS} dias) ou o administrador reabre a tarefa.`);
    } else await ownRecent(t.created_by, t.created_at, 'tarefas', method === 'PUT' ? 'crm_task_update' : 'crm_task_delete', null);
    if (t.lead_archived) throw new HttpError(409, 'Interessado arquivado: restaure antes de alterar as tarefas.');
    // Mesma condição no evento e na escrita: a tarefa como foi lida (conclusão e última edição) e o interessado fora do arquivo.
    const cond = `id = ? AND done_at IS ? AND updated_at IS ?${t.lead_id ? ' AND EXISTS (SELECT 1 FROM crm_leads WHERE id = ? AND archived_at IS NULL)' : ''}`;
    const cp = [tid, t.done_at, t.updated_at, ...(t.lead_id ? [t.lead_id] : [])], ex = { where: `EXISTS (SELECT 1 FROM crm_tasks WHERE ${cond})`, params: cp };
    const write = async (ev, detail, stmt, what) => {
      const res = await db.batch([audit(db, ev, { actor: me.id, detail }, ex), stmt]);
      if (res[1].meta?.changes !== 1) throw new HttpError(409, `A tarefa mudou enquanto você ${what}. Recarregue e tente de novo.`);
    };
    if (m[2]) {
      if (done === !!t.done_at) throw new HttpError(409, done ? 'Tarefa já concluída.' : 'A tarefa não está concluída.');
      await write('crm_task_done', { tarefa: tid, concluida: done }, done
        ? db.prepare(`UPDATE crm_tasks SET done_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), done_by = ? WHERE ${cond}`).bind(me.id, ...cp)
        : db.prepare(`UPDATE crm_tasks SET done_at = NULL, done_by = NULL WHERE ${cond}`).bind(...cp), done ? 'concluía' : 'reabria');
      return out();
    }
    if (method === 'DELETE') {
      await write('crm_task_deleted', { tarefa: tid, concluida: !!t.done_at }, db.prepare(`DELETE FROM crm_tasks WHERE ${cond}`).bind(...cp), 'excluía');
      return json({ ok: true });
    }
    if (t.done_at) throw new HttpError(409, 'Tarefa concluída: reabra antes de editar.');
    const o = await crmTaskFields(db, await body(), now, t);
    const changed = CRM_TASK_FIELDS.filter(k => (o[k] ?? null) !== (t[k] ?? null));
    if (changed.length) await write('crm_task_updated', { tarefa: tid, campos: changed }, db.prepare(`UPDATE crm_tasks SET title = ?, notes = ?, due_date = ?, due_time = ?, assignee_id = ?,
        updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE ${cond}`).bind(o.title, o.notes, o.due_date, o.due_time, o.assignee_id, ...cp), 'editava');
    return out();
  }

  // =====================================================================
  // Eventos e campeonatos (migração 013)
  // =====================================================================
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/events$/)) && method === 'GET') {
    if (!(await first(db, 'SELECT 1 x FROM students WHERE id = ?', m[1]))) throw new HttpError(404, 'Aluno não encontrado.');
    return json(await studentEventsView(db, m[1]));
  }
  if (path === '/api/events' || path.startsWith('/api/events/')) {
    if (!(await hasEvents(db))) throw new HttpError(501, 'O módulo de Eventos e Campeonatos ainda não está disponível nesta instalação.');

    if (path === '/api/events' && method === 'GET') {
      const q = url.searchParams, today = todayStr();
      const statusP = q.get('status') || '', kindP = q.get('kind') || '', modP = eventNorm(q.get('modality') || ''), respP = q.get('responsible') || '', periodP = q.get('period') || '', qP = eventNorm(q.get('q') || '');
      const [rows, regCounts, catCounts, resCounts, modalities] = await Promise.all([
        all(db, `SELECT e.*, r.name responsible_name, c.name created_by_name
          FROM events e LEFT JOIN staff r ON r.id = e.responsible_id LEFT JOIN staff c ON c.id = e.created_by
          ORDER BY CASE e.status WHEN 'published' THEN 0 WHEN 'draft' THEN 1 WHEN 'closed' THEN 2 ELSE 3 END, e.event_date DESC, e.start_time DESC`),
        all(db, `SELECT event_id,
          sum(CASE WHEN status = 'registered' THEN 1 ELSE 0 END) registered,
          sum(CASE WHEN status = 'waitlist' THEN 1 ELSE 0 END) waitlist,
          sum(CASE WHEN status = 'registered' AND checked_in = 1 THEN 1 ELSE 0 END) checked_in
          FROM event_registrations GROUP BY event_id`),
        all(db, 'SELECT event_id, count(*) n FROM event_categories GROUP BY event_id'),
        all(db, `SELECT event_id, count(*) total, sum(CASE WHEN outcome = 'podium' THEN 1 ELSE 0 END) podiums FROM event_results GROUP BY event_id`),
        eventModalities(db)
      ]);
      const rm = new Map(regCounts.map(r => [r.event_id, r]));
      const cm = new Map(catCounts.map(r => [r.event_id, r.n]));
      const resm = new Map(resCounts.map(r => [r.event_id, r]));
      const allItems = rows.map(e => {
        const rc = rm.get(e.id) || { registered: 0, waitlist: 0, checked_in: 0 };
        const res = resm.get(e.id) || { total: 0, podiums: 0 };
        const spots = e.max_participants === null ? null : Math.max(0, e.max_participants - (rc.registered || 0));
        return {
          ...e,
          registered_count: rc.registered || 0,
          waitlist_count: rc.waitlist || 0,
          checked_in_count: rc.checked_in || 0,
          categories_count: cm.get(e.id) || 0,
          results_count: res.total || 0,
          podiums_count: res.podiums || 0,
          spots_left: spots,
          is_full: e.max_participants !== null && (rc.registered || 0) >= e.max_participants
        };
      });
      let items = allItems;
      if (statusP && EVENT_STATUSES.includes(statusP)) items = items.filter(e => e.status === statusP);
      if (kindP && EVENT_KINDS.includes(kindP)) items = items.filter(e => e.kind === kindP);
      if (modP) items = items.filter(e => eventNorm(e.modality) === modP);
      if (respP && UUID_RE.test(respP)) items = items.filter(e => e.responsible_id === respP);
      if (periodP === 'upcoming') items = items.filter(e => e.event_date >= today && e.status !== 'cancelled' && e.status !== 'closed');
      if (periodP === 'past') items = items.filter(e => e.event_date < today || e.status === 'closed');
      if (qP) items = items.filter(e => eventNorm(e.name).includes(qP) || eventNorm(e.modality).includes(qP) || eventNorm(e.location).includes(qP) || eventNorm(e.responsible_name).includes(qP));
      const summary = {
        total: allItems.length,
        upcoming: allItems.filter(e => e.event_date >= today && e.status === 'published').length,
        published: allItems.filter(e => e.status === 'published').length,
        draft: allItems.filter(e => e.status === 'draft').length,
        closed: allItems.filter(e => e.status === 'closed').length,
        cancelled: allItems.filter(e => e.status === 'cancelled').length,
        active_registrations: allItems.filter(e => e.status === 'published').reduce((t, e) => t + e.registered_count, 0),
        waitlist_total: allItems.filter(e => e.status === 'published').reduce((t, e) => t + e.waitlist_count, 0),
        podiums_total: allItems.reduce((t, e) => t + e.podiums_count, 0)
      };
      return json({ items, summary, modalities, today, capabilities: { events: true } });
    }

    if (path === '/api/events' && method === 'POST') {
      const b = await body();
      const o = await eventFields(db, b);
      const publishNow = flag(b.publish, 'Publicar', 0) === 1;
      const id = uuid();
      const status = publishNow ? 'published' : 'draft';
      await db.batch([
        db.prepare(`INSERT INTO events (id, name, kind, description, modality, location, event_date, start_time, end_time, responsible_id, max_participants, status, published_at, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${publishNow ? EVENT_NOW : 'NULL'}, ?)`)
          .bind(id, o.name, o.kind, o.description, o.modality, o.location, o.event_date, o.start_time, o.end_time, o.responsible_id || me.id, o.max_participants, status, me.id),
        audit(db, 'event_created', { actor: me.id, detail: { evento: id, tipo: o.kind, data: o.event_date } }),
        ...(publishNow ? [audit(db, 'event_status_changed', { actor: me.id, detail: { evento: id, de: 'draft', para: 'published' } })] : [])
      ]);
      return json(await eventDetailView(db, id), 201);
    }

    if ((m = path.match(/^\/api\/events\/([0-9a-f-]{36})$/))) {
      const eid = m[1];
      if (method === 'GET') return json(await eventDetailView(db, eid));
      if (method === 'PUT') {
        const ex = await first(db, 'SELECT * FROM events WHERE id = ?', eid);
        if (!ex) throw new HttpError(404, 'Evento não encontrado.');
        if (ex.status === 'cancelled') throw new HttpError(409, 'Evento cancelado não pode ser editado.');
        const o = await eventFields(db, await body(), ex);
        if (o.max_participants !== null) {
          const curReg = (await first(db, "SELECT count(*) n FROM event_registrations WHERE event_id = ? AND status = 'registered'", eid)).n;
          if (o.max_participants < curReg) throw new HttpError(409, `Este evento já tem ${curReg} inscrito${curReg === 1 ? '' : 's'}. Não é possível reduzir o limite para ${o.max_participants}.`);
        }
        const same = (a, b) => (a ?? null) === (b ?? null);
        const campos = EVENT_EDIT_FIELDS.filter(k => !same(o[k], ex[k]));
        const alive = { where: "EXISTS (SELECT 1 FROM events WHERE id = ? AND status <> 'cancelled')", params: [eid] };
        await db.batch([
          db.prepare(`UPDATE events SET name=?, kind=?, description=?, modality=?, location=?, event_date=?, start_time=?, end_time=?, responsible_id=?, max_participants=?, updated_at=${EVENT_NOW} WHERE id=? AND status <> 'cancelled'`)
            .bind(o.name, o.kind, o.description, o.modality, o.location, o.event_date, o.start_time, o.end_time, o.responsible_id, o.max_participants, eid),
          ...(campos.length ? [audit(db, 'event_updated', { actor: me.id, detail: { evento: eid, campos } }, alive)] : [])
        ]);
        return json(await eventDetailView(db, eid));
      }
      throw new HttpError(405, 'Método não permitido.');
    }

    if ((m = path.match(/^\/api\/events\/([0-9a-f-]{36})\/status$/)) && method === 'POST') {
      const eid = m[1], b = await body();
      const action = oneOf(b.action, ['publish', 'close', 'cancel', 'reopen'], 'Ação', null) || bad('Informe a ação: publish, close, cancel ou reopen.');
      const ex = await first(db, 'SELECT * FROM events WHERE id = ?', eid);
      if (!ex) throw new HttpError(404, 'Evento não encontrado.');
      let nextStatus = null, reason = null;
      if (action === 'publish') {
        if (ex.status !== 'draft') throw new HttpError(409, 'Apenas eventos em rascunho podem ser publicados.');
        nextStatus = 'published';
      } else if (action === 'close') {
        if (ex.status !== 'published') throw new HttpError(409, 'Apenas eventos publicados podem ser encerrados.');
        nextStatus = 'closed';
      } else if (action === 'reopen') {
        await admin('event_reopen');
        if (ex.status !== 'closed') throw new HttpError(409, 'Apenas eventos encerrados podem ser reabertos.');
        nextStatus = 'published';
      } else if (action === 'cancel') {
        await admin('event_cancel');
        if (ex.status === 'cancelled') throw new HttpError(409, 'Este evento já está cancelado.');
        if (ex.status === 'closed') throw new HttpError(409, 'Evento encerrado não pode ser cancelado (o histórico é preservado).');
        reason = str(b.reason, { min: 3, max: 300, field: 'Motivo do cancelamento', required: true });
        nextStatus = 'cancelled';
      }
      const cond = 'id = ? AND status = ?';
      const setSql = nextStatus === 'published'
        ? (ex.status === 'draft' ? `status = 'published', published_at = ${EVENT_NOW}, updated_at = ${EVENT_NOW}` : `status = 'published', closed_at = NULL, updated_at = ${EVENT_NOW}`)
        : nextStatus === 'closed'
          ? `status = 'closed', closed_at = ${EVENT_NOW}, updated_at = ${EVENT_NOW}`
          : `status = 'cancelled', cancelled_at = ${EVENT_NOW}, cancel_reason = ?, updated_at = ${EVENT_NOW}`;
      const stmt = nextStatus === 'cancelled'
        ? db.prepare(`UPDATE events SET ${setSql} WHERE ${cond}`).bind(reason, eid, ex.status)
        : db.prepare(`UPDATE events SET ${setSql} WHERE ${cond}`).bind(eid, ex.status);
      const res = await db.batch([
        audit(db, 'event_status_changed', { actor: me.id, detail: { evento: eid, de: ex.status, para: nextStatus } }, { where: `EXISTS (SELECT 1 FROM events WHERE ${cond})`, params: [eid, ex.status] }),
        stmt
      ]);
      if (res?.[1]?.meta?.changes !== 1) throw new HttpError(409, 'O status do evento mudou enquanto você agia. Atualize a tela.');
      return json(await eventDetailView(db, eid));
    }

    if ((m = path.match(/^\/api\/events\/([0-9a-f-]{36})\/categories$/)) && method === 'POST') {
      const eid = m[1];
      const ev = await first(db, 'SELECT id, status FROM events WHERE id = ?', eid);
      if (!ev) throw new HttpError(404, 'Evento não encontrado.');
      if (ev.status === 'cancelled') throw new HttpError(409, 'Evento cancelado não aceita novas categorias.');
      const o = await eventCatFields(db, await body());
      const cid = uuid();
      const alive = { where: "EXISTS (SELECT 1 FROM events WHERE id = ? AND status <> 'cancelled')", params: [eid] };
      await db.batch([
        db.prepare(`INSERT INTO event_categories (id, event_id, name, modality, belt_filter, grad_system_id, min_age, max_age, min_weight_kg, max_weight_kg, sex, max_participants, position)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(cid, eid, o.name, o.modality, o.belt_filter, o.grad_system_id, o.min_age, o.max_age, o.min_weight_kg, o.max_weight_kg, o.sex, o.max_participants, o.position),
        audit(db, 'event_category_created', { actor: me.id, detail: { evento: eid, categoria: cid } }, alive)
      ]);
      const detail = await eventDetailView(db, eid);
      return json({ category: detail.categories.find(c => c.id === cid), ...detail }, 201);
    }

    if ((m = path.match(/^\/api\/events\/([0-9a-f-]{36})\/categories\/([0-9a-f-]{36})$/))) {
      const [, eid, cid] = m;
      const [ev, ex] = await Promise.all([
        first(db, 'SELECT id, status FROM events WHERE id = ?', eid),
        first(db, 'SELECT * FROM event_categories WHERE id = ? AND event_id = ?', cid, eid)
      ]);
      if (!ev) throw new HttpError(404, 'Evento não encontrado.');
      if (!ex) throw new HttpError(404, 'Categoria não encontrada neste evento.');
      if (method === 'PUT') {
        if (ev.status === 'cancelled') throw new HttpError(409, 'Evento cancelado não pode ter categorias alteradas.');
        const o = await eventCatFields(db, await body(), ex);
        if (o.max_participants !== null) {
          const curC = (await first(db, "SELECT count(*) n FROM event_registrations WHERE category_id = ? AND status = 'registered'", cid)).n;
          if (o.max_participants < curC) throw new HttpError(409, `Esta categoria já tem ${curC} inscrito${curC === 1 ? '' : 's'}. Não é possível reduzir as vagas para ${o.max_participants}.`);
        }
        const same = (a, b) => (a ?? null) === (b ?? null);
        const campos = EVENT_CAT_FIELDS.filter(k => !same(o[k], ex[k]));
        await db.batch([
          db.prepare(`UPDATE event_categories SET name=?, modality=?, belt_filter=?, grad_system_id=?, min_age=?, max_age=?, min_weight_kg=?, max_weight_kg=?, sex=?, max_participants=?, position=?, updated_at=${EVENT_NOW} WHERE id=? AND event_id=?`)
            .bind(o.name, o.modality, o.belt_filter, o.grad_system_id, o.min_age, o.max_age, o.min_weight_kg, o.max_weight_kg, o.sex, o.max_participants, o.position, cid, eid),
          ...(campos.length ? [audit(db, 'event_category_updated', { actor: me.id, detail: { evento: eid, categoria: cid, campos } })] : [])
        ]);
        const detail = await eventDetailView(db, eid);
        return json({ category: detail.categories.find(c => c.id === cid), ...detail });
      }
      if (method === 'DELETE') {
        await admin('event_category_delete');
        const used = await first(db, 'SELECT (SELECT count(*) FROM event_registrations WHERE category_id = ?) r, (SELECT count(*) FROM event_results WHERE category_id = ?) res', cid, cid);
        if (used.r > 0 || used.res > 0) throw new HttpError(409, 'Esta categoria já possui inscrições ou resultados registrados e não pode ser removida.');
        const cond = 'EXISTS (SELECT 1 FROM event_categories WHERE id = ? AND event_id = ?) AND NOT EXISTS (SELECT 1 FROM event_registrations WHERE category_id = ?) AND NOT EXISTS (SELECT 1 FROM event_results WHERE category_id = ?)';
        const res = await db.batch([
          audit(db, 'event_category_deleted', { actor: me.id, detail: { evento: eid, categoria: cid } }, { where: cond, params: [cid, eid, cid, cid] }),
          db.prepare(`DELETE FROM event_categories WHERE id = ? AND event_id = ? AND NOT EXISTS (SELECT 1 FROM event_registrations WHERE category_id = ?) AND NOT EXISTS (SELECT 1 FROM event_results WHERE category_id = ?)`).bind(cid, eid, cid, cid)
        ]);
        if (res?.[1]?.meta?.changes !== 1) throw new HttpError(409, 'Categoria não pode ser excluída porque recebeu inscrições ou já foi removida.');
        return json(await eventDetailView(db, eid));
      }
      throw new HttpError(405, 'Método não permitido.');
    }

    if ((m = path.match(/^\/api\/events\/([0-9a-f-]{36})\/registrations$/)) && method === 'POST') {
      const eid = m[1], b = await body();
      const studentId = idOf(b.student_id, 'Aluno', true);
      const categoryId = idOf(b.category_id, 'Categoria');
      const allowWaitlist = flag(b.allow_waitlist, 'Lista de espera', 0) === 1;
      const weightKg = b.weight_kg === undefined || b.weight_kg === null || b.weight_kg === '' ? null : real(b.weight_kg, 10, 250, 'Peso');
      const seed = b.seed === undefined || b.seed === null || b.seed === '' ? null : int(b.seed, 1, 5000, 'Ordem/chave', true);
      const notes = str(b.notes, { max: 500, field: 'Observações' });
      const [ev, stu, existing, catCount, cat] = await Promise.all([
        first(db, 'SELECT * FROM events WHERE id = ?', eid),
        first(db, 'SELECT * FROM students WHERE id = ?', studentId),
        first(db, "SELECT id, status FROM event_registrations WHERE event_id = ? AND student_id = ? AND status IN ('registered', 'waitlist')", eid, studentId),
        first(db, 'SELECT count(*) n FROM event_categories WHERE event_id = ?', eid),
        categoryId ? first(db, 'SELECT * FROM event_categories WHERE id = ? AND event_id = ?', categoryId, eid) : Promise.resolve(null)
      ]);
      if (!ev) throw new HttpError(404, 'Evento não encontrado.');
      if (ev.status !== 'published') throw new HttpError(409, ev.status === 'draft' ? 'Publique o evento antes de realizar inscrições.' : 'Este evento não está aberto para novas inscrições.');
      if (!stu) throw new HttpError(404, 'Aluno não encontrado.');
      if (stu.status !== 'ativo') throw new HttpError(409, 'Apenas alunos ativos podem ser inscritos em eventos.');
      if (existing) throw new HttpError(409, existing.status === 'registered' ? 'Este aluno já está inscrito neste evento.' : 'Este aluno já está na lista de espera deste evento.');
      if (categoryId && !cat) bad('Categoria não encontrada neste evento.');
      if (!categoryId && catCount.n > 0) bad('Selecione uma categoria para inscrever o aluno neste evento.');
      await validateStudentForCategory(db, ev, cat, stu, weightKg);

      const rid = uuid();
      const validRefs = "EXISTS (SELECT 1 FROM events WHERE id = ? AND status = 'published') AND EXISTS (SELECT 1 FROM students WHERE id = ? AND status = 'ativo')";
      const hasEventSlot = "((SELECT max_participants FROM events WHERE id = ?) IS NULL OR (SELECT count(*) FROM event_registrations WHERE event_id = ? AND status = 'registered') < (SELECT max_participants FROM events WHERE id = ?))";
      const hasCatSlot = cat
        ? " AND ((SELECT max_participants FROM event_categories WHERE id = ?) IS NULL OR (SELECT count(*) FROM event_registrations WHERE category_id = ? AND status = 'registered') < (SELECT max_participants FROM event_categories WHERE id = ?))"
        : '';
      const created = 'EXISTS (SELECT 1 FROM event_registrations WHERE id = ?)';
      let res;
      try {
        res = await db.batch([
          db.prepare(`INSERT INTO event_registrations (id, event_id, category_id, student_id, status, waitlist_pos, weight_kg, seed, notes, registered_by)
            SELECT ?, ?, ?, ?, 'registered', NULL, ?, ?, ?, ?
            WHERE ${validRefs} AND ${hasEventSlot}${hasCatSlot}`).bind(
            rid, eid, categoryId, studentId, weightKg, seed, notes, me.id,
            eid, studentId, eid, eid, eid,
            ...(cat ? [cat.id, cat.id, cat.id] : [])
          ),
          audit(db, 'event_registered', { actor: me.id, target: ['student', studentId], detail: { evento: eid, categoria: categoryId, inscricao: rid } }, { where: created, params: [rid] })
        ]);
      } catch (e) {
        if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, 'Este aluno já possui inscrição ativa neste evento.');
        throw e;
      }
      if (res?.[0]?.meta?.changes === 1) {
        const detail = await eventDetailView(db, eid);
        return json({ registration: detail.registrations.find(x => x.id === rid), ...detail }, 201);
      }
      const evNow = await first(db, 'SELECT status, max_participants, (SELECT count(*) FROM event_registrations WHERE event_id = ? AND status = \'registered\') n FROM events WHERE id = ?', eid, eid);
      if (!evNow || evNow.status !== 'published') throw new HttpError(409, 'Este evento não está mais aberto para inscrições.');
      const evFull = evNow.max_participants !== null && evNow.n >= evNow.max_participants;
      if (!allowWaitlist) {
        return json({
          error: evFull ? 'Evento lotado. Você pode adicionar o aluno à lista de espera.' : `Categoria ${cat ? cat.name : ''} lotada. Você pode adicionar o aluno à lista de espera.`,
          code: evFull ? 'event_full' : 'category_full',
          waitlist_available: true
        }, 409);
      }
      const wid = uuid();
      try {
        const wres = await db.batch([
          db.prepare(`INSERT INTO event_registrations (id, event_id, category_id, student_id, status, waitlist_pos, weight_kg, seed, notes, registered_by)
            SELECT ?, ?, ?, ?, 'waitlist', COALESCE((SELECT max(waitlist_pos) FROM event_registrations WHERE event_id = ? AND status = 'waitlist'), 0) + 1, ?, ?, ?, ?
            WHERE ${validRefs}`).bind(wid, eid, categoryId, studentId, eid, weightKg, seed, notes, me.id, eid, studentId),
          audit(db, 'event_waitlisted', { actor: me.id, target: ['student', studentId] }, {
            detailSql: "json_object('evento', ?, 'categoria', ?, 'inscricao', ?, 'posicao', (SELECT waitlist_pos FROM event_registrations WHERE id = ?))",
            detailParams: [eid, categoryId, wid, wid],
            where: 'EXISTS (SELECT 1 FROM event_registrations WHERE id = ?)', params: [wid]
          })
        ]);
        if (wres?.[0]?.meta?.changes !== 1) throw new HttpError(409, 'Não foi possível incluir o aluno na lista de espera. Atualize e tente novamente.');
      } catch (e) {
        if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, 'Este aluno já possui inscrição ativa neste evento.');
        throw e;
      }
      const detail = await eventDetailView(db, eid);
      return json({ registration: detail.registrations.find(x => x.id === wid), ...detail }, 201);
    }

    if ((m = path.match(/^\/api\/events\/([0-9a-f-]{36})\/registrations\/([0-9a-f-]{36})$/)) && method === 'PUT') {
      const [, eid, rid] = m, b = await body();
      const [ev, reg] = await Promise.all([
        first(db, 'SELECT * FROM events WHERE id = ?', eid),
        first(db, 'SELECT * FROM event_registrations WHERE id = ? AND event_id = ?', rid, eid)
      ]);
      if (!ev) throw new HttpError(404, 'Evento não encontrado.');
      if (!reg) throw new HttpError(404, 'Inscrição não encontrada neste evento.');
      if (reg.status === 'cancelled') throw new HttpError(409, 'Inscrição cancelada não pode ser alterada.');
      if (ev.status === 'cancelled') throw new HttpError(409, 'Evento cancelado não aceita alterações.');
      const nextCatId = b.category_id !== undefined ? idOf(b.category_id, 'Categoria') : reg.category_id;
      const nextWeight = b.weight_kg !== undefined ? (b.weight_kg === null || b.weight_kg === '' ? null : real(b.weight_kg, 10, 250, 'Peso')) : reg.weight_kg;
      const nextSeed = b.seed !== undefined ? (b.seed === null || b.seed === '' ? null : int(b.seed, 1, 5000, 'Ordem/chave', true)) : reg.seed;
      const nextNotes = b.notes !== undefined ? str(b.notes, { max: 500, field: 'Observações' }) : reg.notes;
      let cat = null;
      if (nextCatId) {
        cat = await first(db, 'SELECT * FROM event_categories WHERE id = ? AND event_id = ?', nextCatId, eid);
        if (!cat) bad('Categoria não encontrada neste evento.');
      } else {
        const cc = (await first(db, 'SELECT count(*) n FROM event_categories WHERE event_id = ?', eid)).n;
        if (cc > 0) bad('Selecione uma categoria válida para este evento.');
      }
      if (nextCatId !== reg.category_id || nextWeight !== reg.weight_kg) {
        const stu = await first(db, 'SELECT * FROM students WHERE id = ?', reg.student_id);
        await validateStudentForCategory(db, ev, cat, stu, nextWeight);
      }
      const catChanged = nextCatId !== reg.category_id;
      const catSlotCond = catChanged && reg.status === 'registered' && cat
        ? " AND ((SELECT max_participants FROM event_categories WHERE id = ?) IS NULL OR (SELECT count(*) FROM event_registrations WHERE category_id = ? AND status = 'registered') < (SELECT max_participants FROM event_categories WHERE id = ?))"
        : '';
      const campos = [];
      if (catChanged) campos.push('category_id');
      if (nextWeight !== reg.weight_kg) campos.push('weight_kg');
      if (nextSeed !== reg.seed) campos.push('seed');
      if ((nextNotes ?? null) !== (reg.notes ?? null)) campos.push('notes');
      const cond = `id = ? AND event_id = ? AND status IN ('registered', 'waitlist')${catSlotCond}`;
      const condParams = [rid, eid, ...(catChanged && reg.status === 'registered' && cat ? [cat.id, cat.id, cat.id] : [])];
      const ures = await db.batch([
        db.prepare(`UPDATE event_registrations SET category_id = ?, weight_kg = ?, seed = ?, notes = ?, updated_at = ${EVENT_NOW} WHERE ${cond}`)
          .bind(nextCatId, nextWeight, nextSeed, nextNotes, ...condParams),
        ...(campos.length ? [audit(db, 'event_registration_updated', { actor: me.id, target: ['student', reg.student_id], detail: { evento: eid, inscricao: rid, campos } }, { where: `EXISTS (SELECT 1 FROM event_registrations WHERE id = ? AND category_id IS ?)`, params: [rid, nextCatId] })] : [])
      ]);
      if (ures?.[0]?.meta?.changes !== 1) throw new HttpError(409, 'Categoria sem vagas disponíveis ou inscrição alterada simultaneamente.');
      const detail = await eventDetailView(db, eid);
      return json({ registration: detail.registrations.find(x => x.id === rid), ...detail });
    }

    if ((m = path.match(/^\/api\/events\/([0-9a-f-]{36})\/registrations\/([0-9a-f-]{36})\/(cancel|promote|checkin)$/)) && method === 'POST') {
      const [, eid, rid, action] = m;
      const [ev, reg] = await Promise.all([
        first(db, 'SELECT * FROM events WHERE id = ?', eid),
        first(db, 'SELECT * FROM event_registrations WHERE id = ? AND event_id = ?', rid, eid)
      ]);
      if (!ev) throw new HttpError(404, 'Evento não encontrado.');
      if (!reg) throw new HttpError(404, 'Inscrição não encontrada neste evento.');

      if (action === 'cancel') {
        if (reg.status === 'cancelled') throw new HttpError(409, 'Esta inscrição já foi cancelada.');
        if (await first(db, 'SELECT 1 x FROM event_results WHERE registration_id = ?', rid)) {
          throw new HttpError(409, 'Esta inscrição já possui resultado registrado. Remova o resultado antes de cancelar.');
        }
        let b = {}; try { b = await body(); } catch { b = {}; }
        const promoteNext = flag(b.promote_waitlist, 'Promover lista de espera', 0) === 1;
        const activeCond = "EXISTS (SELECT 1 FROM event_registrations WHERE id = ? AND event_id = ? AND status IN ('registered', 'waitlist')) AND NOT EXISTS (SELECT 1 FROM event_results WHERE registration_id = ?)";
        const cres = await db.batch([
          audit(db, 'event_registration_cancelled', { actor: me.id, target: ['student', reg.student_id], detail: { evento: eid, inscricao: rid, de: reg.status } }, { where: activeCond, params: [rid, eid, rid] }),
          db.prepare(`UPDATE event_registrations SET status = 'cancelled', waitlist_pos = NULL, checked_in = 0, checked_in_at = NULL, checked_in_by = NULL, cancelled_by = ?, cancelled_at = ${EVENT_NOW}, updated_at = ${EVENT_NOW}
            WHERE id = ? AND event_id = ? AND status IN ('registered', 'waitlist') AND NOT EXISTS (SELECT 1 FROM event_results WHERE registration_id = ?)`).bind(me.id, rid, eid, rid)
        ]);
        if (cres?.[1]?.meta?.changes !== 1) throw new HttpError(409, 'Esta inscrição mudou enquanto você cancelava. Atualize a tela.');
        let promotedId = null;
        if (reg.status === 'registered' && promoteNext && ev.status === 'published') {
          const cands = await all(db, `SELECT r.id, r.student_id, r.category_id FROM event_registrations r JOIN students s ON s.id = r.student_id
            WHERE r.event_id = ? AND r.status = 'waitlist' AND s.status = 'ativo' ORDER BY r.waitlist_pos ASC, r.registered_at ASC LIMIT 30`, eid);
          for (const cand of cands) {
            const hasEvSlot = "((SELECT max_participants FROM events WHERE id = ?) IS NULL OR (SELECT count(*) FROM event_registrations WHERE event_id = ? AND status = 'registered') < (SELECT max_participants FROM events WHERE id = ?))";
            const hasCSlot = cand.category_id
              ? " AND ((SELECT max_participants FROM event_categories WHERE id = ?) IS NULL OR (SELECT count(*) FROM event_registrations WHERE category_id = ? AND status = 'registered') < (SELECT max_participants FROM event_categories WHERE id = ?))"
              : '';
            const pres = await db.batch([
              db.prepare(`UPDATE event_registrations SET status = 'registered', waitlist_pos = NULL, updated_at = ${EVENT_NOW}
                WHERE id = ? AND event_id = ? AND status = 'waitlist' AND ${hasEvSlot}${hasCSlot}`)
                .bind(cand.id, eid, eid, eid, eid, ...(cand.category_id ? [cand.category_id, cand.category_id, cand.category_id] : [])),
              audit(db, 'event_registration_promoted', { actor: me.id, target: ['student', cand.student_id], detail: { evento: eid, inscricao: cand.id, automatica: true } }, {
                where: "EXISTS (SELECT 1 FROM event_registrations WHERE id = ? AND status = 'registered')", params: [cand.id]
              })
            ]);
            if (pres?.[0]?.meta?.changes === 1) { promotedId = cand.id; break; }
          }
        }
        const detail = await eventDetailView(db, eid);
        return json({ ok: true, cancelled_id: rid, promoted: promotedId ? detail.registrations.find(x => x.id === promotedId) || null : null, ...detail });
      }

      if (action === 'promote') {
        if (reg.status !== 'waitlist') throw new HttpError(409, reg.status === 'registered' ? 'Este aluno já está inscrito.' : 'Esta inscrição foi cancelada.');
        if (ev.status !== 'published') throw new HttpError(409, 'Apenas eventos publicados aceitam promoções da lista de espera.');
        const stu = await first(db, 'SELECT id, status FROM students WHERE id = ?', reg.student_id);
        if (!stu || stu.status !== 'ativo') throw new HttpError(409, 'Apenas alunos ativos podem ser promovidos da lista de espera.');
        const hasEvSlot = "((SELECT max_participants FROM events WHERE id = ?) IS NULL OR (SELECT count(*) FROM event_registrations WHERE event_id = ? AND status = 'registered') < (SELECT max_participants FROM events WHERE id = ?))";
        const hasCSlot = reg.category_id
          ? " AND ((SELECT max_participants FROM event_categories WHERE id = ?) IS NULL OR (SELECT count(*) FROM event_registrations WHERE category_id = ? AND status = 'registered') < (SELECT max_participants FROM event_categories WHERE id = ?))"
          : '';
        const pres = await db.batch([
          db.prepare(`UPDATE event_registrations SET status = 'registered', waitlist_pos = NULL, updated_at = ${EVENT_NOW}
            WHERE id = ? AND event_id = ? AND status = 'waitlist' AND ${hasEvSlot}${hasCSlot}`)
            .bind(rid, eid, eid, eid, eid, ...(reg.category_id ? [reg.category_id, reg.category_id, reg.category_id] : [])),
          audit(db, 'event_registration_promoted', { actor: me.id, target: ['student', reg.student_id], detail: { evento: eid, inscricao: rid, automatica: false } }, {
            where: "EXISTS (SELECT 1 FROM event_registrations WHERE id = ? AND status = 'registered')", params: [rid]
          })
        ]);
        if (pres?.[0]?.meta?.changes !== 1) throw new HttpError(409, 'Não há vaga disponível no evento ou na categoria.');
        const detail = await eventDetailView(db, eid);
        return json({ ok: true, registration: detail.registrations.find(x => x.id === rid), ...detail });
      }

      // action === 'checkin'
      if (reg.status !== 'registered') throw new HttpError(409, 'Apenas participantes inscritos (fora da lista de espera/cancelamento) podem ter presença registrada.');
      if (!['published', 'closed'].includes(ev.status)) throw new HttpError(409, 'Presença só pode ser registrada em eventos publicados ou encerrados.');
      let b = {}; try { b = await body(); } catch { b = {}; }
      const nextPresent = b.checked_in === undefined ? !reg.checked_in : flag(b.checked_in, 'Presença', 1) === 1;
      await db.batch([
        nextPresent
          ? db.prepare(`UPDATE event_registrations SET checked_in = 1, checked_in_at = ${EVENT_NOW}, checked_in_by = ?, updated_at = ${EVENT_NOW} WHERE id = ? AND event_id = ? AND status = 'registered'`).bind(me.id, rid, eid)
          : db.prepare(`UPDATE event_registrations SET checked_in = 0, checked_in_at = NULL, checked_in_by = NULL, updated_at = ${EVENT_NOW} WHERE id = ? AND event_id = ? AND status = 'registered'`).bind(rid, eid),
        audit(db, 'event_checkin_updated', { actor: me.id, target: ['student', reg.student_id], detail: { evento: eid, inscricao: rid, presente: nextPresent } })
      ]);
      const detail = await eventDetailView(db, eid);
      return json({ ok: true, registration: detail.registrations.find(x => x.id === rid), ...detail });
    }

    if ((m = path.match(/^\/api\/events\/([0-9a-f-]{36})\/results$/)) && method === 'POST') {
      const eid = m[1], b = await body();
      const regId = idOf(b.registration_id, 'Inscrição', true);
      const outcome = oneOf(b.outcome || 'podium', EVENT_OUTCOMES, 'Tipo de resultado', 'podium');
      const placement = outcome === 'podium' ? int(b.placement, 1, 3, 'Classificação (1º, 2º ou 3º)', true) : null;
      const notes = str(b.notes, { max: 500, field: 'Observações' });
      const [ev, reg] = await Promise.all([
        first(db, 'SELECT id, status FROM events WHERE id = ?', eid),
        first(db, 'SELECT * FROM event_registrations WHERE id = ? AND event_id = ?', regId, eid)
      ]);
      if (!ev) throw new HttpError(404, 'Evento não encontrado.');
      if (!['published', 'closed'].includes(ev.status)) throw new HttpError(409, 'Resultados só podem ser registrados em eventos publicados ou encerrados.');
      if (!reg) throw new HttpError(404, 'Inscrição não encontrada neste evento.');
      if (reg.status !== 'registered') throw new HttpError(409, 'Apenas participantes com inscrição confirmada podem receber resultado.');
      if (await first(db, 'SELECT 1 x FROM event_results WHERE registration_id = ?', regId)) {
        throw new HttpError(409, 'Este participante já possui um resultado registrado neste evento. Remova o anterior para alterar.');
      }
      const resId = uuid();
      const podiumGuard = placement === 1 || placement === 2
        ? " AND NOT EXISTS (SELECT 1 FROM event_results WHERE event_id = ? AND coalesce(category_id, '') = coalesce(?, '') AND placement = ?)"
        : placement === 3
          ? " AND (SELECT count(*) FROM event_results WHERE event_id = ? AND coalesce(category_id, '') = coalesce(?, '') AND placement = 3) < 2"
          : '';
      const podiumParams = placement === 1 || placement === 2 ? [eid, reg.category_id, placement] : placement === 3 ? [eid, reg.category_id] : [];
      let res;
      try {
        res = await db.batch([
          db.prepare(`INSERT INTO event_results (id, event_id, category_id, registration_id, student_id, placement, outcome, notes, recorded_by)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
            WHERE EXISTS (SELECT 1 FROM event_registrations WHERE id = ? AND event_id = ? AND status = 'registered')
              AND NOT EXISTS (SELECT 1 FROM event_results WHERE registration_id = ?)${podiumGuard}`)
            .bind(resId, eid, reg.category_id, regId, reg.student_id, placement, outcome, notes, me.id, regId, eid, regId, ...podiumParams),
          audit(db, 'event_result_recorded', { actor: me.id, target: ['student', reg.student_id], detail: { evento: eid, categoria: reg.category_id, inscricao: regId, resultado: resId, tipo: outcome, colocacao: placement } }, {
            where: 'EXISTS (SELECT 1 FROM event_results WHERE id = ?)', params: [resId]
          })
        ]);
      } catch (e) {
        if (/UNIQUE/i.test(String(e && e.message))) throw new HttpError(409, placement ? `O ${placement}º lugar já está ocupado nesta categoria.` : 'Este participante já possui resultado registrado.');
        throw e;
      }
      if (res?.[0]?.meta?.changes !== 1) {
        throw new HttpError(409, placement === 3 ? 'Já existem dois 3º lugares registrados nesta categoria.' : placement ? `O ${placement}º lugar já está ocupado nesta categoria.` : 'Não foi possível registrar o resultado. Atualize e tente novamente.');
      }
      const detail = await eventDetailView(db, eid);
      return json({ result: detail.results.find(x => x.id === resId), ...detail }, 201);
    }

    if ((m = path.match(/^\/api\/events\/([0-9a-f-]{36})\/results\/([0-9a-f-]{36})$/)) && method === 'DELETE') {
      const [, eid, resId] = m;
      const r = await first(db, 'SELECT * FROM event_results WHERE id = ? AND event_id = ?', resId, eid);
      if (!r) throw new HttpError(404, 'Resultado não encontrado neste evento.');
      await ownRecent(r.recorded_by, r.recorded_at, 'resultados de eventos', 'event_result_delete', ['student', r.student_id]);
      const cond = 'EXISTS (SELECT 1 FROM event_results WHERE id = ? AND event_id = ?)';
      await db.batch([
        audit(db, 'event_result_deleted', { actor: me.id, target: ['student', r.student_id], detail: { evento: eid, resultado: resId } }, { where: cond, params: [resId, eid] }),
        db.prepare('DELETE FROM event_results WHERE id = ? AND event_id = ?').bind(resId, eid)
      ]);
      return json(await eventDetailView(db, eid));
    }
  }

  // ---------- Dashboard Gerencial e Inteligência da Academia ----------
  if (path === '/api/intelligence/dashboard' && method === 'GET') {
    await admin('intelligence_view');
    return json(await buildIntelligenceDashboard(db, url.searchParams));
  }
  if (path === '/api/intelligence/export.csv' && method === 'GET') {
    await admin('intelligence_export', ['export', 'inteligencia.csv']);
    return exportIntelligenceCsv(db, me, url.searchParams);
  }

  // ---------- Central de Comunicação e Automações (migração 015) ----------
  if ((m = path.match(/^\/api\/students\/([0-9a-f-]{36})\/communications$/)) && method === 'GET') {
    if (!(await hasComm(db))) throw new HttpError(501, 'A central de comunicação ainda não está disponível nesta instalação.');
    const sid = m[1];
    if (!(await first(db, 'SELECT 1 x FROM students WHERE id = ?', sid))) throw new HttpError(404, 'Aluno não encontrado.');
    return json(await commStudentHistoryView(db, sid));
  }

  if (path.startsWith('/api/comm/')) {
    if (!(await hasComm(db))) throw new HttpError(501, 'A central de comunicação e automações ainda não está disponível nesta instalação.');
    if (path !== '/api/comm/process-due' && path !== '/api/comm/automations/run') {
      await commProcessDueCampaigns(db, env).catch(() => {});
    }

    if (path === '/api/comm/overview' && method === 'GET') {
      return json(await commOverviewView(db, env, me));
    }
    if (path === '/api/comm/segment-preview' && method === 'POST') {
      return json(await commSegmentPreview(db, env, await body()));
    }
    if (path === '/api/comm/campaigns' && method === 'GET') {
      return json(await commListCampaigns(db, url.searchParams, me));
    }
    if (path === '/api/comm/campaigns' && method === 'POST') {
      const out = await commCreateCampaign(db, env, me, await body());
      if (out instanceof Response) return out;
      return json(out, out.idempotent ? 200 : 201);
    }
    if ((m = path.match(/^\/api\/comm\/campaigns\/([0-9a-f-]{36})$/)) && method === 'GET') {
      return json(await commCampaignDetailView(db, m[1], me));
    }
    if ((m = path.match(/^\/api\/comm\/campaigns\/([0-9a-f-]{36})\/cancel$/)) && method === 'POST') {
      const cid = m[1];
      const camp = await first(db, 'SELECT * FROM comm_campaigns WHERE id = ?', cid);
      if (!camp) throw new HttpError(404, 'Comunicado não encontrado.');
      await ownRecent(camp.created_by, camp.created_at, 'agendamentos de comunicados', 'comm_campaign_cancel', null);
      if (camp.status !== 'scheduled') throw new HttpError(409, camp.status === 'cancelled' ? 'Este agendamento já foi cancelado.' : 'Apenas comunicados agendados pendentes podem ser cancelados.');
      let b = {}; try { b = await body(); } catch { b = {}; }
      const reason = str(b.reason, { min: 2, max: 300, field: 'Motivo do cancelamento' }) || 'Cancelado pela equipe';
      const nowIso = new Date().toISOString();
      const res = await db.batch([
        audit(db, 'comm_campaign_cancelled', { actor: me.id, detail: { campanha: cid } }, { where: "EXISTS (SELECT 1 FROM comm_campaigns WHERE id = ? AND status = 'scheduled')", params: [cid] }),
        db.prepare("UPDATE comm_campaigns SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?, cancel_reason = ?, updated_at = ? WHERE id = ? AND status = 'scheduled'").bind(me.id, nowIso, reason, nowIso, cid),
        db.prepare("UPDATE comm_deliveries SET status = 'cancelled' WHERE campaign_id = ? AND status = 'queued'").bind(cid)
      ]);
      if (res?.[1]?.meta?.changes !== 1) throw new HttpError(409, 'Este agendamento mudou enquanto você cancelava. Atualize a tela.');
      return json(await commCampaignDetailView(db, cid, me));
    }
    if ((m = path.match(/^\/api\/comm\/deliveries\/([0-9a-f-]{36})\/retry$/)) && method === 'POST') {
      await admin('comm_delivery_retry');
      return json(await commRetryDelivery(db, env, me, m[1]));
    }
    if (path === '/api/comm/inbox' && method === 'GET') {
      return json(await commStaffInboxView(db, me));
    }
    if ((m = path.match(/^\/api\/comm\/inbox\/([0-9a-f-]{36})\/read$/)) && method === 'POST') {
      return json(await commMarkStaffRead(db, me, m[1]));
    }
    if (path === '/api/comm/automations' && method === 'GET') {
      return json(await commAutomationsView(db, env));
    }
    if ((m = path.match(/^\/api\/comm\/automations\/([0-9a-f-]{36})$/)) && method === 'PUT') {
      await admin('comm_automation_update');
      return json(await commUpdateAutomation(db, me, m[1], await body()));
    }
    if (path === '/api/comm/automations/run' && method === 'POST') {
      await admin('comm_automation_run');
      let b = {}; try { b = await body(); } catch { b = {}; }
      return json(await commRunAutomations(db, env, me.id, b));
    }
    if (path === '/api/comm/process-due' && method === 'POST') {
      return json(await commProcessDueCampaigns(db, env, me.id));
    }
    if (path === '/api/comm/providers' && method === 'GET') {
      return json(await commProvidersView(db, env));
    }
    if ((m = path.match(/^\/api\/comm\/providers\/(email|whatsapp)$/)) && method === 'PUT') {
      await admin('comm_provider_update');
      return json(await commUpdateProvider(db, env, me, m[1], await body()));
    }
    throw new HttpError(404, 'Rota não encontrada.');
  }

  // ---------- Planos e Assinatura SaaS (migração 017 — exclusivo Admin; Professor/Aluno/Família recebem 403) ----------
  if (path === '/api/admin/subscription' && method === 'GET') {
    await admin('subscription_manage');
    if (!hasAcad) throw new HttpError(501, 'Módulo de planos e assinatura ainda não disponível.');
    const subscription = await buildSubscriptionPayload(rawDb, db, academyId, env);
    return json({ ...subscription, abacatepay_dev: abacatePayDevEnabled(env, url) });
  }

  if (path === '/api/admin/subscription/abacatepay-dev' && method === 'POST') {
    await admin('subscription_manage');
    if (!hasAcad || !abacatePayDevEnabled(env, url)) throw new HttpError(403, 'Checkout AbacatePay DEV indisponível neste ambiente.');
    const b = await body();
    const plan = SAAS_PLANS.find(p => p.code === b.plan_code && p.code !== FREE_PLAN_CODE);
    if (!plan || !SAAS_BILLING_CYCLES.includes(b.billing_cycle)) bad('Selecione um plano pago e sua periodicidade.');
    const amount = b.billing_cycle === 'yearly' ? plan.price_yearly_cents : plan.price_monthly_cents;
    if (b.amount !== amount) throw new HttpError(409, 'O valor do plano mudou. Atualize a tela e selecione o plano novamente.');
    if (typeof b.token !== 'string' || !/^ctok_[\w-]{8,512}$/.test(b.token)) {
      throw new HttpError(400, 'Token de cartão inválido. Clique em Pagar para gerar outro.', 'ABACATEPAY_DEV_TOKEN');
    }
    const c = b.customer;
    if (!c || typeof c !== 'object' || Array.isArray(c)) bad('Informe os dados do pagador.');
    const customer = {
      name: str(c.name, { min: 2, max: 100, field: 'Nome do pagador', required: true }),
      email: checkEmail(c.email),
      taxId: str(c.taxId, { min: 11, max: 18, field: 'CPF ou CNPJ', required: true }).replace(/\D/g, ''),
      cellphone: str(c.cellphone, { min: 10, max: 22, field: 'Celular', required: true }).replace(/\D/g, '')
    };
    if (![11, 14].includes(customer.taxId.length)) bad('Informe um CPF ou CNPJ válido.');
    if (customer.cellphone.length < 10 || customer.cellphone.length > 13) bad('Informe um celular com DDD.');

    let status = 'UNKNOWN';
    try {
      const response = await fetch('https://api.abacatepay.com/v2/transparents/create', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
        headers: { authorization: `Bearer ${env.ABACATEPAY_API_KEY}`, 'content-type': 'application/json' },
        body: JSON.stringify({ method: 'CARD', data: { token: b.token, amount, installmentCount: 1, customer } })
      });
      const reply = await response.json().catch(() => null);
      if (response.ok && reply?.success === true && reply.data?.amount === amount && reply.data.devMode === true
        && ABACATEPAY_CARD_STATUSES.includes(reply.data.status)) {
        status = reply.data.status;
      } else if (response.status === 401 || response.status === 403) {
        status = 'GATEWAY_AUTH';
      } else if (response.status === 400 && reply?.error === 'Invalid or expired card token') {
        status = 'TOKEN_INVALID';
      } else if (response.status === 400 && reply?.error === 'amount does not match the tokenized amount') {
        status = 'TOKEN_AMOUNT';
      } else if (response.status >= 400 && response.status < 500) {
        status = 'REJECTED';
      }
    } catch {
      // A resposta pode ter se perdido depois da cobrança. Nunca reenviar o token automaticamente.
    }
    try {
      await audit(db, 'subscription_abacatepay_dev', {
        actor: me.id, detail: { plano: plan.code, ciclo: b.billing_cycle, centavos: amount, status }
      }).run();
    } catch {
      console.error('Falha ao registrar o resultado do checkout DEV.');
    }
    if (status === 'UNKNOWN') throw new HttpError(502, 'Resultado indisponível. Confira a cobrança no painel de testes da AbacatePay antes de tentar outra vez.', 'CHECKOUT_STATUS_UNKNOWN');
    if (status === 'GATEWAY_AUTH') throw new HttpError(503, 'Confira se a chave DEV está ativa e tem a permissão TRANSPARENT:CREATE na AbacatePay.', 'ABACATEPAY_DEV_AUTH');
    if (status === 'TOKEN_INVALID') throw new HttpError(422, 'O token de teste expirou ou é inválido. Clique em Pagar para gerar outro. Se persistir, confira se as duas chaves são da mesma loja em DEV.', 'ABACATEPAY_DEV_TOKEN');
    if (status === 'TOKEN_AMOUNT') throw new HttpError(409, 'O token foi gerado com outro valor. Clique em Pagar para gerar outro com o valor exibido.', 'ABACATEPAY_DEV_TOKEN_AMOUNT');
    if (status === 'REJECTED') throw new HttpError(422, 'A AbacatePay recusou o pagamento de teste. Confira os dados e tente novamente.');
    return json({ status, amount, mode: 'DEV' });
  }

  if (path === '/api/admin/subscription/checkout' && method === 'POST') {
    await admin('subscription_manage');
    if (!hasAcad) throw new HttpError(501, 'Módulo de planos e assinatura ainda não disponível.');
    const b = await body();
    const planCode = oneOf(b.plan_code, PAID_PLAN_CODES, 'Plano', null);
    if (!planCode) bad('Escolha um plano válido (Essencial, Pro ou Master).');
    const billingCycle = oneOf(b.billing_cycle, SAAS_BILLING_CYCLES, 'Ciclo de cobrança', 'monthly');
    const plan = SAAS_PLANS.find(p => p.code === planCode);
    const gw = billingGatewayStatus(env);
    const nowIso = new Date().toISOString();

    // Sem credenciais BILLING_*: nunca simular cobrança real — registra a intenção de plano e devolve estado claro de demonstração.
    await rawDb.batch([
      rawDb.prepare(`UPDATE academies
        SET pending_plan_code = ?, pending_billing_cycle = ?, pending_requested_at = ?, updated_at = ?
        WHERE id = ?`).bind(planCode, billingCycle, nowIso, nowIso, academyId),
      audit(db, 'subscription_checkout_intent', { actor: me.id, detail: { plano: planCode, ciclo: billingCycle, modo: gw.mode } })._rawStmt
    ]);

    const sub = await buildSubscriptionPayload(rawDb, db, academyId, env);
    const cycleLabel = billingCycle === 'yearly' ? 'anual' : 'mensal';
    return json({
      ok: true,
      charged: false,
      mode: gw.mode,
      gateway_configured: gw.configured,
      status_label: gw.status_label,
      message: gw.configured
        ? `Checkout preparado para o plano ${plan.name} (${cycleLabel}). Conclua no provedor ${gw.provider}.`
        : `Intenção registrada para o plano ${plan.name} (${cycleLabel}). Gateway em modo demonstração / aguardando configuração (BILLING_*) — nenhuma cobrança real foi realizada.`,
      intent: {
        plan_code: planCode,
        plan_name: plan.name,
        billing_cycle: billingCycle,
        amount_cents: billingCycle === 'yearly' ? plan.price_yearly_cents : plan.price_monthly_cents,
        requested_at: nowIso
      },
      subscription: sub
    });
  }

  if (path === '/api/admin/subscription/sandbox-activate' && method === 'POST') {
    await admin('subscription_manage');
    if (!hasAcad) throw new HttpError(501, 'Módulo de planos e assinatura ainda não disponível.');
    if (!subscriptionSandboxEnabled(env)) throw new HttpError(403, 'Ativação sandbox indisponível neste ambiente.');
    const b = await body();
    const planCode = oneOf(b.plan_code, PAID_PLAN_CODES, 'Plano', null);
    if (!planCode) bad('Escolha um plano válido (Essencial, Pro ou Master).');
    const billingCycle = oneOf(b.billing_cycle, SAAS_BILLING_CYCLES, 'Ciclo de cobrança', 'monthly');
    const nowIso = new Date().toISOString();
    await rawDb.batch([
      rawDb.prepare(`UPDATE academies SET plan_code = ?, billing_cycle = ?, subscription_status = 'active',
        pending_plan_code = NULL, pending_billing_cycle = NULL, pending_requested_at = NULL, updated_at = ?
        WHERE id = ?`).bind(planCode, billingCycle, nowIso, academyId),
      audit(db, 'subscription_activated', { actor: me.id, detail: { plano: planCode, ciclo: billingCycle, modo: 'sandbox' } })._rawStmt
    ]);
    const sub = await buildSubscriptionPayload(rawDb, db, academyId, env);
    const plan = SAAS_PLANS.find(p => p.code === planCode);
    return json({
      ok: true,
      charged: true,
      mode: 'sandbox',
      status_label: 'Assinatura ativada (Sandbox)',
      message: `Plano ${plan.name} (${billingCycle === 'yearly' ? 'anual' : 'mensal'}) ativado em modo sandbox.`,
      subscription: sub
    });
  }

  // ---------- Onboarding de 5 minutos (Admin da academia) ----------
  const getAcadSetting = async (key) => {
    if (hasAcad) {
      const r = await first(rawDb, 'SELECT value FROM academy_settings WHERE academy_id = ? AND key = ?', academyId, key);
      return r ? r.value : null;
    }
    const r = await first(rawDb, 'SELECT value FROM settings WHERE key = ?', key);
    return r ? r.value : null;
  };
  const setAcadSetting = async (key, val) => {
    const nowIso = new Date().toISOString();
    if (hasAcad) {
      await rawDb.prepare(`INSERT INTO academy_settings (academy_id, key, value, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(academy_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`).bind(academyId, key, String(val), nowIso).run();
    } else {
      await rawDb.prepare(`INSERT INTO settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(key, String(val)).run();
    }
  };

  if (path === '/api/admin/onboarding' && method === 'GET') {
    await admin('onboarding_view');
    const dismissed = (await getAcadSetting('onboarding_dismissed')) === '1';
    const trialCopied = (await getAcadSetting('onboarding_trial_copied')) === '1';
    const acad = hasAcad ? await first(rawDb, 'SELECT name, slug, primary_modality FROM academies WHERE id = ?', academyId) : null;
    const acadName = acad ? acad.name : (await getAcadSetting('academy_name')) || '';
    const academyDone = Boolean(acadName && acadName.trim().length >= 2);
    const classCnt = (await first(db, 'SELECT COUNT(*) c FROM classes'))?.c || 0;
    const studentCnt = (await first(db, 'SELECT COUNT(*) c FROM students'))?.c || 0;
    let inviteCnt = 0;
    if (await hasAccessInvites(db)) inviteCnt = (await first(db, 'SELECT COUNT(*) c FROM access_invites'))?.c || 0;
    let leadCnt = 0;
    try { leadCnt = (await first(db, 'SELECT COUNT(*) c FROM crm_leads'))?.c || 0; } catch {}
    const freeOnboarding = ctx.planCode === FREE_PLAN_CODE;
    const firstCallCnt = freeOnboarding ? (await first(db, 'SELECT COUNT(*) c FROM lessons'))?.c || 0 : 0;
    const steps = freeOnboarding ? [
      { key: 'academy', done: academyDone, title: 'Configurar dados da academia', desc: 'Nome e modalidade principal da equipe.', href: '#config' },
      { key: 'student', done: studentCnt > 0, title: 'Cadastrar o 1º aluno', desc: 'Adicione o primeiro aluno à sua base.', href: '#alunos' },
      { key: 'first_call', done: firstCallCnt > 0, title: 'Fazer a 1ª chamada avulsa', desc: 'Abra Chamadas e registre presenças sem configurar turmas ou horários fixos.', href: '#aulas' }
    ] : [
      { key: 'academy', done: academyDone, title: 'Configurar dados da academia', desc: 'Nome e modalidade principal da equipe.', href: '#config' },
      { key: 'class', done: classCnt > 0, title: 'Criar a 1ª turma', desc: 'Defina dias e horários de treino.', href: '#turmas' },
      { key: 'student', done: studentCnt > 0, title: 'Cadastrar o 1º aluno', desc: 'Adicione o primeiro aluno à sua base.', href: '#alunos' },
      { key: 'invite', done: trialCopied || inviteCnt > 0 || leadCnt > 0, title: 'Enviar o 1º convite ou copiar link da Aula Experimental', desc: 'Convide um aluno/equipe ou divulgue sua página.', href: '#convites' }
    ];
    const doneCount = steps.filter(s => s.done).length;
    const completed = doneCount === steps.length;
    return json({
      dismissed,
      completed,
      show: !dismissed && !completed,
      done_count: doneCount,
      total_count: steps.length,
      academy_slug: acad?.slug || 'academia',
      trial_url: `/${acad?.slug || 'academia'}/experimental`,   // a página pública de Aula Experimental da academia (Fase 2); o nome do campo fica por compatibilidade
      steps
    });
  }

  if (path === '/api/admin/onboarding/dismiss' && method === 'POST') {
    await admin('onboarding_dismiss');
    await setAcadSetting('onboarding_dismissed', '1');
    return json({ ok: true, dismissed: true });
  }

  if (path === '/api/admin/onboarding/trial-copied' && method === 'POST') {
    await admin('onboarding_trial_copied');
    await setAcadSetting('onboarding_trial_copied', '1');
    return json({ ok: true });
  }

  // ---------- Personalização do App (Professor e Admin: ícone, cores da academia, visibilidade do Portal e notas privadas) ----------
  const STAFF_ICONS = ['kimono', 'belt', 'medal', 'shield', 'fire', 'star', 'trophy', 'fist'];
  const DEFAULT_THEME = { accent_color: '#ef4444', logo_url: '' };
  const DEFAULT_VIS = { show_attendance: true, show_progress: true, show_graduation: true, show_journal: true, show_events: true, show_notices: true, show_finance: true };

  if (path === '/api/customization' && method === 'GET') {
    const icon = (await getAcadSetting(`staff_icon:${me.id}`)) || 'belt';
    let theme = DEFAULT_THEME, visibility = DEFAULT_VIS;
    try { const t = await getAcadSetting('academy_theme'); if (t) theme = { ...DEFAULT_THEME, ...JSON.parse(t) }; } catch {}
    try { const v = await getAcadSetting('portal_visibility'); if (v) visibility = { ...DEFAULT_VIS, ...JSON.parse(v) }; } catch {}
    const note_meta = {};
    try {
      const rows = hasAcad
        ? await all(rawDb, "SELECT key, value FROM academy_settings WHERE academy_id = ? AND key LIKE 'student_note_meta:%'", academyId)
        : await all(rawDb, "SELECT key, value FROM settings WHERE key LIKE 'student_note_meta:%'");
      for (const r of rows) {
        try { note_meta[r.key.slice('student_note_meta:'.length)] = JSON.parse(r.value); } catch {}
      }
    } catch {}
    return json({ staff_icon: icon, available_icons: STAFF_ICONS, theme, visibility, note_meta });
  }

  if (path === '/api/customization' && method === 'PUT') {
    const b = await body();
    let icon = (await getAcadSetting(`staff_icon:${me.id}`)) || 'belt';
    let theme = { ...DEFAULT_THEME }, visibility = { ...DEFAULT_VIS };
    try { const t = await getAcadSetting('academy_theme'); if (t) theme = { ...theme, ...JSON.parse(t) }; } catch {}
    try { const v = await getAcadSetting('portal_visibility'); if (v) visibility = { ...visibility, ...JSON.parse(v) }; } catch {}

    if (b.staff_icon !== undefined) {
      const nextIcon = oneOf(b.staff_icon, STAFF_ICONS, 'Ícone', null);
      if (!nextIcon) bad('Ícone inválido.');
      icon = nextIcon;
      await setAcadSetting(`staff_icon:${me.id}`, icon);
    }
    if (b.theme && typeof b.theme === 'object') {
      if (b.theme.accent_color !== undefined) {
        const col = String(b.theme.accent_color).trim();
        if (!/^#[0-9a-fA-F]{6}$/.test(col)) bad('Cor inválida. Use formato hexadecimal #RRGGBB.');
        theme.accent_color = col;
      }
      if (b.theme.logo_url !== undefined) {
        const logo = String(b.theme.logo_url || '').trim();
        if (logo && !/^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/.test(logo) && !/^https:\/\//.test(logo)) {
          bad('Logo inválida. Envie uma imagem PNG, JPG, WebP ou URL HTTPS.');
        }
        if (logo.length > 350000) bad('Logo muito grande. Use uma imagem menor que 250 KB.');
        theme.logo_url = logo;
      }
      await setAcadSetting('academy_theme', JSON.stringify(theme));
    }
    if (b.visibility && typeof b.visibility === 'object') {
      for (const k of Object.keys(DEFAULT_VIS)) {
        if (b.visibility[k] !== undefined) visibility[k] = Boolean(b.visibility[k]);
      }
      await setAcadSetting('portal_visibility', JSON.stringify(visibility));
    }
    return json({ ok: true, staff_icon: icon, available_icons: STAFF_ICONS, theme, visibility });
  }

  const mStuNotes = path.match(/^\/api\/students\/([0-9a-f-]{36})\/notes$/);
  if (mStuNotes && method === 'PUT') {
    const sid = mStuNotes[1];
    const stu = await first(db, 'SELECT id FROM students WHERE id = ?', sid);
    if (!stu) throw new HttpError(404, 'Aluno não encontrado.');
    const b = await body();
    const notes = str(b.notes ?? '', { min: 0, max: 2000, field: 'Notas', required: false });
    const category = b.category !== undefined ? (oneOf(b.category, ['geral', 'tecnica', 'evolucao', 'atencao'], 'Categoria', 'geral') || 'geral') : 'geral';
    const remind_next_class = Boolean(b.remind_next_class);
    await db.prepare('UPDATE students SET notes = ? WHERE id = ?').bind(notes, sid).run();
    const meta = { category, remind_next_class, updated_at: new Date().toISOString() };
    await setAcadSetting(`student_note_meta:${sid}`, JSON.stringify(meta));
    return json({ ok: true, id: sid, notes, category, remind_next_class, meta });
  }

  // ---------- Painel Super-Admin (exclusivo ao dono do SaaS via SUPERADMIN_STAFF_IDS) ----------
  if (path.startsWith('/api/superadmin/')) {
    const ids = String(env?.SUPERADMIN_STAFF_IDS || '').split(',').map(value => value.trim());
    const host = url.hostname;
    const hosts = String(env?.SUPERADMIN_HOSTS || 'admin.madolio.com,admin.madolio.com.br').split(',').map(value => value.trim().toLowerCase());
    const localDemo = env?.TATAME_DEMO === '1' && ['localhost', '127.0.0.1'].includes(host);
    if (!ids.includes(me.id) || (!hosts.includes(host) && !localDemo) || !/(?:^|;\s*)tatame_sid=[a-f0-9]{64}(?:;|$)/.test(req.headers.get('cookie') || '')) {
      throw new HttpError(403, 'Acesso restrito ao Super-Admin da plataforma.');
    }
    if (!hasAcad) throw new HttpError(501, 'Módulo multi-academia ainda não disponível neste banco.');

    if (path === '/api/superadmin/overview' && method === 'GET') {
      const rows = await all(rawDb, `SELECT a.id, a.name, a.slug, a.primary_modality, a.plan_code, a.subscription_status,
          a.billing_cycle, a.trial_ends_at, a.created_at, a.updated_at,
          (SELECT COUNT(*) FROM students s WHERE s.academy_id = a.id AND s.status = 'ativo') active_students,
          (SELECT COUNT(*) FROM staff st WHERE st.academy_id = a.id AND st.active = 1) active_staff,
          (SELECT COUNT(*) FROM classes cl WHERE cl.academy_id = a.id AND cl.active = 1) active_classes,
          (SELECT MAX(l.at) FROM audit_log l WHERE l.academy_id = a.id) last_activity
        FROM academies a ORDER BY a.created_at DESC`);
      const nowMs = Date.now();
      let trialing = 0, active = 0, paidActive = 0, expired = 0, canceled = 0, mrrCents = 0;
      const academies = rows.map(r => {
        const m = academyTrialMetrics(r, nowMs);
        const plan = SAAS_PLANS.find(p => p.code === r.plan_code) || SAAS_PLANS.find(p => p.code === 'pro');
        const isExp = (r.subscription_status === 'trialing' && m.trial_expired) || r.subscription_status === 'past_due';
        if (r.subscription_status === 'active') {
          active++;
          if (r.plan_code !== FREE_PLAN_CODE) paidActive++;
          mrrCents += r.billing_cycle === 'yearly' ? plan.price_yearly_monthly_cents : plan.price_monthly_cents;
        } else if (isExp) {
          expired++;
        } else if (r.subscription_status === 'trialing') {
          trialing++;
        } else {
          canceled++;
        }
        return {
          id: r.id,
          name: r.name,
          slug: r.slug,
          primary_modality: r.primary_modality,
          plan_code: r.plan_code,
          plan_name: plan.name,
          subscription_status: isExp && r.subscription_status === 'trialing' ? 'expired' : r.subscription_status,
          billing_cycle: r.billing_cycle,
          trial_ends_at: r.trial_ends_at,
          days_remaining: m.trial_days_left,
          trial_expired: m.trial_expired,
          active_students: r.active_students || 0,
          active_staff: r.active_staff || 0,
          active_classes: r.active_classes || 0,
          created_at: r.created_at,
          last_activity: r.last_activity || r.updated_at || r.created_at
        };
      });
      const byPlan = Object.fromEntries(SAAS_PLANS.map(p => [p.code, { code: p.code, name: p.name, active_count: 0, mrr_cents: 0 }]));
      const cutoff30 = new Date(nowMs - 30 * 864e5).toISOString();
      let newLast30d = 0;
      for (const a of academies) {
        if (a.created_at && a.created_at >= cutoff30) newLast30d++;
        if (a.subscription_status === 'active' && byPlan[a.plan_code]) {
          const pl = SAAS_PLANS.find(p => p.code === a.plan_code) || SAAS_PLANS.find(p => p.code === 'pro');
          byPlan[a.plan_code].active_count++;
          byPlan[a.plan_code].mrr_cents += a.billing_cycle === 'yearly' ? pl.price_yearly_monthly_cents : pl.price_monthly_cents;
        }
      }
      const churnDenom = active + canceled;
      const churnPct = churnDenom > 0 ? Math.round((canceled / churnDenom) * 1000) / 10 : 0;
      const ticketMedioCents = paidActive > 0 ? Math.round(mrrCents / paidActive) : 0;
      const totalActiveStudents = academies.reduce((s, a) => s + (a.active_students || 0), 0);
      const totalActiveClasses = academies.reduce((s, a) => s + (a.active_classes || 0), 0);
      return json({
        kpis: {
          total_academies: academies.length,
          trialing,
          active,
          expired,
          canceled,
          mrr_cents: mrrCents,
          ticket_medio_cents: ticketMedioCents,
          churn_pct: churnPct,
          new_last_30d: newLast30d,
          total_active_students: totalActiveStudents,
          total_active_classes: totalActiveClasses
        },
        composition: Object.values(byPlan),
        plans: SAAS_PLANS.map(p => ({ code: p.code, name: p.name, max_students: p.max_students, price_monthly_cents: p.price_monthly_cents, price_yearly_monthly_cents: p.price_yearly_monthly_cents })),
        gateway: billingGatewayStatus(env),
        academies
      });
    }

    const DEFAULT_SA_CFG = {
      style: { brand_name: 'Tatame', primary_color: '#ef4444', support_email: 'suporte@madolio.com.br', support_whatsapp: '5511982322989' },
      domains: { app_domain: 'tatame.madolio.com.br', lp_domain: 'tatame.madolio.com', admin_domain: 'admin.madolio.com.br', lp_upstream_url: 'https://tatame-landing.sneakpeek.workers.dev/' },
      scripts: { head_snippet: '', custom_css: '' },
      plans: { trial_days: TRIAL_DAYS, default_plan: FREE_PLAN_CODE },
      offers: { promo_banner: '', cta_label: 'Começar 7 dias grátis', cta_url: 'https://tatame.madolio.com.br/#criar-academia' }
    };

    if (path === '/api/superadmin/config' && method === 'GET') {
      const row = await first(rawDb, "SELECT value FROM settings WHERE key = 'sa_platform_config'");
      let saved = {};
      if (row?.value) { try { saved = JSON.parse(row.value); } catch {} }
      const merged = {
        style: { ...DEFAULT_SA_CFG.style, ...(saved.style || {}) },
        domains: { ...DEFAULT_SA_CFG.domains, ...(saved.domains || {}) },
        scripts: { ...DEFAULT_SA_CFG.scripts, ...(saved.scripts || {}) },
        plans: { ...DEFAULT_SA_CFG.plans, ...(saved.plans || {}) },
        offers: { ...DEFAULT_SA_CFG.offers, ...(saved.offers || {}) }
      };
      return json({ config: merged, gateway: billingGatewayStatus(env), plans: SAAS_PLANS });
    }

    if (path === '/api/superadmin/config' && method === 'PUT') {
      const b = await body();
      const section = oneOf(b.section, ['style', 'domains', 'scripts', 'plans', 'offers', 'all'], 'Seção', 'all');
      const row = await first(rawDb, "SELECT value FROM settings WHERE key = 'sa_platform_config'");
      let cur = {};
      if (row?.value) { try { cur = JSON.parse(row.value); } catch {} }
      const next = {
        style: { ...DEFAULT_SA_CFG.style, ...(cur.style || {}) },
        domains: { ...DEFAULT_SA_CFG.domains, ...(cur.domains || {}) },
        scripts: { ...DEFAULT_SA_CFG.scripts, ...(cur.scripts || {}) },
        plans: { ...DEFAULT_SA_CFG.plans, ...(cur.plans || {}) },
        offers: { ...DEFAULT_SA_CFG.offers, ...(cur.offers || {}) }
      };
      const pickStr = (obj, k, max) => obj && obj[k] != null ? String(obj[k]).trim().slice(0, max) : undefined;
      if (b.style) {
        for (const [k, m] of [['brand_name', 60], ['primary_color', 20], ['support_email', 120], ['support_whatsapp', 30]]) {
          const v = pickStr(b.style, k, m); if (v !== undefined) next.style[k] = v;
        }
      }
      if (b.domains) {
        for (const [k, m] of [['app_domain', 120], ['lp_domain', 120], ['admin_domain', 120], ['lp_upstream_url', 240]]) {
          const v = pickStr(b.domains, k, m); if (v !== undefined) next.domains[k] = v;
        }
      }
      if (b.scripts) {
        for (const [k, m] of [['head_snippet', 4000], ['custom_css', 4000]]) {
          const v = pickStr(b.scripts, k, m); if (v !== undefined) next.scripts[k] = v;
        }
      }
      if (b.plans) {
        if (b.plans.trial_days != null) next.plans.trial_days = Math.max(1, Math.min(30, Number(b.plans.trial_days) || TRIAL_DAYS));
        if (b.plans.default_plan && SAAS_PLAN_CODES.includes(b.plans.default_plan)) next.plans.default_plan = b.plans.default_plan;
      }
      if (b.offers) {
        for (const [k, m] of [['promo_banner', 200], ['cta_label', 80], ['cta_url', 240]]) {
          const v = pickStr(b.offers, k, m); if (v !== undefined) next.offers[k] = v;
        }
      }
      await rawDb.batch([
        rawDb.prepare("INSERT INTO settings (key, value) VALUES ('sa_platform_config', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(JSON.stringify(next)),
        audit(db, 'superadmin_config_saved', { actor: me.id, detail: { secao: section } })._rawStmt
      ]);
      return json({ ok: true, config: next });
    }

    const mDet = path.match(/^\/api\/superadmin\/academies\/([^/]+)$/);
    if (mDet && method === 'GET') {
      const targetId = mDet[1];
      const acad = await first(rawDb, 'SELECT * FROM academies WHERE id = ?', targetId);
      if (!acad) throw new HttpError(404, 'Academia não encontrada.');
      const [staffRows, auditRows, stuCount, clsCount] = await Promise.all([
        all(rawDb, 'SELECT id, name, email, role, active FROM staff WHERE academy_id = ? ORDER BY role, name LIMIT 30', targetId),
        all(rawDb, 'SELECT id, event, at, detail FROM audit_log WHERE academy_id = ? ORDER BY at DESC LIMIT 15', targetId),
        first(rawDb, "SELECT COUNT(*) c FROM students WHERE academy_id = ? AND status = 'ativo'", targetId),
        first(rawDb, 'SELECT COUNT(*) c FROM classes WHERE academy_id = ? AND active = 1', targetId)
      ]);
      await audit(tenantDb(rawDb, targetId), 'superadmin_academy_viewed', { actor: me.id }).run();
      const m = academyTrialMetrics(acad);
      const plan = SAAS_PLANS.find(p => p.code === acad.plan_code) || SAAS_PLANS.find(p => p.code === 'pro');
      return json({
        academy: {
          ...m,
          plan_name: plan.name,
          active_students: stuCount?.c || 0,
          active_classes: clsCount?.c || 0
        },
        staff: staffRows,
        recent_audit: auditRows
      });
    }

    const mAct = path.match(/^\/api\/superadmin\/academies\/([^/]+)\/action$/);
    if (mAct && method === 'POST') {
      const targetId = mAct[1];
      const target = await first(rawDb, 'SELECT * FROM academies WHERE id = ?', targetId);
      if (!target) throw new HttpError(404, 'Academia não encontrada.');
      const b = await body();
      const action = oneOf(b.action, ['extend_trial', 'activate', 'suspend'], 'Ação', null);
      if (!action) bad('Ação inválida. Use extend_trial, activate ou suspend.');
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const scopedTarget = tenantDb(rawDb, targetId);

      const reason = str(b.reason ?? '', { min: 0, max: 240, field: 'Motivo', required: false });
      if (action === 'extend_trial') {
        if (target.plan_code === FREE_PLAN_CODE) bad('O Plano Gratuito não tem período de teste.');
        const days = Math.max(1, Math.min(90, Math.round(Number(b.days ?? 7) || 7)));
        const baseMs = Math.max(nowMs, target.trial_ends_at ? Date.parse(target.trial_ends_at) || nowMs : nowMs);
        const nextEnd = new Date(baseMs + days * 864e5).toISOString();
        await rawDb.batch([
          rawDb.prepare(`UPDATE academies SET subscription_status = 'trialing', trial_ends_at = ?, updated_at = ? WHERE id = ?`).bind(nextEnd, nowIso, targetId),
          audit(scopedTarget, 'superadmin_extend_trial', { actor: me.id, detail: { dias: days, ...(reason ? { motivo: reason } : {}) } })._rawStmt
        ]);
      } else if (action === 'activate') {
        const nextPlan = oneOf(b.plan_code, SAAS_PLAN_CODES, 'Plano', target.plan_code);
        await rawDb.batch([
          rawDb.prepare(`UPDATE academies SET subscription_status = 'active', plan_code = ?, trial_ends_at = CASE WHEN ? = 'free' THEN NULL ELSE trial_ends_at END, updated_at = ? WHERE id = ?`).bind(nextPlan, nextPlan, nowIso, targetId),
          audit(scopedTarget, 'superadmin_activate', { actor: me.id, detail: { plano: nextPlan, ...(reason ? { motivo: reason } : {}) } })._rawStmt
        ]);
      } else if (action === 'suspend') {
        await rawDb.batch([
          rawDb.prepare(`UPDATE academies SET subscription_status = 'canceled', updated_at = ? WHERE id = ?`).bind(nowIso, targetId),
          audit(scopedTarget, 'superadmin_suspend', { actor: me.id, detail: reason ? { motivo: reason } : {} })._rawStmt
        ]);
      }
      const updated = await first(rawDb, 'SELECT id, name, slug, plan_code, subscription_status, billing_cycle, trial_ends_at, updated_at FROM academies WHERE id = ?', targetId);
      return json({ ok: true, action, academy: updated });
    }
    throw new HttpError(404, 'Rota Super-Admin não encontrada.');
  }

  // ---------- Gestão de Convites e Recuperação de Acesso (migração 016 — exclusivo Admin) ----------
  if (path === '/api/admin/invites' && method === 'GET') {
    await admin('invites_list');
    if (!(await hasAccessInvites(db))) throw new HttpError(501, 'Módulo de convites ainda não disponível.');
    const kindF = url.searchParams.get('kind') || '';
    const statusF = url.searchParams.get('status') || '';
    const qF = String(url.searchParams.get('q') || '').trim().toLowerCase();
    const rows = await all(db, `SELECT i.id, i.kind, i.target_role, i.email, i.name, i.student_id, s.name student_name,
        i.guardian_name, i.guardian_email, i.expires_at, i.used_at, i.revoked_at, i.reissued_from_id, i.created_at
      FROM access_invites i LEFT JOIN students s ON s.id = i.student_id
      ORDER BY i.created_at DESC LIMIT 200`);
    const nowMs = Date.now();
    const enriched = rows.map(r => ({ ...r, status: inviteStatusOf(r, nowMs) }));
    const counts = {
      total: enriched.length,
      pendente: enriched.filter(x => x.status === 'pendente').length,
      utilizado: enriched.filter(x => x.status === 'utilizado').length,
      expirado: enriched.filter(x => x.status === 'expirado').length,
      revogado: enriched.filter(x => x.status === 'revogado').length
    };
    const items = enriched.filter(x => {
      if (kindF && x.kind !== kindF) return false;
      if (statusF && x.status !== statusF) return false;
      if (qF && !`${x.name || ''} ${x.email || ''} ${x.student_name || ''}`.toLowerCase().includes(qF)) return false;
      return true;
    });
    const commExternal = !!(env.COMM_EMAIL_API_KEY || env.COMM_WHATSAPP_TOKEN);
    return json({ items, counts, comm_external_configured: commExternal });
  }

  if (path === '/api/admin/invites' && method === 'POST') {
    await admin('invites_create');
    if (!(await hasAccessInvites(db))) throw new HttpError(501, 'Módulo de convites ainda não disponível.');
    const b = await body();
    const kind = oneOf(b.kind, INVITE_KINDS, 'Tipo de convite', 'entry');
    const targetRole = oneOf(b.target_role, INVITE_ROLES, 'Perfil', 'student');
    const email = checkEmail(b.email).toLowerCase();
    let name = b.name ? str(b.name, { min: 2, max: 100, field: 'Nome' }) : null;
    const studentId = b.student_id ? String(b.student_id).trim() : null;
    const guardianName = b.guardian_name ? str(b.guardian_name, { min: 2, max: 100, field: 'Nome do responsável' }) : null;
    const guardianEmail = b.guardian_email ? checkEmail(b.guardian_email).toLowerCase() : null;

    let staffId = null, portalAccId = null;
    if (kind === 'entry') {
      if (targetRole === 'student' || targetRole === 'guardian') {
        if (!studentId) bad('Selecione o aluno vinculado ao convite.');
        const stu = await checkInviteStudent(db, { student_id: studentId, target_role: targetRole });
        if (targetRole === 'student' && !name) name = stu.name;   // conta própria: o nome do cadastro do aluno (como no convite antigo)
        // Conta do portal JÁ ATIVA com este e-mail nesta academia: vincula o aluno na hora. A pessoa já tem senha; um link de convite
        // só a obrigaria a criar outra. Mesmo comportamento do convite antigo ("responsável vinculado; ele verá o aluno ao entrar").
        const existing = await first(db, 'SELECT id, kind, active, activated_at FROM portal_accounts WHERE lower(email) = lower(?)', email);
        if (existing && existing.active === 1 && existing.activated_at) {
          if (existing.kind !== targetRole) throw new HttpError(409, 'Este e-mail já é de uma conta do portal de outro tipo (aluno × responsável). Use outro e-mail.');
          const relation = targetRole === 'guardian' ? 'guardian' : 'self', linkId = uuid();
          const r = await db.batch([
            db.prepare('INSERT INTO portal_links (id, account_id, student_id, relation) SELECT ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM portal_links WHERE account_id = ? AND student_id = ? AND revoked_at IS NULL)')
              .bind(linkId, existing.id, studentId, relation, existing.id, studentId),
            audit(db, 'portal_link_created', { actor: me.id, target: ['student', studentId], detail: { conta: existing.id, aluno: studentId, vinculo: linkId, relacao: relation, conta_nova: false } },
              { where: 'EXISTS (SELECT 1 FROM portal_links WHERE id = ?)', params: [linkId] })
          ]);
          return json({ linked: true, already_linked: r[0].meta?.changes !== 1, account_id: existing.id, invite: null }, 200);
        }
        if (existing && existing.active !== 1) throw new HttpError(409, 'Este e-mail pertence a uma conta do portal desativada. Use outro e-mail.');
        if (existing && existing.kind !== targetRole) throw new HttpError(409, 'Este e-mail já é de uma conta do portal de outro tipo (aluno × responsável). Use outro e-mail.');
        // Um aluno tem no máximo UMA conta própria: nem outra conta ativa, nem outro convite de conta própria pendente com e-mail diferente.
        if (targetRole === 'student') {
          if (await first(db, `SELECT 1 x FROM portal_links l JOIN portal_accounts a ON a.id = l.account_id WHERE l.student_id = ? AND l.relation = 'self' AND l.revoked_at IS NULL AND a.active = 1
              AND lower(a.email) <> lower(?)`, studentId, email)) {
            throw new HttpError(409, 'Este aluno já tem conta própria no portal.');
          }
          if (await first(db, `SELECT 1 x FROM access_invites WHERE student_id = ? AND kind = 'entry' AND target_role = 'student' AND used_at IS NULL AND revoked_at IS NULL
              AND expires_at > ${nowIsoSql} AND lower(email) <> lower(?)`, studentId, email)) {
            throw new HttpError(409, 'Já existe um convite de conta própria pendente para este aluno (com outro e-mail). Revogue-o ou reemita-o.');
          }
        }
      }
    } else {
      // Recuperação de senha (72h)
      if (targetRole === 'admin' || targetRole === 'professor') {
        const stf = await first(db, 'SELECT id, name FROM staff WHERE lower(email) = lower(?) AND active = 1', email);
        if (!stf) throw new HttpError(404, 'Conta da equipe ativa não encontrada para este e-mail.');
        staffId = stf.id;
      } else {
        const acc = await first(db, 'SELECT id, name FROM portal_accounts WHERE lower(email) = lower(?) AND active = 1', email);
        if (!acc) throw new HttpError(404, 'Conta do portal ativa não encontrada para este e-mail.');
        portalAccId = acc.id;
      }
    }

    const token = inviteGenToken();
    const tokenHash = await inviteHashToken(token);
    const id = uuid();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
    await db.batch([
      db.prepare(`INSERT INTO access_invites (id, kind, target_role, email, name, student_id, guardian_name, guardian_email, staff_id, portal_account_id, token_hash, expires_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, kind, targetRole, email, name, studentId, guardianName, guardianEmail, staffId, portalAccId, tokenHash, expiresAt, me.id),
      audit(db, 'invite_created', { actor: me.id, detail: { convite: id, tipo: kind, perfil: targetRole } })
    ]);
    const inviteLink = buildInviteLink(url, kind, targetRole, token);
    const commExternal = !!(env.COMM_EMAIL_API_KEY || env.COMM_WHATSAPP_TOKEN);
    return json({
      invite: { id, kind, target_role: targetRole, email, name, student_id: studentId, expires_at: expiresAt, status: 'pendente' },
      token,
      invite_link: inviteLink,
      expires_at: expiresAt,
      external_delivery: { sent: false, configured: commExternal, mode: 'manual_copy' }
    }, 201);
  }

  if ((m = path.match(/^\/api\/admin\/invites\/([0-9a-f-]{36})\/revoke$/)) && method === 'POST') {
    await admin('invites_revoke');
    if (!(await hasAccessInvites(db))) throw new HttpError(501, 'Módulo de convites ainda não disponível.');
    const id = m[1];
    const row = await first(db, 'SELECT * FROM access_invites WHERE id = ?', id);
    if (!row) throw new HttpError(404, 'Convite não encontrado.');
    if (row.used_at) throw new HttpError(409, 'Convite já utilizado não pode ser revogado.');
    if (row.revoked_at) return json({ ok: true, status: 'revogado', revoked_at: row.revoked_at });
    await db.batch([
      audit(db, 'invite_revoked', { actor: me.id, detail: { convite: id } },
        { where: 'EXISTS (SELECT 1 FROM access_invites WHERE id = ? AND used_at IS NULL AND revoked_at IS NULL)', params: [id] }),
      revokePendingInvites(db, me.id, 'id = ?', id)
    ]);
    const current = await first(db, 'SELECT revoked_at FROM access_invites WHERE id = ?', id);
    if (!current?.revoked_at) throw new HttpError(409, 'O convite não pode mais ser revogado.');
    return json({ ok: true, status: 'revogado', revoked_at: current.revoked_at });
  }

  if ((m = path.match(/^\/api\/admin\/invites\/([0-9a-f-]{36})\/reissue$/)) && method === 'POST') {
    await admin('invites_reissue');
    if (!(await hasAccessInvites(db))) throw new HttpError(501, 'Módulo de convites ainda não disponível.');
    const oldId = m[1];
    const old = await first(db, 'SELECT * FROM access_invites WHERE id = ?', oldId);
    if (!old) throw new HttpError(404, 'Convite original não encontrado.');
    // Convite já consumido não se reemite: a conta já existe (entrada) ou a senha já foi trocada (recuperação). Para um novo acesso,
    // emite-se um convite novo. Revogado ou expirado continuam reemitíveis (é para isso que a reemissão existe).
    if (old.used_at) throw new HttpError(409, 'Este convite já foi utilizado e não pode ser reemitido. Emita um novo convite, se necessário.');
    if (old.kind === 'entry' && old.student_id) await checkInviteStudent(db, old);
    const token = inviteGenToken();
    const tokenHash = await inviteHashToken(token);
    const newId = uuid();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
    try {
      await db.batch([
        ...inviteBatchGuard(db, `EXISTS (SELECT 1 FROM access_invites WHERE id = ? AND used_at IS NULL)
          AND NOT EXISTS (SELECT 1 FROM access_invites WHERE reissued_from_id = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ${nowIsoSql})`, [oldId, oldId]),
        revokePendingInvites(db, me.id, 'id = ?', oldId),
        db.prepare(`INSERT INTO access_invites (id, kind, target_role, email, name, student_id, guardian_name, guardian_email, staff_id, portal_account_id, token_hash, expires_at, reissued_from_id, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(newId, old.kind, old.target_role, old.email, old.name, old.student_id, old.guardian_name, old.guardian_email, old.staff_id, old.portal_account_id, tokenHash, expiresAt, oldId, me.id),
        audit(db, 'invite_reissued', { actor: me.id, detail: { anterior: oldId, novo: newId } })
      ]);
    } catch (e) {
      if (inviteGuardFailed(e)) throw new HttpError(409, 'O convite já foi usado ou tem uma reemissão pendente.');
      throw e;
    }
    const inviteLink = buildInviteLink(url, old.kind, old.target_role, token);
    const commExternal = !!(env.COMM_EMAIL_API_KEY || env.COMM_WHATSAPP_TOKEN);
    return json({
      invite: { id: newId, kind: old.kind, target_role: old.target_role, email: old.email, name: old.name, student_id: old.student_id, expires_at: expiresAt, status: 'pendente' },
      token,
      invite_link: inviteLink,
      expires_at: expiresAt,
      external_delivery: { sent: false, configured: commExternal, mode: 'manual_copy' }
    }, 201);
  }

  if (path === '/api/export/alunos.csv' && method === 'GET') {
    await admin('students_export', ['export', 'alunos.csv']);
    const C = await computeAll(db);
    // Aspas duplicadas; apóstrofo na frente de = + - @ e tabulação, para a planilha não interpretar o campo como fórmula; sem caracteres de controle.
    const q = v => { let s = String(v ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
    const head = ['Nome', 'Apelido', 'Situação', 'Faixa', 'Graus', 'Na faixa desde', 'Último grau', 'Início', 'Idade', 'Aulas (total)', 'Aulas 30 dias', 'Média semanal', 'Última presença', 'Experiência', 'Aprendizado %', 'Próxima graduação', 'Apto'];
    const rows = C.students.map(s => [s.name, s.nickname, s.status, s.belt, s.degrees, s.belt_since, s.degree_since, s.start_date, s.metrics.age, s.metrics.classes_total, s.metrics.classes_last_30d,
      String(s.metrics.weekly_avg).replace('.', ','), s.metrics.last_attendance, s.metrics.experience.label, s.metrics.learning.pct,
      s.metrics.next ? (s.metrics.next.kind === 'grau' ? `${s.metrics.next.to_degrees}º grau` : `faixa ${s.metrics.next.to_belt || 'a definir'}`) : '', s.metrics.ready ? 'sim' : 'não']);
    const csv = '﻿' + [head, ...rows].map(r => r.map(q).join(';')).join('\r\n');
    // Sem escrita no banco: o evento é gravado ANTES de o arquivo sair. Se a gravação falhar, a exportação falha (500) e nenhum
    // dado é entregue. Garantia: não há resposta com o arquivo sem registro. O evento significa "exportação processada e arquivo
    // preparado para a resposta"; NÃO confirma que o download terminou nem que o navegador recebeu (o servidor não sabe disso).
    await audit(db, 'students_exported', { actor: me.id, target: ['export', 'alunos.csv'], detail: { linhas: rows.length } }).run();
    return new Response(csv, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="alunos.csv"', 'cache-control': 'no-store' } });
  }

  throw new HttpError(404, 'Rota não encontrada.');
}

// Cache dos arquivos estáticos (o app não tem build nem hash no nome dos arquivos): depois de uma publicação, o celular tem de
// pegar a versão nova na próxima abertura, sem ficar preso a arquivo antigo.
//  - /sw.js e /aluno/sw.js: nunca guardados (no-store). São minúsculos e são eles que disparam a atualização do app instalado.
//  - HTML, JS, CSS, manifest e JSON: no-cache = o navegador pode guardar, mas confere com o servidor a cada uso (ETag -> 304 sem
//    reenviar o corpo quando nada mudou). Custo: uma requisição condicional leve por arquivo.
//  - Imagens, ícones e o resto: ficam com o cabeçalho do Pages (não há por que revalidar ícone a cada abertura).
// Só respostas de sucesso; erros e redirecionamentos seguem como o Pages entrega.
const SW_PATHS = new Set(['/sw.js', '/aluno/sw.js']);
function assetCacheControl(pathname, contentType = '') {
  if (SW_PATHS.has(pathname) || /^\/superadmin(?:\/|$)/.test(pathname)) return 'no-cache, no-store, must-revalidate';
  const ct = String(contentType).toLowerCase();
  if (pathname.endsWith('/') || /\.(html|js|mjs|css|webmanifest|json)$/i.test(pathname)
    || /^(text\/html|text\/css|application\/(javascript|json|manifest\+json)|text\/javascript)\b/.test(ct)) return 'no-cache';
  return null;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // Portal do Aluno: /aluno sem barra vira /aluno/ (os arquivos do portal são relativos a /aluno/). Sem query: nada de convite em URL.
    const host = (req.headers.get('host') || url.hostname || '').split(':')[0].trim().toLowerCase();
    // Domínios oficiais:
    // - admin.madolio.com(.br) em / -> 302 /superadmin (no-store)
    // - tatame.madolio.com em / ou /lp (qualquer domínio) -> 302 LP oficial (no-store)
    // - /app ou /app/ -> 308 / (no-store)
    const LP_ORIGIN = 'https://tatame-landing.sneakpeek.workers.dev';
    const proxyLanding = async (upstreamPath) => {
      const fetcher = typeof env?.LP_FETCH === 'function' ? env.LP_FETCH : fetch;
      const upUrl = new URL(upstreamPath + url.search, LP_ORIGIN);
      const upRes = await fetcher(upUrl.toString(), {
        method: req.method === 'HEAD' ? 'HEAD' : 'GET',
        headers: { 'accept': req.headers.get('accept') || '*/*' }
      });
      const ct = String(upRes.headers.get('content-type') || '');
      const h = new Headers();
      if (ct) h.set('content-type', ct);
      h.set('x-content-type-options', 'nosniff');
      h.set('referrer-policy', 'strict-origin-when-cross-origin');
      h.set('cache-control', /text\/html/i.test(ct) ? 'no-cache' : 'public, max-age=3600');
      if (req.method === 'HEAD') return new Response(null, { status: upRes.status, headers: h });
      if (/text\/html/i.test(ct)) {
        let html = await upRes.text();
        const lpPatch = `<style id="lp-patch">
          /* Alinha o seletor de abas sem ficar torto */
          [role="tablist"]{display:inline-flex!important;flex-wrap:nowrap!important;align-items:center!important;gap:6px!important;max-width:100%!important}
          @media(max-width:640px){[role="tablist"]{flex-direction:column!important;border-radius:18px!important;width:100%!important}[role="tablist"] button{width:100%!important;justify-content:center!important}}
        </style><script id="lp-patch-js">(function(){
          function patch(){
            // 1. Troca o selo T antigo no header/footer pela nova logo oficial
            document.querySelectorAll('header a, nav a, footer a').forEach(a=>{
              if(/Tatame/i.test(a.textContent||'') && !a.dataset.logoPatched){
                const first = a.firstElementChild;
                if(first && !first.matches('img') && (first.tagName==='SVG' || first.querySelector('svg') || (first.textContent||'').trim()==='T')){
                  a.dataset.logoPatched='1';
                  const img = document.createElement('img');
                  img.src='/icons/logo-mark.png';
                  img.alt='Tatame';
                  img.style.cssText='width:38px;height:38px;object-fit:contain;display:block;flex:none';
                  first.replaceWith(img);
                }
              }
            });
            // 2. Substitui textos via TreeWalker (pega dt, dd, h1-h6, p, span, strong — sem escapar nada)
            const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            let n;
            while((n = tw.nextNode())){
              const v = n.nodeValue || '';
              if(/SEM APP PESADO/i.test(v)) n.nodeValue = v.replace(/SEM APP PESADO/i, 'APP NO CELULAR');
              else if(/Precisa instalar aplicativo na loja\??/i.test(v)) n.nodeValue = 'Tem aplicativo para celular?';
              else if(/roda direto no navegador/i.test(v)) n.nodeValue = 'Sim! O Tatame é um aplicativo para Android e iOS (e também funciona no computador), leve e pronto para usar na beira do tatame.';
            }
            // 3. Garante CTA claro de "Teste gratuitamente" apontando para o app
            document.querySelectorAll('a').forEach(a=>{
              const t = (a.textContent||'').trim();
              if(/Pedir demonstração|Ver demonstração|Começar agora/i.test(t) && !a.dataset.ctaPatched){
                a.dataset.ctaPatched='1';
                a.textContent='Teste gratuitamente';
                a.href='https://tatame.madolio.com.br/#criar-academia';
              }
            });
          }
          const mo = new MutationObserver(patch);
          mo.observe(document.documentElement,{childList:true,subtree:true});
          if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',patch); else patch();
        })();</script>`;
        html = html
          .replace(/(href|src)="\/(assets|telas|favicon[^"]*|apple-touch-icon[^"]*|og\.png|llms\.txt)/g, '$1="/lp/$2')
          .replace(/srcset="\/telas\//g, 'srcset="/lp/telas/')
          .replace(/,\s*\/telas\//g, ', /lp/telas/')
          .replace(/<link[^>]+rel="(?:shortcut )?icon"[^>]*>/gi, '')
          .replace(/<\/head>/i, '<link rel="icon" type="image/png" href="/icons/logo-mark.png"><link rel="apple-touch-icon" href="/icons/apple-touch-icon.png"></head>')
          .replace(/<\/body>/i, `${lpPatch}</body>`);
        return new Response(html, { status: upRes.status, headers: h });
      }
      if (/text\/css/i.test(ct)) {
        let css = await upRes.text();
        css = css.replace(/url\((['"]?)\/(?!\/)/g, 'url($1/lp/');
        return new Response(css, { status: upRes.status, headers: h });
      }
      return new Response(upRes.body, { status: upRes.status, headers: h });
    };

    if ((host === 'admin.madolio.com.br' || host === 'admin.madolio.com') && url.pathname === '/') {
      return new Response(null, { status: 302, headers: { location: '/superadmin', 'cache-control': 'no-store', ...SECURITY_HEADERS } });
    }
    if (host === 'tatame.madolio.com' && url.pathname === '/') {
      return proxyLanding('/');
    }
    if (url.pathname === '/lp' || url.pathname === '/lp/') {
      return proxyLanding('/');
    }
    if (url.pathname.startsWith('/lp/')) {
      return proxyLanding(url.pathname.slice(3));
    }
    if ((url.pathname.startsWith('/assets/') && !url.pathname.startsWith('/assets/fonts/')) || url.pathname.startsWith('/telas/')) {
      return proxyLanding(url.pathname);
    }
    if (url.pathname === '/app' || url.pathname === '/app/') {
      return new Response(null, { status: 308, headers: { location: '/', 'cache-control': 'no-store', ...SECURITY_HEADERS } });
    }
    if (url.pathname === '/aluno') return new Response(null, { status: 308, headers: { location: '/aluno/', ...SECURITY_HEADERS } });
    if (!url.pathname.startsWith('/api/')) {
      if (req.method === 'GET' && (url.pathname === '/checkout' || url.pathname === '/checkout/')) {
        const page = await env.ASSETS.fetch(new Request(new URL('/checkout.html', url), { method: 'GET', headers: req.headers }));
        const headers = new Headers(page.headers);
        for (const [key, value] of Object.entries(SECURITY_HEADERS)) headers.set(key, value);
        headers.set('cache-control', 'no-cache');
        return new Response(page.body, { status: page.status, statusText: page.statusText, headers });
      }
      if (req.method === 'GET' && /^\/[a-z0-9][a-z0-9-]{0,62}\/experimental\/?$/.test(url.pathname) && !RESERVED_SLUGS.has(url.pathname.split('/')[1])) {
        const page = await env.ASSETS.fetch(new Request(new URL('/experimental', url), { method: 'GET', headers: req.headers }));
        const h0 = new Headers(page.headers); for (const [k, v] of Object.entries(SECURITY_HEADERS)) h0.set(k, v); h0.set('cache-control', 'no-cache');
        return new Response(page.body, { status: page.status, statusText: page.statusText, headers: h0 });
      }
      const res = await env.ASSETS.fetch(req);
      const h = new Headers(res.headers);
      for (const [k, v] of Object.entries(SECURITY_HEADERS)) h.set(k, v);
      if (abacatePayDevEnabled(env, url) && ['/', '/index.html'].includes(url.pathname)
        && h.get('content-type')?.includes('text/html')) {
        h.set('content-security-policy', SECURITY_HEADERS['content-security-policy']
          .replace("script-src 'self'", "script-src 'self' https://abacatepay.com https://www.abacatepay.com https://assets.abacatepay.com")
          .replace("connect-src 'self'", "connect-src 'self' https://api.abacatepay.com"));
      }
      const cc = (res.status === 200 || res.status === 304) ? assetCacheControl(url.pathname, res.headers.get('content-type')) : null;
      if (cc) h.set('cache-control', cc);
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
    }
    const CAPACITOR_ORIGINS = new Set(['capacitor://localhost', 'https://localhost', 'http://localhost']);
    const reqOrigin = req.headers.get('origin') || '';
    const capOrigin = CAPACITOR_ORIGINS.has(reqOrigin) ? reqOrigin : '';
    const withCapCors = (res) => {
      if (!capOrigin) return res;
      const h = new Headers(res.headers);
      h.set('access-control-allow-origin', capOrigin);
      h.set('access-control-allow-credentials', 'true');
      h.set('access-control-expose-headers', 'x-tatame-token');
      h.set('vary', 'Origin');
      for (const sc of res.headers.getSetCookie()) {
        const mTok = sc.match(/^(?:tatame_sid|tatame_pid)=([a-f0-9]{64});/i);
        if (mTok) h.set('x-tatame-token', mTok[1]);
      }
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
    };
    if (url.pathname.startsWith('/api/') && req.method === 'OPTIONS' && capOrigin) {
      return new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-origin': capOrigin,
          'access-control-allow-credentials': 'true',
          'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
          'access-control-allow-headers': 'content-type, x-tatame, x-tatame-token',
          'access-control-max-age': '86400',
          'vary': 'Origin'
        }
      });
    }
    try {
      const ctx = {};
      const res = await route(req, env, url, ctx);
      if (!ctx.cookie || res.headers.has('set-cookie')) return withCapCors(res);
      const h = new Headers(res.headers); h.append('set-cookie', ctx.cookie);
      return withCapCors(new Response(res.body, { status: res.status, headers: h }));
    } catch (e) {
      if (e instanceof HttpError) return withCapCors(json({ error: e.message, code: e.code }, e.status));
      const msg = String(e && e.message || e);
      if (msg.includes('FREE_STUDENT_LIMIT')) return withCapCors(json({
        error: 'O Plano Gratuito permite até ' + FREE_STUDENT_LIMIT + ' alunos ativos.',
        code: 'FREE_STUDENT_LIMIT', limit: FREE_STUDENT_LIMIT
      }, 409));
      if (/UNIQUE constraint/i.test(msg)) return withCapCors(json({ error: 'Esse registro já existe.' }, 409));
      if (/CHECK constraint|FOREIGN KEY/i.test(msg)) return withCapCors(json({ error: 'Algum valor está fora do permitido.' }, 400));
      console.error(e);
      return withCapCors(json({ error: 'Erro interno. Tente de novo.' }, 500));
    }
  }
};
