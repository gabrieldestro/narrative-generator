import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { ILogger } from '../../domain/ports.js';
import { DEFAULT_SETTINGS, type GameSettings } from '../../domain/types.js';
import { LlmClient } from '../shared/LlmClient.js';
import { LlmRouter } from '../shared/LlmRouter.js';
import { PromptJsonResolver } from '../shared/StructuredResolver.js';
import { SelfHealingService } from '../shared/selfHealing/SelfHealingService.js';
import { ArbiterService } from './ArbiterService.js';
import { GateService } from './GateService.js';
import { NarratorService } from './NarratorService.js';
import { InventoryService } from './extractors/InventoryService.js';
import { MovementService } from './extractors/MovementService.js';
import { ConditionsService } from './extractors/ConditionsService.js';
import { SceneService } from './extractors/SceneService.js';
import { MemoryService } from './MemoryService.js';
import type { LlmService } from '../shared/LlmService.js';
import type { CharacterService } from '../characters/CharacterService.js';
import type { WorldService } from '../world/WorldService.js';
import { LlmCallLogger } from '../../infrastructure/logging/LlmCallLogger.js';
import { LlmContentLogger } from '../../infrastructure/logging/LlmContentLogger.js';
import { TurnService } from './TurnService.js';

/**
 * Monta o orquestrador do turno com roteamento multi-modelo por papel (`LlmRouter`):
 * - `'structured'`: Gate, Extratores e Memória (temperatura baixa, saída estruturada)
 * - `'reasoning'`: Árbitro (raciocínio lógico)
 * - `'creative'`: Narrador (prosa expressiva)
 * Quando `router` não é informado (testes unitários), usa `llmModel` em todos os papéis.
 */
export function buildTurnService(
  llmModel: BaseChatModel,
  worldService: WorldService,
  characterService: CharacterService,
  llmService: LlmService,
  logger: ILogger,
  llmCallLogger?: LlmCallLogger,
  llmContentLogger?: LlmContentLogger,
  settings: GameSettings = { ...DEFAULT_SETTINGS },
  router?: LlmRouter,
): TurnService {
  const structuredClient = router
    ? router.createClient('structured', settings, llmCallLogger, logger, llmContentLogger)
    : new LlmClient(llmModel, llmCallLogger, logger, llmContentLogger, { role: 'structured', model: settings.model });
  const structuredResolver = router
    ? router.createResolver('structured', settings, llmCallLogger, logger, llmContentLogger)
    : new PromptJsonResolver(llmModel, llmCallLogger, logger, settings, llmContentLogger, {
        role: 'structured',
        ...(settings.model ? { model: settings.model } : {}),
        ...(settings.apiUrl ? { apiUrl: settings.apiUrl } : {}),
      });

  const reasoningResolved = router ? router.getForRole('reasoning', settings) : undefined;
  const reasoningModel = reasoningResolved?.model ?? llmModel;
  const reasoningClient = router
    ? router.createClient('reasoning', settings, llmCallLogger, logger, llmContentLogger)
    : new LlmClient(llmModel, llmCallLogger, logger, llmContentLogger, { role: 'reasoning', model: settings.model });
  const reasoningResolver = router
    ? router.createResolver('reasoning', settings, llmCallLogger, logger, llmContentLogger)
    : new PromptJsonResolver(llmModel, llmCallLogger, logger, settings, llmContentLogger, {
        role: 'reasoning',
        ...(settings.model ? { model: settings.model } : {}),
        ...(settings.apiUrl ? { apiUrl: settings.apiUrl } : {}),
      });
  const reasoningSelfHealing = new SelfHealingService(reasoningModel, llmCallLogger, logger, settings);

  const creativeResolved = router ? router.getForRole('creative', settings) : undefined;
  const creativeModel = creativeResolved?.model ?? llmModel;
  const creativeClient = router
    ? router.createClient('creative', settings, llmCallLogger, logger, llmContentLogger)
    : new LlmClient(llmModel, llmCallLogger, logger, llmContentLogger, { role: 'creative', model: settings.model });
  const creativeSelfHealing = new SelfHealingService(creativeModel, llmCallLogger, logger, settings);

  const arbiter = new ArbiterService(reasoningClient, reasoningResolver, reasoningSelfHealing);
  const gate = new GateService(structuredClient, structuredResolver);
  const narrator = new NarratorService(
    creativeClient,
    creativeSelfHealing,
    settings,
    llmCallLogger,
    logger,
    llmContentLogger,
    llmService.summarizeMemory.bind(llmService),
  );
  const scene = {
    extractor: new SceneService(structuredClient, structuredResolver),
    memory: new MemoryService(structuredClient, structuredResolver, logger),
  };
  return new TurnService(
    arbiter,
    gate,
    narrator,
    new InventoryService(structuredClient, structuredResolver),
    new MovementService(structuredClient, structuredResolver),
    new ConditionsService(structuredClient, structuredResolver),
    worldService,
    characterService,
    settings,
    logger,
    scene,
  );
}
