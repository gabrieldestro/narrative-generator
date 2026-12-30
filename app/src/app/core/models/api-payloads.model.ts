import type {
  ActionIntent,
  ActionType,
  ArbiterTurnResponse,
  ExtractedCharacterSheet,
  GameState,
  ReactTurnResponse,
  SavedGameSummary,
  SessionBundle,
  StartTurnResponse,
  TurnNarrateResponse,
  TurnPhase,
  TurnResponse,
  TurnStatusResponse,
  TurnStreamEvent,
  WorldTemplate,
} from '@narrative/contracts';
import type { GameSettings } from './game-settings.model';

export type {
  ActionIntent,
  ActionType,
  ArbiterTurnResponse,
  ExtractedCharacterSheet,
  ReactTurnResponse,
  StartTurnResponse,
  TurnNarrateResponse,
  TurnPhase,
  TurnResponse,
  TurnStatusResponse,
  TurnStreamEvent,
};

export interface PlayerActionPayload {
  actionType?: ActionType;
  actionIntent?: ActionIntent;
  /** Ausente ⇒ avanço de NPC pela rotação (jogador na vez ⇒ 409). */
  playerText?: string;
  characterName?: string;
  settings?: Partial<GameSettings>;
}

export interface CreateGameTemplatePayload {
  mode: 'template';
  templateName: string;
  settings?: Partial<GameSettings>;
}

export interface CreateGameCustomPayload {
  mode: 'custom';
  customPrompt?: string;
  world?: WorldTemplate;
  settings?: Partial<GameSettings>;
}

export interface EnrichPayload {
  field: string;
  value: string;
  context?: WorldTemplate;
  action?: 'enrich' | 'summarize';
}

export interface EnrichResponse {
  enriched: string;
}

export interface SaveWorldResponse {
  id: string;
  template: WorldTemplate;
}

export type CreateGamePayload = CreateGameTemplatePayload | CreateGameCustomPayload;

export interface CreateGameResponse {
  sessionId: string;
  state: GameState;
}

export interface ObserveResponse {
  sessionId: string;
  observation: string;
  updatedState: GameState;
}

export interface NarrateResponse {
  sessionId: string;
  narration: string;
  updatedState: GameState;
}

export interface GameStateResponse {
  sessionId: string;
  state: GameState;
}

export type ListSavesResponse = SavedGameSummary[];

export type LoadSaveResponse = SessionBundle;

export interface AdminCommandPayload {
  command: string;
  args?: string[];
  fields?: Record<string, unknown>;
  settings?: Partial<GameSettings>;
}

export interface AdminCommandResponse {
  sessionId: string;
  message: string;
  updatedState: GameState;
  payload?: { sheet?: ExtractedCharacterSheet } | Record<string, unknown>;
}
