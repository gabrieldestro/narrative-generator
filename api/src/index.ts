import * as dotenv from 'dotenv';
import { JsonStateRepository } from './infrastructure/persistence/JsonStateRepository.js';
import { WorldTemplateRepository } from './infrastructure/persistence/WorldTemplateRepository.js';
import { ConsoleInput } from './infrastructure/console/ConsoleInput.js';
import { ConsoleOutput } from './infrastructure/console/ConsoleOutput.js';
import { CliGameRunner } from './infrastructure/console/CliGameRunner.js';
import { LlmService } from './application/shared/LlmService.js';
import { createChatModel } from './application/shared/LlmConnection.js';
import { LlmCallLogger } from './infrastructure/logging/LlmCallLogger.js';
import { SessionFactory } from './application/session/SessionFactory.js';
import { GameService } from './application/session/GameService.js';
import { CharacterService } from './application/characters/CharacterService.js';
import { WorldService } from './application/world/WorldService.js';
import { AdminCommandService } from './application/admin/AdminCommandService.js';
import { buildTurnService } from './application/turn/buildTurnService.js';
import { PinoLogger } from './infrastructure/logging/PinoLogger.js';
import { LlmContentLogger } from './infrastructure/logging/LlmContentLogger.js';

dotenv.config();

const mainLogger = new PinoLogger();

async function main() {
  try {
    const llm = createChatModel();
    const input = new ConsoleInput();
    const output = new ConsoleOutput();
    const repository = new JsonStateRepository('savegame.json');
    const worldRepo = new WorldTemplateRepository();
    const llmCallLogger = new LlmCallLogger('logs/llm_calls.jsonl', { logger: mainLogger });
    const llmContentLogger = new LlmContentLogger('logs/llm_content.jsonl', { logger: mainLogger });
    const llmService = new LlmService(llm, {}, llmCallLogger, mainLogger, llmContentLogger);
    const worldService = new WorldService(llmService, mainLogger);
    const characterService = new CharacterService(llmService, {}, mainLogger);
    const adminCommandService = new AdminCommandService(worldService, llmService, mainLogger);
    const sessionFactory = new SessionFactory(input, output, repository, llmService, worldRepo);
    const orchestrator = buildTurnService(
      llm, worldService, characterService, llmService, mainLogger, llmCallLogger, llmContentLogger,
    );
    const gameService = new GameService({
      llmService,
      characterService,
      worldService,
      orchestrator,
      settings: { godMode: false },
      logger: mainLogger,
      output,
    });
    const runner = new CliGameRunner({
      gameService,
      input,
      output,
      repository,
      sessionFactory,
      llmService,
      adminCommandService,
    });
    await runner.start();
    await Promise.all([llmCallLogger.flush(), llmContentLogger.flush()]);
  } catch (error) {
    mainLogger.error('Um erro grave ocorreu e interrompeu o motor', error instanceof Error ? error : new Error(String(error)));
  }
}

main().catch((err) => {
  mainLogger.error('Erro fatal no main', err instanceof Error ? err : new Error(String(err)));
});
