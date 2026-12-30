import * as dotenv from 'dotenv';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import { pathToFileURL } from 'url';

import { WorldTemplateRepository } from '../infrastructure/persistence/WorldTemplateRepository.js';
import { LlmService } from '../application/shared/LlmService.js';
import { SessionFactory } from '../application/session/SessionFactory.js';
import { GameService } from '../application/session/GameService.js';
import { CharacterService } from '../application/characters/CharacterService.js';
import { WorldService } from '../application/world/WorldService.js';
import { buildTurnService } from '../application/turn/buildTurnService.js';
import { SessionRepository } from '../infrastructure/persistence/SessionRepository.js';
import { SessionScopeStore } from '../application/session/SessionScopeStore.js';
import { CheckpointRepository } from '../infrastructure/persistence/CheckpointRepository.js';
import { AdminCommandService } from '../application/admin/AdminCommandService.js';
import { CheckpointService } from '../application/session/CheckpointService.js';
import { SetupController } from './controllers/SetupController.js';
import { TurnController } from './controllers/TurnController.js';
import { SavesController } from './controllers/SavesController.js';
import { AdminController } from './controllers/AdminController.js';
import { EnrichController } from './controllers/EnrichController.js';
import { registerGameRoutes } from './routes/gameRoutes.js';
import { zodValidatorCompiler } from './zodValidator.js';
import { PinoLogger } from '../infrastructure/logging/PinoLogger.js';
import { LlmCallLogger } from '../infrastructure/logging/LlmCallLogger.js';
import { LlmContentLogger } from '../infrastructure/logging/LlmContentLogger.js';
import { LlmModelPool, type LlmConnectionOptions } from '../application/shared/LlmConnection.js';
import { LlmRouter } from '../application/shared/LlmRouter.js';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { GameSettings } from '../domain/types.js';
import type { ILogger } from '../domain/ports.js';

export interface AppOptions {
  llmModel?: BaseChatModel;
  llmModelFactory?: (settings: GameSettings) => BaseChatModel;
  worldRepo?: WorldTemplateRepository;
  sessionRepo?: SessionRepository;
  checkpointRepo?: CheckpointRepository;
  logger?: ILogger;
}

export async function buildApp(options: AppOptions = {}) {
  const logger = options.logger ?? new PinoLogger();
  const app = Fastify({
    logger: false,
  });
  app.setValidatorCompiler(zodValidatorCompiler);
  app.addHook('onRequest', async (_request, _reply) => {
    logger.debug('Requisição recebida');
  });

  app.register(cors, {
    origin: true, // Permite conexões do frontend Angular local
    // Inclui DELETE/PUT/PATCH: sem isso o preflight do navegador bloqueia
    // o `DELETE /api/saves/:id` (front recebia "Falha ao excluir a partida").
    methods: ['GET', 'HEAD', 'PUT', 'PATCH', 'POST', 'DELETE', 'OPTIONS'],
  });

  app.register(sensible);

  // Instancia dependências do Core caso não sejam fornecidas
  const worldRepo = options.worldRepo ?? new WorldTemplateRepository();
  const sessionRepo = options.sessionRepo ?? new SessionRepository();
  const checkpointRepo = options.checkpointRepo ?? new CheckpointRepository();

  // Hidrata no cache LRU apenas o checkpoint mais recente por campanha;
  // checkpoints históricos são resolvidos sob demanda do disco pelo CheckpointService.
  const latestSummaries = await checkpointRepo.listLatestPerRoot();
  let hydratedCount = 0;
  for (const summary of latestSummaries) {
    const bundle = await checkpointRepo.get(summary.id);
    if (bundle) {
      sessionRepo.saveSession(bundle.id, bundle.state);
      hydratedCount++;
    }
  }
  logger.info('Saves hidratados do disco', { count: hydratedCount });

  const llmCallLogger = new LlmCallLogger('logs/llm_calls.jsonl', { logger });
  const llmContentLogger = new LlmContentLogger('logs/llm_content.jsonl', { logger });

  const modelPool = new LlmModelPool(undefined, { logger });
  const resolveModel = (opts?: LlmConnectionOptions | Partial<GameSettings>): BaseChatModel => {
    if (options.llmModelFactory) {
      return options.llmModelFactory(opts as GameSettings);
    }
    if (options.llmModel) {
      return options.llmModel;
    }
    return modelPool.get(opts);
  };
  const llmRouter = new LlmRouter((opts) => resolveModel(opts));

  const llmModel = llmRouter.getForRole('creative').model;
  const llmService = new LlmService(llmModel, {}, llmCallLogger, logger, llmContentLogger);

  const worldService = new WorldService(llmService, logger);
  // 1 grafo de serviços isolado por campanha (roteador multi-modelo + orquestrador +
  // llmService + characterService construídos com os settings daquele rootId).
  const scopeStore = new SessionScopeStore(
    undefined,
    (settings) => {
      const creativeModel = llmRouter.getForRole('creative', settings).model;
      const reasoningModel = llmRouter.getForRole('reasoning', settings).model;
      const scopeLlm = new LlmService(creativeModel, settings, llmCallLogger, logger, llmContentLogger);
      const scopeReasoningLlm =
        reasoningModel === creativeModel
          ? scopeLlm
          : new LlmService(reasoningModel, settings, llmCallLogger, logger, llmContentLogger);
      const scopeWorld = new WorldService(scopeLlm, logger);
      const scopeChars = new CharacterService(scopeReasoningLlm, settings, logger);
      const scopeOrchestrator = buildTurnService(
        creativeModel,
        scopeWorld,
        scopeChars,
        scopeLlm,
        logger,
        llmCallLogger,
        llmContentLogger,
        settings,
        llmRouter,
      );
      return { orchestrator: scopeOrchestrator, llmService: scopeLlm, characterService: scopeChars };
    },
    { ttlMs: 60 * 60 * 1000, maxScopes: 100 },
  );
  const adminCommandService = new AdminCommandService(worldService, llmService, logger);
  const characterService = new CharacterService(llmService, {}, logger);
  const sessionFactory = new SessionFactory(undefined, undefined, undefined, llmService, worldRepo);
  // O orquestrador recebe os agentes por DI (nunca `LlmService`).
  const orchestrator = buildTurnService(
    llmModel,
    worldService,
    characterService,
    llmService,
    logger,
    llmCallLogger,
    llmContentLogger,
    undefined,
    llmRouter,
  );
  const gameService = new GameService({
    llmService,
    characterService,
    worldService,
    orchestrator,
    scopeStore,
    settings: { godMode: false },
    logger,
  });

  const checkpoints = new CheckpointService(checkpointRepo, sessionRepo, logger);

  const setupController = new SetupController(
    worldRepo,
    sessionFactory,
    gameService,
    llmService,
    worldService,
    sessionRepo,
    checkpoints,
    logger,
  );

  const turnController = new TurnController(
    sessionRepo,
    gameService,
    checkpoints,
    logger,
  );

  const savesController = new SavesController(
    checkpointRepo,
    sessionRepo,
    logger,
    gameService.getPostProcessQueue(),
  );

  const adminController = new AdminController(
    sessionRepo,
    gameService,
    adminCommandService,
    checkpoints,
    logger,
  );

  const enrichController = new EnrichController(llmService, logger);

  registerGameRoutes(app, {
    setup: setupController,
    turn: turnController,
    saves: savesController,
    admin: adminController,
    enrich: enrichController,
  });

  // Limpeza periódica de turnos encerrados e escopos inativos (.unref() não bloqueia shutdown/testes).
  // Escopos com turno aberto ficam protegidos contra evicção para não perder settings no meio do turno.
  const cleanupInterval = setInterval(() => {
    const turnStore = gameService.getTurnStore();
    const prunedTurns = turnStore.pruneClosed();
    const protectedRootIds = new Set<string>(
      turnStore.getOpenSessionIds().map((sid) => checkpoints.getCachedRootId(sid) ?? sid),
    );
    const prunedScopes = scopeStore.prune(Date.now(), protectedRootIds);
    if (prunedTurns > 0 || prunedScopes.length > 0) {
      logger.debug('Evicção periódica executada', { prunedTurns, prunedScopes: prunedScopes.length });
    }
  }, 5 * 60 * 1000);
  cleanupInterval.unref();
  app.addHook('onClose', async () => {
    clearInterval(cleanupInterval);
    await gameService.getPostProcessQueue().drainAll();
    await Promise.all([llmCallLogger.flush(), llmContentLogger.flush()]);
  });

  return app;
}

export async function startServer(port = 3000, host = '0.0.0.0') {
  dotenv.config();

  const logger = new PinoLogger();
  const app = await buildApp({ logger });
  try {
    const address = await app.listen({ port, host });
    logger.info('Servidor Narrativo rodando', { address });
    return app;
  } catch (err) {
    logger.error('Erro ao iniciar servidor', err instanceof Error ? err : new Error(String(err)));
    process.exit(1);
  }
}

// Só escuta quando executado diretamente (`tsx src/api/server.ts`).
// Importar este módulo (testes, outros entrypoints) nunca deve abrir porta
// — antes, 2 arquivos de teste importando `buildApp` disputavam a 3000
// (EADDRINUSE + process.exit no worker).
const isDirectRun =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isDirectRun) {
  void startServer();
}
