import { describe, it, expect } from 'vitest';
import {
  CampaignSettingsUpdateSchema,
  ConditionsDeltaSchema,
  CpuAgentDecisionSchema,
  FactSheetLlmSchema,
  GameStateSchema,
  GateRulingsResponseSchema,
  InventoryDeltaSchema,
  MovementDeltaSchema,
  SafeIdSchema,
  SAVE_SCHEMA_VERSION,
  SceneDeltaSchema,
  SessionBundleSchema,
  StepResolutionSchema,
  TurnStartBodySchema,
  TurnStreamEventSchema,
} from '../index.js';

describe('@narrative/contracts', () => {
  it('should validate safe checkpoint IDs and reject path traversal', () => {
    expect(SafeIdSchema.safeParse('abc-123_XYZ').success).toBe(true);
    expect(SafeIdSchema.safeParse('../.env').success).toBe(false);
    expect(SafeIdSchema.safeParse('').success).toBe(false);
    expect(SafeIdSchema.safeParse('a'.repeat(129)).success).toBe(false);
  });

  it('should validate StepResolutionSchema and reject missing reason or invalid outcome', () => {
    expect(
      StepResolutionSchema.safeParse({
        outcome: 'success',
        violent: false,
        reason: 'Abriu a porta sem dificuldade.',
        hit: [],
      }).success,
    ).toBe(true);

    expect(
      StepResolutionSchema.safeParse({
        outcome: 'critical',
        violent: false,
        reason: 'invalido',
        hit: [],
      }).success,
    ).toBe(false);
  });

  it('should validate GateRulingsResponseSchema, deltas and SceneDeltaSchema', () => {
    expect(
      GateRulingsResponseSchema.safeParse({
        rulings: [{ who: 'Borin', allow: true, channel: 'saw', why: 'No mesmo local' }],
      }).success,
    ).toBe(true);
    expect(InventoryDeltaSchema.safeParse({ grab: [{ who: 'Aria', item: 'Chave' }] }).success).toBe(true);
    expect(MovementDeltaSchema.safeParse({ move: [{ who: 'Aria', to: 'Taverna' }] }).success).toBe(true);
    expect(ConditionsDeltaSchema.safeParse({ conditions: [{ who: 'Aria', add: 'ferida' }] }).success).toBe(true);
    expect(
      SceneDeltaSchema.safeParse({
        new_locations: [{ name: 'Cripta', desc: 'Escura e fria' }],
        healed: [{ who: 'Aria', what: 'ferida' }],
      }).success,
    ).toBe(true);
    expect(
      FactSheetLlmSchema.safeParse({
        facts: ['A ponte desabou'],
        threads: [{ id: 't1', text: 'Encontrar a chave', status: 'open' }],
      }).success,
    ).toBe(true);
    expect(
      CpuAgentDecisionSchema.safeParse({
        reasoning: 'Preciso ajudar',
        updatedObjective: 'Proteger a entrada',
        action: 'Bloqueio a porta com uma cadeira',
      }).success,
    ).toBe(true);
  });

  it('should apply defaults in TurnStartBodySchema', () => {
    const parsed = TurnStartBodySchema.parse({ playerText: 'Olho em volta' });
    expect(parsed.actionType).toBe('free');
    expect(parsed.actionIntent).toBe('neutral');
    expect(parsed.playerText).toBe('Olho em volta');
  });

  it('should reject unknown keys in CampaignSettingsUpdateSchema', () => {
    expect(
      CampaignSettingsUpdateSchema.safeParse({
        narrationSize: 'concise',
        structuredMode: 'json-schema',
        modelProfiles: {
          structured: { model: 'gemma-4b', temperature: 0.1 },
          creative: { model: 'gemma-12b', temperature: 0.8 },
        },
      }).success,
    ).toBe(true);

    expect(
      CampaignSettingsUpdateSchema.safeParse({
        unknownField: true,
      }).success,
    ).toBe(false);
  });

  it('should validate SessionBundleSchema and TurnStreamEventSchema', () => {
    const state = GameStateSchema.parse({
      narrativeStyle: 'Fantasia',
      writingStyle: 'Sombrio',
      worldContext: 'Um reino em ruínas',
      characters: [
        {
          id: 'c1',
          name: 'Aria',
          description: 'Exploradora',
          personality: 'Corajosa',
          isPlayer: true,
        },
      ],
      history: ['A jornada começou.'],
      turnNumber: 1,
    });

    const bundle = SessionBundleSchema.safeParse({
      id: 'ckpt-1',
      rootId: 'ckpt-1',
      parentId: null,
      branchId: 0,
      depth: 0,
      mode: 'template',
      title: 'Avalon',
      createdAt: '2026-12-30T10:00:00.000Z',
      updatedAt: '2026-12-30T10:00:00.000Z',
      narrativeStyle: 'Fantasia',
      writingStyle: 'Sombrio',
      turnNumber: 1,
      playerCharacterName: 'Aria',
      lastNarrative: 'A jornada começou.',
      schemaVersion: SAVE_SCHEMA_VERSION,
      state,
    });
    expect(bundle.success).toBe(true);

    const deltaEvent = TurnStreamEventSchema.safeParse({
      event: 'narrative:delta',
      data: { turnId: 'turn-1', token: 'Olá ' },
    });
    expect(deltaEvent.success).toBe(true);
  });
});
