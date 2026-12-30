import { InventoryDeltaSchema } from "@narrative/contracts";
import type { GameState, InventoryDelta } from "../../../domain/types.js";
import type { LlmClient } from "../../shared/LlmClient.js";
import type { IStructuredResolver } from "../../shared/StructuredResolver.js";
import { validateInventoryDelta, normalizeInventoryDelta } from "../../shared/selfHealing/JsonValidators.js";
import { ExtractorBase } from "./ExtractorBase.js";
import {
  INVENTORY_FORMAT_SPEC,
  INVENTORY_SYSTEM_PROMPT,
  inventoryHumanPrompt,
} from "../../../domain/prompts/extractors/inventory.js";

/**
 * Extrator de inventário: detecta itens pegos ou perdidos na narração.
 * Só roda o LLM com sinal (`hasSignal`); grounding estrito + allowlist de
 * nomes vivem na fusão (`WorldService.applyStepUpdates`).
 */
export class InventoryService extends ExtractorBase<InventoryDelta> {
  readonly formatSpec = INVENTORY_FORMAT_SPEC;
  /** Temperatura baixa (`0.0-0.2`) para extração determinística de JSON. */
  readonly temperature = 0.0;

  constructor(
    private readonly client: LlmClient,
    private readonly resolver: IStructuredResolver,
  ) {
    super();
  }

  hasSignal(narration: string): boolean {
    return /peg[ao]u?|larg|guard|entreg|invent[áa]rio|mochila|bols[ao]|empunh|equip|item/i.test(narration);
  }

  validate(value: unknown): value is InventoryDelta {
    return validateInventoryDelta(value);
  }

  async extract(state: GameState, stepNarration: string): Promise<InventoryDelta> {
    if (!this.hasSignal(stepNarration)) return {};
    const healed = await this.resolver.resolveJson({
      agent: 'Extrator:Inventário',
      turn: state.turnNumber,
      system: INVENTORY_SYSTEM_PROMPT,
      human: inventoryHumanPrompt(state, stepNarration),
      schemaSpec: this.formatSpec,
      validate: validateInventoryDelta,
      zodSchema: InventoryDeltaSchema,
      schemaName: 'inventory_delta',
      compact: true,
    });
    if (!healed) return {};
    return normalizeInventoryDelta(healed.value);
  }

  getClient(): LlmClient {
    return this.client;
  }
}
