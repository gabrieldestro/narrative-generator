import { z } from 'zod';
import type { InferClean } from '../utils.js';
import {
  ActionIntentSchema,
  ActionTypeSchema,
  DiceRollSchema,
  GameStateSchema,
  NpcDecisionSchema,
  SafeIdSchema,
  StepOutcomeSchema,
  TurnStepSchema,
  WorldTemplateSchema,
} from '../domain/index.js';
import { GameSettingsSchema } from '../settings/index.js';
import { CharacterSheetSchema } from '../llm/index.js';

export const SessionIdParamsSchema = z.object({
  sessionId: SafeIdSchema,
});
export type SessionIdParams = z.infer<typeof SessionIdParamsSchema>;

export const TurnParamsSchema = z.object({
  sessionId: SafeIdSchema,
  turnId: SafeIdSchema,
});
export type TurnParams = z.infer<typeof TurnParamsSchema>;

export const RootIdParamsSchema = z.object({
  rootId: SafeIdSchema,
});
export type RootIdParams = z.infer<typeof RootIdParamsSchema>;

const LooseSettingsSchema = GameSettingsSchema.partial().passthrough();

export const PlayerActionPayloadSchema = z.object({
  actionType: ActionTypeSchema.optional(),
  actionIntent: ActionIntentSchema.optional(),
  playerText: z.string(),
  characterName: z.string().optional(),
  settings: LooseSettingsSchema.optional(),
});
export type PlayerActionPayload = {
  actionType?: z.infer<typeof ActionTypeSchema>;
  actionIntent?: z.infer<typeof ActionIntentSchema>;
  playerText: string;
  characterName?: string;
  settings?: Partial<InferClean<typeof GameSettingsSchema>>;
};

export const TurnStartBodySchema = z.object({
  actionType: ActionTypeSchema.optional().default('free'),
  actionIntent: ActionIntentSchema.optional().default('neutral'),
  playerText: z.string().optional(),
  characterName: z.string().optional(),
  settings: LooseSettingsSchema.optional(),
});
export type TurnStartBody = InferClean<typeof TurnStartBodySchema>;

export const TurnSettingsBodySchema = z
  .object({
    settings: LooseSettingsSchema.optional(),
  })
  .nullish();
export type TurnSettingsBody = { settings?: Partial<InferClean<typeof GameSettingsSchema>> };

export const PlayerTextBodySchema = z.object({
  playerText: z.string(),
  characterName: z.string().optional(),
  settings: LooseSettingsSchema.optional(),
});
export type PlayerTextBody = InferClean<typeof PlayerTextBodySchema>;

export const TurnPhaseSchema = z.enum([
  'awaiting_reactions',
  'awaiting_arbiter',
  'awaiting_narrate',
  'awaiting_finish',
]);
export type TurnPhase = z.infer<typeof TurnPhaseSchema>;

export const StartTurnResponseSchema = z.object({
  sessionId: z.string(),
  turnId: z.string(),
  turnNumber: z.number(),
  actor: z.string(),
  actionText: z.string(),
  diceRoll: DiceRollSchema,
  allowed: z.array(z.object({ who: z.string(), channel: z.string() })),
  denied: z.array(z.object({ who: z.string(), why: z.string() })),
  reactionsPending: z.number(),
  sceneDescription: z.string().optional(),
});
export type StartTurnResponse = InferClean<typeof StartTurnResponseSchema>;

export const ReactTurnResponseSchema = z.object({
  sessionId: z.string(),
  turnId: z.string(),
  who: z.string(),
  action: z.string().optional(),
  ignored: z.boolean(),
  channel: z.string(),
  reactionsPending: z.number(),
  reactionsDone: z.boolean(),
});
export type ReactTurnResponse = InferClean<typeof ReactTurnResponseSchema>;

export const ArbiterTurnResponseSchema = z.object({
  sessionId: z.string(),
  turnId: z.string(),
  outcome: StepOutcomeSchema,
  reason: z.string(),
  violent: z.boolean(),
  resolutionLine: z.string(),
});
export type ArbiterTurnResponse = InferClean<typeof ArbiterTurnResponseSchema>;

export const TurnNarrateResponseSchema = z.object({
  sessionId: z.string(),
  turnId: z.string(),
  narration: z.string(),
});
export type TurnNarrateResponse = InferClean<typeof TurnNarrateResponseSchema>;

export const TurnStatusResponseSchema = z.object({
  sessionId: z.string(),
  turnId: z.string(),
  status: z.string(),
  phase: TurnPhaseSchema,
  actor: z.string(),
  actionText: z.string(),
  diceRoll: DiceRollSchema,
  reactionsPending: z.number(),
  reacted: z.array(z.object({ who: z.string(), action: z.string() })),
  ignored: z.array(z.string()),
  resolutionLine: z.string().optional(),
  narration: z.string().optional(),
});
export type TurnStatusResponse = InferClean<typeof TurnStatusResponseSchema>;

export const TurnResponseSchema = z.object({
  sessionId: z.string(),
  narrative: z.string(),
  logicalResolution: z.string(),
  updatedState: GameStateSchema,
  npcDecisions: z.array(NpcDecisionSchema).optional(),
  diceRolls: z.array(DiceRollSchema).optional(),
  stepTrace: z.array(TurnStepSchema).optional(),
  nextActor: z.string().nullable(),
  awaitingPlayer: z.boolean(),
});
export type TurnResponse = InferClean<typeof TurnResponseSchema>;

export const TurnStreamEventSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('turn:started'), data: StartTurnResponseSchema }),
  z.object({ event: z.literal('turn:reaction'), data: ReactTurnResponseSchema }),
  z.object({ event: z.literal('turn:arbiter'), data: ArbiterTurnResponseSchema }),
  z.object({
    event: z.literal('narrative:delta'),
    data: z.object({ turnId: z.string(), token: z.string() }),
  }),
  z.object({
    event: z.literal('narrative:done'),
    data: z.object({ turnId: z.string(), narration: z.string() }),
  }),
  z.object({ event: z.literal('turn:committed'), data: TurnResponseSchema }),
  z.object({
    event: z.literal('state:synced'),
    data: z.object({ sessionId: z.string(), updatedState: GameStateSchema }),
  }),
  z.object({
    event: z.literal('turn:cancelled'),
    data: z.object({ turnId: z.string(), reason: z.string() }),
  }),
  z.object({
    event: z.literal('turn:error'),
    data: z.object({
      turnId: z.string().optional(),
      code: z.string(),
      message: z.string(),
    }),
  }),
]);
export type TurnStreamEvent = z.infer<typeof TurnStreamEventSchema>;

export const CreateGameBodySchema = z.object({
  mode: z.enum(['template', 'custom']),
  templateName: z.string().optional(),
  customPrompt: z.string().optional(),
  world: z.record(z.string(), z.unknown()).optional(),
  settings: LooseSettingsSchema.optional(),
});
export type CreateGameBody = InferClean<typeof CreateGameBodySchema>;

export const SaveWorldBodySchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  narrativeStyle: z.string().optional(),
  writingStyle: z.string().optional(),
  worldContext: z.string(),
  characters: z.array(z.unknown()).optional(),
  locations: z.array(z.unknown()).optional(),
  concepts: z.array(z.unknown()).optional(),
});
export type SaveWorldBody = InferClean<typeof SaveWorldBodySchema>;

export const EnrichBodySchema = z.object({
  field: z.string(),
  value: z.string(),
  context: z.record(z.string(), z.unknown()).optional(),
  action: z.enum(['enrich', 'summarize']).optional(),
});
export type EnrichBody = InferClean<typeof EnrichBodySchema>;

export const AdminCommandBodySchema = z.object({
  command: z.string(),
  args: z.array(z.string()).optional(),
  fields: z.record(z.string(), z.unknown()).optional(),
  settings: LooseSettingsSchema.optional(),
});
export type AdminCommandBody = {
  command: string;
  args?: string[];
  fields?: Record<string, unknown>;
  settings?: Partial<InferClean<typeof GameSettingsSchema>>;
};

export const AdminCommandResponseSchema = z.object({
  sessionId: z.string(),
  message: z.string(),
  updatedState: GameStateSchema,
  payload: z
    .union([z.object({ sheet: CharacterSheetSchema }), z.record(z.string(), z.unknown())])
    .optional(),
});
export type AdminCommandResponse = InferClean<typeof AdminCommandResponseSchema>;

export const PruneSavesBodySchema = z
  .object({
    keepLatest: z.boolean().optional(),
    rootId: SafeIdSchema.optional(),
  })
  .nullish();
export type PruneSavesBody = { keepLatest?: boolean; rootId?: string };
