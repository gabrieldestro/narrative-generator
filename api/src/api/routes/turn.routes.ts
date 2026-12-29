import type { FastifyInstance } from 'fastify';
import type { GameSettings, PlayerActionPayload } from '../../domain/types.js';
import type { TurnController } from '../controllers/TurnController.js';

const SAFE_ID_PATTERN = '^[a-zA-Z0-9_-]{1,128}$';

const sessionIdParams = {
  type: 'object',
  required: ['sessionId'],
  properties: {
    sessionId: { type: 'string', pattern: SAFE_ID_PATTERN },
  },
} as const;

const turnParams = {
  type: 'object',
  required: ['sessionId', 'turnId'],
  properties: {
    sessionId: { type: 'string', pattern: SAFE_ID_PATTERN },
    turnId: { type: 'string', pattern: SAFE_ID_PATTERN },
  },
} as const;

const playerTextBody = {
  type: 'object',
  required: ['playerText'],
  properties: {
    playerText: { type: 'string' },
    characterName: { type: 'string' },
    settings: { type: 'object', additionalProperties: true },
  },
} as const;

const turnBody = {
  type: 'object',
  required: [],
  properties: {
    actionType: {
      type: 'string',
      enum: ['observe', 'speak', 'attack', 'sneak', 'use_item', 'interact', 'flee', 'free'],
      default: 'free',
    },
    actionIntent: {
      type: 'string',
      enum: ['curious', 'aggressive', 'cautious', 'friendly', 'intimidating', 'desperate', 'neutral'],
      default: 'neutral',
    },
    playerText: { type: 'string' },
    characterName: { type: 'string' },
    settings: { type: 'object', additionalProperties: true },
  },
} as const;

type SessionIdParams = { sessionId: string };
type TurnParams = { sessionId: string; turnId: string };
type TurnSettingsBody = Partial<{ settings: Partial<PlayerActionPayload['settings']> }>;

export function registerTurnRoutes(fastify: FastifyInstance, controller: TurnController) {
  // Turno = 1 ação + reações, em fases sequenciais com visual progressivo:
  // `start` (ação+dado+gate) → N× `react` (1 reator) → `arbiter` →
  // `narrate` → `finish` (commit + checkpoint). Ator por rotação automática
  // (`start` sem `playerText` avança NPC; jogador na vez ⇒ 409).
  fastify.post<{ Params: SessionIdParams; Body: Partial<PlayerActionPayload> }>('/api/games/:sessionId/turn/start', {
    schema: {
      params: sessionIdParams,
      body: turnBody,
    },
  }, (req, reply) => controller.startTurn(req, reply));

  fastify.post<{ Params: TurnParams; Body: TurnSettingsBody }>('/api/games/:sessionId/turn/:turnId/react', {
    schema: {
      params: turnParams,
    },
  }, (req, reply) => controller.reactTurn(req, reply));

  fastify.post<{ Params: TurnParams; Body: TurnSettingsBody }>('/api/games/:sessionId/turn/:turnId/arbiter', {
    schema: {
      params: turnParams,
    },
  }, (req, reply) => controller.arbiterTurn(req, reply));

  fastify.post<{ Params: TurnParams; Body: TurnSettingsBody }>('/api/games/:sessionId/turn/:turnId/narrate', {
    schema: {
      params: turnParams,
    },
  }, (req, reply) => controller.narrateTurn(req, reply));

  fastify.post<{ Params: TurnParams; Body: TurnSettingsBody }>('/api/games/:sessionId/turn/:turnId/finish', {
    schema: {
      params: turnParams,
    },
  }, (req, reply) => controller.finishTurn(req, reply));

  // Resume após F5 + abandono explícito
  fastify.get<{ Params: TurnParams }>('/api/games/:sessionId/turn/:turnId/status', {
    schema: {
      params: turnParams,
    },
  }, (req, reply) => controller.turnStatus(req, reply));

  fastify.post<{ Params: TurnParams }>('/api/games/:sessionId/turn/:turnId/cancel', {
    schema: {
      params: turnParams,
    },
  }, (req, reply) => controller.cancelTurn(req, reply));

  // Observa/detalha um aspecto da cena sem avançar o turno
  fastify.post<{ Params: SessionIdParams; Body: PlayerActionPayload }>('/api/games/:sessionId/observe', {
    schema: {
      params: sessionIdParams,
      body: playerTextBody,
    },
  }, (req, reply) => controller.observe(req, reply));

  // Narra uma declaração do jogador respeitando o que foi dito e resolve o estado do mundo
  fastify.post<{ Params: SessionIdParams; Body: PlayerActionPayload }>('/api/games/:sessionId/narrate', {
    schema: {
      params: sessionIdParams,
      body: playerTextBody,
    },
  }, (req, reply) => controller.narrate(req, reply));

  // Consulta o estado do jogo
  fastify.get<{ Params: SessionIdParams }>('/api/games/:sessionId/state', {
    schema: {
      params: sessionIdParams,
    },
  }, (req, reply) => controller.getGameState(req, reply));

  // Atualiza configurações da campanha explicitamente (evita reenviar credenciais em toda fase)
  fastify.put<{ Params: SessionIdParams; Body: Partial<GameSettings> }>('/api/games/:sessionId/settings', {
    schema: {
      params: sessionIdParams,
      body: {
        type: 'object',
        additionalProperties: false,
        properties: {
          memoryWindowSize: { type: 'integer', minimum: 1, maximum: 50 },
          debug: { type: 'boolean' },
          godMode: { type: 'boolean' },
          unexpectedEventChance: { type: 'number', minimum: 0, maximum: 1 },
          narrationSize: { type: 'string', enum: ['concise', 'balanced', 'descriptive'] },
          maxHealRetries: { type: 'integer', minimum: 0, maximum: 10 },
          jsonRepairMaxInputChars: { type: 'integer', minimum: 500, maximum: 50000 },
          apiUrl: { type: 'string' },
          model: { type: 'string' },
          apiToken: { type: 'string' },
        },
      },
    },
  }, (req, reply) => controller.updateCampaignSettings(req, reply));
}
