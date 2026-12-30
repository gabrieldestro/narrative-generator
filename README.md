# Gerador Narrativo com IA

Motor narrativo de RPG multi-agentes (Narrador, Árbitro, Gate de Percepção, Extratores e NPCs) com frontend Angular 20 + API Fastify + LLMs locais (ex: Gemma 4B via LM Studio ou Ollama).

```
narrative_generator_with_ai/
├── packages/
│   └── contracts/  Contratos compartilhados (@narrative/contracts + Zod)
├── api/            Backend Fastify (TypeScript ESM)
├── app/            Frontend Angular 20 + Material 20
└── docs/           Documentação de arquitetura e decisões
```

---

## Stack Tecnológica

| Camada | Tecnologia |
|--------|-----------|
| Frontend | Angular 20 (standalone, Signals, `OnPush`), Angular Material 20 |
| Backend | Node.js + TypeScript ESM (`moduleResolution: "nodenext"`), Fastify 5, Pino |
| IA | LangChain (`@langchain/openai`, `@langchain/core`) com pool isolado por campanha |
| Testes | Vitest (Backend: unitários, integração, E2E) e Karma/Jasmine (Frontend) |

---

## Variáveis de Ambiente (`api/.env`)

| Variável | Padrão | Descrição |
|----------|--------|-----------|
| `OPENAI_API_BASE` | `http://localhost:1234/v1` | URL base compatível com OpenAI API |
| `OPENAI_API_MODEL` | `gemma-4b` | Modelo LLM padrão |
| `OPENAI_API_KEY` | `lm-studio` | Chave/token de autenticação do provedor LLM |
| `LOG_LEVEL` | `info` | Nível do Pino (`trace`, `debug`, `info`, `warn`, `error`, `fatal`) |
| `LOG_FILE` | `logs/app.log` | Caminho do arquivo de log estruturado |
| `LOG_CONSOLE_PRETTY` | `true` | Formatação colorida no terminal (`false` para JSON puro) |

---

## Como Executar

### Pré-requisito
Abra o **LM Studio** (ou servidor compatível com OpenAI API), carregue o modelo (ex: Gemma 4B) e inicie na porta **1234**.

### Backend (API)

```bash
cd api

# Desenvolvimento (watch mode)
npm run dev:api

# Produção
npm run start:api
```

Servidor disponível em `http://localhost:3000`.

### Frontend (Angular)

```bash
cd app
ng serve
```

Aplicação disponível em `http://localhost:4200`.

### CLI (console interativo)

Executa o `CliGameRunner` no terminal com `ConsoleInput`/`ConsoleOutput`, rodando o loop faseado completo de turnos e comandos administrativos.

```bash
cd api
npm start
```

Comandos disponíveis durante o jogo: `/help`, `/observe`, `/narrate`, `/status` (`/chars`), `/map`, `/concepts`, `/add-item`, `/remove-item`, `/add-char`, `/remove-char`, `/add-location`, `/remove-location`, `/add-concept`, `/remove-concept`, `/extract`, `/extract-char`.

---

## Endpoints da API

| Método | Rota | Descrição |
|--------|------|-----------|
| `GET` | `/api/worlds` | Lista templates de mundo |
| `POST` | `/api/worlds` | Salva cenário customizado como template reutilizável |
| `POST` | `/api/games/new` | Inicia nova campanha (`template` ou `custom`) |
| `POST` | `/api/games/:sessionId/turn/stream` | **SSE (recomendado):** executa turno completo com streaming de tokens, cancelamento via `AbortController` e pós-processamento assíncrono (`state:synced`) |
| `POST` | `/api/games/:sessionId/turn/start` | *(Deprecado)* Inicia turno faseado: ação + d20 + gate (sem `playerText`, avança NPC) |
| `POST` | `/api/games/:sessionId/turn/:turnId/react` | Resolve 1 reator da fila |
| `POST` | `/api/games/:sessionId/turn/:turnId/arbiter` | Julga ação + reações |
| `POST` | `/api/games/:sessionId/turn/:turnId/narrate` | Gera prosa do fato julgado |
| `POST` | `/api/games/:sessionId/turn/:turnId/finish` | Commit + novo checkpoint imutável + próximo ator |
| `GET` | `/api/games/:sessionId/turn/:turnId/status` | Consulta fase e acumulados parciais |
| `POST` | `/api/games/:sessionId/turn/:turnId/cancel` | Cancela turno aberto |
| `PUT` | `/api/games/:sessionId/settings` | Atualiza settings da campanha no escopo isolado |
| `POST` | `/api/games/:sessionId/observe` | Observa/detalha cena sem avançar o turno |
| `POST` | `/api/games/:sessionId/narrate` | Narração declarada pelo jogador sem avançar o turno |
| `POST` | `/api/games/:sessionId/command` | Executa comando administrativo |
| `GET` | `/api/games/:sessionId/state` | Consulta estado atual da sessão |
| `POST` | `/api/games/enrich` | Enriquece ou resume campo de cenário customizado via LLM |
| `GET` | `/api/saves` | Lista partidas salvas (mais recente por campanha; `?all=true` lista todos) |
| `GET` | `/api/saves/:rootId/history` | Lista histórico completo de checkpoints da campanha |
| `GET` | `/api/saves/:sessionId` | Retorna bundle completo de um checkpoint |
| `POST` | `/api/saves/prune` | Poda checkpoints antigos mantendo o mais recente |
| `DELETE` | `/api/saves/:sessionId` | Apaga um checkpoint específico |
| `DELETE` | `/api/saves/campaign/:rootId` | Apaga todos os checkpoints de uma campanha |

---

## Qualidade e Suíte de Testes

### Backend (`api/`)

```bash
cd api

# Typecheck + testes unitários (347 testes em 47 arquivos, sem LLM)
npm run verify

# Apenas testes unitários
npm test

# Lint e formatação
npm run lint
npm run format:check

# Cobertura
npm run test:coverage

# Integração com LLM real
npm run test:integration

# End-to-End multi-turno
npm run test:e2e
```

### Frontend (`app/`)

```bash
cd app

# Build de produção
npm run build

# Lint
npm run lint

# Testes unitários (58 testes)
npx ng test --watch=false --browsers=ChromeHeadless
```

---

## Estrutura do Projeto

```
api/                                  Backend (Clean Architecture / Ports & Adapters)
├── src/
│   ├── api/                          Controllers e rotas Fastify (setup, turn, saves, admin, enrich)
│   ├── application/
│   │   ├── admin/                    AdminCommandService (registry de comandos)
│   │   ├── characters/               CharacterService (reflexão de NPCs)
│   │   ├── session/                  GameService, SessionFactory, CheckpointService, SessionScopeStore
│   │   ├── setup/                    EnrichService
│   │   ├── shared/                   LlmClient, LlmService, LlmModelPool, StructuredResolver, selfHealing/
│   │   ├── turn/                     TurnService, TurnStore, TurnRotationPolicy, Arbiter/Gate/Narrator/Memory, extractors/
│   │   └── world/                    WorldService, WorldStatePatcher
│   ├── domain/                       Tipos, ports, NullLogger, prompts/ modularizados, utils/
│   └── infrastructure/               persistence/ (repositórios + _index.json), logging/ (Pino + JSONL assíncrono), console/ (CliGameRunner)
├── worlds/                           Templates de mundo (JSON)
└── package.json

app/                                  Frontend Angular 20
├── src/app/
│   ├── components/                   Telas e subcomponentes (new-game, game, history, settings)
│   ├── core/                         Serviços (ApiService, GameStateService, TurnRunnerService, SettingsService, LoggingService), guards, tokens, models
│   └── shared/                       Design system (tokens.scss, theme.scss), componentes reutilizáveis
└── package.json
```
