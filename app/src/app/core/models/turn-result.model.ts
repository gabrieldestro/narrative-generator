import type { GameState, DiceRoll, NpcDecision } from '@narrative/contracts';

export type { DiceRoll, NpcDecision };

export interface UnexpectedEvent {
  triggered: boolean;
  description?: string;
}

export interface TurnResult {
  narrative: string;
  logicalResolution: string;
  updatedState: GameState;
  npcDecisions?: NpcDecision[];
  diceRolls?: DiceRoll[];
  unexpectedEvent?: UnexpectedEvent;
}
