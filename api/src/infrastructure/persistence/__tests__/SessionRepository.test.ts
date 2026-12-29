import { describe, it, expect } from 'vitest';
import { SessionRepository } from '../SessionRepository.js';
import type { GameState } from '../../../domain/types.js';

function makeState(turnNumber: number): GameState {
  return {
    narrativeStyle: 'Fantasia',
    writingStyle: 'Épico',
    worldContext: 'Mundo',
    turnNumber,
    history: [],
    characters: [],
    locations: [],
  };
}

describe('SessionRepository (LRU eviction)', () => {
  it('should evict least-recently-used entries when maxEntries is exceeded', () => {
    const repo = new SessionRepository({ maxEntries: 2 });

    repo.saveSession('s1', makeState(1));
    repo.saveSession('s2', makeState(2));
    // Touch s1 so s2 becomes LRU
    expect(repo.getSession('s1')?.turnNumber).toBe(1);

    repo.saveSession('s3', makeState(3));
    expect(repo.size).toBe(2);
    expect(repo.hasSession('s1')).toBe(true);
    expect(repo.hasSession('s2')).toBe(false);
    expect(repo.hasSession('s3')).toBe(true);
  });

  it('should update existing session without growing size', () => {
    const repo = new SessionRepository({ maxEntries: 2 });
    repo.saveSession('s1', makeState(1));
    repo.saveSession('s1', makeState(99));
    expect(repo.size).toBe(1);
    expect(repo.getSession('s1')?.turnNumber).toBe(99);
  });
});
