import { ConditionsDeltaSchema } from "@narrative/contracts";
import type { ConditionsDelta, GameState } from "../../../domain/types.js";
import type { LlmClient } from "../../shared/LlmClient.js";
import type { IStructuredResolver } from "../../shared/StructuredResolver.js";
import { validateConditionsDelta, normalizeConditionsDelta } from "../../shared/selfHealing/JsonValidators.js";
import { ExtractorBase } from "./ExtractorBase.js";
import {
  CONDITIONS_FORMAT_SPEC,
  CONDITIONS_SYSTEM_PROMPT,
  conditionsHumanPrompt,
} from "../../../domain/prompts/extractors/conditions.js";

/**
 * Extrator de condições.
 * Roda o LLM só com sinal de dano na narração OU `violent == true` do
 * árbitro do step (força o sinal — o orquestrador passa via `opts`).
 */
export class ConditionsService extends ExtractorBase<ConditionsDelta> {
  readonly formatSpec = CONDITIONS_FORMAT_SPEC;
  readonly temperature = 0.0;

  constructor(
    private readonly client: LlmClient,
    private readonly resolver: IStructuredResolver,
  ) {
    super();
  }

  hasSignal(narration: string): boolean {
    return /queda|sangue|fratura|queimadura|corte|ferid|machuc|torc|quebr|dor|inconsciente|desmai|hematoma|cicatriz|contus|entorse|luxa/i.test(narration);
  }

  validate(value: unknown): value is ConditionsDelta {
    return validateConditionsDelta(value);
  }

  async extract(
    state: GameState,
    stepNarration: string,
    opts: { violent?: boolean } = {},
  ): Promise<ConditionsDelta> {
    if (!opts.violent && !this.hasSignal(stepNarration)) return {};
    const healed = await this.resolver.resolveJson({
      agent: 'Extrator:Condições',
      turn: state.turnNumber,
      system: CONDITIONS_SYSTEM_PROMPT,
      human: conditionsHumanPrompt(state, stepNarration),
      schemaSpec: this.formatSpec,
      validate: validateConditionsDelta,
      zodSchema: ConditionsDeltaSchema,
      schemaName: 'conditions_delta',
      compact: true,
    });
    if (!healed) return {};
    return normalizeConditionsDelta(healed.value);
  }

  getClient(): LlmClient {
    return this.client;
  }
}
