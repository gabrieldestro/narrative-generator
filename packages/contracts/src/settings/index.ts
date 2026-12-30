import { z } from 'zod';
import type { InferClean } from '../utils.js';

export const LlmRoleSchema = z.enum(['structured', 'reasoning', 'creative']);
export type LlmRole = z.infer<typeof LlmRoleSchema>;

export const ModelProfileSchema = z.object({
  apiUrl: z.string().optional(),
  model: z.string().optional(),
  apiToken: z.string().optional(),
  temperature: z.number().min(0).max(2).optional(),
});
export type ModelProfile = InferClean<typeof ModelProfileSchema>;

export const ModelProfilesSchema = z.object({
  structured: ModelProfileSchema.optional(),
  reasoning: ModelProfileSchema.optional(),
  creative: ModelProfileSchema.optional(),
});
export type ModelProfiles = InferClean<typeof ModelProfilesSchema>;

export const StructuredModeSchema = z.enum(['json-schema', 'tool-call', 'prompt-json']);
export type StructuredMode = z.infer<typeof StructuredModeSchema>;

export const NarrationSizeSchema = z.enum(['concise', 'balanced', 'descriptive']);
export type NarrationSize = z.infer<typeof NarrationSizeSchema>;

export const NarrationSizePromptsSchema = z.object({
  concise: z.string(),
  balanced: z.string(),
  descriptive: z.string(),
});
export type NarrationSizePrompts = InferClean<typeof NarrationSizePromptsSchema>;

export const DEFAULT_NARRATION_SIZE_PROMPTS: NarrationSizePrompts = {
  concise:
    'Seja conciso(a). Escreva APENAS 1 a 2 parágrafos curtos e COMPLETOS (máximo ~100 tokens). Finalize a cena com ponto final — nunca pare no meio de uma frase.',
  balanced:
    'Escreva de forma equilibrada, com 3 a 4 parágrafos descritivos (máximo ~250 tokens). Mantenha a fluência narrativa e finalize a cena com ponto final.',
  descriptive:
    'Seja detalhista e imersivo(a). Escreva 5 ou mais parágrafos ricos em detalhes sensoriais, emoções e expansão de cena (máximo ~500 tokens). Finalize a cena com ponto final.',
};

export const GameSettingsSchema = z.object({
  memoryWindowSize: z.number().int().min(1).max(50),
  debug: z.boolean(),
  godMode: z.boolean(),
  arbiterHistoryTurns: z.number().int().min(0).max(20),
  unexpectedEventChance: z.number().min(0).max(1),
  maxScratchpadSize: z.number().int().min(1).max(50),
  maxCpuRetries: z.number().int().min(0).max(10),
  narrationSize: NarrationSizeSchema,
  narrationSizePrompts: NarrationSizePromptsSchema,
  maxHealRetries: z.number().int().min(0).max(10),
  healSummaryOnOverflow: z.boolean(),
  jsonRepairMaxInputChars: z.number().int().min(500).max(50000),
  structuredMode: StructuredModeSchema.optional(),
  apiUrl: z.string().optional(),
  model: z.string().optional(),
  apiToken: z.string().optional(),
  modelProfiles: ModelProfilesSchema.optional(),
});
export type GameSettings = InferClean<typeof GameSettingsSchema>;

export const CampaignSettingsUpdateSchema = z
  .object({
    memoryWindowSize: z.number().int().min(1).max(50).optional(),
    debug: z.boolean().optional(),
    godMode: z.boolean().optional(),
    unexpectedEventChance: z.number().min(0).max(1).optional(),
    narrationSize: NarrationSizeSchema.optional(),
    maxHealRetries: z.number().int().min(0).max(10).optional(),
    jsonRepairMaxInputChars: z.number().int().min(500).max(50000).optional(),
    structuredMode: StructuredModeSchema.optional(),
    apiUrl: z.string().optional(),
    model: z.string().optional(),
    apiToken: z.string().optional(),
    modelProfiles: ModelProfilesSchema.optional(),
  })
  .strict();
export type CampaignSettingsUpdate = InferClean<typeof CampaignSettingsUpdateSchema>;
