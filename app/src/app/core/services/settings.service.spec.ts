import { TestBed } from '@angular/core/testing';
import { SettingsService } from './settings.service';
import { DEFAULT_GAME_SETTINGS } from '../models/game-settings.model';

describe('SettingsService (apiToken storage)', () => {
  const SETTINGS_KEY = 'narrative_generator_settings';
  const TOKEN_KEY = 'narrative_generator_api_token';

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('should store apiToken in sessionStorage by default and never in main localStorage JSON', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(SettingsService);

    service.saveAll({
      ...DEFAULT_GAME_SETTINGS,
      apiToken: 'sk-session-only',
      rememberApiToken: false,
    });

    expect(sessionStorage.getItem(TOKEN_KEY)).toBe('sk-session-only');
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    const storedJson = localStorage.getItem(SETTINGS_KEY) ?? '';
    expect(storedJson).not.toContain('sk-session-only');
  });

  it('should persist apiToken in dedicated localStorage key only when rememberApiToken is enabled', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(SettingsService);

    service.saveAll({
      ...DEFAULT_GAME_SETTINGS,
      apiToken: 'sk-remembered',
      rememberApiToken: true,
    });

    expect(localStorage.getItem(TOKEN_KEY)).toBe('sk-remembered');
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    const storedJson = localStorage.getItem(SETTINGS_KEY) ?? '';
    expect(storedJson).not.toContain('sk-remembered');
  });

  it('should clear token from both storages when apiToken is emptied', () => {
    TestBed.configureTestingModule({});
    const service = TestBed.inject(SettingsService);

    service.saveAll({ ...DEFAULT_GAME_SETTINGS, apiToken: 'sk-temp', rememberApiToken: true });
    service.saveAll({ ...DEFAULT_GAME_SETTINGS, apiToken: '', rememberApiToken: false });

    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });
});
