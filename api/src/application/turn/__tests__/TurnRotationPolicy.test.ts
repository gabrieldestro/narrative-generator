import { describe, it, expect } from 'vitest';
import {
  computeSpotlightOrder,
  computeStakeFlags,
  orderAllowedReactors,
  selectEligibleCandidates,
  shortDid,
} from '../TurnRotationPolicy.js';
import type { Character, GameState } from '../../../domain/types.js';

function makeChar(name: string, overrides: Partial<Character> = {}): Character {
  return {
    id: name,
    name,
    description: 'desc',
    personality: 'pers',
    isPlayer: false,
    status: 'active',
    vitality: 'ileso',
    currentLocation: 'Pátio',
    inventory: [],
    ...overrides,
  };
}

describe('TurnRotationPolicy (pure domain policies)', () => {
  it('should place players before NPCs and exclude fallen characters from spotlight order', () => {
    const roster = [
      makeChar('Elara', { isPlayer: false }),
      makeChar('Aric', { isPlayer: true }),
      makeChar('Brom', { isPlayer: false, vitality: 'caído' }),
      makeChar('Lia', { isPlayer: true }),
    ];

    const order = computeSpotlightOrder(roster).map((c) => c.name);
    expect(order).toEqual(['Aric', 'Lia', 'Elara']);
  });

  it('should detect target and owned-item stake flags for candidates', () => {
    const actor = makeChar('Aric', { isPlayer: true });
    const elara = makeChar('Elara', { inventory: ['Cajado Arcano'] });
    const brom = makeChar('Brom', { inventory: ['Machado'] });
    const roster = [actor, elara, brom];

    const flags = computeStakeFlags('Aric agarra o Cajado Arcano enquanto olha para Brom.', 'Aric', roster);
    expect(flags.get('elara')).toEqual({ isTarget: false, ownsItem: true });
    expect(flags.get('brom')).toEqual({ isTarget: true, ownsItem: false });

    const candidates = selectEligibleCandidates(roster, actor, 'Aric olha para Brom.');
    expect(candidates.map((c) => c.name)).toEqual(['Elara', 'Brom']);
  });

  it('should order reactors by stake > saw/same-location > heard and demote repeat failures', () => {
    const state: GameState = {
      narrativeStyle: 'Fantasia',
      writingStyle: 'Épico',
      worldContext: 'Pátio',
      turnNumber: 4,
      history: [],
      characters: [
        makeChar('Aric', { isPlayer: true, currentLocation: 'Pátio' }),
        makeChar('Elara', { currentLocation: 'Torre' }),
        makeChar('Brom', { currentLocation: 'Pátio' }),
        makeChar('Spamm', { currentLocation: 'Pátio' }),
      ],
      events: [
        { seq: 1, turn: 2, who: 'Spamm', did: 'tenta abrir', outcome: 'failure', where: 'Pátio' },
        { seq: 2, turn: 3, who: 'Spamm', did: 'tenta abrir', outcome: 'failure', where: 'Pátio' },
      ],
    };

    const ordered = orderAllowedReactors(state, 'Pátio', [
      { who: 'Spamm', allow: true, channel: 'stake', why: 'alvo' },
      { who: 'Elara', allow: true, channel: 'heard', why: 'ouviu' },
      { who: 'Brom', allow: true, channel: 'saw', why: 'viu' },
    ]);

    expect(ordered.map((r) => r.who)).toEqual(['Brom', 'Elara', 'Spamm']);
    expect(shortDid('   um dois tres quatro cinco seis sete oito  ')).toBe('um dois tres quatro cinco seis');
  });
});
