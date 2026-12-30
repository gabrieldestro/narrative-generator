import type { FastifyInstance } from 'fastify';
import { CreateGameBodySchema, SaveWorldBodySchema } from '@narrative/contracts';
import type { WorldTemplate } from '../../domain/types.js';
import type { CreateGameRequestBody, SetupController } from '../controllers/SetupController.js';

export function registerSetupRoutes(fastify: FastifyInstance, controller: SetupController) {
  // Lista templates de mundos
  fastify.get('/api/worlds', (req, reply) => controller.listWorlds(req, reply));

  // Salva um cenário customizado como template reutilizável (não cria jogo)
  fastify.post<{ Body: Partial<WorldTemplate> }>(
    '/api/worlds',
    {
      schema: {
        body: SaveWorldBodySchema,
      },
    },
    (req, reply) => controller.saveWorld(req, reply),
  );

  // Cria um novo jogo
  fastify.post<{ Body: CreateGameRequestBody }>(
    '/api/games/new',
    {
      schema: {
        body: CreateGameBodySchema,
      },
    },
    (req, reply) => controller.createGame(req, reply),
  );
}
