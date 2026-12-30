import { randomUUID } from 'crypto';
import type { GameState, GameSettings, NpcDecision, DiceRoll, GateChannel, TurnStep, TurnStreamEvent } from '../../domain/types.js';
import { DEFAULT_SETTINGS } from '../../domain/types.js';
import type { IOutputWriter, ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';
import { TurnStore, TurnError } from '../turn/TurnStore.js';
import { PostProcessQueue } from '../turn/PostProcessQueue.js';
import type { SessionScopeStore } from './SessionScopeStore.js';
import type { LlmService } from '../shared/LlmService.js';
import type { CharacterService } from '../characters/CharacterService.js';
import type { TurnService } from '../turn/TurnService.js';
import { WorldService } from '../world/WorldService.js';

const noopOutput: IOutputWriter = {
  write(_text: string): void {},
  writeLine(_text: string): void {},
  clear(): void {},
};

export interface GameServiceDeps {
  llmService?: LlmService | undefined;
  characterService?: CharacterService | undefined;
  worldService?: WorldService | undefined;
  orchestrator?: TurnService | undefined;
  scopeStore?: SessionScopeStore | undefined;
  postProcessQueue?: PostProcessQueue | undefined;
  settings?: Partial<GameSettings> | undefined;
  logger?: ILogger | undefined;
  output?: IOutputWriter | undefined;
}

export interface StartTurnResult {
  turnId: string;
  turnNumber: number;
  actor: string;
  actionText: string;
  diceRoll: DiceRoll;
  allowed: { who: string; channel: Exclude<GateChannel, 'none'> }[];
  denied: { who: string; why: string }[];
  reactionsPending: number;
  sceneDescription?: string | undefined;
}

export interface ReactTurnResult {
  turnId: string;
  who: string;
  action?: string | undefined;
  ignored: boolean;
  channel: Exclude<GateChannel, 'none'>;
  reactionsPending: number;
  reactionsDone: boolean;
}

export interface ArbiterTurnResult {
  turnId: string;
  outcome: 'success' | 'partial' | 'failure';
  reason: string;
  violent: boolean;
  resolutionLine: string;
}

export interface NarrateTurnResult {
  turnId: string;
  narration: string;
}

export interface FinishTurnResult {
  narrative: string;
  logicalResolution: string;
  npcDecisions: NpcDecision[];
  diceRolls: DiceRoll[];
  state: GameState;
  stepTrace: TurnStep[];
  nextActor: string | null;
  awaitingPlayer: boolean;
}

export class GameService {
  private settings: GameSettings;
  private readonly llmService?: LlmService | undefined;
  private readonly characterService?: CharacterService | undefined;
  private readonly worldService: WorldService;
  private readonly orchestrator?: TurnService | undefined;
  private readonly scopeStore?: SessionScopeStore | undefined;
  private readonly output: IOutputWriter;
  private readonly logger: ILogger;
  private readonly turnStore = new TurnStore();
  private readonly postProcessQueue: PostProcessQueue;
  /** Cursor da rotação automática: último ator por sessão (memória). */
  private readonly lastActorBySession = new Map<string, string>();

  constructor(deps: GameServiceDeps = {}) {
    this.llmService = deps.llmService;
    this.characterService = deps.characterService;
    this.orchestrator = deps.orchestrator;
    this.scopeStore = deps.scopeStore;
    this.output = deps.output ?? noopOutput;
    this.settings = { ...DEFAULT_SETTINGS, ...deps.settings };
    this.logger = deps.logger ?? nullLogger;
    this.postProcessQueue = deps.postProcessQueue ?? new PostProcessQueue(this.logger);
    this.worldService = deps.worldService ?? new WorldService(this.llmService!, this.logger);
  }

  public getPostProcessQueue(): PostProcessQueue {
    return this.postProcessQueue;
  }

  public async waitForCampaign(rootId?: string): Promise<void> {
    if (!rootId) return;
    await this.postProcessQueue.waitFor(rootId);
  }

  /**
   * Atualiza settings da campanha no escopo isolado do `rootId` (merge
   * síncrono copy-on-write, reconstruindo o grafo da campanha com o modelo
   * LLM correspondente). Sem `scopeStore` (CLI/testes), atualiza o snapshot local.
   */
  public updateSettings(rootId: string, partial: Partial<GameSettings>): void {
    if (this.scopeStore) {
      this.scopeStore.update(rootId, partial);
    } else {
      this.settings = { ...this.settings, ...partial };
      this.orchestrator?.updateSettings({ ...this.settings });
      this.llmService?.updateSettings({ ...this.settings });
    }
  }

  public getSettings(rootId?: string): Readonly<GameSettings> {
    if (rootId && this.scopeStore) {
      return this.scopeStore.getOrCreate(rootId, this.settings).settings;
    }
    return this.settings;
  }

  /** Retorna o `LlmService` isolado da campanha (ou o padrão quando sem escopo). */
  public getScopedLlmService(rootId?: string): LlmService | undefined {
    return this.resolveScope(rootId).llmService;
  }

  private resolveScope(rootId?: string): {
    settings: GameSettings;
    orchestrator?: TurnService;
    llmService?: LlmService;
    characterService?: CharacterService;
  } {
    if (rootId && this.scopeStore) {
      const scope = this.scopeStore.getOrCreate(rootId, this.settings);
      const orchestrator = scope.graph?.orchestrator ?? this.orchestrator;
      const llmService = scope.graph?.llmService ?? this.llmService;
      const characterService = scope.graph?.characterService ?? this.characterService;
      return {
        settings: scope.settings,
        ...(orchestrator ? { orchestrator } : {}),
        ...(llmService ? { llmService } : {}),
        ...(characterService ? { characterService } : {}),
      };
    }
    return {
      settings: this.settings,
      ...(this.orchestrator ? { orchestrator: this.orchestrator } : {}),
      ...(this.llmService ? { llmService: this.llmService } : {}),
      ...(this.characterService ? { characterService: this.characterService } : {}),
    };
  }

  private requireScopeOrchestrator(scope: { orchestrator?: TurnService }): TurnService {
    if (!scope.orchestrator) {
      throw new Error('TurnService não injetado no GameService.');
    }
    return scope.orchestrator;
  }

  public getTurnStore(): TurnStore {
    return this.turnStore;
  }

  /**
   * Propaga o cursor de rotação para o checkpoint filho: cada `finish`
   * (e `observe`/`narrate`) gera um sessionId novo, mas a campanha é a mesma.
   */
  public carryRotation(fromSessionId: string, toSessionId: string): void {
    if (fromSessionId === toSessionId) return;
    const last = this.lastActorBySession.get(fromSessionId);
    if (last !== undefined) this.lastActorBySession.set(toSessionId, last);
    this.scopeStore?.inherit(toSessionId, fromSessionId);
  }

  /**
   * Rotação automática do ator: próximo ativo após o último que agiu
   * (ordem players → NPCs). Sem cursor ou sem o nome no roster ⇒ primeiro.
   */
  public nextActorName(state: GameState, sessionId: string, rootId?: string): string | null {
    const orchestrator = this.requireScopeOrchestrator(this.resolveScope(rootId));
    const ordered = orchestrator.spotlightOrder(
      state.characters.filter((c) => !c.status || c.status === 'active'),
    );
    if (ordered.length === 0) return null;
    const last = this.lastActorBySession.get(sessionId);
    if (!last) return ordered[0]!.name;
    const idx = ordered.findIndex((c) => c.name.toLowerCase() === last.toLowerCase());
    return ordered[(idx + 1) % ordered.length]!.name;
  }

  /**
   * Fase `start`: escolhe o ator (ação do jogador ou próximo da rotação),
   * resolve a ação (NPC = 1 LLM), rola o dado e roda o gate (1 LLM).
   * Sem `playerAction` e com jogador na vez ⇒ 409 `AWAITING_PLAYER`.
   */
  public async beginTurn(
    sessionId: string,
    state: GameState,
    playerAction: { charName: string; text: string } | null,
    rootId?: string,
  ): Promise<StartTurnResult> {
    await this.waitForCampaign(rootId);
    // Marcação síncrona antes do primeiro await impede intercalação de 2 starts concorrentes.
    this.turnStore.tryMarkStarting(sessionId);
    try {
      const scope = this.resolveScope(rootId);
      const orchestrator = this.requireScopeOrchestrator(scope);
      const scopeLlm = scope.llmService;
      const turnLog = this.logger.child({ turnNumber: state.turnNumber });
      turnLog.info('[beginTurn iniciado]');

      const workingState: GameState = structuredClone(state);
      const roster = orchestrator.activeRoster(workingState);

      let actor = playerAction
        ? (roster.find((c) => c.name.toLowerCase() === playerAction.charName.toLowerCase())
          ?? roster.find((c) => c.isPlayer === true))
        : undefined;
      if (!playerAction) {
        const nextName = this.nextActorName(workingState, sessionId, rootId);
        if (!nextName) {
          throw new TurnError('NO_ACTORS', 'Nenhum personagem ativo disponível para agir.');
        }
        actor = roster.find((c) => c.name === nextName);
        if (actor?.isPlayer === true) {
          throw new TurnError('AWAITING_PLAYER', `Vez do jogador '${actor.name}'.`, undefined, {
            nextActor: actor.name,
            awaitingPlayer: true,
          });
        }
      }
      if (!actor) {
        throw new TurnError('NO_ACTORS', 'Nenhum personagem ativo disponível para agir.');
      }

      const existing = this.turnStore.getOpenBySession(sessionId);
      if (existing) {
        throw new TurnError(
          'TURN_IN_PROGRESS',
          `Sessão '${sessionId}' já possui turno aberto '${existing.turnId}'.`,
          existing.turnId,
        );
      }

      let sceneDescription: string | undefined;
      const actorLocation = actor.currentLocation;
      if (actorLocation && actorLocation !== workingState.lastSceneLocation) {
        this.output.writeLine(`[Cenário] Novo local detectado: ${actorLocation}. Gerando descrição...`);
        sceneDescription = await scopeLlm!.generateSceneDescription(workingState, actorLocation);
        workingState.lastSceneLocation = actorLocation;
      }

      const actions = new Map<string, string>();
      if (playerAction) actions.set(actor.name, playerAction.text);
      const started = await orchestrator.startAction(workingState, actor, actions, this.output);
      const turnId = randomUUID();
      const phase = started.ordered.length > 0 ? 'awaiting_reactions' : 'awaiting_arbiter';
      this.turnStore.begin({
        turnId,
        sessionId,
        turnNumber: workingState.turnNumber,
        status: 'open',
        phase,
        actorName: actor.name,
        actorWhere: started.actorWhere,
        ...(playerAction ? { playerText: playerAction.text } : {}),
        actionText: started.text,
        actionReasoning: started.reasoning,
        diceRoll: started.diceRoll,
        action: started.action,
        allowed: started.ordered,
        denied: started.denied,
        reactionCursor: 0,
        reacted: [],
        ignored: [],
        priorLines: [`${actor.name}: ${started.text}`],
        unexpectedEvent: Math.random() < scope.settings.unexpectedEventChance,
        ...(sceneDescription !== undefined ? { sceneDescription } : {}),
        workingState,
        createdAt: Date.now(),
      });

      turnLog.info('[beginTurn concluído]', { turnId, actor: actor.name, reactions: started.ordered.length });
      return {
        turnId,
        turnNumber: workingState.turnNumber,
        actor: actor.name,
        actionText: started.text,
        diceRoll: started.diceRoll,
        allowed: started.ordered.map((r) => ({ who: r.who, channel: r.channel })),
        denied: started.denied.map((r) => ({ who: r.who, why: r.why })),
        reactionsPending: started.ordered.length,
        ...(sceneDescription !== undefined ? { sceneDescription } : {}),
      };
    } finally {
      this.turnStore.clearStarting(sessionId);
    }
  }

  /** Fase `react`: resolve o próximo reator da fila (1 LLM por chamada). */
  public async reactNext(turnId: string, sessionId: string, rootId?: string): Promise<ReactTurnResult> {
    const { turn: active, ruling, index } = this.turnStore.tryClaimReaction(turnId, sessionId);
    const orchestrator = this.requireScopeOrchestrator(this.resolveScope(rootId));
    const workingState = active.workingState!;
    const reactor = workingState.characters.find((c) => c.name === ruling.who);
    let ignored: boolean;
    let action = '';
    let reasoning = '';
    try {
      if (reactor && (!reactor.status || reactor.status === 'active')) {
        const result = await orchestrator.resolveReaction(
          workingState, reactor, active.priorLines, active.action, ruling.channel, this.output,
        );
        ignored = result.ignored;
        action = result.action;
        reasoning = result.reasoning;
      } else {
        ignored = true;
      }
    } catch (err) {
      this.logger.warn('[React] erro inesperado, seguindo sem o reator', {
        turnId, who: ruling.who, error: err instanceof Error ? err.message : String(err),
      });
      ignored = true;
    }

    active.reactionSlots![index] = ignored
      ? { ignored: true as const, who: ruling.who }
      : { who: ruling.who, action, reasoning, channel: ruling.channel };
    active.pendingReactions = (active.pendingReactions ?? 1) - 1;

    const head = active.priorLines[0] ?? `${active.actorName}: ${active.actionText}`;
    const reacted: { who: string; action: string; reasoning: string; channel: Exclude<GateChannel, 'none'> }[] = [];
    const ignoredList: string[] = [];
    const lines = [head];
    for (const slot of active.reactionSlots ?? []) {
      if (!slot) continue;
      if ('ignored' in slot) {
        ignoredList.push(slot.who);
      } else {
        reacted.push({ who: slot.who, action: slot.action, reasoning: slot.reasoning, channel: slot.channel });
        lines.push(`${slot.who}: ${slot.action}`);
      }
    }
    active.reacted = reacted;
    active.ignored = ignoredList;
    active.priorLines = lines;

    const reactionsPending = active.allowed.length - active.reactionCursor;
    const reactionsDone = reactionsPending <= 0 && (active.pendingReactions ?? 0) <= 0;
    if (reactionsDone) active.phase = 'awaiting_arbiter';

    return {
      turnId,
      who: ruling.who,
      ...(ignored ? {} : { action }),
      ignored,
      channel: ruling.channel,
      reactionsPending,
      reactionsDone,
    };
  }

  /** Fase `arbiter`: julga a ação + reações e aplica a regra do dado. */
  public async arbitrateTurn(turnId: string, sessionId: string, rootId?: string): Promise<ArbiterTurnResult> {
    const active = this.turnStore.requireOpen(turnId, sessionId);
    if (active.phase !== 'awaiting_arbiter') {
      throw new TurnError('OUT_OF_ORDER', `Turno '${turnId}' não aguarda árbitro (fase: ${active.phase}).`, turnId);
    }
    const orchestrator = this.requireScopeOrchestrator(this.resolveScope(rootId));
    const resolution = await orchestrator.arbitrateAction(
      active.workingState!,
      active.action,
      active.reacted.map((r) => ({ actor: r.who, text: r.action })),
      active.diceRoll.roll,
    );
    const resolutionLine = orchestrator.renderResolutionLine(active.actorName, active.actionText, resolution);
    active.resolution = resolution;
    active.resolutionLine = resolutionLine;
    active.phase = 'awaiting_narrate';
    return { turnId, outcome: resolution.outcome, reason: resolution.reason, violent: resolution.violent, resolutionLine };
  }

  /** Fase `narrate`: 1-2 parágrafos sobre o fato julgado. */
  public async narrateTurn(turnId: string, sessionId: string, rootId?: string): Promise<NarrateTurnResult> {
    const active = this.turnStore.requireOpen(turnId, sessionId);
    if (active.phase !== 'awaiting_narrate' || !active.resolution) {
      throw new TurnError('OUT_OF_ORDER', `Turno '${turnId}' não aguarda narração (fase: ${active.phase}).`, turnId);
    }
    const orchestrator = this.requireScopeOrchestrator(this.resolveScope(rootId));
    const actionLine = `${active.actorName} tenta: ${active.actionText} (d20: ${active.diceRoll.roll})`;
    const narration = await orchestrator.narrateAction(
      active.workingState!, actionLine, active.resolution, active.unexpectedEvent,
    );
    active.narration = narration;
    active.phase = 'awaiting_finish';
    this.output.writeLine(narration);
    return { turnId, narration };
  }

  /** Fase `narrate` em streaming: emite cada token à medida que o Narrador gera. */
  public async narrateTurnStream(
    turnId: string,
    sessionId: string,
    rootId: string | undefined,
    onToken?: (token: string) => void,
    signal?: AbortSignal,
  ): Promise<NarrateTurnResult> {
    const active = this.turnStore.requireOpen(turnId, sessionId);
    if (active.phase !== 'awaiting_narrate' || !active.resolution) {
      throw new TurnError('OUT_OF_ORDER', `Turno '${turnId}' não aguarda narração (fase: ${active.phase}).`, turnId);
    }
    const orchestrator = this.requireScopeOrchestrator(this.resolveScope(rootId));
    const actionLine = `${active.actorName} tenta: ${active.actionText} (d20: ${active.diceRoll.roll})`;
    const narration = await orchestrator.narrateActionStream(
      active.workingState!,
      actionLine,
      active.resolution,
      active.unexpectedEvent,
      onToken,
      signal,
    );
    active.narration = narration;
    active.phase = 'awaiting_finish';
    this.output.writeLine(narration);
    return { turnId, narration };
  }

  /**
   * Orquestração server-driven completa de 1 turno via stream SSE (aguarda pós-processamento).
   */
  public async runTurnStream(
    sessionId: string,
    state: GameState,
    playerAction: { charName: string; text: string } | null,
    rootId: string | undefined,
    emit: (event: TurnStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<FinishTurnResult | null> {
    const outcome = await this.runTurnStreamImmediate(sessionId, state, playerAction, rootId, emit, signal);
    if (!outcome) return null;
    const syncedState = await outcome.runPostProcess();
    return { ...outcome.result, state: syncedState };
  }

  /**
   * Orquestração SSE com "Read While Extracting": entrega `turn:committed` imediatamente após
   * o Narrador terminar e devolve um callback `runPostProcess` para rodar extratores + memória
   * em background via `PostProcessQueue`.
   */
  public async runTurnStreamImmediate(
    sessionId: string,
    state: GameState,
    playerAction: { charName: string; text: string } | null,
    rootId: string | undefined,
    emit: (event: TurnStreamEvent) => void,
    signal?: AbortSignal,
  ): Promise<{ result: FinishTurnResult; runPostProcess: () => Promise<GameState> } | null> {
    let turnId: string | undefined;
    const checkAborted = (): boolean => {
      if (!signal?.aborted) return false;
      if (turnId) {
        const existing = this.turnStore.get(turnId);
        if (existing && existing.status === 'open') {
          this.turnStore.cancel(turnId);
        }
        emit({ event: 'turn:cancelled', data: { turnId, reason: 'client_aborted' } });
      }
      return true;
    };

    try {
      const started = await this.beginTurn(sessionId, state, playerAction, rootId);
      turnId = started.turnId;
      if (checkAborted()) return null;

      emit({ event: 'turn:started', data: { sessionId, ...started } });

      let pending = started.reactionsPending;
      while (pending > 0) {
        if (checkAborted()) return null;
        const reaction = await this.reactNext(turnId, sessionId, rootId);
        pending = reaction.reactionsPending;
        if (checkAborted()) return null;
        emit({ event: 'turn:reaction', data: { sessionId, ...reaction } });
      }

      if (checkAborted()) return null;
      const judged = await this.arbitrateTurn(turnId, sessionId, rootId);
      if (checkAborted()) return null;
      emit({ event: 'turn:arbiter', data: { sessionId, ...judged } });

      if (checkAborted()) return null;
      const activeTurnId = turnId;
      const told = await this.narrateTurnStream(
        activeTurnId,
        sessionId,
        rootId,
        (token) => {
          if (!signal?.aborted) {
            emit({ event: 'narrative:delta', data: { turnId: activeTurnId, token } });
          }
        },
        signal,
      );
      if (checkAborted()) return null;
      emit({ event: 'narrative:done', data: { turnId: activeTurnId, narration: told.narration } });

      if (checkAborted()) return null;
      return this.finishTurnImmediate(activeTurnId, sessionId, rootId);
    } catch (err) {
      if (signal?.aborted) {
        if (turnId) {
          const existing = this.turnStore.get(turnId);
          if (existing && existing.status === 'open') {
            this.turnStore.cancel(turnId);
          }
          emit({ event: 'turn:cancelled', data: { turnId, reason: 'client_aborted' } });
        }
        return null;
      }
      if (turnId) {
        const existing = this.turnStore.get(turnId);
        if (existing && existing.status === 'open') {
          this.turnStore.cancel(turnId);
        }
      }
      throw err;
    }
  }

  /**
   * Commit imediato (sem extratores/sumarização bloqueantes): devolve o estado pronto para leitura
   * + função `runPostProcess()` que executa extratores, memória factual e atualização de contexto.
   */
  public finishTurnImmediate(
    turnId: string,
    sessionId: string,
    rootId?: string,
  ): { result: FinishTurnResult; runPostProcess: () => Promise<GameState> } {
    const active = this.turnStore.tryClaimCommit(turnId, sessionId);
    const resolution = active.resolution;
    const narrationForCommit = active.narration;
    if (!resolution || narrationForCommit === undefined) {
      this.turnStore.clearCommit(turnId);
      throw new TurnError('OUT_OF_ORDER', `Turno '${turnId}' não está pronto para commit (fase: ${active.phase}).`, turnId);
    }
    const scope = this.resolveScope(rootId);
    const postLlm = scope.llmService ?? this.llmService;
    if (!postLlm) {
      this.turnStore.clearCommit(turnId);
      throw new Error('LlmService não injetado no GameService.');
    }

    const orchestrator = this.requireScopeOrchestrator(scope);
    const workingState = active.workingState!;
    const commitInput = {
      actorName: active.actorName,
      actionText: active.actionText,
      reactions: active.reacted.map((r) => ({ who: r.who, action: r.action })),
      resolution,
      actorWhere: active.actorWhere,
      narration: narrationForCommit,
      ...(active.sceneDescription !== undefined ? { sceneDescription: active.sceneDescription } : {}),
      gate: {
        allowed: active.allowed.map((r) => ({ who: r.who, channel: r.channel })),
        denied: active.denied.map((r) => ({ who: r.who, why: r.why })),
      },
      reacted: active.reacted.map((r) => r.who),
      ignored: active.ignored,
    };

    const immediate = orchestrator.commitImmediate(workingState, commitInput);
    const narrative = active.sceneDescription
      ? `${active.sceneDescription}\n\n${narrationForCommit}`
      : narrationForCommit;
    const success = resolution.outcome !== 'failure';
    const npcDecisions: NpcDecision[] = [];
    const actorChar = workingState.characters.find((c) => c.name === active.actorName);
    if (actorChar && !actorChar.isPlayer) {
      npcDecisions.push({
        characterName: active.actorName,
        action: active.actionText,
        reasoning: active.actionReasoning,
        success,
      });
    }
    for (const reaction of active.reacted) {
      const reactor = workingState.characters.find((c) => c.name === reaction.who);
      if (reactor && !reactor.isPlayer) {
        npcDecisions.push({ characterName: reaction.who, action: reaction.action, reasoning: reaction.reasoning, success });
      }
    }

    const turnNumberForHistory = workingState.turnNumber;
    workingState.history.push(`Turno ${turnNumberForHistory}: ${narrative}`);
    workingState.turnNumber++;

    this.lastActorBySession.set(sessionId, active.actorName);
    const nextActor = this.nextActorName(workingState, sessionId, rootId);
    const nextChar = nextActor
      ? workingState.characters.find((c) => c.name === nextActor)
      : undefined;
    this.turnStore.finish(turnId);

    const immediateSnapshot = structuredClone(workingState);
    const memoryWindowSize = scope.settings.memoryWindowSize;

    const runPostProcess = async (): Promise<GameState> => {
      const postState = structuredClone(immediateSnapshot);
      // Ajusta temporariamente o turnNumber para que extratores/eventos registrem no turno recém-narrado
      const nextTurnNumber = postState.turnNumber;
      postState.turnNumber = turnNumberForHistory;
      await orchestrator.runPostProcessing(postState, commitInput, immediate.violentHits);
      postState.turnNumber = nextTurnNumber;

      if (postState.history.length > memoryWindowSize) {
        const excessCount = postState.history.length - memoryWindowSize;
        const oldestTurns = postState.history.slice(0, excessCount);
        try {
          postState.longTermSummary = await postLlm.summarizeMemory(
            postState.longTermSummary,
            oldestTurns,
            turnNumberForHistory,
          );
          postState.history = postState.history.slice(excessCount);
        } catch (err) {
          this.logger.warn('[PostProcess] summarizeMemory falhou', {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }

      try {
        postState.worldContext = await postLlm.updateWorldContext(
          postState.worldContext,
          narrative,
          turnNumberForHistory,
        );
      } catch (err) {
        this.logger.warn('[PostProcess] updateWorldContext falhou', {
          error: err instanceof Error ? err.message : String(err),
        });
      }

      return postState;
    };

    return {
      result: {
        narrative,
        logicalResolution: immediate.resolutionLine,
        npcDecisions,
        diceRolls: [active.diceRoll],
        state: immediateSnapshot,
        stepTrace: [immediate.trace],
        nextActor,
        awaitingPlayer: nextChar?.isPlayer === true,
      },
      runPostProcess,
    };
  }

  /**
   * Fase `finish` (commit): mutações + cena + memória + `history/summary/
   * worldContext` + `turnNumber++`. Só aqui o estado é definitivo.
   */
  public async finishTurn(turnId: string, sessionId: string, rootId?: string): Promise<FinishTurnResult> {
    const active = this.turnStore.tryClaimCommit(turnId, sessionId);
    const resolution = active.resolution;
    const narrationForCommit = active.narration;
    if (!resolution || narrationForCommit === undefined) {
      throw new TurnError('OUT_OF_ORDER', `Turno '${turnId}' não está pronto para commit (fase: ${active.phase}).`, turnId);
    }
    const scope = this.resolveScope(rootId);
    const postLlm = scope.llmService ?? this.llmService;
    if (!postLlm) {
      throw new Error('LlmService não injetado no GameService.');
    }
    try {
      const orchestrator = this.requireScopeOrchestrator(scope);
      const workingState = active.workingState!;
      const turnLog = this.logger.child({ turnNumber: workingState.turnNumber });
      const committed = await orchestrator.commitTurn(workingState, {
        actorName: active.actorName,
        actionText: active.actionText,
        reactions: active.reacted.map((r) => ({ who: r.who, action: r.action })),
        resolution,
        actorWhere: active.actorWhere,
        narration: narrationForCommit,
        ...(active.sceneDescription !== undefined ? { sceneDescription: active.sceneDescription } : {}),
        gate: {
          allowed: active.allowed.map((r) => ({ who: r.who, channel: r.channel })),
          denied: active.denied.map((r) => ({ who: r.who, why: r.why })),
        },
        reacted: active.reacted.map((r) => r.who),
        ignored: active.ignored,
      });

      const narrative = active.sceneDescription
        ? `${active.sceneDescription}\n\n${narrationForCommit}`
        : narrationForCommit;
      const success = resolution.outcome !== 'failure';
      const npcDecisions: NpcDecision[] = [];
      const actorChar = workingState.characters.find((c) => c.name === active.actorName);
      if (actorChar && !actorChar.isPlayer) {
        npcDecisions.push({
          characterName: active.actorName,
          action: active.actionText,
          reasoning: active.actionReasoning,
          success,
        });
      }
      for (const reaction of active.reacted) {
        const reactor = workingState.characters.find((c) => c.name === reaction.who);
        if (reactor && !reactor.isPlayer) {
          npcDecisions.push({ characterName: reaction.who, action: reaction.action, reasoning: reaction.reasoning, success });
        }
      }

      await this.applyTurnPostProcessing(workingState, narrative, postLlm, scope.settings.memoryWindowSize);

      this.lastActorBySession.set(sessionId, active.actorName);
      const nextActor = this.nextActorName(workingState, sessionId, rootId);
      const nextChar = nextActor
        ? workingState.characters.find((c) => c.name === nextActor)
        : undefined;
      this.turnStore.finish(turnId);
      turnLog.info('[finishTurn concluído]', { turnId, actor: active.actorName });
      return {
        narrative,
        logicalResolution: committed.resolutionLine,
        npcDecisions,
        diceRolls: [active.diceRoll],
        state: workingState,
        stepTrace: [committed.trace],
        nextActor,
        awaitingPlayer: nextChar?.isPlayer === true,
      };
    } catch (err) {
      this.turnStore.clearCommit(turnId);
      throw err;
    }
  }

  /** Progresso + acumulados parciais (resume após F5). */
  public getTurnStatus(turnId: string, sessionId: string): {
    turnId: string; status: string; phase: string; actor: string; actionText: string;
    diceRoll: DiceRoll; reactionsPending: number;
    reacted: { who: string; action: string }[]; ignored: string[];
    resolutionLine?: string | undefined; narration?: string | undefined;
  } {
    const turn = this.turnStore.get(turnId);
    if (!turn) throw new TurnError('TURN_NOT_FOUND', `Turno '${turnId}' não encontrado.`, turnId);
    if (turn.sessionId !== sessionId) {
      throw new TurnError('SESSION_MISMATCH', `Turno '${turnId}' não pertence à sessão.`, turnId);
    }
    return {
      turnId,
      status: turn.status,
      phase: turn.phase,
      actor: turn.actorName,
      actionText: turn.actionText,
      diceRoll: turn.diceRoll,
      reactionsPending: turn.allowed.length - turn.reactionCursor,
      reacted: turn.reacted.map((r) => ({ who: r.who, action: r.action })),
      ignored: [...turn.ignored],
      ...(turn.resolutionLine !== undefined ? { resolutionLine: turn.resolutionLine } : {}),
      ...(turn.narration !== undefined ? { narration: turn.narration } : {}),
    };
  }

  public cancelTurn(turnId: string, sessionId: string): void {
    const turn = this.turnStore.get(turnId);
    if (!turn) throw new TurnError('TURN_NOT_FOUND', `Turno '${turnId}' não encontrado.`, turnId);
    if (turn.sessionId !== sessionId) {
      throw new TurnError('SESSION_MISMATCH', `Turno '${turnId}' não pertence à sessão.`, turnId);
    }
    this.turnStore.cancel(turnId);
    this.logger.info('[cancelTurn]', { turnId });
  }

  private async applyTurnPostProcessing(
    state: GameState,
    narrative: string,
    llm: Pick<LlmService, 'summarizeMemory' | 'updateWorldContext'>,
    memoryWindowSize: number,
  ): Promise<void> {
    state.history.push(`Turno ${state.turnNumber}: ${narrative}`);

    if (state.history.length > memoryWindowSize) {
      this.output.writeLine('\n[Motor] Sumarizando memórias antigas...');
      const excessCount = state.history.length - memoryWindowSize;
      const oldestTurns = state.history.slice(0, excessCount);
      state.longTermSummary = await llm.summarizeMemory(state.longTermSummary, oldestTurns, state.turnNumber);
      state.history = state.history.slice(excessCount);
    }

    this.output.writeLine('\n[Motor] Atualizando contexto do mundo...');
    state.worldContext = await llm.updateWorldContext(state.worldContext, narrative, state.turnNumber);
    state.turnNumber++;
  }

  /**
   * Gera uma observação/detalhamento da cena e a registra no histórico,
   * contando para o limite de sumarização, mas sem avançar o turno.
   */
  public async recordObservation(state: GameState, request: string, characterName?: string, rootId?: string): Promise<string> {
    await this.waitForCampaign(rootId);
    const scope = this.resolveScope(rootId);
    const llm = scope.llmService ?? this.llmService;
    if (!llm) {
      throw new Error('LlmService não injetado no GameService.');
    }
    const observation = await llm.generateObservation(state, request, characterName);
    state.history.push(`Observação (Turno ${state.turnNumber}): ${observation}`);

    if (state.history.length > scope.settings.memoryWindowSize) {
      const excessCount = state.history.length - scope.settings.memoryWindowSize;
      const oldestTurns = state.history.slice(0, excessCount);
      state.longTermSummary = await llm.summarizeMemory(state.longTermSummary, oldestTurns, state.turnNumber);
      state.history = state.history.slice(excessCount);
    }

    return observation;
  }

  /**
   * Processa uma NARRAÇÃO DECLARADA do jogador: o LLM narra respeitando
   * fielmente a declaração e resolve o estado do mundo sem avançar o turno.
   */
  public async recordPlayerNarration(state: GameState, request: string, characterName?: string, rootId?: string): Promise<string> {
    await this.waitForCampaign(rootId);
    const scope = this.resolveScope(rootId);
    const llm = scope.llmService ?? this.llmService;
    if (!llm) {
      throw new Error('LlmService não injetado no GameService.');
    }
    const narration = await llm.generatePlayerNarration(state, request, characterName);
    state.history.push(`Narração (Turno ${state.turnNumber}): ${narration}`);

    this.output.writeLine('\n[Motor] Analisando narrativa para atualizar estado de RPG...');
    const stateWithUpdates = await this.worldService.applyAutomaticStateUpdates(state, narration);
    state.characters = stateWithUpdates.characters;
    if (stateWithUpdates.locations !== undefined) {
      state.locations = stateWithUpdates.locations;
    }

    if (state.history.length > scope.settings.memoryWindowSize) {
      this.output.writeLine('\n[Motor] Sumarizando memórias antigas...');
      const excessCount = state.history.length - scope.settings.memoryWindowSize;
      const oldestTurns = state.history.slice(0, excessCount);
      state.longTermSummary = await llm.summarizeMemory(state.longTermSummary, oldestTurns, state.turnNumber);
      state.history = state.history.slice(excessCount);
    }

    this.output.writeLine('\n[Motor] Atualizando contexto do mundo...');
    state.worldContext = await llm.updateWorldContext(state.worldContext, narration, state.turnNumber);

    this.output.writeLine('[Motor] Extraindo localizações dos personagens...');
    const locations = await llm.extractCharacterLocations(state, narration);
    if (Object.keys(locations).length > 0) {
      for (const char of state.characters) {
        const loc = locations[char.name];
        if (loc) {
          char.currentLocation = loc;
        }
      }
    }

    return narration;
  }
}
