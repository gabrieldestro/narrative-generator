import type { FastifyInstance } from 'fastify';
import { EnrichBodySchema } from '@narrative/contracts';
import type { EnrichController, EnrichRequestBody } from '../controllers/EnrichController.js';

export function registerEnrichRoutes(fastify: FastifyInstance, enrichController: EnrichController) {
  // Enriquecer um campo do formulário de cenário customizado via LLM
  fastify.post<{ Body: EnrichRequestBody }>(
    '/api/games/enrich',
    {
      schema: {
        body: EnrichBodySchema,
      },
    },
    (req, reply) => enrichController.enrich(req, reply),
  );
}
