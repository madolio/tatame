# Redesign da Experiência de Acesso e Primeiro Acesso (`redesign-acesso`)

## 1. Visão geral
Redesign mobile-first da experiência inicial de entrada do Tatame (`/` e `/aluno/`), preservando a identidade visual escura, a tipografia `Archivo` condensada e todas as regras de segurança e isolamento por academia.

## 2. Mapa de telas e status ponta a ponta

| # | Tela / Fluxo | Rota / Entrada | Status atual |
|---|---|---|---|
| 1 | Entrada inicial com os dois caminhos + Login | `/` (`renderLogin`) | **Ponta a ponta** (`GET /api/status`, `POST /api/login`) |
| 2 | Caminho A — Criar academia (instalação nova) | `/` quando `setup_needed = true` (`renderSetup`) | **Ponta a ponta** (`POST /api/setup` com `setup_code`) |
| 3 | Caminho A — Outra academia (instalação já configurada) | `/` → *Outra academia?* (discreto, depois do convite; `renderCreateInfo`) | **Só informação**: não cria academia nem anuncia teste grátis (não há backend multi-academia nem trial). Em instalação nova o mesmo botão é *Criar minha academia*, em destaque |
| 4 | Caminho B — Convite de aluno ou responsável | `/` → *Já tenho convite* ou `/aluno/#/ativar` | **Ponta a ponta** (`POST /api/portal/activate` → `/aluno/`) |
| 5 | Caminho B — Professor / equipe convidado | `/` → *Já tenho convite* → aba *Professor / equipe* | **Orientação real**; aguarda backend de convite de equipe |
| 6 | Recuperação de senha da equipe | `/` → *Tenho um código de recuperação* (`renderReset`) | **Ponta a ponta** (`POST /api/reset`) |
| 7 | Portal do Aluno — Entrar e Ativar acesso | `/aluno/#/entrar` e `/aluno/#/ativar` | **Ponta a ponta** (`POST /api/portal/login`, `POST /api/portal/activate`) |

## 3. Dependências de backend (contratos propostos)

Nenhum fluxo foi simulado ou falsificado. Os três itens abaixo dependem de evolução futura de backend:

### 3.1 Provisionamento autônomo de academia e teste grátis (Caminho A multi-academia)
Hoje cada banco D1 atende uma academia única, inicializada por `POST /api/setup` com código de operador (`setup_code`). Para permitir *Criar minha academia e testar grátis* em uma instalação compartilhada:
- **`POST /api/academies`** (ou equivalente multi-tenant):
  - Entrada: `{ academy_name, owner_name, email, password, belt? }`
  - Regras: criar tenant isolado, primeiro usuário `role = 'admin'`, aplicar política de senha forte (`>= 10`), iniciar período de teste conforme regra comercial aprovada no backend, e retornar sessão autenticada (`201 Created`).

### 3.2 Pré-validação de convite do Portal (etapa dedicada antes de escolher senha)
Hoje a validação do código do convite do Portal acontece atomicamente junto à criação da senha em `POST /api/portal/activate`.
- **`POST /api/portal/invite/check`** (opcional, com mesmo rate-limit de ativação):
  - Entrada: `{ email, code }`
  - Resposta `200`: `{ valid: true, academy_name, kind: 'student' | 'guardian', expires_at }` (sem expor PII de outros alunos).
  - Resposta `400` / `403` / `429`: erro específico (inválido, expirado, já usado ou bloqueado).

### 3.3 Convite por código para professores / equipe
Hoje professores são cadastrados diretamente com e-mail e senha inicial em `POST /api/staff` (D-002).
- **`POST /api/staff/invite`** (admin/professor respeitando D-002: professor só convida professor) + **`POST /api/staff/activate`** (`{ email, code, password }`), permitindo onboarding de equipe sem repassar senha inicial.
