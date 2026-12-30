import { Component, OnInit, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatRadioModule } from '@angular/material/radio';
import { MatSliderModule } from '@angular/material/slider';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatSnackBar } from '@angular/material/snack-bar';
import { SettingsService } from '../../core/services/settings.service';
import { GameStateService } from '../../core/services/game-state.service';
import { ApiService } from '../../core/services/api.service';
import { LoggingService } from '../../core/services/logging.service';
import {
  DEFAULT_GAME_SETTINGS,
  type GameSettings,
  type LlmRole,
  type ModelProfile,
} from '../../core/models/game-settings.model';

interface RoleMeta {
  role: LlmRole;
  label: string;
  hint: string;
  defaultTemp: number;
}

@Component({
  selector: 'ng-settings',
  standalone: true,
  imports: [
    RouterLink, FormsModule,
    MatToolbarModule, MatButtonModule, MatIconModule,
    MatFormFieldModule, MatInputModule,
    MatRadioModule, MatSliderModule, MatSlideToggleModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
})
export class SettingsComponent implements OnInit {
  readonly settingsService = inject(SettingsService);
  private readonly gameState = inject(GameStateService);
  private readonly api = inject(ApiService);
  private readonly log = inject(LoggingService);
  private readonly snackBar = inject(MatSnackBar);

  readonly showAdvancedProfiles = signal(false);

  readonly roleList: RoleMeta[] = [
    {
      role: 'structured',
      label: 'Estruturado (Gate, Extratores, Memória)',
      hint: 'Modelo rápido com temperatura baixa para extração JSON.',
      defaultTemp: 0.1,
    },
    {
      role: 'reasoning',
      label: 'Raciocínio (Árbitro e NPCs)',
      hint: 'Equilíbrio entre lógica e decisão tática.',
      defaultTemp: 0.3,
    },
    {
      role: 'creative',
      label: 'Criativo (Narrador, Observe, Enrich)',
      hint: 'Prosa mais rica e expressiva.',
      defaultTemp: 0.75,
    },
  ];

  /** Rascunho editável — só vai ao localStorage no Salvar. Sair sem salvar descarta. */
  draft: GameSettings = { ...DEFAULT_GAME_SETTINGS };

  ngOnInit(): void {
    const current = this.settingsService.settings();
    this.draft = {
      ...current,
      ...(current.modelProfiles ? { modelProfiles: { ...current.modelProfiles } } : {}),
    };
  }

  toggleAdvancedProfiles(): void {
    this.showAdvancedProfiles.update((v) => !v);
  }

  update(key: string, value: unknown): void {
    this.draft = { ...this.draft, [key]: value };
  }

  getProfileValue(role: LlmRole, field: keyof ModelProfile): string | number | undefined {
    return this.draft.modelProfiles?.[role]?.[field];
  }

  updateProfile(role: LlmRole, field: keyof ModelProfile, rawValue: string | number | undefined): void {
    const currentProfiles = { ...(this.draft.modelProfiles ?? {}) };
    const currentRole: ModelProfile = { ...(currentProfiles[role] ?? {}) };

    if (field === 'temperature') {
      const parsed = rawValue === '' || rawValue === undefined ? undefined : Number(rawValue);
      if (parsed === undefined || Number.isNaN(parsed)) {
        delete currentRole.temperature;
      } else {
        currentRole.temperature = Math.min(2, Math.max(0, parsed));
      }
    } else {
      const str = typeof rawValue === 'string' ? rawValue.trim() : '';
      if (!str) {
        delete currentRole[field];
      } else {
        currentRole[field] = str;
      }
    }

    if (Object.keys(currentRole).length === 0) {
      delete currentProfiles[role];
    } else {
      currentProfiles[role] = currentRole;
    }

    this.draft = {
      ...this.draft,
      modelProfiles: Object.keys(currentProfiles).length > 0 ? currentProfiles : undefined,
    };
  }

  get isDirty(): boolean {
    return JSON.stringify(this.draft) !== JSON.stringify(this.settingsService.settings());
  }

  saveSettings(): void {
    this.settingsService.saveAll({ ...this.draft });
    const activeSessionId = this.gameState.sessionId();
    if (activeSessionId) {
      this.api.updateCampaignSettings(activeSessionId).subscribe({
        error: (err) => this.log.warn('Falha ao sincronizar settings na campanha ativa', {
          sessionId: activeSessionId,
          error: err instanceof Error ? err.message : String(err),
        }),
      });
    }
    this.snackBar.open('Configurações salvas!', 'Fechar', { duration: 3000 });
  }

  cancelChanges(): void {
    const current = this.settingsService.settings();
    this.draft = {
      ...current,
      ...(current.modelProfiles ? { modelProfiles: { ...current.modelProfiles } } : {}),
    };
    this.snackBar.open('Alterações descartadas.', 'Fechar', { duration: 3000 });
  }

  resetDefaults(): void {
    this.draft = { ...DEFAULT_GAME_SETTINGS };
    this.snackBar.open('Padrões restaurados — clique em Salvar para aplicar.', 'Fechar', { duration: 3000 });
  }
}
