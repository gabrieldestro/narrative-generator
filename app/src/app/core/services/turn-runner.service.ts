import { Injectable, inject } from '@angular/core';
import { Router } from '@angular/router';
import { MatSnackBar } from '@angular/material/snack-bar';
import { firstValueFrom } from 'rxjs';
import { GameStateService } from './game-state.service';
import { ApiService } from './api.service';
import { LoggingService } from './logging.service';
import type { PlayerActionPayload, TurnResponse, TurnStreamEvent } from '../models/api-payloads.model';

const MAX_NPC_AUTO_ADVANCE = 12;

class TurnCancelledError extends Error {
  constructor() {
    super('Turno cancelado pelo jogador.');
    this.name = 'TurnCancelledError';
  }
}

interface ActiveTurnRun {
  cancelled: boolean;
  cancelledTurnIds: Set<string>;
  abortController: AbortController;
}

@Injectable({ providedIn: 'root' })
export class TurnRunnerService {
  private readonly gameState = inject(GameStateService);
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly snackBar = inject(MatSnackBar);
  private readonly log = inject(LoggingService);

  private activeRun: ActiveTurnRun | null = null;

  async submitPlayerTurn(
    payload: PlayerActionPayload,
    onPlayerTurnCommitted?: () => void,
  ): Promise<boolean> {
    if (this.gameState.isLoading()) return false;

    const sessionId = this.gameState.sessionId();
    if (!sessionId) return false;

    this.log.info('Turno submetido', {
      actionType: payload.actionType,
      intent: payload.actionIntent,
      playerText: payload.playerText,
      charName: payload.characterName,
    });

    const run: ActiveTurnRun = {
      cancelled: false,
      cancelledTurnIds: new Set(),
      abortController: new AbortController(),
    };
    this.activeRun = run;
    this.gameState.clearNpcDecisions();
    this.gameState.isLoading.set(true);

    let playerTurnCommitted = false;

    try {
      let sid = sessionId;
      let awaitingPlayer = false;

      const first = await this.executeSingleTurn(sid, payload, run, () => {
        if (!playerTurnCommitted) {
          playerTurnCommitted = true;
          onPlayerTurnCommitted?.();
        }
      });
      sid = first.sessionId;
      awaitingPlayer = first.awaitingPlayer;
      if (!playerTurnCommitted) {
        playerTurnCommitted = true;
        onPlayerTurnCommitted?.();
      }

      let guard = 0;
      while (!awaitingPlayer && !run.cancelled && guard < MAX_NPC_AUTO_ADVANCE) {
        guard++;
        this.gameState.isLoading.set(true);
        const next = await this.executeSingleTurn(sid, null, run);
        sid = next.sessionId;
        awaitingPlayer = next.awaitingPlayer;
      }

      if (!awaitingPlayer && !run.cancelled && guard >= MAX_NPC_AUTO_ADVANCE) {
        this.log.error(
          'Auto-avanço de NPCs excedeu o limite de segurança',
          new Error('NPC_ADVANCE_GUARD'),
        );
      }

      if (this.activeRun === run) {
        this.activeRun = null;
        this.gameState.isLoading.set(false);
      }
      return playerTurnCommitted;
    } catch (err) {
      if (this.activeRun === run) {
        this.activeRun = null;
        this.gameState.isLoading.set(false);
      }
      if (err instanceof TurnCancelledError) {
        if (this.activeRun === null) {
          this.gameState.clearPhasedTurn();
        }
        return playerTurnCommitted;
      }
      this.gameState.error.set({
        message: err instanceof Error ? err.message : 'Erro ao processar turno',
        code: 'TURN_ERROR',
        timestamp: new Date(),
      });
      this.log.error('Erro ao processar turno', err instanceof Error ? err : new Error(String(err)));
      this.snackBar.open(
        'Erro ao processar turno. Verifique a conexão com o servidor.',
        'Fechar',
        { duration: 5000 },
      );
      return playerTurnCommitted;
    }
  }

  async cancelActiveTurn(): Promise<void> {
    const run = this.activeRun;
    if (run) {
      run.cancelled = true;
      run.abortController.abort();
    }
    const sessionId = this.gameState.sessionId();
    const turnId = this.gameState.activeTurnId();
    if (!sessionId || !turnId) {
      this.gameState.clearPhasedTurn();
      this.gameState.isLoading.set(false);
      return;
    }

    try {
      await this.ensureCancelled(sessionId, turnId, run);
    } catch (err) {
      this.log.error('Erro ao cancelar turno', err instanceof Error ? err : new Error(String(err)));
    } finally {
      if (this.activeRun === run) {
        this.gameState.clearPhasedTurn();
        this.gameState.isLoading.set(false);
      }
    }
  }

  async submitObservation(payload: PlayerActionPayload): Promise<boolean> {
    if (this.gameState.isLoading()) return false;

    const sessionId = this.gameState.sessionId();
    if (!sessionId) return false;

    this.log.info('Observação submetida', {
      playerText: payload.playerText,
      charName: payload.characterName,
    });
    this.gameState.isLoading.set(true);

    try {
      const res = await firstValueFrom(this.api.observeTurn(sessionId, payload));
      this.gameState.setObservation(res);
      if (res.sessionId && res.sessionId !== sessionId) {
        this.router.navigate(['/game', res.sessionId], { replaceUrl: true });
      }
      return true;
    } catch (err) {
      this.gameState.isLoading.set(false);
      this.gameState.error.set({
        message: err instanceof Error ? err.message : 'Erro ao observar a cena',
        code: 'OBSERVE_ERROR',
        timestamp: new Date(),
      });
      this.log.error('Erro ao observar a cena', err instanceof Error ? err : new Error(String(err)));
      this.snackBar.open(
        'Erro ao observar a cena. Verifique a conexão com o servidor.',
        'Fechar',
        { duration: 5000 },
      );
      return false;
    }
  }

  async submitNarration(payload: PlayerActionPayload): Promise<boolean> {
    if (this.gameState.isLoading()) return false;

    const sessionId = this.gameState.sessionId();
    if (!sessionId) return false;

    this.log.info('Narração submetida', {
      playerText: payload.playerText,
      charName: payload.characterName,
    });
    this.gameState.isLoading.set(true);

    try {
      const res = await firstValueFrom(this.api.narrateTurn(sessionId, payload));
      this.gameState.setNarration(res);
      if (res.sessionId && res.sessionId !== sessionId) {
        this.router.navigate(['/game', res.sessionId], { replaceUrl: true });
      }
      return true;
    } catch (err) {
      this.gameState.isLoading.set(false);
      this.gameState.error.set({
        message: err instanceof Error ? err.message : 'Erro ao narrar a cena',
        code: 'NARRATE_ERROR',
        timestamp: new Date(),
      });
      this.log.error('Erro ao narrar a cena', err instanceof Error ? err : new Error(String(err)));
      this.snackBar.open(
        'Erro ao narrar a cena. Verifique a conexão com o servidor.',
        'Fechar',
        { duration: 5000 },
      );
      return false;
    }
  }

  private async executeSingleTurn(
    sessionId: string,
    payload: PlayerActionPayload | null,
    run: ActiveTurnRun,
    onCommitted?: () => void,
  ): Promise<{ sessionId: string; awaitingPlayer: boolean }> {
    if (typeof this.api.streamTurn === 'function') {
      return this.runStreamTurn(sessionId, payload, run, onCommitted);
    }
    return this.runPhasedTurn(sessionId, payload, run);
  }

  private async runStreamTurn(
    sessionId: string,
    payload: PlayerActionPayload | null,
    run: ActiveTurnRun,
    onCommitted?: () => void,
  ): Promise<{ sessionId: string; awaitingPlayer: boolean }> {
    if (run.cancelled) {
      throw new TurnCancelledError();
    }

    let committed: TurnResponse | null = null;
    let streamError: string | null = null;
    let total = 3;
    let done = 0;

    const handleEvent = (evt: TurnStreamEvent): void => {
      if (run.cancelled) return;
      switch (evt.event) {
        case 'turn:started':
          total = evt.data.reactionsPending + 3;
          done = 1;
          this.gameState.beginPhasedTurn(evt.data);
          break;
        case 'turn:reaction':
          done++;
          this.gameState.applyReaction(evt.data, done, total);
          break;
        case 'turn:arbiter':
          done++;
          this.gameState.applyArbiter(evt.data, done, total);
          break;
        case 'narrative:delta':
          this.gameState.appendNarrativeToken(evt.data.token);
          break;
        case 'narrative:done':
          done++;
          this.gameState.applyNarration(evt.data.narration, done, total);
          break;
        case 'turn:committed':
          committed = evt.data;
          this.gameState.isSyncingWorld.set(true);
          this.gameState.setTurnResult(evt.data);
          // Se o próximo turno é de NPC, mantém o estado de carregamento sem piscar o input.
          if (!evt.data.awaitingPlayer) {
            this.gameState.isLoading.set(true);
          }
          onCommitted?.();
          if (evt.data.sessionId && evt.data.sessionId !== sessionId) {
            this.router.navigate(['/game', evt.data.sessionId], { replaceUrl: true });
          }
          break;
        case 'state:synced':
          this.gameState.applySyncedState(evt.data.sessionId, evt.data.updatedState);
          break;
        case 'turn:cancelled':
          run.cancelled = true;
          break;
        case 'turn:error':
          streamError = evt.data.message;
          break;
      }
    };

    try {
      await this.api.streamTurn(
        sessionId,
        payload ?? { characterName: this.gameState.playerCharacter()?.name },
        handleEvent,
        run.abortController.signal,
      );
    } catch (err) {
      if (run.cancelled || (err instanceof Error && err.name === 'AbortError')) {
        throw new TurnCancelledError();
      }
      throw err;
    } finally {
      this.gameState.isSyncingWorld.set(false);
    }

    if (run.cancelled) {
      throw new TurnCancelledError();
    }
    if (streamError) {
      throw new Error(streamError);
    }
    if (!committed) {
      throw new Error('Stream encerrado sem confirmação de commit do turno.');
    }

    const res: TurnResponse = committed;
    return { sessionId: res.sessionId, awaitingPlayer: res.awaitingPlayer };
  }

  private async runPhasedTurn(
    sessionId: string,
    payload: PlayerActionPayload | null,
    run: ActiveTurnRun,
  ): Promise<{ sessionId: string; awaitingPlayer: boolean }> {
    if (run.cancelled) {
      throw new TurnCancelledError();
    }

    const started = await firstValueFrom(
      this.api.startTurn(sessionId, payload ?? { characterName: this.gameState.playerCharacter()?.name }),
    );
    const turnId = started.turnId;

    if (run.cancelled) {
      await this.ensureCancelled(sessionId, turnId, run);
      throw new TurnCancelledError();
    }

    const total = started.reactionsPending + 3;
    this.gameState.beginPhasedTurn(started);

    let done = 1;
    while (done - 1 < started.reactionsPending) {
      if (run.cancelled) {
        await this.ensureCancelled(sessionId, turnId, run);
        throw new TurnCancelledError();
      }
      const reaction = await firstValueFrom(this.api.reactTurn(sessionId, turnId));
      done++;
      if (run.cancelled) {
        await this.ensureCancelled(sessionId, turnId, run);
        throw new TurnCancelledError();
      }
      this.gameState.applyReaction(reaction, done, total);
    }

    if (run.cancelled) {
      await this.ensureCancelled(sessionId, turnId, run);
      throw new TurnCancelledError();
    }

    const judged = await firstValueFrom(this.api.arbiterTurn(sessionId, turnId));
    done++;
    if (run.cancelled) {
      await this.ensureCancelled(sessionId, turnId, run);
      throw new TurnCancelledError();
    }
    this.gameState.applyArbiter(judged, done, total);

    const told = await firstValueFrom(this.api.narrateTurnPhase(sessionId, turnId));
    done++;
    if (run.cancelled) {
      await this.ensureCancelled(sessionId, turnId, run);
      throw new TurnCancelledError();
    }
    this.gameState.applyNarration(told.narration, done, total);

    const res = await firstValueFrom(this.api.finishTurn(sessionId, turnId));
    this.gameState.setTurnResult(res);
    if (res.sessionId && res.sessionId !== sessionId) {
      this.router.navigate(['/game', res.sessionId], { replaceUrl: true });
    }
    return { sessionId: res.sessionId, awaitingPlayer: res.awaitingPlayer };
  }

  private async ensureCancelled(
    sessionId: string,
    turnId: string,
    run: ActiveTurnRun | null,
  ): Promise<void> {
    if (run?.cancelledTurnIds.has(turnId)) return;
    run?.cancelledTurnIds.add(turnId);
    await firstValueFrom(this.api.cancelTurn(sessionId, turnId));
  }
}
