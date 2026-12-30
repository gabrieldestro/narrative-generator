import { z } from 'zod';
import type { InferClean } from '../utils.js';
import { GameStateSchema, SAVE_SCHEMA_VERSION } from '../domain/index.js';

export const SavedGameSummarySchema = z.object({
  id: z.string(),
  rootId: z.string(),
  parentId: z.string().nullable(),
  branchId: z.number(),
  branchLabel: z.string().optional(),
  depth: z.number(),
  mode: z.enum(['template', 'custom']),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  narrativeStyle: z.string(),
  writingStyle: z.string(),
  turnNumber: z.number(),
  playerCharacterName: z.string(),
  lastNarrative: z.string(),
});
export type SavedGameSummary = InferClean<typeof SavedGameSummarySchema>;

export const SessionBundleSchema = SavedGameSummarySchema.extend({
  schemaVersion: z.literal(SAVE_SCHEMA_VERSION),
  state: GameStateSchema,
});
export type SessionBundle = InferClean<typeof SessionBundleSchema>;

export const PruneResponseSchema = z.object({
  deleted: z.number(),
  kept: z.string().nullable(),
});
export type PruneResponse = InferClean<typeof PruneResponseSchema>;
