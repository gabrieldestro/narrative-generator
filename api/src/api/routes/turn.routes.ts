import type { FastifyInstance } from 'fastify';
import {
  CampaignSettingsUpdateSchema,
  PlayerTextBodySchema,
  SessionIdParamsSchema,
  TurnParamsSchema,
  TurnSettingsBodySchema,
  TurnStartBodySchema,
  type CampaignSettingsUpdate,
  type PlayerActionPayload,
  type SessionIdParams,
  type TurnParams,
  type TurnSettingsBody,
} from '@narrative/contracts';
import type { TurnController } from '../controllers/TurnController.js';

export function registerTurnRoutes(fastify: FastifyInstance, controller: TurnController) {
  // Stream SSE único server-driven com entrega incremental de tokens e AbortController.
  fastify.post<{ Params: SessionIdParams; Body: Partial<PlayerActionPayload> }>(
    '/api/games/:sessionId/turn/stream',
    {
      schema: {
        params: SessionIdParamsSchema,
        body: TurnStartBodySchema,
      },
    },
    (req, reply) => controller.streamTurn(req, reply),
  );

  // Turno = 1 ação + reações, em fases sequenciais com visual progressivo:
  // `start` (ação+dado+gate) → N× `react` (1 reator) → `arbiter` →
  // `narrate` → `finish` (commit + checkpoint). Ator por rotação automática
  // (`start` sem `playerText` avança NPC; jogador na vez ⇒ 409).
  fastify.post<{ Params: SessionIdParams; Body: Partial<PlayerActionPayload> }>(
    '/api/games/:sessionId/turn/start',
    {
      schema: {
        params: SessionIdParamsSchema,
        body: TurnStartBodySchema,
      },
    },
    (req, reply) => controller.startTurn(req, reply),
  );

  fastify.post<{ Params: TurnParams; Body: TurnSettingsBody }>(
    '/api/games/:sessionId/turn/:turnId/react',
    {
      schema: {
        params: TurnParamsSchema,
        body: TurnSettingsBodySchema,
      },
    },
    (req, reply) => controller.reactTurn(req, reply),
  );

  fastify.post<{ Params: TurnParams; Body: TurnSettingsBody }>(
    '/api/games/:sessionId/turn/:turnId/arbiter',
    {
      schema: {
        params: TurnParamsSchema,
        body: TurnSettingsBodySchema,
      },
    },
    (req, reply) => controller.arbiterTurn(req, reply),
  );

  fastify.post<{ Params: TurnParams; Body: TurnSettingsBody }>(
    '/api/games/:sessionId/turn/:turnId/narrate',
    {
      schema: {
        params: TurnParamsSchema,
        body: TurnSettingsBodySchema,
      },
    },
    (req, reply) => controller.narrateTurn(req, reply),
  );

  fastify.post<{ Params: TurnParams; Body: TurnSettingsBody }>(
    '/api/games/:sessionId/turn/:turnId/finish',
    {
      schema: {
        params: TurnParamsSchema,
        body: TurnSettingsBodySchema,
      },
    },
    (req, reply) => controller.finishTurn(req, reply),
  );

  // Resume após F5 + abandono explícito
  fastify.get<{ Params: TurnParams }>(
    '/api/games/:sessionId/turn/:turnId/status',
    {
      schema: {
        params: TurnParamsSchema,
      },
    },
    (req, reply) => controller.turnStatus(req, reply),
  );

  fastify.post<{ Params: TurnParams }>(
    '/api/games/:sessionId/turn/:turnId/cancel',
    {
      schema: {
        params: TurnParamsSchema,
      },
    },
    (req, reply) => controller.cancelTurn(req, reply),
  );

  // Observa/detalha um aspecto da cena sem avançar o turno
  fastify.post<{ Params: SessionIdParams; Body: PlayerActionPayload }>(
    '/api/games/:sessionId/observe',
    {
      schema: {
        params: SessionIdParamsSchema,
        body: PlayerTextBodySchema,
      },
    },
    (req, reply) => controller.observe(req, reply),
  );

  // Narra uma declaração do jogador respeitando o que foi dito e resolve o estado do mundo
  fastify.post<{ Params: SessionIdParams; Body: PlayerActionPayload }>(
    '/api/games/:sessionId/narrate',
    {
      schema: {
        params: SessionIdParamsSchema,
        body: PlayerTextBodySchema,
      },
    },
    (req, reply) => controller.narrate(req, reply),
  );

  // Consulta o estado do jogo
  fastify.get<{ Params: SessionIdParams }>(
    '/api/games/:sessionId/state',
    {
      schema: {
        params: SessionIdParamsSchema,
      },
    },
    (req, reply) => controller.getGameState(req, reply),
  );

  // Atualiza configurações da campanha explicitamente (evita reenviar credenciais em toda fase)
  fastify.put<{ Params: SessionIdParams; Body: CampaignSettingsUpdate }>(
    '/api/games/:sessionId/settings',
    {
      schema: {
        params: SessionIdParamsSchema,
        body: CampaignSettingsUpdateSchema,
      },
    },
    (req, reply) => controller.updateCampaignSettings(req, reply),
  );
}
