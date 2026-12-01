# Demonstração local completa (`npm run demo`)

Servidor local com **todos os módulos populados** por dados fictícios, para testar o app no navegador (desktop e celular).
Banco em memória: tudo é recriado a cada execução e some ao fechar. Não usa wrangler, chaves nem internet; nunca fala com
produção ou homologação.

```
npm run demo                               # http://localhost:8890
node tools/seed-demo-completo.mjs 9000     # outra porta
npm run test:seed-demo                     # só popula, confere e sai (também roda no npm test)
```

## Logins de teste (só deste servidor local)

| Perfil | E-mail | Senha | Onde |
|---|---|---|---|
| Admin | `admin@tatame.local` | `Demo-Admin-2026` | `/` (Home Executiva) |
| Professor | `professor@tatame.local` | `Demo-Prof-2026` | `/` (Painel operacional) |
| Aluno | `aluno@tatame.local` | `Demo-Aluno-2026` | `/aluno/` (Ana Souza) |
| Família | `familia@tatame.local` | `Demo-Familia-2026` | `/aluno/` (Teo e Luísa Lima) |

Contas extras do Portal (`bruno@`, `camila@`, `henrique@`, `dias@`, `moreira@` em `tatame.local`) usam `Demo-Portal-2026`.

## O que o seed cria (tudo pela API real, com as validações do app)

- **45 alunos:** 35 adultos e 10 menores; faixas e graus variados; frequência alta, média e baixa; **5 em risco de evasão** (sem treinar há 3–5 semanas); 3 ou 4 novos no mês; 2 inativos e 1 trancado.
- **Famílias:** Carla Lima (Teo e Luísa), Roberta Dias (Pedro Henrique e Laura) e Sérgio Moreira (Davi), com vínculos de responsável no Portal.
- **Turmas e aulas:** grade da semana com 3 professores, matrículas e **60 dias de aulas e presenças**; hoje, as aulas que já terminaram têm a chamada feita e as outras ficam por fazer.
- **Check-in:** uma aula de demonstração "agora", com **4 pedidos pendentes**. O da Camila Rocha, que está inadimplente, mostra o selo "Pendência financeira".
- **Financeiro:** planos Adulto, Kids e Trimestral, com mensalidades de 2 meses atrás até o próximo mês: pagas (pix, cartão e dinheiro, algumas com atraso ou parciais), a vencer e atrasadas. O Portal mostra as mensalidades.
- **Diário:** 16 diários de aula das últimas 3 semanas, com técnicas, movimentos e orientações; parte publicada.
- **Graduação:** alunos aptos ao próximo grau. Henrique Madolio está perto da faixa azul; falta o currículo.
- **Estoque:** quimonos, faixas, rashguards e proteção, com compras, entregas a alunos, perda e uso interno; **2 itens em estoque baixo**.
- **Convites:** pendentes (alunos, responsáveis e um professor), aceitos (as contas do Portal) e 2 expirados.
- **Outros módulos:**
  - Comunicação: 2 comunicados.
  - Mural: 2 avisos.
  - Eventos: 2 eventos publicados.
  - CRM: 4 interessados.

## Fase 2: WhatsApp, Aula Experimental e Termo/PAR-Q

- **Aula Experimental (página pública):** `http://localhost:8890/academia-padrao/experimental`. O pedido cai em Interessados (Acompanhamento), com origem "site". O Admin copia o link em Convites ("Link da Aula Experimental"). O seed já traz 3 pedidos.
- **Termo de Responsabilidade e PAR-Q:** a exigência vem LIGADA na demo (interruptor em Ajustes). **Ana (aluno) e Carla (família) entram com o aceite pendente**, para você ver a tela do primeiro acesso. As demais contas do Portal já aceitaram; Henrique e Davi têm restrição de saúde, visível na Ficha 360° (cartão "Termo e PAR-Q").
- **WhatsApp (`wa.me`):** convite pronto em Convites, "Cobrar" em Financeiro › Inadimplência e Cobranças, e "WhatsApp" no Radar (Acompanhamento › Retenção). Abre o seu WhatsApp com a mensagem pronta; o Tatame não envia nada sozinho.
