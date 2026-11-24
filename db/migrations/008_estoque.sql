-- Migração 008 (EST-01): produtos e estoque. NUMERAÇÃO PROVISÓRIA: a base principal (a5dd82f) ainda não foi integrada; na
-- integração, este arquivo pode ganhar outro número. O conteúdo não depende de ser a última migração.
--
-- Sem preço, venda, cobrança, pagamento ou fornecedor: é controle de quantidade. Entrega a aluno é saída de estoque, não venda.
-- Nada aqui é presença, aluno novo ou acesso ao Portal.
--
-- Saldo: coluna stock_variants.qty (uma por variação), sempre >= 0 pelo CHECK. Toda mudança de saldo passa por uma linha de
-- stock_movements gravada no MESMO batch (saldo anterior e posterior na linha). Movimentação não se altera nem se apaga
-- (gatilhos): erro se corrige com uma movimentação de correção que aponta para a original.

-- Categorias próprias da academia (Quimonos, Faixas, Camisetas...). Nome único, sem diferenciar maiúsculas.
CREATE TABLE stock_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 40),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX stock_categories_name ON stock_categories (name COLLATE NOCASE);

-- Produto (o "quimono", a "camiseta"). Nome único (evita o mesmo produto cadastrado duas vezes). Categoria opcional.
-- Imagem: sem armazenamento de arquivos na infraestrutura atual, fica de fora nesta etapa.
CREATE TABLE stock_products (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
  description TEXT CHECK (description IS NULL OR length(description) BETWEEN 1 AND 1000),
  category_id TEXT REFERENCES stock_categories (id) ON DELETE RESTRICT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT REFERENCES staff (id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX stock_products_name ON stock_products (name COLLATE NOCASE);
CREATE INDEX stock_products_category ON stock_products (category_id);

-- Variação (A2, M, Azul). Cada uma tem o próprio saldo e o próprio mínimo. Tamanho, cor e SKU são opcionais.
CREATE TABLE stock_variants (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES stock_products (id) ON DELETE RESTRICT,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 60),
  size TEXT CHECK (size IS NULL OR length(trim(size)) BETWEEN 1 AND 20),
  color TEXT CHECK (color IS NULL OR length(trim(color)) BETWEEN 1 AND 30),
  sku TEXT CHECK (sku IS NULL OR length(trim(sku)) BETWEEN 1 AND 40),
  min_qty INTEGER NOT NULL DEFAULT 0 CHECK (min_qty BETWEEN 0 AND 100000),
  qty INTEGER NOT NULL DEFAULT 0 CHECK (qty BETWEEN 0 AND 1000000),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE UNIQUE INDEX stock_variants_name ON stock_variants (product_id, name COLLATE NOCASE);
CREATE UNIQUE INDEX stock_variants_sku ON stock_variants (sku COLLATE NOCASE) WHERE sku IS NOT NULL;

-- Movimentação. direction = tipo (entrada/saída); kind = motivo. Entrega leva o aluno; correção aponta para a original
-- (uma correção por movimentação; correção não se corrige). request_id = chave de idempotência enviada pela tela.
CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  variant_id TEXT NOT NULL REFERENCES stock_variants (id) ON DELETE RESTRICT,
  direction TEXT NOT NULL CHECK (direction IN ('entrada', 'saida')),
  kind TEXT NOT NULL CHECK (kind IN ('saldo_inicial', 'compra', 'devolucao', 'ajuste_entrada', 'entrega', 'uso_interno', 'perda', 'ajuste_saida', 'correcao')),
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 100000),
  qty_before INTEGER NOT NULL CHECK (qty_before >= 0),
  qty_after INTEGER NOT NULL CHECK (qty_after >= 0),
  note TEXT CHECK (note IS NULL OR length(trim(note)) BETWEEN 1 AND 500),
  student_id TEXT REFERENCES students (id) ON DELETE RESTRICT,
  corrects_id TEXT REFERENCES stock_movements (id) ON DELETE RESTRICT,
  request_id TEXT CHECK (request_id IS NULL OR length(request_id) BETWEEN 8 AND 64),
  staff_id TEXT REFERENCES staff (id) ON DELETE SET NULL,
  occurred_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK (kind = 'correcao' OR direction = CASE WHEN kind IN ('saldo_inicial', 'compra', 'devolucao', 'ajuste_entrada') THEN 'entrada' ELSE 'saida' END),
  CHECK (qty_after = qty_before + CASE direction WHEN 'entrada' THEN quantity ELSE -quantity END),
  CHECK ((kind = 'correcao') = (corrects_id IS NOT NULL)),
  CHECK (kind <> 'entrega' OR student_id IS NOT NULL),
  CHECK (student_id IS NULL OR kind IN ('entrega', 'correcao')),
  CHECK (kind NOT IN ('ajuste_entrada', 'ajuste_saida', 'correcao') OR note IS NOT NULL)
);
CREATE UNIQUE INDEX stock_movements_request ON stock_movements (request_id) WHERE request_id IS NOT NULL;
CREATE UNIQUE INDEX stock_movements_corrects ON stock_movements (corrects_id) WHERE corrects_id IS NOT NULL;
CREATE INDEX stock_movements_variant ON stock_movements (variant_id, occurred_at);
CREATE INDEX stock_movements_student ON stock_movements (student_id, occurred_at) WHERE student_id IS NOT NULL;
CREATE INDEX stock_movements_at ON stock_movements (occurred_at);
-- Histórico preservado: os fatos de uma movimentação não mudam e ela não se apaga. (A observação, texto livre, só é trocada na
-- cópia anonimizada de staging; a API nunca altera.)
CREATE TRIGGER stock_movements_immutable BEFORE UPDATE OF variant_id, direction, kind, quantity, qty_before, qty_after, student_id, corrects_id, request_id, staff_id, occurred_at ON stock_movements
BEGIN SELECT RAISE(ABORT, 'movimentacao_imutavel'); END;
CREATE TRIGGER stock_movements_no_delete BEFORE DELETE ON stock_movements
BEGIN SELECT RAISE(ABORT, 'movimentacao_imutavel'); END;
