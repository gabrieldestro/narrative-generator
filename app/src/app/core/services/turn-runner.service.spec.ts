import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Subject, of, throwError } from 'rxjs';
import { TurnRunnerService } from './turn-runner.service';
import { GameStateService } from './game-state.service';
import { ApiService } from './api.service';
import { LoggingService } from './logging.service';
import type { GameState } from '../models/game-state.model';
import type {
  StartTurnResponse,
  ReactTurnResponse,
  ArbiterTurnResponse,
  TurnNarrateResponse,
  TurnResponse,
} from '../models/api-payloads.model';

function makeState(turnNumber = 1): GameState {
  return {
    narrativeStyle: 'Fantasia',
    writingStyle: 'Épico',
    worldContext: 'Masmorra',
    turnNumber,
    history: ['Narrativa Inicial: Entrada.'],
    characters: [
      { id: '1', name: 'Darian', description: 'Herói', personality: 'Bravo', isPlayer: true, status: 'active' },
      { id: '2', name: 'Elara', description: 'Maga', personality: 'Calma', isPlayer: false, status: 'active' },
    ],
    locations: [],
  };
}

function makeStart(turnId: string, actor: string, reactionsPending: number): StartTurnResponse {
  return {
    sessionId: 'sess-1',
    turnId,
    turnNumber: 1,
    actor,
    actionText: 'avança',
    diceRoll: { characterName: actor, roll: 14 },
    allowed: reactionsPending > 0 ? [{ who: 'Elara', channel: 'saw' }] : [],
    denied: [],
    reactionsPending,
  };
}

function makeFinish(sessionId: string, awaitingPlayer: boolean, turnNumber = 2): TurnResponse {
  return {
    sessionId,
    narrative: 'A cena avança.',
    logicalResolution: 'Sucesso',
    npcDecisions: [],
    diceRolls: [],
    stepTrace: [],
    nextActor: awaitingPlayer ? 'Darian' : 'Elara',
    awaitingPlayer,
    updatedState: makeState(turnNumber),
  };
}

describe('TurnRunnerService', () => {
  let service: TurnRunnerService;
  let gameState: GameStateService;
  let apiSpy: jasmine.SpyObj<ApiService>;
  let routerSpy: jasmine.SpyObj<Router>;
  let snackBarSpy: jasmine.SpyObj<MatSnackBar>;
  let logSpy: jasmine.SpyObj<LoggingService>;

  beforeEach(() => {
    apiSpy = jasmine.createSpyObj<ApiService>('ApiService', [
      'startTurn',
      'reactTurn',
      'arbiterTurn',
      'narrateTurnPhase',
      'finishTurn',
      'cancelTurn',
      'observeTurn',
      'narrateTurn',
    ]);
    routerSpy = jasmine.createSpyObj<Router>('Router', ['navigate']);
    snackBarSpy = jasmine.createSpyObj<MatSnackBar>('MatSnackBar', ['open']);
    logSpy = jasmine.createSpyObj<LoggingService>('LoggingService', ['debug', 'info', 'warn', 'error']);

    TestBed.configureTestingModule({
      providers: [
        TurnRunnerService,
        GameStateService,
        { provide: ApiService, useValue: apiSpy },
        { provide: Router, useValue: routerSpy },
        { provide: MatSnackBar, useValue: snackBarSpy },
        { provide: LoggingService, useValue: logSpy },
      ],
    });

    service = TestBed.inject(TurnRunnerService);
    gameState = TestBed.inject(GameStateService);
    gameState.setGameState('sess-1', makeState(1));
    apiSpy.cancelTurn.and.returnValue(of({ cancelled: true }));
  });

  it('should execute full phased player turn with reactions and auto-advance NPC turn', async () => {
    apiSpy.startTurn.and.returnValues(
      of(makeStart('turn-player', 'Darian', 1)),
      of(makeStart('turn-npc', 'Elara', 0)),
    );
    const reactRes: ReactTurnResponse = {
      sessionId: 'sess-1',
      turnId: 'turn-player',
      who: 'Elara',
      action: 'prepara magia',
      ignored: false,
      channel: 'saw',
      reactionsPending: 0,
      reactionsDone: true,
    };
    apiSpy.reactTurn.and.returnValue(of(reactRes));
    const arbiterRes: ArbiterTurnResponse = {
      sessionId: 'sess-1',
      turnId: 'turn-player',
      outcome: 'success',
      reason: 'Boa rolagem',
      violent: false,
      resolutionLine: 'Sucesso: avança.',
    };
    apiSpy.arbiterTurn.and.returnValue(of(arbiterRes));
    const narrateRes: TurnNarrateResponse = {
      sessionId: 'sess-1',
      turnId: 'turn-player',
      narration: 'Darian avança pela masmorra.',
    };
    apiSpy.narrateTurnPhase.and.returnValue(of(narrateRes));
    apiSpy.finishTurn.and.returnValues(
      of(makeFinish('sess-2', false, 2)),
      of(makeFinish('sess-3', true, 3)),
    );

    let playerCommitted = false;
    const ok = await service.submitPlayerTurn(
      { actionType: 'free', actionIntent: 'neutral', playerText: 'Avanço', characterName: 'Darian' },
      () => (playerCommitted = true),
    );

    expect(ok).toBe(true);
    expect(playerCommitted).toBe(true);
    expect(apiSpy.startTurn).toHaveBeenCalledTimes(2);
    expect(apiSpy.reactTurn).toHaveBeenCalledTimes(1);
    expect(apiSpy.arbiterTurn).toHaveBeenCalledTimes(2);
    expect(apiSpy.narrateTurnPhase).toHaveBeenCalledTimes(2);
    expect(apiSpy.finishTurn).toHaveBeenCalledTimes(2);
    expect(routerSpy.navigate).toHaveBeenCalledWith(['/game', 'sess-2'], { replaceUrl: true });
    expect(routerSpy.navigate).toHaveBeenCalledWith(['/game', 'sess-3'], { replaceUrl: true });
    expect(gameState.isLoading()).toBe(false);
    expect(gameState.sessionId()).toBe('sess-3');
  });

  it('should prevent double submission while loading', async () => {
    gameState.isLoading.set(true);

    const ok = await service.submitPlayerTurn({
      actionType: 'free',
      actionIntent: 'neutral',
      playerText: 'Clique duplo',
    });

    expect(ok).toBe(false);
    expect(apiSpy.startTurn).not.toHaveBeenCalled();
  });

  it('should cancel before arbiter if cancelled during react phase', async () => {
    const react$ = new Subject<ReactTurnResponse>();
    apiSpy.startTurn.and.returnValue(of(makeStart('turn-1', 'Darian', 1)));
    apiSpy.reactTurn.and.returnValue(react$.asObservable());

    const submitPromise = service.submitPlayerTurn({
      actionType: 'free',
      actionIntent: 'neutral',
      playerText: 'Ação',
    });

    await Promise.resolve();
    const cancelPromise = service.cancelActiveTurn();
    react$.next({
      sessionId: 'sess-1',
      turnId: 'turn-1',
      who: 'Elara',
      ignored: true,
      channel: 'saw',
      reactionsPending: 0,
      reactionsDone: true,
    });
    react$.complete();

    await Promise.all([submitPromise, cancelPromise]);

    expect(apiSpy.cancelTurn).toHaveBeenCalledTimes(1);
    expect(apiSpy.cancelTurn).toHaveBeenCalledWith('sess-1', 'turn-1');
    expect(apiSpy.arbiterTurn).not.toHaveBeenCalled();
    expect(apiSpy.narrateTurnPhase).not.toHaveBeenCalled();
    expect(apiSpy.finishTurn).not.toHaveBeenCalled();
    expect(gameState.isLoading()).toBe(false);
    expect(gameState.activeTurnId()).toBeNull();
  });

  it('should cancel before narrate if cancelled during arbiter phase', async () => {
    const arbiter$ = new Subject<ArbiterTurnResponse>();
    apiSpy.startTurn.and.returnValue(of(makeStart('turn-2', 'Darian', 0)));
    apiSpy.arbiterTurn.and.returnValue(arbiter$.asObservable());

    const submitPromise = service.submitPlayerTurn({
      actionType: 'free',
      actionIntent: 'neutral',
      playerText: 'Ação',
    });

    await Promise.resolve();
    const cancelPromise = service.cancelActiveTurn();
    arbiter$.next({
      sessionId: 'sess-1',
      turnId: 'turn-2',
      outcome: 'success',
      reason: 'ok',
      violent: false,
      resolutionLine: 'ok',
    });
    arbiter$.complete();

    await Promise.all([submitPromise, cancelPromise]);

    expect(apiSpy.cancelTurn).toHaveBeenCalledTimes(1);
    expect(apiSpy.narrateTurnPhase).not.toHaveBeenCalled();
    expect(apiSpy.finishTurn).not.toHaveBeenCalled();
    expect(gameState.isLoading()).toBe(false);
  });

  it('should cancel before finish if cancelled during narrate phase', async () => {
    const narrate$ = new Subject<TurnNarrateResponse>();
    apiSpy.startTurn.and.returnValue(of(makeStart('turn-3', 'Darian', 0)));
    apiSpy.arbiterTurn.and.returnValue(
      of({
        sessionId: 'sess-1',
        turnId: 'turn-3',
        outcome: 'success',
        reason: 'ok',
        violent: false,
        resolutionLine: 'ok',
      }),
    );
    apiSpy.narrateTurnPhase.and.returnValue(narrate$.asObservable());

    const submitPromise = service.submitPlayerTurn({
      actionType: 'free',
      actionIntent: 'neutral',
      playerText: 'Ação',
    });

    await Promise.resolve();
    await Promise.resolve();
    const cancelPromise = service.cancelActiveTurn();
    narrate$.next({
      sessionId: 'sess-1',
      turnId: 'turn-3',
      narration: 'Texto parcial',
    });
    narrate$.complete();

    await Promise.all([submitPromise, cancelPromise]);

    expect(apiSpy.cancelTurn).toHaveBeenCalledTimes(1);
    expect(apiSpy.finishTurn).not.toHaveBeenCalled();
    expect(gameState.isLoading()).toBe(false);
  });

  it('should handle HTTP errors by resetting loading state, logging, and showing snackbar', async () => {
    apiSpy.startTurn.and.returnValue(throwError(() => new Error('HTTP 500')));

    const ok = await service.submitPlayerTurn({
      actionType: 'free',
      actionIntent: 'neutral',
      playerText: 'Falha',
    });

    expect(ok).toBe(false);
    expect(gameState.isLoading()).toBe(false);
    expect(gameState.error()?.code).toBe('TURN_ERROR');
    expect(logSpy.error).toHaveBeenCalled();
    expect(snackBarSpy.open).toHaveBeenCalled();
  });

  it('should stop NPC auto-advance when safety guard limit is reached', async () => {
    let counter = 0;
    apiSpy.startTurn.and.callFake(() => of(makeStart(`turn-${++counter}`, 'NPC', 0)));
    apiSpy.arbiterTurn.and.returnValue(
      of({
        sessionId: 'sess-1',
        turnId: 'turn-x',
        outcome: 'success',
        reason: 'ok',
        violent: false,
        resolutionLine: 'ok',
      }),
    );
    apiSpy.narrateTurnPhase.and.returnValue(
      of({ sessionId: 'sess-1', turnId: 'turn-x', narration: 'ok' }),
    );
    apiSpy.finishTurn.and.callFake(() => of(makeFinish(`sess-${counter}`, false, counter)));

    await service.submitPlayerTurn({
      actionType: 'free',
      actionIntent: 'neutral',
      playerText: 'Início',
    });

    // 1 player turn + 12 NPC auto-advances = 13 calls
    expect(apiSpy.startTurn).toHaveBeenCalledTimes(13);
    expect(logSpy.error).toHaveBeenCalled();
    expect(gameState.isLoading()).toBe(false);
  });

  it('should keep first run cancelled even if a second run starts before the first startTurn resolves', async () => {
    const firstStart$ = new Subject<StartTurnResponse>();
    const secondStart$ = new Subject<StartTurnResponse>();
    apiSpy.startTurn.and.returnValues(firstStart$.asObservable(), secondStart$.asObservable());
    apiSpy.arbiterTurn.and.returnValue(
      of({
        sessionId: 'sess-1',
        turnId: 'turn-second',
        outcome: 'success',
        reason: 'ok',
        violent: false,
        resolutionLine: 'ok',
      }),
    );
    apiSpy.narrateTurnPhase.and.returnValue(
      of({ sessionId: 'sess-1', turnId: 'turn-second', narration: 'Segundo turno.' }),
    );
    apiSpy.finishTurn.and.returnValue(of(makeFinish('sess-2', true, 2)));

    const firstRun = service.submitPlayerTurn({
      actionType: 'free',
      actionIntent: 'neutral',
      playerText: 'Primeiro',
    });

    await service.cancelActiveTurn();

    const secondRun = service.submitPlayerTurn({
      actionType: 'free',
      actionIntent: 'neutral',
      playerText: 'Segundo',
    });

    // Late resolution of the cancelled first startTurn must cancel turn-first and NOT run arbiter for it
    firstStart$.next(makeStart('turn-first', 'Darian', 0));
    firstStart$.complete();
    await firstRun;

    expect(apiSpy.cancelTurn).toHaveBeenCalledWith('sess-1', 'turn-first');
    expect(apiSpy.arbiterTurn).not.toHaveBeenCalled();

    // Second run completes cleanly
    secondStart$.next(makeStart('turn-second', 'Darian', 0));
    secondStart$.complete();
    const ok = await secondRun;

    expect(ok).toBe(true);
    expect(apiSpy.arbiterTurn).toHaveBeenCalledTimes(1);
    expect(apiSpy.arbiterTurn).toHaveBeenCalledWith('sess-1', 'turn-second');
    expect(gameState.sessionId()).toBe('sess-2');
    expect(gameState.isLoading()).toBe(false);
  });
});
