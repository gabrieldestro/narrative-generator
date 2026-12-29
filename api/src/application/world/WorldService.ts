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
} from '../../domain/types.js';
import type { NormalizedSceneDelta } from '../shared/selfHealing/JsonValidators.js';
import type { LlmService } from '../shared/LlmService.js';
import type { ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';
import { isGroundedTerm } from '../../domain/utils/grounding.js';
import { WorldStatePatcher } from './WorldStatePatcher.js';

export class WorldService {
  private readonly logger: ILogger;
  private readonly patcher: WorldStatePatcher;

  constructor(private readonly llmService: LlmService, logger?: ILogger) {
    this.logger = logger ?? nullLogger;
    this.patcher = new WorldStatePatcher(this.logger);
  }

  public addCharacter(
    state: GameState,
    char: Omit<Character, 'id' | 'isPlayer'> & { id?: string; isPlayer?: boolean },
  ): GameState {
    return this.patcher.addCharacter(state, char);
  }

  public setCharacterStatus(state: GameState, charName: string, status: CharacterStatus): GameState {
    return this.patcher.setCharacterStatus(state, charName, status);
  }

  public addItemToCharacter(state: GameState, charName: string, item: string): GameState {
    return this.patcher.addItemToCharacter(state, charName, item);
  }

  public removeItemFromCharacter(state: GameState, charName: string, item: string): GameState {
    return this.patcher.removeItemFromCharacter(state, charName, item);
  }

  public addLocation(state: GameState, loc: Location): GameState {
    return this.patcher.addLocation(state, loc);
  }

  public removeLocation(state: GameState, locationId: string): GameState {
    return this.patcher.removeLocation(state, locationId);
  }

  public addConcept(state: GameState, concept: WorldConcept): GameState {
    return this.patcher.addConcept(state, concept);
  }

  public removeConcept(state: GameState, conceptId: string): GameState {
    return this.patcher.removeConcept(state, conceptId);
  }

  public applyStepUpdates(
    state: GameState,
    stepNarration: string,
    deltas: StepDeltas,
  ): { state: GameState; pendingMoves: { who: string; to: string }[] } {
    return this.patcher.applyStepUpdates(state, stepNarration, deltas);
  }

  public applyInventoryDelta(
    state: GameState,
    stepNarration: string,
    delta: InventoryDelta | undefined,
  ): GameState {
    return this.patcher.applyInventoryDelta(state, stepNarration, delta);
  }

  public applyMovementDelta(
    state: GameState,
    stepNarration: string,
    delta: MovementDelta | undefined,
  ): { state: GameState; pendingMoves: { who: string; to: string }[] } {
    return this.patcher.applyMovementDelta(state, stepNarration, delta);
  }

  public applyConditionsDelta(
    state: GameState,
    stepNarration: string,
    delta: ConditionsDelta | undefined,
  ): GameState {
    return this.patcher.applyConditionsDelta(state, stepNarration, delta);
  }

  public advanceVitality(state: GameState, name: string, dir: 'worse' | 'better'): GameState {
    return this.patcher.advanceVitality(state, name, dir);
  }

  public applySceneUpdates(
    state: GameState,
    sceneNarration: string,
    delta: NormalizedSceneDelta,
  ): GameState {
    return this.patcher.applySceneUpdates(state, sceneNarration, delta);
  }

  /**
   * Executa a extração automática pós-narração usando o LLM e aplica as mutações ao estado.
   */
  public async applyAutomaticStateUpdates(state: GameState, narration: string): Promise<GameState> {
    const changes = await this.llmService.extractStateChanges(state, narration);
    let updatedState = { ...state };

    if (changes.inventoryChanges) {
      for (const change of changes.inventoryChanges) {
        if (typeof change?.item === 'string' && !isGroundedTerm(change.item, narration)) {
          this.logger.warn('[Grounding] item sem citação na narração (aplicado mesmo assim)', {
            characterName: change.characterName,
            item: change.item,
          });
        }
        if (change.action === 'add') {
          updatedState = this.addItemToCharacter(updatedState, change.characterName, change.item);
        } else if (change.action === 'remove') {
          updatedState = this.removeItemFromCharacter(updatedState, change.characterName, change.item);
        }
      }
    }

    if (changes.characterLifecycle) {
      for (const lifecycle of changes.characterLifecycle) {
        const existing = updatedState.characters.find(
          (c) => c.name.toLowerCase() === lifecycle.characterName.toLowerCase(),
        );

        if (lifecycle.status === 'discovered') {
          if (!existing) {
            updatedState = this.addCharacter(updatedState, {
              name: lifecycle.characterName,
              description: lifecycle.description ?? 'Um indivíduo recém-descoberto.',
              personality: lifecycle.personality ?? 'Personalidade desconhecida.',
              isPlayer: false,
              currentLocation: lifecycle.location ?? 'Local Desconhecido',
              inventory: [],
              status: 'active',
            });
          } else {
            updatedState = this.setCharacterStatus(updatedState, lifecycle.characterName, 'active');
          }
        } else if (
          lifecycle.status === 'dead' ||
          lifecycle.status === 'lost' ||
          lifecycle.status === 'active'
        ) {
          updatedState = this.setCharacterStatus(updatedState, lifecycle.characterName, lifecycle.status);
        }
      }
    }

    if (changes.locationChanges?.discovered) {
      for (const loc of changes.locationChanges.discovered) {
        const locations = updatedState.locations || [];
        if (!locations.some((l) => l.id === loc.id)) {
          const newLoc: Location = {
            id: loc.id,
            name: loc.name,
            description: loc.description,
            connectedTo: loc.connectedTo ?? [],
          };
          updatedState.locations = [...locations, newLoc];
          this.logger.info('[StateUpdate] local descoberto via extração', { id: loc.id, name: loc.name });
        }
      }
    }

    if (changes.locationChanges?.newConnections) {
      for (const conn of changes.locationChanges.newConnections) {
        updatedState.locations = (updatedState.locations || []).map((l) => {
          const connectedTo = [...l.connectedTo];
          if (l.id === conn.from && !connectedTo.includes(conn.to)) {
            connectedTo.push(conn.to);
          }
          if (l.id === conn.to && !connectedTo.includes(conn.from)) {
            connectedTo.push(conn.from);
          }
          return { ...l, connectedTo };
        });
      }
    }

    if (changes.conceptChanges?.discovered) {
      for (const concept of changes.conceptChanges.discovered) {
        updatedState = this.addConcept(updatedState, {
          id: concept.id,
          type: concept.type,
          name: concept.name,
          description: concept.description,
        });
      }
    }

    this.logger.info('[StateUpdate] alterações aplicadas', {
      inventoryChanges: changes.inventoryChanges?.length ?? 0,
      lifecycleChanges: changes.characterLifecycle?.length ?? 0,
      locationChanges: changes.locationChanges?.discovered?.length ?? 0,
      conceptChanges: changes.conceptChanges?.discovered?.length ?? 0,
    });

    return updatedState;
  }
}
