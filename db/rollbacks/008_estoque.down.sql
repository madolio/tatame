-- Rollback da 008 (EST-01, numeração provisória). APAGA produtos, variações, saldos e o histórico de movimentações: só com backup
-- e por decisão explícita. Ordem: gatilhos, índices e tabelas dependentes primeiro.
DROP TRIGGER IF EXISTS stock_movements_no_delete;
DROP TRIGGER IF EXISTS stock_movements_immutable;
DROP INDEX IF EXISTS stock_movements_at;
DROP INDEX IF EXISTS stock_movements_student;
DROP INDEX IF EXISTS stock_movements_variant;
DROP INDEX IF EXISTS stock_movements_corrects;
DROP INDEX IF EXISTS stock_movements_request;
DROP TABLE IF EXISTS stock_movements;
DROP INDEX IF EXISTS stock_variants_sku;
DROP INDEX IF EXISTS stock_variants_name;
DROP TABLE IF EXISTS stock_variants;
DROP INDEX IF EXISTS stock_products_category;
DROP INDEX IF EXISTS stock_products_name;
DROP TABLE IF EXISTS stock_products;
DROP INDEX IF EXISTS stock_categories_name;
DROP TABLE IF EXISTS stock_categories;
