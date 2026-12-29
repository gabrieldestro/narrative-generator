import { Component, inject, signal, computed, ChangeDetectionStrategy } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { GameStateService } from '../../../core/services/game-state.service';
import { TurnRunnerService } from '../../../core/services/turn-runner.service';
import { ActionTypeSelectorComponent } from './action-type-selector/action-type-selector.component';
import { ActionIntentSelectorComponent } from './action-intent-selector/action-intent-selector.component';
import { ActionTextInputComponent } from './action-text-input/action-text-input.component';
import type { ActionType, ActionIntent, PlayerActionPayload } from '../../../core/models/api-payloads.model';

@Component({
  selector: 'ng-action-input',
  standalone: true,
  imports: [
    MatButtonModule, MatIconModule, MatProgressSpinnerModule, MatProgressBarModule,
    ActionTypeSelectorComponent, ActionIntentSelectorComponent, ActionTextInputComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './action-input.component.html',
  styleUrl: './action-input.component.scss',
})
export class ActionInputComponent {
  readonly gameState = inject(GameStateService);
  private readonly turnRunner = inject(TurnRunnerService);

  readonly actionType = signal<ActionType>('free');
  readonly actionIntent = signal<ActionIntent>('neutral');
  readonly playerText = signal('');

  /** "Elara reagiu (2/5)" durante o turno; null fora dele. */
  readonly progressLabel = computed(() => {
    const progress = this.gameState.turnProgress();
    if (!progress) return null;
    return `${progress.label} (${progress.done}/${progress.total})`;
  });

  readonly progressValue = computed(() => {
    const progress = this.gameState.turnProgress();
    if (!progress || progress.total === 0) return 0;
    return (progress.done / progress.total) * 100;
  });

  async submit(): Promise<void> {
    const text = this.playerText().trim();
    if (!text) return;

    const payload: PlayerActionPayload = {
      actionType: this.actionType(),
      actionIntent: this.actionIntent(),
      playerText: text,
      characterName: this.gameState.playerCharacter()?.name,
    };

    await this.turnRunner.submitPlayerTurn(payload, () => this.playerText.set(''));
  }

  async cancel(): Promise<void> {
    await this.turnRunner.cancelActiveTurn();
  }

  async observe(): Promise<void> {
    const text = this.playerText().trim();
    if (!text) return;

    const ok = await this.turnRunner.submitObservation({
      playerText: text,
      characterName: this.gameState.playerCharacter()?.name,
    });
    if (ok) {
      this.playerText.set('');
    }
  }

  async narrate(): Promise<void> {
    const text = this.playerText().trim();
    if (!text) return;

    const ok = await this.turnRunner.submitNarration({
      playerText: text,
      characterName: this.gameState.playerCharacter()?.name,
    });
    if (ok) {
      this.playerText.set('');
    }
  }
}
