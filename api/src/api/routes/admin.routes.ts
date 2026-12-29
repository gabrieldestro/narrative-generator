import type { FastifyInstance } from 'fastify';
import type { GameSettings } from '../../domain/types.js';
import type { AdminController } from '../controllers/AdminController.js';

const SAFE_ID_PATTERN = '^[a-zA-Z0-9_-]{1,128}$';

type AdminCommandBody = {
  command: string;
  args?: string[];
  fields?: Record<string, unknown>;
  settings?: Partial<GameSettings>;
};

export function registerAdminRoutes(fastify: FastifyInstance, controller: AdminController) {
  // Executa um comando administrativo (itens, personagens, locais, conceitos, extrações)
  fastify.post<{ Params: { sessionId: string }; Body: AdminCommandBody }>('/api/games/:sessionId/command', {
    schema: {
      params: {
        type: 'object',
        required: ['sessionId'],
        properties: {
          sessionId: { type: 'string', pattern: SAFE_ID_PATTERN },
        },
      },
      body: {
        type: 'object',
        required: ['command'],
        properties: {
          command: { type: 'string' },
          args: { type: 'array', items: { type: 'string' } },
          fields: { type: 'object', additionalProperties: true },
          settings: { type: 'object', additionalProperties: true },
        },
      },
    },
  }, (req, reply) => controller.executeCommand(req, reply));
}
