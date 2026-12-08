// Pseudonimização de uma cópia do banco para uso em staging. Regra FECHADA: toda tabela e toda coluna precisam de
// uma regra explícita abaixo; coluna ou tabela sem regra faz a operação falhar (uma coluna nova nunca vaza por omissão).
//
// NÃO é anonimização absoluta. Ficam quase-identificadores necessários ao comportamento dos cálculos: datas de início,
// de faixa/grau, de aulas e graduações, presenças (padrão de frequência), faixa/grau, ano de nascimento e status.
// Alguém que conheça a academia pode reconhecer uma pessoa por esses dados. Por isso a cópia continua criptografada,
// continua tratada como dado pessoal e serve só para ensaio técnico (ver docs/operacao-banco.md).
//
// Preservados: IDs (UUIDs aleatórios), relações, quantidades, faixas, graus, datas de início/aulas/graduações,
// presenças, avaliações, critérios, estados e o created_at de aulas e graduações (define a janela em que o professor
// pode editar/apagar o que registrou; mudá-lo alteraria o comportamento no staging).
// Removidos/substituídos: nomes, e-mails, telefones, apelidos, sexo, peso, objetivos, observações, títulos de aula,
// detalhes de eventos, hashes de senha, sessões, tentativas de login (IPs), códigos de recuperação, código de
// configuração e nome da academia. Generalizados: nascimento (1º de julho do mesmo ano; erro de até 1 ano na idade)
// e created_at/updated_at de alunos e equipe (só a data; não entram em cálculo nenhum).
// Nomes viram "Aluno N"/"Equipe N" pela ordem do ID (aleatório): não há como voltar ao nome real a partir deles.
export class AnonymizationError extends Error { constructor(m) { super(m); this.name = 'AnonymizationError'; } }

const ord = (table) => `(SELECT n FROM (SELECT id, row_number() OVER (ORDER BY id) n FROM ${table}) x WHERE x.id = ${table}.id)`;
const ifSet = (col, v) => `CASE WHEN ${col} IS NULL OR ${col} = '' THEN ${col} ELSE ${v} END`;
const dayOnly = col => `CASE WHEN ${col} IS NULL THEN NULL ELSE substr(${col}, 1, 10) || 'T00:00:00.000Z' END`;
const REDACTED = "'[anonimizado]'";

// table -> { drop: true } | { columns: { col: 'keep' | 'scan' | expressão SQL } }
//   keep = mantido sem texto livre pessoal esperado; scan = mantido, MAS é texto livre de configuração e passa pela
//   varredura de vazamento (nomes/apelidos/e-mails/telefones encontrados ali fazem a operação falhar).
export const RULES = {
  staff: { columns: {
    id: 'keep', name: `'Equipe ' || ${ord('staff')}`, email: `'equipe-' || ${ord('staff')} || '@exemplo.invalid'`,
    pass_hash: "'anonimizado'", pass_salt: "'anonimizado'", role: 'keep', belt: 'keep', active: 'keep', created_at: dayOnly('created_at') } },
  auth_sessions: { drop: true },
  login_attempts: { drop: true },
  password_resets: { drop: true },
  audit_log: { columns: { id: 'keep', at: 'keep', event: 'keep', staff_id: 'keep', detail: 'NULL', actor_id: 'keep', target_type: 'keep', target_id: 'keep', outcome: 'keep' } },   // 003: ids e domínios fechados, sem dado pessoal
  settings: { columns: { key: 'keep', value: "CASE key WHEN 'academy_name' THEN 'Academia de Teste (anonimizada)' ELSE value END" },
    deleteWhere: "key IN ('setup_token', 'setup_token_hash', 'setup_token_expires')", allowedKeys: ['academy_name', 'setup_done', 'setup_token', 'setup_token_hash', 'setup_token_expires', 'risk_days', 'fin_portal_visible'] },
  students: { columns: {
    id: 'keep', name: `'Aluno ' || ${ord('students')}`, nickname: 'NULL', birth_date: "CASE WHEN birth_date IS NULL THEN NULL ELSE substr(birth_date, 1, 4) || '-07-01' END",
    sex: 'NULL', phone: 'NULL', email: 'NULL', start_date: 'keep', prior_months: 'keep', belt: 'keep', degrees: 'keep', belt_since: 'keep', degree_since: 'keep',
    imported_classes_belt: 'keep', imported_classes_degree: 'keep', weight_kg: 'NULL', status: 'keep', goals: 'NULL', notes: ifSet('notes', REDACTED),
    created_at: dayOnly('created_at'), updated_at: dayOnly('updated_at') } },
  classes: { columns: { id: 'keep', name: 'scan', weekday: 'keep', start_time: 'keep', end_time: 'keep', level: 'keep', modality: 'keep', instructor_id: 'keep', active: 'keep', created_at: 'keep', max_capacity: 'keep' } },
  lessons: { columns: { id: 'keep', class_id: 'keep', date: 'keep', start_time: 'keep', end_time: 'keep', modality: 'keep', title: ifSet('title', "'Aula'"), notes: ifSet('notes', REDACTED),
    instructor_id: 'keep', created_by: 'keep', created_at: 'keep', roll_called: 'keep' } },
  // 004: o motivo do cancelamento é texto livre (pode citar uma pessoa): sempre substituído. O resto são ids, datas e tipos fechados.
  agenda_exceptions: { columns: { id: 'keep', kind: 'keep', date: 'keep', class_id: 'keep', lesson_id: 'keep', reason: REDACTED, created_by: 'keep', created_at: 'keep',
    restored_by: 'keep', restored_at: 'keep', makeup_lesson_id: 'keep' } },
  // 005 (Portal do Aluno): nome e e-mail da conta são pessoais (pseudonimizados); senha, sessões e convites nunca saem de produção.
  portal_accounts: { columns: { id: 'keep', kind: 'keep', name: `'Conta ' || ${ord('portal_accounts')}`, email: `'conta-' || ${ord('portal_accounts')} || '@exemplo.invalid'`,
    pass_hash: ifSet('pass_hash', "'anonimizado'"), pass_salt: ifSet('pass_salt', "'anonimizado'"), active: 'keep', created_by: 'keep', created_at: dayOnly('created_at'), activated_at: dayOnly('activated_at'), last_login_at: 'NULL' } },
  portal_links: { columns: { id: 'keep', account_id: 'keep', student_id: 'keep', relation: 'keep', created_by: 'keep', created_at: 'keep', revoked_by: 'keep', revoked_at: 'keep' } },
  portal_invites: { drop: true },
  // 018 (Termo e PAR-Q): o nome de quem aceitou é pseudonimizado; respostas e observações de saúde são descartadas na cópia; versão, papel e situação ficam.
  terms_acceptances: { columns: { id: 'keep', student_id: 'keep', account_id: 'keep', accepted_name: `'Responsável ' || ${ord('terms_acceptances')}`, accepted_role: 'keep', terms_version: 'keep',
    parq_answers: "'[]'", health_status: 'keep', health_notes: 'NULL', accepted_at: dayOnly('accepted_at') } },
  access_invites: { drop: true },   // 016: convites de entrada e recuperação (e-mail, nome, hash do token): descartada na cópia, como portal_invites e password_resets
  portal_sessions: { drop: true },
  // 006 (Diário de Aulas): texto livre escrito pela equipe (pode citar alunos): sempre substituído. Técnicas citadas são ids.
  lesson_journal: { columns: { lesson_id: 'keep', content: REDACTED, objective: ifSet('objective', REDACTED), guidance: ifSet('guidance', REDACTED), movements: "'[]'",
    published: 'keep', published_at: 'keep', created_by: 'keep', created_at: 'keep', updated_by: 'keep', updated_at: 'keep' } },
  lesson_journal_techniques: { columns: { lesson_id: 'keep', technique_id: 'keep' } },
  // 007 (Check-in pelo Portal): ids, datas, horários e situação. O nome é a cópia do nome da turma (mesmo tratamento de classes.name).
  checkin_requests: { columns: { id: 'keep', student_id: 'keep', account_id: 'keep', date: 'keep', class_id: 'keep', lesson_id: 'keep', slot: 'keep', name: 'scan',
    start_time: 'keep', end_time: 'keep', status: 'keep', requested_at: 'keep', decided_by: 'keep', decided_at: 'keep' } },
  // 008 (CRM): nome, contato, telefone e e-mail do interessado são pessoais (pseudonimizados; o e-mail fica
  // fictício porque a tabela exige telefone OU e-mail). Textos livres (interesse, detalhe da origem, motivo da perda, interações e
  // títulos de tarefa) sempre substituídos. Origem, etapa, situação, datas e ids ficam (são o funil). Nome de etapa é configuração (scan).
  crm_stages: { columns: { id: 'keep', name: 'scan', position: 'keep', outcome: 'keep', active: 'keep', created_at: 'keep' } },
  crm_leads: { columns: { id: 'keep', name: `'Interessado ' || ${ord('crm_leads')}`, birth_date: "CASE WHEN birth_date IS NULL THEN NULL ELSE substr(birth_date, 1, 4) || '-07-01' END",
    phone: 'NULL', phone_digits: 'NULL', email: `'interessado-' || ${ord('crm_leads')} || '@exemplo.invalid'`, interest: ifSet('interest', REDACTED),
    contact_name: ifSet('contact_name', "'Contato'"), contact_relation: 'keep', source: 'keep', source_detail: ifSet('source_detail', REDACTED), referred_student_id: 'keep',
    stage_id: 'keep', owner_id: 'keep', status: 'keep', lost_reason: ifSet('lost_reason', REDACTED), lost_category: 'keep', lost_at: 'keep', lost_by: 'keep',
    lost_stage_id: 'keep', student_id: 'keep', converted_at: 'keep', converted_by: 'keep',
    created_by: 'keep', created_at: dayOnly('created_at'), updated_at: dayOnly('updated_at'), archived_at: 'keep', archived_by: 'keep' } },
  crm_interactions: { columns: { id: 'keep', lead_id: 'keep', student_id: 'keep', kind: 'keep', body: REDACTED, occurred_at: 'keep', staff_id: 'keep', lesson_id: 'keep',
    from_stage_id: 'keep', to_stage_id: 'keep', created_at: 'keep', updated_at: 'keep', outcome: 'keep' } },
  crm_tasks: { columns: { id: 'keep', lead_id: 'keep', student_id: 'keep', title: REDACTED, notes: ifSet('notes', REDACTED), due_date: 'keep', due_time: 'keep', assignee_id: 'keep', done_at: 'keep', done_by: 'keep', created_by: 'keep', created_at: 'keep', updated_at: 'keep' } },
  // EST-01 (009): catálogo é configuração (scan); a observação da movimentação é texto livre (substituída). Quantidades,
  // saldos, motivos, datas, aluno da entrega (id) e quem registrou (id) ficam: são o histórico do estoque.
  stock_categories: { columns: { id: 'keep', name: 'scan', active: 'keep', created_at: 'keep', updated_at: 'keep' } },
  stock_products: { columns: { id: 'keep', name: 'scan', description: ifSet('description', REDACTED), category_id: 'keep', active: 'keep', created_by: 'keep', created_at: 'keep', updated_at: 'keep' } },
  stock_variants: { columns: { id: 'keep', product_id: 'keep', name: 'scan', size: 'scan', color: 'scan', sku: 'scan', min_qty: 'keep', qty: 'keep', active: 'keep', created_at: 'keep', updated_at: 'keep' } },
  stock_movements: { columns: { id: 'keep', variant_id: 'keep', direction: 'keep', kind: 'keep', quantity: 'keep', qty_before: 'keep', qty_after: 'keep', note: ifSet('note', REDACTED),
    student_id: 'keep', corrects_id: 'keep', request_id: 'keep', staff_id: 'keep', occurred_at: 'keep' } },
  // GRD-01 (010): sistemas, faixas e critérios são configuração (scan; descrições substituídas). Trajetória, registros e
  // avaliações ficam (ids, faixas, graus, datas, resultados, notas de 1 a 5): são o histórico de graduação. Observações,
  // justificativas, próximos passos, motivos e comentários são texto livre: substituídos ('[anonimizado]', o único valor que
  // os gatilhos de imutabilidade aceitam numa linha já gravada).
  grad_systems: { columns: { id: 'keep', modality: 'scan', name: 'scan', description: ifSet('description', REDACTED), active: 'keep', created_by: 'keep', created_at: 'keep', updated_at: 'keep' } },
  grad_levels: { columns: { id: 'keep', system_id: 'keep', name: 'scan', position: 'keep', degrees: 'keep', color: 'keep', color2: 'keep', active: 'keep', created_at: 'keep', updated_at: 'keep' } },
  grad_criteria: { columns: { id: 'keep', system_id: 'keep', name: 'scan', description: ifSet('description', REDACTED), position: 'keep', active: 'keep', created_at: 'keep', updated_at: 'keep' } },
  grad_enrollments: { columns: { id: 'keep', student_id: 'keep', system_id: 'keep', level_id: 'keep', degree: 'keep', since: 'keep', record_id: 'keep', version: 'keep',
    notes: ifSet('notes', REDACTED), created_by: 'keep', created_at: 'keep', updated_at: 'keep' } },
  grad_records: { columns: { id: 'keep', enrollment_id: 'keep', student_id: 'keep', system_id: 'keep', kind: 'keep', from_level_id: 'keep', from_degree: 'keep', from_label: 'scan',
    from_position: 'keep', to_level_id: 'keep', to_degree: 'keep', to_label: 'scan', to_position: 'keep', skipped: 'keep', justification: ifSet('justification', REDACTED),
    note: ifSet('note', REDACTED), effective_date: 'keep', prev_id: 'keep', corrects_id: 'keep', request_id: 'keep', staff_id: 'keep', created_at: 'keep' } },
  grad_evaluations: { columns: { id: 'keep', enrollment_id: 'keep', student_id: 'keep', system_id: 'keep', status: 'keep', scheduled_for: 'keep', date: 'keep', evaluator_id: 'keep',
    level_id: 'keep', degree: 'keep', level_label: 'scan', result: 'keep', notes: ifSet('notes', REDACTED), next_steps: ifSet('next_steps', REDACTED), criteria_count: 'keep',
    cancel_reason: ifSet('cancel_reason', REDACTED), request_id: 'keep', created_by: 'keep', created_at: 'keep', recorded_by: 'keep', recorded_at: 'keep', cancelled_by: 'keep', cancelled_at: 'keep' } },
  grad_evaluation_scores: { columns: { evaluation_id: 'keep', criterion_id: 'keep', criterion_name: 'scan', score: 'keep', comment: ifSet('comment', REDACTED) } },
  // 011 (mural de avisos): título e texto são livres e podem citar pessoas, sempre substituídos. Público, turma, datas e ids ficam.
  notices: { columns: { id: 'keep', title: REDACTED, body: REDACTED, audience: 'keep', class_id: 'keep', pinned: 'keep', starts_on: 'keep', ends_on: 'keep', created_by: 'keep', created_at: 'keep', updated_at: 'keep' } },
  // 012 (turmas e matrículas): observação é texto livre (pode citar aluno/responsável), sempre substituída. Ids, estado, fila e datas ficam.
  class_enrollments: { columns: { id: 'keep', class_id: 'keep', student_id: 'keep', status: 'keep', waitlist_pos: 'keep', notes: ifSet('notes', REDACTED),
    enrolled_by: 'keep', enrolled_at: 'keep', cancelled_by: 'keep', cancelled_at: 'keep', updated_at: 'keep' } },
  // 013 (eventos e campeonatos): descrições, motivos e observações livres são substituídos; nomes de evento/categoria/local são conferidos por scan; ids, estados, presença e classificações ficam.
  events: { columns: { id: 'keep', name: 'scan', kind: 'keep', description: ifSet('description', REDACTED), modality: 'scan', location: 'scan',
    event_date: 'keep', start_time: 'keep', end_time: 'keep', responsible_id: 'keep', max_participants: 'keep', status: 'keep',
    published_at: 'keep', closed_at: 'keep', cancelled_at: 'keep', cancel_reason: ifSet('cancel_reason', REDACTED), created_by: 'keep', created_at: 'keep', updated_at: 'keep' } },
  event_categories: { columns: { id: 'keep', event_id: 'keep', name: 'scan', modality: 'scan', belt_filter: 'keep', grad_system_id: 'keep',
    min_age: 'keep', max_age: 'keep', min_weight_kg: 'keep', max_weight_kg: 'keep', sex: 'keep', max_participants: 'keep', position: 'keep', created_at: 'keep', updated_at: 'keep' } },
  event_registrations: { columns: { id: 'keep', event_id: 'keep', category_id: 'keep', student_id: 'keep', status: 'keep', waitlist_pos: 'keep',
    weight_kg: 'keep', checked_in: 'keep', checked_in_at: 'keep', checked_in_by: 'keep', seed: 'keep', notes: ifSet('notes', REDACTED),
    registered_by: 'keep', registered_at: 'keep', cancelled_by: 'keep', cancelled_at: 'keep', updated_at: 'keep' } },
  event_results: { columns: { id: 'keep', event_id: 'keep', category_id: 'keep', registration_id: 'keep', student_id: 'keep', placement: 'keep',
    outcome: 'keep', notes: ifSet('notes', REDACTED), recorded_by: 'keep', recorded_at: 'keep' } },
  // 014 (comunicação e automações): destinos externos, endpoints e textos livres de mensagens/motivos/erros são anonimizados; provedores externos são desligados na cópia.
  comm_providers: { columns: { channel: 'keep', provider: "CASE WHEN channel = 'internal' THEN 'tatame' ELSE 'none' END", enabled: 'CASE WHEN channel = \'internal\' THEN 1 ELSE 0 END',
    endpoint_url: 'NULL', sender_id: 'NULL', sender_name: ifSet('sender_name', REDACTED), updated_by: 'keep', updated_at: 'keep' } },
  comm_automations: { columns: { id: 'keep', trigger_type: 'keep', name: 'scan', enabled: 'keep', channels: 'keep', audience_type: 'keep',
    threshold_days: 'keep', threshold_count: 'keep', cooldown_days: 'keep', daily_limit: 'keep', log_crm: 'keep', create_crm_task: 'keep',
    template_title: REDACTED, template_body: REDACTED, last_run_at: 'keep', updated_by: 'keep', created_at: 'keep', updated_at: 'keep' } },
  comm_campaigns: { columns: { id: 'keep', kind: 'keep', category: 'keep', title: REDACTED, body: REDACTED, channels: 'keep', audience_type: 'keep',
    segment_json: "'{}'", status: 'keep', scheduled_for: 'keep', scheduled_local: 'keep', automation_id: 'keep', request_id: 'keep',
    total_recipients: 'keep', sent_count: 'keep', failed_count: 'keep', read_count: 'keep', log_crm: 'keep', created_by: 'keep', created_at: 'keep',
    executed_at: 'keep', cancelled_by: 'keep', cancelled_at: 'keep', cancel_reason: ifSet('cancel_reason', REDACTED), updated_at: 'keep' } },
  comm_deliveries: { columns: { id: 'keep', campaign_id: 'keep', recipient_kind: 'keep', student_id: 'keep', portal_account_id: 'keep', staff_id: 'keep',
    channel: 'keep', provider: 'keep', destination: 'NULL', rendered_title: REDACTED, rendered_body: REDACTED, status: 'keep', attempts: 'keep',
    provider_ref: 'keep', error_code: 'keep', error_detail: ifSet('error_detail', REDACTED), dedupe_key: 'keep', crm_interaction_id: 'keep',
    last_attempt_at: 'keep', sent_at: 'keep', read_at: 'keep', created_at: 'keep' } },
  comm_automation_runs: { columns: { id: 'keep', automation_id: 'keep', campaign_id: 'keep', trigger_type: 'keep', mode: 'keep', status: 'keep',
    matched_count: 'keep', dispatched_count: 'keep', skipped_dedupe_count: 'keep', failed_count: 'keep', note: ifSet('note', REDACTED),
    triggered_by: 'keep', ran_at: 'keep' } },
  // 014 (financeiro): valores, datas, situações, formas de pagamento e vínculos ficam (o comportamento depende deles).
  // Textos livres (observações, motivos, descrições digitadas, descrição de despesa) são substituídos; a referência externa
  // (futuro gateway) sai. As tabelas têm gatilhos de imutabilidade: na CÓPIA, suspendTriggers os desliga só durante o UPDATE
  // desta transação e os recria com o mesmo SQL (o banco de produção nunca passa por aqui).
  fin_plans: { columns: { id: 'keep', name: 'scan', description: ifSet('description', REDACTED), amount_cents: 'keep', period: 'keep', duration_months: 'keep',
    due_day: 'keep', active: 'keep', created_by: 'keep', created_at: 'keep', updated_at: 'keep' } },
  fin_subscriptions: { columns: { id: 'keep', student_id: 'keep', plan_id: 'keep', amount_cents: 'keep', discount_cents: 'keep', period: 'keep', due_day: 'keep',
    start_date: 'keep', end_date: 'keep', status: 'keep', notes: ifSet('notes', REDACTED), created_by: 'keep', created_at: 'keep', ended_by: 'keep', ended_at: 'keep',
    end_reason: ifSet('end_reason', REDACTED), updated_at: 'keep' } },
  fin_charges: { suspendTriggers: true, columns: { id: 'keep', student_id: 'keep', subscription_id: 'keep', competence: 'keep', kind: 'keep',
    description: "CASE WHEN kind = 'mensalidade' THEN description ELSE " + REDACTED + " END", due_date: 'keep', amount_cents: 'keep', discount_cents: 'keep', surcharge_cents: 'keep',
    paid_cents: 'keep', cancelled_at: 'keep', cancelled_by: 'keep', cancel_reason: ifSet('cancel_reason', REDACTED), request_id: 'keep', external_ref: 'NULL',
    created_by: 'keep', created_at: 'keep', updated_at: 'keep' } },
  fin_payments: { suspendTriggers: true, columns: { id: 'keep', charge_id: 'keep', student_id: 'keep', amount_cents: 'keep', method: 'keep', paid_at: 'keep',
    note: ifSet('note', REDACTED), receipt_no: 'keep', source: 'keep', external_ref: 'NULL', request_id: 'keep', staff_id: 'keep', created_at: 'keep',
    reversed_at: 'keep', reversed_by: 'keep', reverse_reason: ifSet('reverse_reason', REDACTED) } },
  // Categorias viram 'Categoria N': as criadas pela academia podem conter nomes, e até as padrão colidem com palavras comuns
  // em dados pessoais ('Outros' × 'Outro responsável'), o que travaria a verificação de vazamento.
  fin_expense_categories: { columns: { id: 'keep', name: "'Categoria ' || " + ord('fin_expense_categories'), active: 'keep', created_at: 'keep', updated_at: 'keep' } },
  fin_expense_recurrences: { columns: { id: 'keep', description: REDACTED, category_id: 'keep', amount_cents: 'keep', due_day: 'keep', start_month: 'keep', end_month: 'keep',
    active: 'keep', created_by: 'keep', created_at: 'keep', updated_at: 'keep' } },
  fin_expenses: { suspendTriggers: true, columns: { id: 'keep', description: REDACTED, category_id: 'keep', amount_cents: 'keep', due_date: 'keep', recurrence_id: 'keep',
    competence: 'keep', paid_at: 'keep', paid_method: 'keep', paid_by: 'keep', note: ifSet('note', REDACTED), cancelled_at: 'keep', cancelled_by: 'keep',
    cancel_reason: ifSet('cancel_reason', REDACTED), request_id: 'keep', created_by: 'keep', created_at: 'keep', updated_at: 'keep' } },
  // Histórico: valores e datas ficam; saem os textos (motivo, descrição, nome do plano, campos de texto alterados).
  fin_history: { suspendTriggers: true, columns: { id: 'keep', entity: 'keep', entity_id: 'keep', student_id: 'keep', action: 'keep',
    detail: "CASE WHEN detail IS NULL THEN NULL ELSE json_remove(detail, '$.motivo', '$.descricao', '$.nome', '$.plano', '$.campos.name', '$.campos.description', '$.campos.notes', '$.campos.note') END",
    staff_id: 'keep', at: 'keep' } },
  student_instructors: { columns: { id: 'keep', student_id: 'keep', staff_id: 'keep', since: 'keep', ended_at: 'keep', created_by: 'keep', created_at: 'keep' } },
  attendance: { columns: { lesson_id: 'keep', student_id: 'keep' } },
  techniques: { columns: { id: 'keep', name: 'scan', category: 'keep', min_belt: 'keep', difficulty: 'keep', description: 'scan', active: 'keep' } },
  lesson_techniques: { columns: { lesson_id: 'keep', technique_id: 'keep' } },
  skills: { columns: { student_id: 'keep', technique_id: 'keep', level: 'keep', note: ifSet('note', REDACTED), updated_at: 'keep', updated_by: 'keep' } },
  skill_history: { columns: { id: 'keep', student_id: 'keep', technique_id: 'keep', level: 'keep', at: 'keep', staff_id: 'keep' } },
  promotions: { columns: { id: 'keep', student_id: 'keep', kind: 'keep', from_belt: 'keep', from_degrees: 'keep', to_belt: 'keep', to_degrees: 'keep', from_belt_since: 'keep',
    from_degree_since: 'keep', from_imported_belt: 'keep', from_imported_degree: 'keep', date: 'keep', criteria_met: 'keep', notes: ifSet('notes', REDACTED), staff_id: 'keep', created_at: 'keep' } },
  rules: { columns: { belt: 'keep', degree_months: 'keep', degree_classes: 'keep', belt_months: 'keep', belt_classes: 'keep', curriculum_pct: 'keep', next_min_age: 'keep' } },
  invite_acceptance_guard: { columns: { ok: 'keep' } },
  d1_migrations: { columns: { id: 'keep', name: 'keep', applied_at: 'keep' } },
  // 017 (SaaS multi-academia): nome e slug são pseudonimizados; ids, plano, status e datas de assinatura ficam.
  academies: { columns: { id: 'keep', name: `'Academia ' || ${ord('academies')}`, slug: `'academia-' || ${ord('academies')}`, primary_modality: 'keep',
    plan_code: 'keep', subscription_status: 'keep', billing_cycle: 'keep', trial_ends_at: 'keep', pending_plan_code: 'keep', pending_billing_cycle: 'keep',
    pending_requested_at: 'keep', created_at: dayOnly('created_at'), updated_at: dayOnly('updated_at') } },
  academy_settings: { columns: { academy_id: 'keep', key: 'keep', value: "CASE key WHEN 'academy_name' THEN 'Academia de Teste (anonimizada)' ELSE value END", updated_at: dayOnly('updated_at') },
    allowedKeys: ['academy_name', 'risk_days', 'fin_portal_visible'] }
};
for (const t of ['staff', 'audit_log', 'students', 'classes', 'lessons', 'agenda_exceptions', 'portal_accounts', 'checkin_requests',
  'crm_leads', 'crm_interactions', 'crm_tasks', 'stock_categories', 'stock_products', 'stock_movements', 'grad_systems', 'grad_enrollments',
  'grad_records', 'grad_evaluations', 'notices', 'events', 'comm_campaigns', 'comm_deliveries', 'comm_automation_runs', 'fin_plans',
  'fin_subscriptions', 'fin_charges', 'fin_payments', 'fin_expense_recurrences', 'fin_expenses', 'fin_history']) {
  RULES[t].columns.academy_id = 'keep';
}

const norm = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const tokens = s => norm(s).split(/[^a-z0-9@._+-]+/).filter(Boolean);

// Valores pessoais originais (só em memória, nunca impressos). long: 4+ caracteres (procurados como trecho);
// short: 2–3 caracteres de nomes/apelidos (procurados como palavra inteira, para "Ana" não casar com "Americana").
function sensitiveValues(db, tables) {
  const long = new Set(), short = new Set();
  const add = (v, nameLike) => {
    if (typeof v !== 'string') return;
    const n = norm(v); if (!n) return;
    if (n.length >= 4) long.add(n);
    if (nameLike) for (const t of tokens(v)) { if (t.length >= 4) long.add(t); else if (t.length >= 2 && !/^\d+$/.test(t)) short.add(t); }
  };
  const grab = (t, cols, nameCols = []) => { if (!tables.includes(t)) return; for (const r of db.prepare(`SELECT ${cols.join(',')} FROM ${t}`).all()) for (const c of cols) add(r[c], nameCols.includes(c)); };
  grab('staff', ['name', 'email', 'pass_hash', 'pass_salt'], ['name']);
  grab('students', ['name', 'nickname', 'phone', 'email', 'goals', 'notes'], ['name', 'nickname']);
  grab('crm_leads', ['name', 'contact_name', 'phone', 'email', 'interest', 'source_detail', 'lost_reason'], ['name', 'contact_name']);
  // Portal (005): nome, e-mail e segredos da conta; códigos de convite e sessões (as duas tabelas são descartadas na cópia,
  // mas o valor original não pode reaparecer em outro lugar). Diário (006): textos livres e os movimentos (JSON de textos).
  grab('portal_accounts', ['name', 'email', 'pass_hash', 'pass_salt'], ['name']); grab('portal_invites', ['code_hash']); grab('access_invites', ['token_hash', 'email', 'name', 'guardian_name', 'guardian_email'], ['name', 'guardian_name']); grab('portal_sessions', ['token_hash']);
  grab('lesson_journal', ['content', 'objective', 'guidance']);
  if (tables.includes('lesson_journal')) for (const r of db.prepare('SELECT movements FROM lesson_journal').all()) { try { (function walk(v) { if (typeof v === 'string') add(v, false); else if (v && typeof v === 'object') Object.values(v).forEach(walk); })(JSON.parse(r.movements)); } catch { add(r.movements, false); } }
  grab('notices', ['title', 'body']);   // mural de avisos (011): título e texto livres
  grab('crm_interactions', ['body']); grab('crm_tasks', ['title', 'notes']); grab('stock_movements', ['note']); grab('stock_products', ['description']);
  grab('grad_systems', ['description']); grab('grad_criteria', ['description']); grab('grad_enrollments', ['notes']); grab('grad_records', ['justification', 'note']);
  grab('grad_evaluations', ['notes', 'next_steps', 'cancel_reason']); grab('grad_evaluation_scores', ['comment']);
  grab('events', ['description', 'cancel_reason']); grab('event_registrations', ['notes']); grab('event_results', ['notes']);
  grab('comm_providers', ['endpoint_url', 'sender_id', 'sender_name']);
  grab('comm_campaigns', ['title', 'body', 'cancel_reason']);
  grab('comm_deliveries', ['destination', 'rendered_title', 'rendered_body', 'error_detail']);
  grab('comm_automation_runs', ['note']);
  grab('lessons', ['title', 'notes']); grab('agenda_exceptions', ['reason']); grab('promotions', ['notes']); grab('skills', ['note']); grab('audit_log', ['detail']);
  grab('auth_sessions', ['token_hash']); grab('password_resets', ['code_hash']); grab('login_attempts', ['key']);
  if (tables.includes('settings')) for (const r of db.prepare("SELECT value FROM settings WHERE key IN ('academy_name', 'setup_token')").all()) add(r.value, false);
  // Partes de nomes muito comuns ("da", "de", "dos") não identificam ninguém e gerariam falso positivo.
  for (const w of ['da', 'de', 'do', 'das', 'dos', 'e']) short.delete(w);
  return { long, short };
}

// Anonimiza o banco aberto (cópia temporária) no lugar. Devolve um resumo sem valores.
export function anonymize(db) {
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name").all().map(r => r.name);
  const problems = [];
  for (const t of tables) {
    const rule = RULES[t];
    if (!rule) { problems.push(`tabela sem regra de anonimização: ${t}`); continue; }
    if (rule.drop) continue;
    const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map(c => c.name);
    for (const c of cols) if (!(c in rule.columns)) problems.push(`coluna sem regra de anonimização: ${t}.${c}`);
    if (rule.allowedKeys) { const extra = db.prepare(`SELECT key FROM ${t}`).all().map(r => r.key).filter(k => !rule.allowedKeys.includes(k)); if (extra.length) problems.push(`${extra.length} chave(s) de ${t} sem regra`); }
  }
  if (problems.length) throw new AnonymizationError('Anonimização recusada (regra fechada): ' + problems.join('; '));
  const sensitive = sensitiveValues(db, tables);
  const summary = {};
  db.exec('BEGIN');
  try {
    for (const t of tables) {
      const rule = RULES[t];
      if (rule.drop) { summary[t] = 'linhas removidas'; db.exec(`DELETE FROM "${t}"`); continue; }
      if (rule.deleteWhere) db.exec(`DELETE FROM "${t}" WHERE ${rule.deleteWhere}`);
      const changed = Object.entries(rule.columns).filter(([, e]) => e !== 'keep' && e !== 'scan');
      // Gatilhos de imutabilidade (financeiro): suspensos só durante este UPDATE da cópia e recriados com o SQL original.
      const trg = rule.suspendTriggers && changed.length ? db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' AND tbl_name = ?").all(t) : [];
      for (const x of trg) db.exec(`DROP TRIGGER "${x.name}"`);
      if (changed.length) db.exec(`UPDATE "${t}" SET ${changed.map(([c, e]) => `"${c}" = ${e}`).join(', ')}`);
      for (const x of trg) db.exec(x.sql);
      const scanned = Object.entries(rule.columns).filter(([, e]) => e === 'scan').map(([c]) => c);
      summary[t] = [changed.length ? `tratadas: ${changed.map(([c]) => c).join(', ')}` : '', scanned.length ? `mantidas com varredura: ${scanned.join(', ')}` : ''].filter(Boolean).join('; ') || 'mantida';
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return { summary, sensitive };
}

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i;
const PHONE = /(?:\+?\d[\s().-]?){8,}/;
const ALLOWED_EMAIL = /@exemplo\.invalid$/i;

// Varredura do banco JÁ anonimizado, célula por célula, em toda coluna que NÃO é 'keep': as substituídas (prova de
// que a substituição funcionou) e as 'scan' (texto livre de configuração mantido). Colunas 'keep' são, por revisão
// coluna a coluna em RULES, IDs, datas, números ou enumerações com CHECK: não guardam texto livre, e varrê-las daria
// falso positivo (ex.: alguém chamado "Admin" × papel "admin"). Tabela/coluna sem regra nunca chega aqui (anonymize recusa).
// Devolve só a quantidade e onde (tabela.coluna), nunca o valor.
export function leakReport(db, sensitive) {
  const hits = new Map();
  const hit = (where, why) => hits.set(`${where} (${why})`, (hits.get(`${where} (${why})`) || 0) + 1);
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all().map(r => r.name);
  for (const t of tables) {
    const rule = RULES[t] || {};
    const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map(c => c.name);
    for (const c of cols) {
      if (!rule.columns || rule.columns[c] === 'keep') continue;
      const free = rule.columns[c] === 'scan';
      for (const { v } of db.prepare(`SELECT "${c}" AS v FROM "${t}" WHERE typeof("${c}") = 'text'`).all()) {
        const n = norm(v);
        if (!n) continue;
        for (const s of sensitive.long) if (n.includes(s)) { hit(`${t}.${c}`, 'valor pessoal original'); break; }
        const tk = new Set(tokens(v));
        for (const s of sensitive.short) if (tk.has(s)) { hit(`${t}.${c}`, 'nome/apelido curto original'); break; }
        if (free) {
          const e = n.match(EMAIL); if (e && !ALLOWED_EMAIL.test(e[0])) hit(`${t}.${c}`, 'e-mail em campo livre');
          if (PHONE.test(n)) hit(`${t}.${c}`, 'telefone em campo livre');
        }
      }
    }
  }
  return { count: [...hits.values()].reduce((a, b) => a + b, 0), where: [...hits.keys()] };
}
