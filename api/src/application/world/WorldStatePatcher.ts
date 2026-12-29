import type {
  GameState,
  Character,
  Location,
  CharacterStatus,
  WorldConcept,
  ConditionsDelta,
  InventoryDelta,
  StepDeltas,
  MovementDelta,
  Vitality,
} from '../../domain/types.js';
import type { NormalizedSceneDelta } from '../shared/selfHealing/JsonValidators.js';
import type { ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';
import { isGroundedTerm } from '../../domain/utils/grounding.js';
import { slugify } from '../../domain/utils/slugify.js';

const VITALITY_LADDER: Vitality[] = ['ileso', 'ferido', 'grave', 'caído'];

/** Evidência explícita de morte na prosa (sem isso, `caído` ≠ `dead`). */
const DEATH_EVIDENCE = /morreu|morte|matou|assassin|faleceu|pereceu|morta|morto|sem vida|corpo sem vida/i;
/** Evidência explícita de perda na prosa. */
const LOSS_EVIDENCE = /sumiu|desapareceu|perdeu-se|neblina.*engoliu|foi levado|partiu para (longe|nunca mais)|desaparecimento/i;

/**
 * Funções puras de mutação do `GameState` (sem dependência de LLM):
 * personagens, inventário, mapa, conceitos, deltas por step, vitalidade e cena.
 */
export class WorldStatePatcher {
  private readonly logger: ILogger;

  constructor(logger?: ILogger) {
    this.logger = logger ?? nullLogger;
  }

  public addCharacter(
    state: GameState,
    char: Omit<Character, 'id' | 'isPlayer'> & { id?: string; isPlayer?: boolean },
  ): GameState {
    const nextId = char.id || String(state.characters.length + 1);
    const newChar: Character = {
      id: nextId,
      name: char.name,
      description: char.description,
      personality: char.personality,
      isPlayer: char.isPlayer ?? false,
      currentLocation: char.currentLocation ?? 'Ponto de Partida',
      inventory: char.inventory ?? [],
      status: char.status ?? 'active',
      scratchpad: char.scratchpad ?? [],
    };

    if (char.longTermObjective !== undefined) {
      newChar.longTermObjective = char.longTermObjective;
    }
    if (char.currentObjective !== undefined) {
      newChar.currentObjective = char.currentObjective;
    }

    const filtered = state.characters.filter(
      (c) => c.name.toLowerCase() !== char.name.toLowerCase(),
    );

    return {
      ...state,
      characters: [...filtered, newChar],
    };
  }

  public setCharacterStatus(state: GameState, charName: string, status: CharacterStatus): GameState {
    const oldChar = state.characters.find((c) => c.name.toLowerCase() === charName.toLowerCase());
    const oldStatus = oldChar?.status ?? 'active';
    const characters = state.characters.map((c) =>
      c.name.toLowerCase() === charName.toLowerCase() ? { ...c, status } : c,
    );

    this.logger.info('[StateUpdate] status alterado', { charName, from: oldStatus, to: status });
    return { ...state, characters };
  }

  public addItemToCharacter(state: GameState, charName: string, item: string): GameState {
    const characters = state.characters.map((c) => {
      if (c.name.toLowerCase() === charName.toLowerCase()) {
        const inventory = [...(c.inventory || [])];
        if (!inventory.some((i) => i.toLowerCase() === item.toLowerCase())) {
          inventory.push(item);
        }
        return { ...c, inventory };
      }
      return c;
    });

    this.logger.info('[StateUpdate] inventário alterado', { charName, added: [item], removed: [] });
    return { ...state, characters };
  }

  public removeItemFromCharacter(state: GameState, charName: string, item: string): GameState {
    const characters = state.characters.map((c) => {
      if (c.name.toLowerCase() === charName.toLowerCase()) {
        const inventory = (c.inventory || []).filter(
          (i) => i.toLowerCase() !== item.toLowerCase(),
        );
        return { ...c, inventory };
      }
      return c;
    });

    this.logger.info('[StateUpdate] inventário alterado', { charName, added: [], removed: [item] });
    return { ...state, characters };
  }

  public addLocation(state: GameState, loc: Location): GameState {
    const locations = [...(state.locations ?? [])];
    if (locations.some((l) => l.id === loc.id)) {
      return state;
    }

    const newLocations = [...locations, { ...loc }];
    const wired = newLocations.map((l) => {
      if (l.id !== loc.id && loc.connectedTo.includes(l.id) && !l.connectedTo.includes(loc.id)) {
        return { ...l, connectedTo: [...l.connectedTo, loc.id] };
      }
      return l;
    });

    this.logger.info('[StateUpdate] local adicionado', { id: loc.id, name: loc.name });
    return { ...state, locations: wired };
  }

  public removeLocation(state: GameState, locationId: string): GameState {
    const locations = (state.locations ?? [])
      .filter((l) => l.id !== locationId)
      .map((l) => ({
        ...l,
        connectedTo: l.connectedTo.filter((id) => id !== locationId),
      }));

    this.logger.info('[StateUpdate] local removido', { id: locationId });
    return { ...state, locations };
  }

  public addConcept(state: GameState, concept: WorldConcept): GameState {
    const concepts = state.concepts ?? [];
    if (concepts.some((c) => c.id === concept.id)) {
      this.logger.warn('[StateUpdate] conceito já existe', { id: concept.id });
      return state;
    }
    this.logger.info('[StateUpdate] conceito adicionado', { id: concept.id, name: concept.name, type: concept.type });
    return { ...state, concepts: [...concepts, concept] };
  }

  public removeConcept(state: GameState, conceptId: string): GameState {
    const concepts = (state.concepts ?? []).filter((c) => c.id !== conceptId);
    this.logger.info('[StateUpdate] conceito removido', { id: conceptId });
    return { ...state, concepts };
  }

  public applyStepUpdates(
    state: GameState,
    stepNarration: string,
    deltas: StepDeltas,
  ): { state: GameState; pendingMoves: { who: string; to: string }[] } {
    let updated = { ...state };
    updated = this.applyInventoryDelta(updated, stepNarration, deltas.inventory);
    const movement = this.applyMovementDelta(updated, stepNarration, deltas.movement);
    updated = movement.state;
    updated = this.applyConditionsDelta(updated, stepNarration, deltas.conditions);
    return { state: updated, pendingMoves: movement.pendingMoves };
  }

  public applyInventoryDelta(
    state: GameState,
    stepNarration: string,
    delta: InventoryDelta | undefined,
  ): GameState {
    if (!delta) return state;
    let updated = { ...state };
    const apply = (entries: { who: string; item: string }[] | undefined, action: 'grab' | 'drop') => {
      for (const entry of entries ?? []) {
        const char = updated.characters.find((c) => c.name.toLowerCase() === entry.who.toLowerCase());
        if (!char) continue;
        if (!isGroundedTerm(entry.item, stepNarration)) continue;
        updated = action === 'grab'
          ? this.addItemToCharacter(updated, char.name, entry.item)
          : this.removeItemFromCharacter(updated, char.name, entry.item);
      }
    };
    apply(delta.grab, 'grab');
    apply(delta.drop, 'drop');
    return updated;
  }

  public applyMovementDelta(
    state: GameState,
    stepNarration: string,
    delta: MovementDelta | undefined,
  ): { state: GameState; pendingMoves: { who: string; to: string }[] } {
    const pendingMoves: { who: string; to: string }[] = [];
    if (!delta) return { state, pendingMoves };
    let updated = { ...state };
    for (const entry of delta.move ?? []) {
      const char = updated.characters.find((c) => c.name.toLowerCase() === entry.who.toLowerCase());
      if (!char) continue;
      if (!isGroundedTerm(entry.to, stepNarration)) continue;
      const known = (updated.locations ?? []).find(
        (l) => l.name.toLowerCase() === entry.to.toLowerCase() || l.id.toLowerCase() === entry.to.toLowerCase(),
      );
      if (!known) {
        pendingMoves.push({ who: char.name, to: entry.to });
        continue;
      }
      updated = {
        ...updated,
        characters: updated.characters.map((c) =>
          c.name.toLowerCase() === char.name.toLowerCase() ? { ...c, currentLocation: known.name } : c,
        ),
      };
    }
    return { state: updated, pendingMoves };
  }

  public applyConditionsDelta(
    state: GameState,
    stepNarration: string,
    delta: ConditionsDelta | undefined,
  ): GameState {
    if (!delta) return state;
    let updated = { ...state };
    for (const entry of delta.conditions ?? []) {
      const char = updated.characters.find((c) => c.name.toLowerCase() === entry.who.toLowerCase());
      if (!char) continue;
      if (!isGroundedTerm(entry.add, stepNarration)) continue;
      const current = [...(char.conditions ?? [])];
      if (current.some((c) => c.toLowerCase() === entry.add.toLowerCase())) continue;
      if (current.length >= 3) continue;
      updated = {
        ...updated,
        characters: updated.characters.map((c) =>
          c.name.toLowerCase() === char.name.toLowerCase() ? { ...c, conditions: [...current, entry.add] } : c,
        ),
      };
    }
    return updated;
  }

  public advanceVitality(state: GameState, name: string, dir: 'worse' | 'better'): GameState {
    const char = state.characters.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (!char) return state;
    const current = char.vitality ?? 'ileso';
    const idx = VITALITY_LADDER.indexOf(current);
    const next = dir === 'worse'
      ? VITALITY_LADDER[Math.min(idx + 1, 3)]
      : VITALITY_LADDER[Math.max(idx - 1, 0)];
    if (next === undefined || next === current) return state;
    this.logger.info('[Vitalidade] transição', { charName: char.name, from: current, to: next });
    return {
      ...state,
      characters: state.characters.map((c) =>
        c.name.toLowerCase() === char.name.toLowerCase() ? { ...c, vitality: next } : c,
      ),
    };
  }

  public applySceneUpdates(
    state: GameState,
    sceneNarration: string,
    delta: NormalizedSceneDelta,
  ): GameState {
    let updated = { ...state };

    for (const loc of delta.new_locations) {
      if (!isGroundedTerm(loc.name, sceneNarration)) continue;
      const id = slugify(loc.name);
      if ((updated.locations ?? []).some((l) => l.id === id)) continue;
      const connectedTo = (updated.locations ?? [])
        .filter((l) => l.id !== id && isGroundedTerm(l.name, sceneNarration))
        .map((l) => l.id);
      updated = {
        ...updated,
        locations: [...(updated.locations ?? []), { id, name: loc.name, description: loc.desc, connectedTo }],
      };
      this.logger.info('[Cena] local novo', { id, name: loc.name });
    }

    for (const npc of delta.new_npcs) {
      if (!isGroundedTerm(npc.name, sceneNarration)) continue;
      if (updated.characters.some((c) => c.name.toLowerCase() === npc.name.toLowerCase())) continue;
      updated = this.addCharacter(updated, {
        name: npc.name,
        description: npc.desc || 'Personagem recém-descoberto.',
        personality: 'Personalidade desconhecida.',
        isPlayer: false,
        currentLocation: npc.where || 'Local Desconhecido',
        inventory: [],
        status: 'active',
      });
      updated = {
        ...updated,
        characters: updated.characters.map((c) =>
          c.name.toLowerCase() === npc.name.toLowerCase() ? { ...c, vitality: 'ileso' as Vitality, conditions: [] } : c,
        ),
      };
      this.logger.info('[Cena] NPC novo', { name: npc.name, where: npc.where });
    }

    for (const name of delta.dead) {
      const char = updated.characters.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (!char) continue;
      if (!isGroundedTerm(name, sceneNarration)) continue;
      if (!DEATH_EVIDENCE.test(sceneNarration)) continue;
      updated = this.setCharacterStatus(updated, char.name, 'dead');
    }

    for (const name of delta.lost) {
      const char = updated.characters.find((c) => c.name.toLowerCase() === name.toLowerCase());
      if (!char) continue;
      if (!isGroundedTerm(name, sceneNarration)) continue;
      if (!LOSS_EVIDENCE.test(sceneNarration)) continue;
      updated = this.setCharacterStatus(updated, char.name, 'lost');
    }

    for (const heal of delta.healed) {
      const char = updated.characters.find((c) => c.name.toLowerCase() === heal.who.toLowerCase());
      if (!char) continue;
      if (!isGroundedTerm(char.name, sceneNarration)) continue;
      updated = this.advanceVitality(updated, char.name, 'better');
      if (heal.what) {
        updated = {
          ...updated,
          characters: updated.characters.map((c) =>
            c.name.toLowerCase() === char.name.toLowerCase()
              ? { ...c, conditions: (c.conditions ?? []).filter((cond) => cond.toLowerCase() !== heal.what!.toLowerCase()) }
              : c,
          ),
        };
      }
      this.logger.info('[Cena] cura aplicada', { charName: char.name, what: heal.what });
    }

    return updated;
  }
}
