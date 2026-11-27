-- Prova, em D1 REAL de homologação, o que o RAISE(ABORT) de um gatilho faz DENTRO de um lote. NÃO rodar em produção.
-- Pré-requisito: financeiro_d1_smoke.sql já executado no mesmo banco (usa o pagamento d1c00000-...-0d1, que ele cria).
-- Este arquivo DEVE FALHAR no segundo comando com "pagamento_imutavel". O que se confere é o que sobrou depois:
--   SELECT count(*) AS marcador FROM settings WHERE key = 'hom_batch_marker';
--   marcador = 0  -> o lote foi desfeito por inteiro (atomicidade: é o que o Worker assume em db.batch([...]))
--   marcador = 1  -> o D1 aplicou o primeiro comando e abortou só o segundo. PARAR: o Worker depende de lote atômico
--                    (histórico e auditoria só entram junto com a escrita principal). Reportar; não "consertar" o teste.
-- Limpeza do marcador, se ele sobrar:  DELETE FROM settings WHERE key = 'hom_batch_marker';   (a tabela settings não é imutável)

INSERT OR REPLACE INTO settings (key, value) VALUES ('hom_batch_marker', 'gravado');
UPDATE fin_payments SET amount_cents = 1 WHERE id = 'd1c00000-0000-4000-8000-0000000000d1';
