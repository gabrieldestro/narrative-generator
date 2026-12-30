import type { ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';

/**
 * Fila assíncrona de pós-processamento por campanha (`rootId`) com barreira de consistência.
 * Permite entregar a narração imediatamente ao jogador enquanto extratores e consolidação de
 * memória rodam em background; qualquer novo comando/turno na mesma campanha aguarda `waitFor(rootId)`.
 */
export class PostProcessQueue {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly logger: ILogger;

  constructor(logger?: ILogger) {
    this.logger = logger ?? nullLogger;
  }

  /**
   * Enfileira um job para a campanha `rootId`, serializando-o após qualquer job anterior
   * da mesma campanha. Falhas são isoladas e logadas para nunca bloquear turnos futuros.
   */
  enqueue(rootId: string, job: () => Promise<void>): Promise<void> {
    const prev = this.tails.get(rootId) ?? Promise.resolve();
    const run = prev
      .catch(() => undefined)
      .then(async () => {
        try {
          await job();
        } catch (err) {
          this.logger.warn('[PostProcessQueue] falha em job de background', {
            rootId,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      });

    const tracked = run.finally(() => {
      if (this.tails.get(rootId) === tracked) {
        this.tails.delete(rootId);
      }
    });

    this.tails.set(rootId, tracked);
    return tracked;
  }

  /** Barreira de consistência: aguarda o job pendente da campanha (resolve em 0ms se ociosa). */
  async waitFor(rootId: string): Promise<void> {
    const current = this.tails.get(rootId);
    if (!current) return;
    await current;
  }

  isPending(rootId: string): boolean {
    return this.tails.has(rootId);
  }

  get activeCount(): number {
    return this.tails.size;
  }

  /** Graceful shutdown: aguarda todos os jobs ativos de todas as campanhas. */
  async drainAll(): Promise<void> {
    if (this.tails.size === 0) return;
    await Promise.allSettled([...this.tails.values()]);
  }
}
