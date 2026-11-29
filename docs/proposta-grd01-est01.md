# GRD-01 (graduação por modalidade) e EST-01 (estoque): situação e proposta

## Situação (24/11/2026)

**Nenhuma das duas está implementada nem integrada.** O trabalho citado como GRD-01 (commit `7eb5202`) e o commit `d792f6e` não
existem em nenhuma cópia recuperada: `C:\tatame`, `C:\Users\madolio\orca\projects\s`, os bundles de 16/11 e 24/11 e os bundles
`tatame-crm-04`/`tatame-crm-08` (conferido objeto a objeto). Não há nenhum arquivo, commit ou mensagem de EST-01 nessas cópias.
Se o histórico for encontrado (provavelmente no PC antigo, `C:\Users\kik3p\tatame-crm`), ele deve ser auditado e integrado
antes de qualquer reimplementação. Esta proposta serve para o caso de ele estar perdido.

## O que existe hoje (ponto de partida)

- **Graduação:** sequência única de jiu-jitsu (`BELTS` em `web/_worker.js`: branca, cinza, amarela, laranja, verde, azul, roxa,
  marrom, preta), regras por **faixa** (`rules`: tempo e aulas mínimas, % do currículo, idade) e histórico em `promotions`
  (grau ou faixa, de → para, data, quem, `criteria_met`, dados para desfazer). A promoção é sempre **manual**; os critérios só
  indicam prontidão. As turmas já têm `modality` (`gi`, `nogi`, `livre`), mas a graduação ignora a modalidade.
- **Estoque:** nada.

## GRD-01: graduação configurável por modalidade

Regras de negócio (do produto): configurável por modalidade; **sem sequência universal**; **sem promoção automática**; histórico
íntegro.

Modelo proposto (migração 009, só acréscimos):
- `grad_systems` (id, nome, modalidade, ativo): uma trilha por modalidade (ex.: "Jiu-jitsu adulto", "Jiu-jitsu kids", "Muay thai").
- `grad_levels` (id, system_id, posição, nome, cor, graus_max, critérios opcionais: meses, aulas, idade, % do currículo). A ordem
  vale só **dentro** da trilha.
- `student_grads` (student_id, system_id, level_id, graus, desde): a situação do aluno **em cada trilha** (um aluno pode estar em
  duas modalidades).
- `grad_history` (append-only: de/para, data, quem, critérios cumpridos, observação; gatilho impedindo UPDATE/DELETE, como os
  vínculos do Portal na 005). Desfazer = novo evento compensatório, nunca apagar.
- Migração de dados: a trilha "Jiu-jitsu" é criada com as faixas atuais e `students.belt/degrees` + `promotions` viram a
  situação e o histórico dela, **sem apagar** as colunas e a tabela antigas (o Worker antigo continua funcionando).
- Permissões: graduar = professor e administrador (como hoje); configurar trilhas = só administrador.
- Fora do escopo: promoção automática (proibida), sequência global.
- Testes: cadeia 000..009 + rollback, matriz de permissões, histórico imutável, migração dos dados (contagens iguais), paridade
  dos indicadores atuais para a trilha de jiu-jitsu, E2E da ficha do aluno.

## EST-01: estoque (quimonos, faixas, materiais)

Regras: movimentações preservam integridade (nada some; saldo é derivado das movimentações).
- `stock_items` (id, nome, categoria, tamanho/variação, ativo, mínimo).
- `stock_moves` (append-only: item, quantidade com sinal, tipo `entrada|saida|ajuste|perda`, motivo, aluno opcional, quem, quando;
  gatilho impedindo UPDATE/DELETE; ajuste é uma movimentação nova).
- Saldo = soma das movimentações (view ou consulta), com aviso abaixo do mínimo.
- **Sem financeiro** (decisão do produto: o módulo financeiro não começa agora): nada de preço, venda ou cobrança.
- Permissões: consultar = equipe; movimentar = professor e administrador; corrigir/excluir item = administrador.
- Testes: saldo nunca diverge das movimentações, imutabilidade, permissões, anonimização (motivos são texto livre).

## Ordem recomendada

1. Procurar o histórico original (`7eb5202`, `d792f6e`) no PC antigo e auditar.
2. Se perdido: GRD-01 primeiro (mexe em dados centrais do aluno), depois EST-01. Cada uma em branch própria a partir de
   `integracao-final`, com migração 009/010 e o mesmo rito: suíte completa, staging, backup, produção.
