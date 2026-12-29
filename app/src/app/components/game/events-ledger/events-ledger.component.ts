import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { GameStateService } from '../../../core/services/game-state.service';

// Lista de `events` (ledger factual) separada da prosa narrativa.
@Component({
  selector: 'ng-events-ledger',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './events-ledger.component.html',
  styleUrl: './events-ledger.component.scss',
})
export class EventsLedgerComponent {
  readonly gameState = inject(GameStateService);
}
