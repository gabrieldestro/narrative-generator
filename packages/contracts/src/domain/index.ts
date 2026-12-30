import { z } from 'zod';
import type { InferClean } from '../utils.js';

export const SAFE_ID_PATTERN = '^[a-zA-Z0-9_-]{1,128}$';
export const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

export const SafeIdSchema = z.string().regex(SAFE_ID_REGEX, 'ID inválido');

export const ScratchpadEntrySchema = z.object({
  turn: z.number(),
  objective: z.string(),
  action: z.string(),
  result: z.enum(['success', 'failure']),
  reasoning: z.string(),
});
export type ScratchpadEntry = InferClean<typeof ScratchpadEntrySchema>;

export const LocationSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  connectedTo: z.array(z.string()),
});
export type Location = InferClean<typeof LocationSchema>;

export const ConceptTypeSchema = z.enum(['item', 'faction', 'state', 'region', 'place', 'custom']);
export type ConceptType = z.infer<typeof ConceptTypeSchema>;

export const WorldConceptSchema = z.object({
  id: z.string(),
  type: ConceptTypeSchema,
  name: z.string(),
  description: z.string(),
});
export type WorldConcept = InferClean<typeof WorldConceptSchema>;

export const CharacterStatusSchema = z.enum(['active', 'dead', 'lost']);
export type CharacterStatus = z.infer<typeof CharacterStatusSchema>;

export const VitalitySchema = z.enum(['ileso', 'ferido', 'grave', 'caído']);
export type Vitality = z.infer<typeof VitalitySchema>;

export const ActionTypeSchema = z.enum([
  'observe',
  'speak',
  'attack',
  'sneak',
  'use_item',
  'interact',
  'flee',
  'free',
]);
export type ActionType = z.infer<typeof ActionTypeSchema>;

export const ActionIntentSchema = z.enum([
  'curious',
  'aggressive',
  'cautious',
  'friendly',
  'intimidating',
  'desperate',
  'neutral',
]);
export type ActionIntent = z.infer<typeof ActionIntentSchema>;

export const CharacterSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  personality: z.string(),
  isPlayer: z.boolean(),
  longTermObjective: z.string().optional(),
  currentObjective: z.string().optional(),
  scratchpad: z.array(ScratchpadEntrySchema).optional(),
  currentLocation: z.string().optional(),
  inventory: z.array(z.string()).optional(),
  status: CharacterStatusSchema.optional(),
  vitality: VitalitySchema.optional(),
  conditions: z.array(z.string()).optional(),
});
export type Character = InferClean<typeof CharacterSchema>;

export const CharacterTemplateSchema = z.object({
  name: z.string(),
  description: z.string(),
  personality: z.string(),
  isPlayer: z.boolean().optional(),
  longTermObjective: z.string().optional(),
  initialLocation: z.string().optional(),
  inventory: z.array(z.string()).optional(),
});
export type CharacterTemplate = InferClean<typeof CharacterTemplateSchema>;

export const WorldConfigSchema = z.object({
  narrativeStyle: z.string(),
  writingStyle: z.string(),
  worldContext: z.string(),
});
export type WorldConfig = InferClean<typeof WorldConfigSchema>;

export const WorldTemplateSchema = WorldConfigSchema.extend({
  id: z.string().optional(),
  name: z.string(),
  description: z.string(),
  characters: z.array(CharacterTemplateSchema),
  locations: z.array(LocationSchema).optional(),
  concepts: z.array(WorldConceptSchema).optional(),
});
export type WorldTemplate = InferClean<typeof WorldTemplateSchema>;

export const NpcDecisionSchema = z.object({
  characterName: z.string(),
  action: z.string(),
  reasoning: z.string(),
  success: z.boolean(),
});
export type NpcDecision = InferClean<typeof NpcDecisionSchema>;

export const DiceRollSchema = z.object({
  characterName: z.string(),
  roll: z.number(),
  isGodMode: z.boolean().optional(),
});
export type DiceRoll = InferClean<typeof DiceRollSchema>;

export const StepActionSchema = z.object({
  actor: z.string(),
  text: z.string(),
  target: z.string().optional(),
  roll: z.number().optional(),
});
export type StepAction = {
  actor: string;
  text: string;
  target?: string | undefined;
  roll?: number | undefined;
};

export const StepOutcomeSchema = z.enum(['success', 'partial', 'failure']);
export type StepOutcome = z.infer<typeof StepOutcomeSchema>;

export const ActionEventSchema = z.object({
  seq: z.number(),
  turn: z.number(),
  who: z.string(),
  did: z.string(),
  outcome: StepOutcomeSchema,
  where: z.string(),
});
export type ActionEvent = InferClean<typeof ActionEventSchema>;

export const FactThreadSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  status: z.enum(['open', 'closed']),
});
export type FactThread = InferClean<typeof FactThreadSchema>;

export const FactSheetSchema = z.object({
  facts: z.array(z.string()),
  threads: z.array(FactThreadSchema),
});
export type FactSheet = InferClean<typeof FactSheetSchema>;

export const GateCandidateSchema = z.object({
  name: z.string(),
  where: z.string(),
  isTarget: z.boolean(),
  ownsItem: z.boolean(),
});
export type GateCandidate = InferClean<typeof GateCandidateSchema>;

export const GateChannelSchema = z.enum(['saw', 'heard', 'stake', 'none']);
export type GateChannel = z.infer<typeof GateChannelSchema>;

export const QueueStatusSchema = z.enum(['done', 'ignored', 'denied']);
export type QueueStatus = z.infer<typeof QueueStatusSchema>;

export const StepQueueEntrySchema = z.object({
  who: z.string(),
  where: z.string(),
  status: QueueStatusSchema,
});
export type StepQueueEntry = InferClean<typeof StepQueueEntrySchema>;

export const TurnStepSchema = z.object({
  step: z.number(),
  actor: z.string(),
  actorWhere: z.string(),
  queue: z.array(StepQueueEntrySchema),
  spotlight: z.string(),
  gate: z.object({
    allowed: z.array(
      z.object({
        who: z.string(),
        channel: z.enum(['saw', 'heard', 'stake']),
      }),
    ),
    denied: z.array(
      z.object({
        who: z.string(),
        why: z.string(),
      }),
    ),
  }),
});
export type TurnStep = InferClean<typeof TurnStepSchema>;

export const GameStateSchema = WorldConfigSchema.extend({
  characters: z.array(CharacterSchema),
  history: z.array(z.string()),
  turnNumber: z.number(),
  longTermSummary: z.string().optional(),
  locations: z.array(LocationSchema).optional(),
  lastSceneLocation: z.string().optional(),
  concepts: z.array(WorldConceptSchema).optional(),
  events: z.array(ActionEventSchema).optional(),
  nextSeq: z.number().optional(),
  factSheet: FactSheetSchema.optional(),
});
export type GameState = InferClean<typeof GameStateSchema>;

export const SAVE_SCHEMA_VERSION = 5 as const;
