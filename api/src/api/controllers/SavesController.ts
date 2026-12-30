import type { FastifyRequest, FastifyReply } from 'fastify';
import type { SessionRepository } from '../../infrastructure/persistence/SessionRepository.js';
import { CheckpointRepository } from '../../infrastructure/persistence/CheckpointRepository.js';
import type { PostProcessQueue } from '../../application/turn/PostProcessQueue.js';
import type { ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';

/** Partidas salvas / checkpoints — tela "Continuar" e histórico da campanha (front: new-game, history). */
export class SavesController {
  private readonly logger: ILogger;

  constructor(
    private readonly checkpointRepo: CheckpointRepository,
    private readonly sessionRepo: SessionRepository,
    logger?: ILogger,
    private readonly postProcessQueue?: PostProcessQueue,
  ) {
    this.logger = logger ?? nullLogger;
  }

  public async listSaves(
    req: FastifyRequest<{ Querystring: { all?: string } }>,
    reply: FastifyReply
  ): Promise<void> {
    const showAll = req.query?.all === 'true' || req.query?.all === '1';
    if (showAll) {
      const bundles = await this.checkpointRepo.list();
      this.logger.debug('Listando todos os checkpoints salvos', { count: bundles.length });
      return reply.status(200).send(bundles);
    }
    const summaries = await this.checkpointRepo.listLatestPerRoot();
    this.logger.debug('Listando partidas salvas (latest por campanha)', { count: summaries.length });
    return reply.status(200).send(summaries);
  }

  public async listHistory(
    req: FastifyRequest<{ Params: { rootId: string } }>,
    reply: FastifyReply
  ): Promise<void> {
    const { rootId } = req.params;
    await this.postProcessQueue?.waitFor(rootId);
    const history = await this.checkpointRepo.listByRootId(rootId);
    this.logger.debug('Listando histórico de checkpoints da campanha', { rootId, count: history.length });
    return reply.status(200).send(history);
  }

  public async pruneSaves(
    req: FastifyRequest<{ Body?: { keepLatest?: boolean; rootId?: string } }>,
    reply: FastifyReply
  ): Promise<void> {
    const options = req.body ?? {};
    if (options.rootId) {
      await this.postProcessQueue?.waitFor(options.rootId);
    } else {
      await this.postProcessQueue?.drainAll();
    }
    const result = await this.checkpointRepo.prune(options);
    this.logger.info('Checkpoints podados', { deleted: result.deleted, kept: result.kept });
    return reply.status(200).send(result);
  }

  public async getSave(
    req: FastifyRequest<{ Params: { sessionId: string } }>,
    reply: FastifyReply
  ): Promise<void> {
    const { sessionId } = req.params;
    const bundle = await this.checkpointRepo.get(sessionId);

    if (!bundle) {
      this.logger.warn('Save não encontrado', { sessionId });
      return reply.status(404).send({ error: `Save '${sessionId}' não encontrado.` });
    }

    return reply.status(200).send(bundle);
  }

  public async deleteSave(
    req: FastifyRequest<{ Params: { sessionId: string } }>,
    reply: FastifyReply
  ): Promise<void> {
    const { sessionId } = req.params;
    const existing = await this.checkpointRepo.get(sessionId);
    if (existing?.rootId) {
      await this.postProcessQueue?.waitFor(existing.rootId);
    }
    await this.checkpointRepo.delete(sessionId);
    this.sessionRepo.deleteSession(sessionId);
    this.logger.info('Save apagado', { sessionId });
    return reply.status(204).send();
  }

  /**
   * Apaga a campanha inteira (todos os checkpoints do rootId) — usado pelo
   * "Excluir partida" da tela inicial. Deletar só 1 checkpoint fazia o card
   * reaparecer no F5 (o checkpoint anterior virava o latest da campanha).
   */
  public async deleteCampaign(
    req: FastifyRequest<{ Params: { rootId: string } }>,
    reply: FastifyReply
  ): Promise<void> {
    const { rootId } = req.params;
    await this.postProcessQueue?.waitFor(rootId);
    const deletedIds = await this.checkpointRepo.deleteByRootId(rootId);
    for (const id of deletedIds) {
      this.sessionRepo.deleteSession(id);
    }
    this.logger.info('Campanha apagada', { rootId, deleted: deletedIds.length });
    return reply.status(200).send({ deleted: deletedIds.length, ids: deletedIds });
  }
}
