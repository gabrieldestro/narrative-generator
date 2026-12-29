import type { FastifyRequest, FastifyReply } from 'fastify';
import type { WorldTemplate } from '../../domain/types.js';
import type { LlmService } from '../../application/shared/LlmService.js';
import { EnrichService } from '../../application/setup/EnrichService.js';
import type { ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';

export interface EnrichRequestBody {
  field: string;
  value: string;
  context?: Partial<WorldTemplate>;
  action?: 'enrich' | 'summarize';
}

export class EnrichController {
  private readonly enrichService: EnrichService;
  private readonly logger: ILogger;

  constructor(llmService: LlmService, logger?: ILogger) {
    this.enrichService = new EnrichService(llmService);
    this.logger = logger ?? nullLogger;
  }

  public async enrich(
    req: FastifyRequest<{ Body: EnrichRequestBody }>,
    reply: FastifyReply,
  ): Promise<void> {
    const { field, value, context, action } = req.body ?? ({} as EnrichRequestBody);

    if (!field || typeof value !== 'string') {
      return reply.status(400).send({ error: "Os campos 'field' e 'value' são obrigatórios." });
    }
    const resolvedAction = action ?? 'enrich';
    if (resolvedAction !== 'enrich' && resolvedAction !== 'summarize') {
      return reply.status(400).send({ error: "O campo 'action' deve ser 'enrich' ou 'summarize'." });
    }
    if (resolvedAction === 'summarize' && !value.trim()) {
      return reply.status(400).send({ error: "O campo 'value' não pode estar vazio para resumir." });
    }

    try {
      const enriched = await this.enrichService.transformField(field, value, context ?? {}, resolvedAction);
      return reply.status(200).send({ enriched });
    } catch (err) {
      this.logger.error('[Enrich] falha ao enriquecer campo', err instanceof Error ? err : new Error(String(err)));
      // Em caso de erro (timeout, rate limit), devolve o valor original para não quebrar o fluxo do usuário.
      return reply.status(200).send({ enriched: value });
    }
  }
}
