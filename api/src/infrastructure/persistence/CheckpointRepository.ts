import * as fs from 'fs/promises';
import * as path from 'path';
import { randomUUID } from 'crypto';
import type { SessionBundle, SavedGameSummary } from '../../domain/types.js';
import { SAVE_SCHEMA_VERSION } from '../../domain/types.js';
import type { ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';

export const SAFE_CHECKPOINT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
const INDEX_FILENAME = '_index.json';

export function assertSafeCheckpointId(id: string): void {
  if (typeof id !== 'string' || !SAFE_CHECKPOINT_ID_PATTERN.test(id)) {
    throw new Error(`Invalid checkpoint id: '${String(id)}'`);
  }
}

export interface PruneResult {
  deleted: number;
  kept: string | null;
}

export interface ICheckpointRepository {
  list(): Promise<SessionBundle[]>;
  listLatestPerRoot(): Promise<SavedGameSummary[]>;
  listByRootId(rootId: string): Promise<SavedGameSummary[]>;
  get(id: string): Promise<SessionBundle | null>;
  save(bundle: SessionBundle): Promise<void>;
  delete(id: string): Promise<void>;
  deleteByRootId(rootId: string): Promise<string[]>;
  prune(options: { keepLatest?: boolean; rootId?: string }): Promise<PruneResult>;
}

export function calculateNextBranchId(parent: SessionBundle, all: SessionBundle[]): number {
  const siblings = all.filter(b => b.parentId === parent.id);
  if (siblings.length === 0) {
    return parent.branchId ?? 0; // continua a mesma linha
  }
  const max = Math.max(...all.map(b => b.branchId ?? 0), 0);
  return max + 1; // novo ramo bifurcado
}

type CheckpointIndex = Record<string, SavedGameSummary>;

// Repositório de checkpoints de save em disco (1 arquivo JSON por checkpoint: api/saves/<checkpointId>.json).
// Escrita atômica (temp + rename) + índice leve `_index.json` para listagens O(1) sem ler GameState.
export class CheckpointRepository implements ICheckpointRepository {
  private readonly dir: string;
  private readonly logger: ILogger;
  private indexCache: CheckpointIndex | null = null;
  private indexLock: Promise<void> = Promise.resolve();

  constructor(dir: string = path.join(process.cwd(), 'saves'), logger?: ILogger) {
    this.dir = dir;
    this.logger = logger ?? nullLogger;
  }

  private withIndexLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.indexLock.then(fn, fn);
    this.indexLock = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private filePath(id: string): string {
    assertSafeCheckpointId(id);
    const resolvedDir = path.resolve(this.dir);
    const target = path.resolve(resolvedDir, `${id}.json`);
    if (!target.startsWith(resolvedDir + path.sep)) {
      throw new Error(`Checkpoint path escapes saves directory: '${id}'`);
    }
    return target;
  }

  private indexPath(): string {
    return path.join(this.dir, INDEX_FILENAME);
  }

  private async ensureDir(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
  }

  private sortByUpdatedAtDesc<T extends { updatedAt?: string; createdAt?: string }>(items: T[]): T[] {
    return items.sort((a, b) => {
      const timeA = new Date(a.updatedAt ?? a.createdAt ?? 0).getTime();
      const timeB = new Date(b.updatedAt ?? b.createdAt ?? 0).getTime();
      return timeB - timeA;
    });
  }

  private toSummary(bundle: SessionBundle): SavedGameSummary {
    const { state: _state, schemaVersion: _v, ...summary } = bundle;
    return summary;
  }

  private async writeIndex(index: CheckpointIndex): Promise<void> {
    await this.ensureDir();
    const finalPath = this.indexPath();
    const tempPath = `${finalPath}.${randomUUID()}.tmp`;
    await fs.writeFile(tempPath, JSON.stringify(index, null, 2), 'utf-8');
    await fs.rename(tempPath, finalPath);
    this.indexCache = index;
  }

  private async rebuildIndex(): Promise<CheckpointIndex> {
    const bundles = await this.list();
    const index: CheckpointIndex = {};
    for (const bundle of bundles) {
      index[bundle.id] = this.toSummary(bundle);
    }
    await this.writeIndex(index);
    return index;
  }

  private async loadIndex(): Promise<CheckpointIndex> {
    if (this.indexCache !== null) {
      return this.indexCache;
    }

    await this.ensureDir();
    try {
      const raw = await fs.readFile(this.indexPath(), 'utf-8');
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        this.indexCache = parsed as CheckpointIndex;
        return this.indexCache;
      }
      this.logger.warn('Índice de saves com formato inválido; reconstruindo', { path: this.indexPath() });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.warn('Índice de saves corrompido ou ilegível; reconstruindo', {
          path: this.indexPath(),
          error: String((err as Error)?.message ?? err),
        });
      }
    }

    return this.rebuildIndex();
  }

  public async list(): Promise<SessionBundle[]> {
    await this.ensureDir();
    const files = await fs.readdir(this.dir);
    const bundles: SessionBundle[] = [];

    for (const file of files) {
      if (!file.endsWith('.json') || file.endsWith('.tmp.json') || file === INDEX_FILENAME) {
        continue;
      }
      const bundle = await this.readBundle(path.join(this.dir, file));
      if (bundle) {
        bundles.push(this.migrate(bundle));
      }
    }
    return this.sortByUpdatedAtDesc(bundles);
  }

  // Retorna apenas 1 checkpoint mais recente por campanha (rootId), ordenado DESC.
  // Lê apenas o índice leve `_index.json` (sem fazer parse de GameState).
  public async listLatestPerRoot(): Promise<SavedGameSummary[]> {
    const index = await this.withIndexLock(() => this.loadIndex());
    const latestMap = new Map<string, SavedGameSummary>();

    for (const summary of Object.values(index)) {
      const root = summary.rootId || summary.id;
      const current = latestMap.get(root);
      if (!current) {
        latestMap.set(root, summary);
      } else {
        const timeCurrent = new Date(current.updatedAt ?? current.createdAt ?? 0).getTime();
        const timeSummary = new Date(summary.updatedAt ?? summary.createdAt ?? 0).getTime();
        if (timeSummary > timeCurrent) {
          latestMap.set(root, summary);
        }
      }
    }

    return this.sortByUpdatedAtDesc(Array.from(latestMap.values()));
  }

  // Retorna todos os checkpoints de uma campanha (rootId), ordenados DESC.
  public async listByRootId(rootId: string): Promise<SavedGameSummary[]> {
    const index = await this.withIndexLock(() => this.loadIndex());
    const filtered = Object.values(index).filter(s => s.rootId === rootId || s.id === rootId);
    return this.sortByUpdatedAtDesc(filtered);
  }

  public async prune(options: { keepLatest?: boolean; rootId?: string }): Promise<PruneResult> {
    return this.withIndexLock(async () => {
      const index = await this.loadIndex();
      const allSummaries = this.sortByUpdatedAtDesc(Object.values(index));
      if (allSummaries.length === 0) {
        return { deleted: 0, kept: null };
      }

      if (options.rootId) {
        const rootSummaries = allSummaries.filter(s => s.rootId === options.rootId || s.id === options.rootId);
        if (rootSummaries.length <= 1) {
          return { deleted: 0, kept: rootSummaries[0]?.id ?? null };
        }
        const [latest, ...toDelete] = rootSummaries;
        let deleted = 0;
        for (const item of toDelete) {
          await this.unlinkCheckpoint(item.id);
          delete index[item.id];
          deleted++;
        }
        await this.writeIndex(index);
        this.logger.info('Histórico de campanha podado (prune)', { rootId: options.rootId, deleted, kept: latest!.id });
        return { deleted, kept: latest!.id };
      }

      if (options.keepLatest) {
        if (allSummaries.length <= 1) {
          return { deleted: 0, kept: allSummaries[0]?.id ?? null };
        }
        const [latest, ...toDelete] = allSummaries;
        let deleted = 0;
        for (const item of toDelete) {
          await this.unlinkCheckpoint(item.id);
          delete index[item.id];
          deleted++;
        }
        await this.writeIndex(index);
        this.logger.info('Histórico global podado (prune)', { deleted, kept: latest!.id });
        return { deleted, kept: latest!.id };
      }

      return { deleted: 0, kept: allSummaries[0]?.id ?? null };
    });
  }

  public async get(id: string): Promise<SessionBundle | null> {
    const bundle = await this.readBundle(this.filePath(id));
    return bundle ? this.migrate(bundle) : null;
  }

  public async save(bundle: SessionBundle): Promise<void> {
    await this.ensureDir();
    const finalPath = this.filePath(bundle.id);
    const tempPath = `${finalPath}.${randomUUID()}.tmp`;
    const data = JSON.stringify(bundle, null, 2);
    await fs.writeFile(tempPath, data, 'utf-8');
    await fs.rename(tempPath, finalPath);

    await this.withIndexLock(async () => {
      const index = await this.loadIndex();
      const migrated = this.migrate(bundle);
      index[migrated.id] = this.toSummary(migrated);
      await this.writeIndex(index);
    });
  }

  private async unlinkCheckpoint(id: string): Promise<void> {
    try {
      await fs.unlink(this.filePath(id));
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.logger.warn('Falha ao apagar save', { id, error: String((error as Error)?.message ?? error) });
        throw error;
      }
    }
  }

  public async delete(id: string): Promise<void> {
    await this.unlinkCheckpoint(id);
    await this.withIndexLock(async () => {
      const index = await this.loadIndex();
      if (id in index) {
        delete index[id];
        await this.writeIndex(index);
      }
    });
  }

  /**
   * Apaga TODOS os checkpoints de uma campanha (mesmo rootId) — usado pelo
   * "Excluir partida" da tela inicial. Sem isso, deletar só o checkpoint mais
   * recente faz o card "voltar" no F5 (o próximo checkpoint vira o latest).
   * Retorna os ids apagados.
   */
  public async deleteByRootId(rootId: string): Promise<string[]> {
    return this.withIndexLock(async () => {
      const index = await this.loadIndex();
      const targets = Object.values(index).filter((s) => s.rootId === rootId || s.id === rootId);
      const deleted: string[] = [];
      for (const summary of targets) {
        await this.unlinkCheckpoint(summary.id);
        delete index[summary.id];
        deleted.push(summary.id);
      }
      if (deleted.length > 0) {
        await this.writeIndex(index);
      }
      return deleted;
    });
  }

  // Migração de versão: bundles antigos (sem schemaVersion ou v1/v2) são migrados para v5.
  // Nunca destrói dados — preserva campos desconhecidos ao re-gravar.
  public migrate(bundle: SessionBundle): SessionBundle {
    const raw = bundle as any;
    let schemaVersion = raw.schemaVersion ?? 1;
    const state = { ...bundle.state };

    if (schemaVersion === 1) {
      if (!state.concepts) {
        state.concepts = [];
      }
      schemaVersion = 2;
    }

    if (schemaVersion === 2) {
      // v2 -> v3: metadados de branching (sem mudança no GameState).
      schemaVersion = 3;
    }

    if (schemaVersion === 3) {
      // v3 -> v4: campos opcionais do step.
      // Nunca destrói: só preenche defaults quando ausentes.
      if (!Array.isArray(state.events)) {
        state.events = [];
      }
      if (typeof state.nextSeq !== 'number') {
        const maxSeq = state.events.reduce(
          (m: number, e: any) => Math.max(m, typeof e?.seq === 'number' ? e.seq : 0),
          0,
        );
        state.nextSeq = maxSeq + 1;
      }
      if (Array.isArray(state.characters)) {
        state.characters = state.characters.map((c: any) => ({
          vitality: 'ileso',
          conditions: [],
          ...c,
        }));
      }
      schemaVersion = 4;
    }

    if (schemaVersion === 4) {
      // v4 -> v5: memória factual da cena (preenche defaults quando ausentes).
      if (state.factSheet === undefined || state.factSheet === null || typeof state.factSheet !== 'object') {
        state.factSheet = { facts: [], threads: [] };
      } else {
        if (!Array.isArray((state.factSheet as any).facts)) {
          (state.factSheet as any).facts = [];
        }
        if (!Array.isArray((state.factSheet as any).threads)) {
          (state.factSheet as any).threads = [];
        }
      }
      schemaVersion = 5;
    }

    const rootId = raw.rootId ?? raw.id;
    const parentId = raw.parentId !== undefined ? raw.parentId : null;
    const branchId = typeof raw.branchId === 'number' ? raw.branchId : 0;
    const depth = typeof raw.depth === 'number' ? raw.depth : (raw.turnNumber ?? state.turnNumber ?? 1);

    if (schemaVersion !== SAVE_SCHEMA_VERSION) {
      this.logger.warn('schemaVersion desconhecido, tratando como v5', { id: bundle.id, schemaVersion });
    }

    return {
      ...bundle,
      schemaVersion: SAVE_SCHEMA_VERSION,
      rootId,
      parentId,
      branchId,
      depth,
      state,
    };
  }

  private async readBundle(filePath: string): Promise<SessionBundle | null> {
    try {
      const raw = await fs.readFile(filePath, 'utf-8');
      return JSON.parse(raw) as SessionBundle;
    } catch (error: unknown) {
      this.logger.warn('Arquivo de save corrompido ou ilegível; ignorando', {
        filePath,
        error: String((error as Error)?.message ?? error),
      });
      return null;
    }
  }
}
