import type { FastifyInstance } from 'fastify';
import {
  PruneSavesBodySchema,
  RootIdParamsSchema,
  SessionIdParamsSchema,
  type PruneSavesBody,
  type RootIdParams,
  type SessionIdParams,
} from '@narrative/contracts';
import type { SavesController } from '../controllers/SavesController.js';

export function registerSavesRoutes(fastify: FastifyInstance, controller: SavesController) {
  // Lista partidas salvas (tela "Continuar" - latest por campanha por padrão; ?all=true para todos)
  fastify.get<{ Querystring: { all?: string } }>('/api/saves', (req, reply) => controller.listSaves(req, reply));

  // Histórico completo de checkpoints de uma campanha
  fastify.get<{ Params: RootIdParams }>(
    '/api/saves/:rootId/history',
    {
      schema: {
        params: RootIdParamsSchema,
      },
    },
    (req, reply) => controller.listHistory(req, reply),
  );

  // Podar checkpoints antigos (mantém só o mais recente)
  fastify.post<{ Body?: PruneSavesBody }>(
    '/api/saves/prune',
    {
      schema: {
        body: PruneSavesBodySchema,
      },
    },
    (req, reply) => controller.pruneSaves(req, reply),
  );

  // Bundle completo de uma partida salva (restauração)
  fastify.get<{ Params: SessionIdParams }>(
    '/api/saves/:sessionId',
    {
      schema: {
        params: SessionIdParamsSchema,
      },
    },
    (req, reply) => controller.getSave(req, reply),
  );

  // Apaga uma partida salva (disco + cache)
  fastify.delete<{ Params: SessionIdParams }>(
    '/api/saves/:sessionId',
    {
      schema: {
        params: SessionIdParamsSchema,
      },
    },
    (req, reply) => controller.deleteSave(req, reply),
  );

  // Apaga a campanha inteira (todos os checkpoints do rootId)
  fastify.delete<{ Params: RootIdParams }>(
    '/api/saves/campaign/:rootId',
    {
      schema: {
        params: RootIdParamsSchema,
      },
    },
    (req, reply) => controller.deleteCampaign(req, reply),
  );
}
