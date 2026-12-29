import type { GameState } from "../../domain/types.js";

export interface SessionRepositoryOptions {
  maxEntries?: number;
}

/**
 * Cache LRU em memória de sessões recentes.
 * Misses caem automaticamente no `CheckpointRepository` via `CheckpointService.resolveSession`.
 */
export class SessionRepository {
  private readonly sessions = new Map<string, GameState>();
  private readonly maxEntries: number;

  constructor(options: SessionRepositoryOptions = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? 100);
  }

  public saveSession(sessionId: string, state: GameState): void {
    if (this.sessions.has(sessionId)) {
      this.sessions.delete(sessionId);
    }
    this.sessions.set(sessionId, state);

    while (this.sessions.size > this.maxEntries) {
      const oldestKey = this.sessions.keys().next().value;
      if (oldestKey === undefined) break;
      this.sessions.delete(oldestKey);
    }
  }

  public getSession(sessionId: string): GameState | undefined {
    const existing = this.sessions.get(sessionId);
    if (existing === undefined) return undefined;
    // Refresh recency for LRU ordering
    this.sessions.delete(sessionId);
    this.sessions.set(sessionId, existing);
    return existing;
  }

  public hasSession(sessionId: string): boolean {
    return this.sessions.has(sessionId);
  }

  public deleteSession(sessionId: string): boolean {
    return this.sessions.delete(sessionId);
  }

  public get size(): number {
    return this.sessions.size;
  }
}
