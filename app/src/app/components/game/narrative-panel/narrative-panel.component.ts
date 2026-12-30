import { Component, inject, computed, ElementRef, viewChild, afterRenderEffect, ChangeDetectionStrategy } from '@angular/core';
import { GameStateService } from '../../../core/services/game-state.service';
import { NarrativeMessageComponent, type NarrativeMessage } from './narrative-message/narrative-message.component';

@Component({
  selector: 'ng-narrative-panel',
  standalone: true,
  imports: [NarrativeMessageComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './narrative-panel.component.html',
  styleUrl: './narrative-panel.component.scss',
})
export class NarrativePanelComponent {
  readonly gameState = inject(GameStateService);
  readonly scrollContainer = viewChild<ElementRef<HTMLElement>>('scrollContainer');
  private userScrolledUp = false;

  readonly messages = computed<NarrativeMessage[]>(() => {
    const history = this.gameState.history();
    const msgs: NarrativeMessage[] = [];

    for (const entry of history) {
      const parsed = this.parseHistoryEntry(entry);

      // Observações não avançam o turno: renderizadas sem divisor próprio
      if (parsed.isObservation) {
        msgs.push({
          type: 'observation',
          text: parsed.narrative,
          turnNumber: parsed.turnNumber
        });
        continue;
      }

      // Narrações declaradas também não avançam o turno, mas seguem a história
      if (parsed.isNarration) {
        msgs.push({
          type: 'narration',
          text: parsed.narrative,
          turnNumber: parsed.turnNumber
        });
        continue;
      }

      // Push turn divider
      msgs.push({
        type: 'system',
        text: parsed.isInitial ? 'Início da Aventura' : `Turno ${parsed.turnNumber}`,
        turnNumber: parsed.turnNumber
      });

      // If we have actions parsed from this turn, push them
      if (parsed.actions) {
        msgs.push({
          type: 'action',
          text: parsed.actions,
          turnNumber: parsed.turnNumber
        });
      }

      // Push the narrative text
      msgs.push({
        type: 'narrative',
        text: parsed.narrative,
        turnNumber: parsed.turnNumber
      });
    }

    // Turno em andamento (1 ação + reações): fases já resolvidas rendem
    // visual antes do `finish` (ação → reações → árbitro → narração).
    const pending = this.gameState.pendingMessages();
    if (pending.length > 0) {
      const turnNumber = this.gameState.turnNumber();
      const actor = this.gameState.turnActor();
      msgs.push({ type: 'system', text: `Turno ${turnNumber} — ${actor ?? 'em andamento'}`, turnNumber });
      for (const chunk of pending) {
        msgs.push({
          type: chunk.type === 'narrative' ? 'narrative' : chunk.type === 'resolution' ? 'system' : 'action',
          text: chunk.text,
          turnNumber,
        });
      }
    }

    return msgs;
  });

  constructor() {
    afterRenderEffect(() => {
      this.messages();
      this.gameState.streamingNarrative();
      const el = this.scrollContainer()?.nativeElement;
      if (el && !this.userScrolledUp) {
        el.scrollTop = el.scrollHeight;
      }
    });
  }

  onScroll(): void {
    const el = this.scrollContainer()?.nativeElement;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    this.userScrolledUp = distanceFromBottom > 80;
  }

  private parseHistoryEntry(entry: string): { turnNumber: number, actions?: string, narrative: string, isInitial: boolean, isObservation?: boolean, isNarration?: boolean } {
    if (entry.startsWith('Narrativa Inicial:')) {
      return {
        turnNumber: 1,
        narrative: entry.slice('Narrativa Inicial:'.length).trim(),
        isInitial: true
      };
    }

    const observeMatch = entry.match(/^Observação \(Turno (\d+)\):\s*([\s\S]*)$/i);
    if (observeMatch) {
      return {
        turnNumber: parseInt(observeMatch[1], 10),
        narrative: observeMatch[2].trim(),
        isInitial: false,
        isObservation: true
      };
    }

    const narrateMatch = entry.match(/^Narração \(Turno (\d+)\):\s*([\s\S]*)$/i);
    if (narrateMatch) {
      return {
        turnNumber: parseInt(narrateMatch[1], 10),
        narrative: narrateMatch[2].trim(),
        isInitial: false,
        isNarration: true
      };
    }

    const turnMatch = entry.match(/^Turno (\d+):/i);
    const turnNumber = turnMatch ? parseInt(turnMatch[1], 10) : 1;

    // Formato antigo (compatibilidade): "Turno X:\nAções: ...\nNarrativa: <prosa>"
    const actionsMatch = entry.match(/Ações:\s*([\s\S]*?)(?=\nNarrativa:)/i);
    const actions = actionsMatch ? actionsMatch[1].trim() : undefined;

    const narrativeMatch = entry.match(/Narrativa:\s*([\s\S]*)$/i);
    let narrative: string;
    if (narrativeMatch) {
      narrative = narrativeMatch[1].trim();
    } else if (turnMatch) {
      // Novo formato: "Turno X: <prosa>"
      narrative = entry.replace(/^Turno \d+:\s*/i, '').trim();
    } else {
      narrative = entry;
    }

    return {
      turnNumber,
      actions,
      narrative,
      isInitial: false
    };
  }
}
