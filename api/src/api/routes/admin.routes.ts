import type { FastifyInstance } from 'fastify';
import {
  AdminCommandBodySchema,
  SessionIdParamsSchema,
  type AdminCommandBody,
  type SessionIdParams,
} from '@narrative/contracts';
import type { AdminController } from '../controllers/AdminController.js';

export function registerAdminRoutes(fastify: FastifyInstance, controller: AdminController) {
  // Executa um comando administrativo (itens, personagens, locais, conceitos, extrações)
  fastify.post<{ Params: SessionIdParams; Body: AdminCommandBody }>(
    '/api/games/:sessionId/command',
    {
      schema: {
        params: SessionIdParamsSchema,
        body: AdminCommandBodySchema,
      },
    },
    (req, reply) => controller.executeCommand(req, reply),
  );
}
