import type { GameState, SessionBundle } from '../../domain/types.js';
import { SAVE_SCHEMA_VERSION } from '../../domain/types.js';
import type { SessionRepository } from '../../infrastructure/persistence/SessionRepository.js';
import { CheckpointRepository, calculateNextBranchId } from '../../infrastructure/persistence/CheckpointRepository.js';
import type { ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';

export interface CheckpointMeta {
  mode?: 'template' | 'custom';
  title?: string;
  rootId?: string;
  branchId?: number;
  depth?: number;
  branchLabel?: string;
}

/**
 * Checkpoints imutáveis de sessão: resolve (memória → disco) e persiste
 * bundles no `CheckpointRepository`. Compartilhado pelos controllers de turno,
 * setup e admin — cada turno/comando gera um checkpoint filho.
 */
export class CheckpointService {
  private readonly logger: ILogger;
  /** Cache sessionId → rootId (evita leitura de disco por request). */
  private readonly rootIds = new Map<string, string>();

  public getCachedRootId(sessionId: string): string | undefined {
    return this.rootIds.get(sessionId);
  }

  constructor(
    private readonly checkpointRepo: CheckpointRepository,
    private readonly sessionRepo: SessionRepository,
    logger?: ILogger,
  ) {
    this.logger = logger ?? nullLogger;
  }

  /** Sessão da memória; se ausente, hidrata do disco e devolve `undefined` se não existir. */
  public async resolveSession(sessionId: string): Promise<GameState | undefined> {
    const cached = this.sessionRepo.getSession(sessionId);
    if (cached) return cached;
    const bundle = await this.checkpointRepo.get(sessionId);
    if (!bundle) return undefined;
    this.sessionRepo.saveSession(sessionId, bundle.state);
    this.rootIds.set(sessionId, bundle.rootId ?? bundle.id);
    return bundle.state;
  }

  /**
   * F2: raiz da campanha de um checkpoint (1 escopo por campanha).
   * Cache em memória; miss → disco; desconhecido → o próprio id
   * (sessão só em memória / CLI).
   */
  public async resolveRootId(sessionId: string): Promise<string> {
    const cached = this.rootIds.get(sessionId);
    if (cached) return cached;
    const bundle = await this.checkpointRepo.get(sessionId);
    const rootId = bundle?.rootId ?? bundle?.id ?? sessionId;
    this.rootIds.set(sessionId, rootId);
    return rootId;
  }

  /** Cria e persiste um novo checkpoint de save no disco. */
  public async persistCheckpoint(
    parentId: string | null,
    checkpointId: string,
    state: GameState,
    meta: CheckpointMeta = {},
  ): Promise<SessionBundle> {
    const now = new Date().toISOString();
    const playerChar = state.characters.find((c) => c.isPlayer && (!c.status || c.status === 'active'));
    let rootId = meta.rootId;
    let branchId = meta.branchId;
    let depth = meta.depth;
    let mode = meta.mode;
    let title = meta.title;

    if (parentId) {
      const parent = await this.checkpointRepo.get(parentId);
      if (parent) {
        rootId = rootId ?? parent.rootId ?? parent.id;
        mode = mode ?? parent.mode;
        title = title ?? parent.title;
        depth = depth ?? ((parent.depth ?? parent.turnNumber ?? 1) + 1);
        if (branchId === undefined) {
          const allBundles = await this.checkpointRepo.list();
          branchId = calculateNextBranchId(parent, allBundles);
        }
      }
    }

    rootId = rootId ?? checkpointId;
    branchId = branchId ?? 0;
    depth = depth ?? state.turnNumber ?? 1;
    mode = mode ?? 'custom';
    title = title ?? state.narrativeStyle ?? 'Aventura';

    const bundle: SessionBundle = {
      schemaVersion: SAVE_SCHEMA_VERSION,
      id: checkpointId,
      rootId,
      parentId,
      branchId,
      depth,
      ...(meta.branchLabel !== undefined ? { branchLabel: meta.branchLabel } : {}),
      mode,
      title,
      createdAt: now,
      updatedAt: now,
      narrativeStyle: state.narrativeStyle,
      writingStyle: state.writingStyle,
      turnNumber: state.turnNumber,
      playerCharacterName: playerChar?.name ?? 'Jogador',
      lastNarrative: state.history.length > 0 ? state.history[state.history.length - 1]! : '',
      state,
    };

    await this.checkpointRepo.save(bundle);
    this.rootIds.set(checkpointId, rootId);
    if (parentId) this.rootIds.set(parentId, this.rootIds.get(parentId) ?? rootId);
    this.logger.debug('Checkpoint persistido', { checkpointId, parentId, turnNumber: state.turnNumber });
    return bundle;
  }

  /**
   * Atualiza o estado de um checkpoint recém-criado após o término do pós-processamento
   * assíncrono (extratores + memória), preservando metadados e escrita atômica no disco.
   */
  public async updateCheckpointState(checkpointId: string, updatedState: GameState): Promise<void> {
    this.sessionRepo.saveSession(checkpointId, updatedState);
    const existing = await this.checkpointRepo.get(checkpointId);
    if (!existing) return;
    const updatedBundle: SessionBundle = {
      ...existing,
      updatedAt: new Date().toISOString(),
      turnNumber: updatedState.turnNumber,
      lastNarrative: updatedState.history.length > 0 ? updatedState.history[updatedState.history.length - 1]! : existing.lastNarrative,
      state: updatedState,
    };
    await this.checkpointRepo.save(updatedBundle);
    this.logger.debug('Checkpoint sincronizado após pós-processamento', { checkpointId });
  }
}
