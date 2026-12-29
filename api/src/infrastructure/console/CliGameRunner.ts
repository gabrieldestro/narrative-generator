import type { GameState } from '../../domain/types.js';
import type { IUserInput, IOutputWriter } from '../../domain/ports.js';
import type { IStateRepository } from '../persistence/JsonStateRepository.js';
import type { GameService } from '../../application/session/GameService.js';
import type { SessionFactory } from '../../application/session/SessionFactory.js';
import type { LlmService } from '../../application/shared/LlmService.js';
import type { AdminCommandService } from '../../application/admin/AdminCommandService.js';

export interface CliGameRunnerDeps {
  gameService: GameService;
  input: IUserInput;
  output: IOutputWriter;
  repository: IStateRepository;
  sessionFactory: SessionFactory;
  llmService: LlmService;
  adminCommandService: AdminCommandService;
}

/**
 * Runner interativo de terminal (CLI): separa o loop de leitura/escrita de
 * console e comandos `/...` da lógica de aplicação do `GameService`.
 */
export class CliGameRunner {
  private readonly gameService: GameService;
  private readonly input: IUserInput;
  private readonly output: IOutputWriter;
  private readonly repository: IStateRepository;
  private readonly sessionFactory: SessionFactory;
  private readonly llmService: LlmService;
  private readonly adminCommandService: AdminCommandService;

  constructor(deps: CliGameRunnerDeps) {
    this.gameService = deps.gameService;
    this.input = deps.input;
    this.output = deps.output;
    this.repository = deps.repository;
    this.sessionFactory = deps.sessionFactory;
    this.llmService = deps.llmService;
    this.adminCommandService = deps.adminCommandService;
  }

  public async start(): Promise<void> {
    this.output.clear();
    this.output.writeLine('=== INICIANDO MOTOR NARRATIVO ===');
    let state: GameState;
    let isNewGame = false;

    const loadedState = await this.repository.load();
    if (loadedState) {
      const shouldLoad = await this.input.question('Save anterior encontrado! Deseja continuar de onde parou? (s/n): ');
      if (shouldLoad.toLowerCase() === 's') {
        state = loadedState;
        this.output.writeLine(
          `\nJogo carregado! Gênero: ${state.narrativeStyle} | Estilo de Escrita: ${state.writingStyle} | Turno atual: ${state.turnNumber}`,
        );
        this.output.writeLine(`Contexto Atual: ${state.worldContext}`);
        const lastNarrative = this.adminCommandService.getLastNarrative(state.history);
        this.output.writeLine(`\n--- Último Prompt ---\n${lastNarrative}`);
        this.output.writeLine('\n--- Pressione Enter para continuar ---');
        await this.input.question('');
      } else {
        state = await this.sessionFactory.setupNewGame();
        isNewGame = true;
      }
    } else {
      state = await this.sessionFactory.setupNewGame();
      isNewGame = true;
    }

    if (isNewGame) {
      this.output.writeLine('\n[Gerando narrativa inicial...]\n');
      const initialNarrative = await this.llmService.generateInitialNarrative(state);
      state.history.push(`Narrativa Inicial: ${initialNarrative}`);
      await this.repository.save(state);
      this.output.writeLine('==================================================');
      this.output.writeLine(initialNarrative);
      this.output.writeLine('==================================================\n');
    }

    const CLI_SESSION = '__cli__';
    while (true) {
      this.output.writeLine(`\n--- TURNO ${state.turnNumber} ---`);

      const upcoming = this.gameService.nextActorName(state, CLI_SESSION);
      let playerAction: { charName: string; text: string } | null = null;
      if (upcoming) {
        const upcomingChar = state.characters.find((c) => c.name === upcoming);
        if (upcomingChar?.isPlayer === true) {
          let action: string;
          while (true) {
            action = await this.input.question(`[Você - ${upcoming}]: O que você tenta fazer? `);
            if (action.startsWith('/')) {
              await this.handleCliCommand(state, action);
              continue;
            }
            break;
          }
          playerAction = { charName: upcoming, text: action };
        } else {
          this.output.writeLine(`[Vez de ${upcoming}...]`);
        }
      }

      const started = await this.gameService.beginTurn(CLI_SESSION, state, playerAction);
      this.output.writeLine(`[${started.actor} tenta: ${started.actionText} (d20: ${started.diceRoll.roll})]`);

      let pending = started.reactionsPending;
      while (pending > 0) {
        const reaction = await this.gameService.reactNext(started.turnId, CLI_SESSION);
        if (!reaction.ignored) {
          this.output.writeLine(`[${reaction.who} reage: ${reaction.action}]`);
        }
        pending = reaction.reactionsPending;
      }

      const judged = await this.gameService.arbitrateTurn(started.turnId, CLI_SESSION);
      this.output.writeLine(`[Árbitro] ${judged.resolutionLine}`);
      const told = await this.gameService.narrateTurn(started.turnId, CLI_SESSION);
      this.output.writeLine('--------------------------------------------------');
      this.output.writeLine(told.narration);
      this.output.writeLine('--------------------------------------------------');

      const finished = await this.gameService.finishTurn(started.turnId, CLI_SESSION);
      state = finished.state;

      await this.repository.save(state);

      const continuar = await this.input.question('\nContinuar para o próximo turno? (s/n) ');
      if (continuar.toLowerCase() !== 's') {
        this.output.writeLine('\nJogo salvo no arquivo json. Até a próxima aventura!');
        break;
      }
    }

    this.input.close();
  }

  public async handleCliCommand(state: GameState, commandText: string): Promise<void> {
    const parts = commandText.trim().split(' ');
    const command = parts[0]!.toLowerCase();
    const args = parts.slice(1);

    if (command === '/observe') {
      const observeText = args.join(' ').trim();
      if (!observeText) {
        this.output.writeLine('Uso: /observe <o que você deseja observar ou detalhar da cena>');
        return;
      }
      const playerChar = state.characters.find((c) => c.isPlayer && (!c.status || c.status === 'active'));
      const charName = playerChar?.name ?? 'Jogador';

      this.output.writeLine(`\n[Observação] ${charName} examina a cena...`);
      const observation = await this.gameService.recordObservation(state, observeText, charName);
      this.output.writeLine('--------------------------------------------------');
      this.output.writeLine(observation);
      this.output.writeLine('--------------------------------------------------');
      return;
    }

    if (command === '/narrate') {
      const narrateText = args.join(' ').trim();
      if (!narrateText) {
        this.output.writeLine('Uso: /narrate <o que você declara que acontece na cena>');
        return;
      }
      const playerChar = state.characters.find((c) => c.isPlayer && (!c.status || c.status === 'active'));
      const charName = playerChar?.name ?? 'Jogador';

      this.output.writeLine(`\n[Narração Declarada] ${charName} declara a cena...`);
      const narration = await this.gameService.recordPlayerNarration(state, narrateText, charName);
      this.output.writeLine('--------------------------------------------------');
      this.output.writeLine(narration);
      this.output.writeLine('--------------------------------------------------');
      return;
    }

    if (command === '/extract-char') {
      this.output.writeLine('\n[LLM] Extração interativa de ficha de personagem a partir do histórico.');
      const result = await this.adminCommandService.execute(state, {
        command,
        collectFields: async (_field, prompt) => this.input.question(prompt),
      });

      const payload = result.payload as { sheet?: Record<string, unknown> } | undefined;
      if (payload?.sheet) {
        const sheet = payload.sheet;
        this.output.writeLine('\n--- Ficha gerada pelo LLM ---');
        this.output.writeLine(`  Nome: ${String(sheet['name'] ?? '')}`);
        this.output.writeLine(`  Descrição: ${String(sheet['description'] ?? '')}`);
        this.output.writeLine(`  Personalidade: ${String(sheet['personality'] ?? '')}`);
        this.output.writeLine(`  Local: ${String(sheet['currentLocation'] ?? '')}`);

        const confirm = await this.input.question('\nAdicionar este personagem ao estado? (s/n): ');
        if (confirm.toLowerCase() === 's') {
          const addResult = await this.adminCommandService.execute(state, {
            command: '/add-char',
            fields: {
              name: sheet['name'],
              description: sheet['description'],
              personality: sheet['personality'],
              location: sheet['currentLocation'],
            },
          });
          state.characters = addResult.state.characters;
          this.output.writeLine(addResult.message);
        } else {
          this.output.writeLine('Operação cancelada.');
        }
      } else {
        this.output.writeLine(result.message);
      }
      return;
    }

    const result = await this.adminCommandService.execute(state, {
      command,
      args,
      collectFields: async (_field, prompt) => this.input.question(prompt),
    });

    state.characters = result.state.characters;
    if (result.state.locations) {
      state.locations = result.state.locations;
    }
    if (result.state.concepts) {
      state.concepts = result.state.concepts;
    }

    this.output.writeLine(result.message);
  }
}
