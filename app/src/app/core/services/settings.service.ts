import { Injectable, signal, computed } from '@angular/core';
import type { GameSettings } from '../models/game-settings.model';
import { DEFAULT_GAME_SETTINGS } from '../models/game-settings.model';

@Injectable({ providedIn: 'root' })
export class SettingsService {
  private readonly STORAGE_KEY = 'narrative_generator_settings';
  private readonly TOKEN_STORAGE_KEY = 'narrative_generator_api_token';
  private readonly settingsSignal = signal<GameSettings>({ ...DEFAULT_GAME_SETTINGS });

  readonly settings = this.settingsSignal.asReadonly();
  readonly isAdminActive = computed(() => this.settingsSignal().godMode || this.settingsSignal().debug);

  constructor() {
    this.loadFromStorage();
  }

  private loadFromStorage(): void {
    let merged: GameSettings = { ...DEFAULT_GAME_SETTINGS };
    const stored = localStorage.getItem(this.STORAGE_KEY);
    if (stored) {
      try {
        const parsed = JSON.parse(stored) as Partial<GameSettings>;
        merged = { ...merged, ...parsed };
      } catch {
        // Se corrompido, usa default
      }
    }

    const sessionToken = sessionStorage.getItem(this.TOKEN_STORAGE_KEY);
    const localToken = localStorage.getItem(this.TOKEN_STORAGE_KEY);
    if (merged.rememberApiToken && localToken !== null) {
      merged.apiToken = localToken;
    } else if (sessionToken !== null) {
      merged.apiToken = sessionToken;
    } else if (!merged.rememberApiToken && !sessionToken && merged.apiToken) {
      // Migração de formato antigo: move token do JSON principal para sessionStorage
      sessionStorage.setItem(this.TOKEN_STORAGE_KEY, merged.apiToken);
      const { apiToken: _legacy, ...withoutToken } = merged;
      localStorage.setItem(this.STORAGE_KEY, JSON.stringify(withoutToken));
    }

    this.settingsSignal.set(merged);
  }

  updateSetting<K extends keyof GameSettings>(key: K, value: GameSettings[K]): void {
    this.settingsSignal.update(s => ({ ...s, [key]: value }));
    this.saveToStorage();
  }

  /** Persiste um rascunho editado na tela de configurações (botão Salvar). */
  saveAll(next: GameSettings): void {
    this.settingsSignal.set({ ...next });
    this.saveToStorage();
  }

  /** Restaura os padrões de fábrica (persiste imediatamente). */
  resetToDefaults(): void {
    this.saveAll({ ...DEFAULT_GAME_SETTINGS });
  }

  private saveToStorage(): void {
    const current = this.settingsSignal();
    const { apiToken, ...publicSettings } = current;
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(publicSettings));

    if (apiToken) {
      if (current.rememberApiToken) {
        localStorage.setItem(this.TOKEN_STORAGE_KEY, apiToken);
        sessionStorage.removeItem(this.TOKEN_STORAGE_KEY);
      } else {
        sessionStorage.setItem(this.TOKEN_STORAGE_KEY, apiToken);
        localStorage.removeItem(this.TOKEN_STORAGE_KEY);
      }
    } else {
      sessionStorage.removeItem(this.TOKEN_STORAGE_KEY);
      localStorage.removeItem(this.TOKEN_STORAGE_KEY);
    }
  }
}
