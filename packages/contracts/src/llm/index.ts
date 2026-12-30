import { z } from 'zod';
import type { InferClean } from '../utils.js';
import { FactSheetSchema, GateChannelSchema, StepOutcomeSchema } from '../domain/index.js';

export const CpuAgentDecisionSchema = z.object({
  reasoning: z.string(),
  updatedObjective: z.string(),
  action: z.string(),
});
export type CpuAgentDecision = InferClean<typeof CpuAgentDecisionSchema>;

export const StepResolutionSchema = z.object({
  outcome: StepOutcomeSchema,
  violent: z.boolean(),
  reason: z.string().min(1),
  hit: z.array(z.string()),
});
export type StepResolution = InferClean<typeof StepResolutionSchema>;

export const GateRulingSchema = z.object({
  who: z.string().min(1),
  allow: z.boolean(),
  channel: GateChannelSchema,
  why: z.string(),
});
export type GateRuling = InferClean<typeof GateRulingSchema>;

export const GateRulingsResponseSchema = z.object({
  rulings: z.array(GateRulingSchema).optional(),
});
export type GateRulingsResponse = InferClean<typeof GateRulingsResponseSchema>;

export const InventoryDeltaEntrySchema = z.object({
  who: z.string().min(1),
  item: z.string().min(1),
});

export const InventoryDeltaSchema = z.object({
  grab: z.array(InventoryDeltaEntrySchema).optional(),
  drop: z.array(InventoryDeltaEntrySchema).optional(),
});
export type InventoryDelta = InferClean<typeof InventoryDeltaSchema>;

export const MovementDeltaEntrySchema = z.object({
  who: z.string().min(1),
  to: z.string().min(1),
});

export const MovementDeltaSchema = z.object({
  move: z.array(MovementDeltaEntrySchema).optional(),
});
export type MovementDelta = InferClean<typeof MovementDeltaSchema>;

export const ConditionsDeltaEntrySchema = z.object({
  who: z.string().min(1),
  add: z.string().min(1),
});

export const ConditionsDeltaSchema = z.object({
  conditions: z.array(ConditionsDeltaEntrySchema).optional(),
});
export type ConditionsDelta = InferClean<typeof ConditionsDeltaSchema>;

export const StepDeltasSchema = z.object({
  inventory: InventoryDeltaSchema.optional(),
  movement: MovementDeltaSchema.optional(),
  conditions: ConditionsDeltaSchema.optional(),
});
export type StepDeltas = InferClean<typeof StepDeltasSchema>;

export const SceneDeltaSchema = z.object({
  new_locations: z
    .array(
      z.object({
        name: z.string().min(1),
        desc: z.string(),
      }),
    )
    .optional(),
  new_npcs: z
    .array(
      z.object({
        name: z.string().min(1),
        desc: z.string(),
        where: z.string(),
      }),
    )
    .optional(),
  dead: z.array(z.string()).optional(),
  lost: z.array(z.string()).optional(),
  healed: z
    .array(
      z.object({
        who: z.string().min(1),
        what: z.string().optional(),
      }),
    )
    .optional(),
});
export type SceneDelta = InferClean<typeof SceneDeltaSchema>;

export const FactSheetLlmSchema = FactSheetSchema.partial();

export const CharacterSheetSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  personality: z.string(),
  currentLocation: z.string(),
});
export type ExtractedCharacterSheet = InferClean<typeof CharacterSheetSchema>;

export const LocationMapSchema = z.record(z.string(), z.string().min(1));
export type LocationMap = InferClean<typeof LocationMapSchema>;

export const StateChangesSchema = z.object({
  inventoryChanges: z.array(z.unknown()).optional(),
  locationChanges: z
    .object({
      discovered: z.array(z.unknown()).optional(),
      newConnections: z.array(z.unknown()).optional(),
    })
    .optional(),
  conceptChanges: z
    .object({
      discovered: z.array(z.unknown()).optional(),
    })
    .optional(),
  characterLifecycle: z.array(z.unknown()).optional(),
});
export type StateChanges = InferClean<typeof StateChangesSchema>;
