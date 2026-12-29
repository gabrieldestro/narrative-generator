import { Component, Input, ChangeDetectionStrategy } from '@angular/core';
import { StatusBadgeComponent, type BadgeType } from '../../../../shared/components/status-badge/status-badge.component';
import type { Character } from '../../../../core/models/character.model';

@Component({
  selector: 'ng-character-sheet',
  standalone: true,
  imports: [StatusBadgeComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './character-sheet.component.html',
  styleUrl: './character-sheet.component.scss'
})
export class CharacterSheetComponent {
  @Input({ required: true }) character!: Character;
  expanded = false;

  get statusType(): BadgeType {
    const status = this.character.status;
    if (status === 'dead' || status === 'lost') return 'error';
    return 'success';
  }

  // Badge de vitalidade no status (sem ficha numérica).
  get vitalityType(): BadgeType {
    switch (this.character.vitality ?? 'ileso') {
      case 'ileso': return 'success';
      case 'ferido': return 'info';
      case 'grave': return 'warning';
      case 'caído': return 'error';
    }
  }

  get vitalityLabel(): string {
    return this.character.vitality ?? 'ileso';
  }
}
