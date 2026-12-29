import type { FastifyInstance } from 'fastify';
import type { SavesController } from '../controllers/SavesController.js';

const SAFE_ID_PATTERN = '^[a-zA-Z0-9_-]{1,128}$';

export function registerSavesRoutes(fastify: FastifyInstance, controller: SavesController) {
  // Lista partidas salvas (tela "Continuar" - latest por campanha por padrão; ?all=true para todos)
  fastify.get<{ Querystring: { all?: string } }>('/api/saves', (req, reply) => controller.listSaves(req, reply));

  // Histórico completo de checkpoints de uma campanha
  fastify.get<{ Params: { rootId: string } }>('/api/saves/:rootId/history', {
    schema: {
      params: {
        type: 'object',
        required: ['rootId'],
        properties: {
          rootId: { type: 'string', pattern: SAFE_ID_PATTERN },
        },
      },
    },
  }, (req, reply) => controller.listHistory(req, reply));

  // Podar checkpoints antigos (mantém só o mais recente)
  fastify.post<{ Body?: { keepLatest?: boolean; rootId?: string } }>('/api/saves/prune', {
    schema: {
      body: {
        type: 'object',
        properties: {
          keepLatest: { type: 'boolean' },
          rootId: { type: 'string', pattern: SAFE_ID_PATTERN },
        },
      },
    },
  }, (req, reply) => controller.pruneSaves(req, reply));

  // Bundle completo de uma partida salva (restauração)
  fastify.get<{ Params: { sessionId: string } }>('/api/saves/:sessionId', {
    schema: {
      params: {
        type: 'object',
        required: ['sessionId'],
        properties: {
          sessionId: { type: 'string', pattern: SAFE_ID_PATTERN },
        },
      },
    },
  }, (req, reply) => controller.getSave(req, reply));

  // Apaga uma partida salva (disco + cache)
  fastify.delete<{ Params: { sessionId: string } }>('/api/saves/:sessionId', {
    schema: {
      params: {
        type: 'object',
        required: ['sessionId'],
        properties: {
          sessionId: { type: 'string', pattern: SAFE_ID_PATTERN },
        },
      },
    },
  }, (req, reply) => controller.deleteSave(req, reply));

  // Apaga a campanha inteira (todos os checkpoints do rootId)
  fastify.delete<{ Params: { rootId: string } }>('/api/saves/campaign/:rootId', {
    schema: {
      params: {
        type: 'object',
        required: ['rootId'],
        properties: {
          rootId: { type: 'string', pattern: SAFE_ID_PATTERN },
        },
      },
    },
  }, (req, reply) => controller.deleteCampaign(req, reply));
}
