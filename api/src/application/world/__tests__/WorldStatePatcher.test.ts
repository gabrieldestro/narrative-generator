import { describe, it, expect } from 'vitest';
import { WorldStatePatcher } from '../WorldStatePatcher.js';
import type { GameState } from '../../../domain/types.js';

function makeState(): GameState {
  return {
    narrativeStyle: 'Fantasia',
    writingStyle: 'Épico',
    worldContext: 'Uma masmorra.',
    turnNumber: 1,
    history: [],
    characters: [
      { id: '1', name: 'Aric', description: 'Herói', personality: 'Bravo', isPlayer: true, currentLocation: 'Entrada', inventory: ['Tocha'], vitality: 'ileso', conditions: [] },
    ],
    locations: [
      { id: 'entrada', name: 'Entrada', description: 'Portão', connectedTo: [] },
    ],
    concepts: [],
  };
}

describe('WorldStatePatcher (pure state mutations without LLM)', () => {
  const patcher = new WorldStatePatcher();

  it('should wire bidirectional location connections and clean them on removal', () => {
    let state = makeState();
    state = patcher.addLocation(state, { id: 'salao', name: 'Salão', description: 'Grande', connectedTo: ['entrada'] });
    expect(state.locations?.find((l) => l.id === 'entrada')?.connectedTo).toContain('salao');

    state = patcher.removeLocation(state, 'salao');
    expect(state.locations?.find((l) => l.id === 'entrada')?.connectedTo).not.toContain('salao');
  });

  it('should advance and heal vitality step-by-step without skipping tiers', () => {
    let state = makeState();
    state = patcher.advanceVitality(state, 'Aric', 'worse');
    expect(state.characters[0]!.vitality).toBe('ferido');
    state = patcher.advanceVitality(state, 'Aric', 'worse');
    expect(state.characters[0]!.vitality).toBe('grave');
    state = patcher.advanceVitality(state, 'Aric', 'better');
    expect(state.characters[0]!.vitality).toBe('ferido');
  });

  it('should enforce grounding on inventory and conditions deltas', () => {
    const state = makeState();
    const { state: next } = patcher.applyStepUpdates(state, 'Aric pega uma Chave de Ouro e fica atordoado.', {
      inventory: { grab: [{ who: 'Aric', item: 'Chave de Ouro' }, { who: 'Aric', item: 'Espada Inventada' }], drop: [] },
      movement: { move: [] },
      conditions: { conditions: [{ who: 'Aric', add: 'atordoado' }] },
    });

    expect(next.characters[0]!.inventory).toContain('Chave de Ouro');
    expect(next.characters[0]!.inventory).not.toContain('Espada Inventada');
    expect(next.characters[0]!.conditions).toContain('atordoado');
  });
});
