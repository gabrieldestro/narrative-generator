import type { GameState, GameSettings, StepResolution } from "../../domain/types.js";
import type { ILogger } from "../../domain/ports.js";
import { nullLogger } from "../../domain/NullLogger.js";
import type { LlmCallLogger } from "../../infrastructure/logging/LlmCallLogger.js";
import type { LlmContentLogger } from "../../infrastructure/logging/LlmContentLogger.js";
import type { LlmClient } from "../shared/LlmClient.js";
import type { SelfHealingService } from "../shared/selfHealing/SelfHealingService.js";
import { stepNarratorSystemPrompt, stepNarratorHumanPrompt } from "../../domain/prompts/narrator.js";

/**
 * Narrador: dono de `narrateStep` (1-2 parágrafos sobre 1 fato).
 */
export class NarratorService {
  /** Temperatura mais criativa (`0.7`) para fluidez narrativa. */
  readonly temperature = 0.7;
  private settings: GameSettings;
  private readonly appLogger: ILogger;

  constructor(
    private readonly client: LlmClient,
    private readonly selfHealing: SelfHealingService,
    settings: GameSettings,
    private readonly callLogger?: LlmCallLogger,
    appLogger?: ILogger,
    private readonly contentLogger?: LlmContentLogger,
    /** Callback de sumarização para manter o histórico dentro da janela de memória. */
    private readonly summarizeMemory?: (
      longTermSummary: string | undefined,
      oldestTurns: string[],
      turn?: number,
    ) => Promise<string>,
  ) {
    this.settings = { ...settings };
    this.appLogger = appLogger ?? nullLogger;
  }

  public updateSettings(settings: GameSettings): void {
    this.settings = { ...settings };
  }

  async narrateStep(
    state: GameState,
    actionLine: string,
    resolution: StepResolution,
    opts: { unexpected?: boolean; signal?: AbortSignal } = {},
  ): Promise<string> {
    const sizePrompt = this.settings.narrationSizePrompts[this.settings.narrationSize];
    const text = await this.client.invoke(
      stepNarratorSystemPrompt(state, sizePrompt),
      stepNarratorHumanPrompt(actionLine, resolution, opts.unexpected),
      { agent: 'Narrador:Step', turn: state.turnNumber, temperature: this.temperature, signal: opts.signal },
    );
    return text;
  }

  async narrateStepStream(
    state: GameState,
    actionLine: string,
    resolution: StepResolution,
    opts: { unexpected?: boolean; onToken?: (token: string) => void; signal?: AbortSignal } = {},
  ): Promise<{ text: string; ttftMs: number }> {
    const sizePrompt = this.settings.narrationSizePrompts[this.settings.narrationSize];
    return this.client.streamText(
      stepNarratorSystemPrompt(state, sizePrompt),
      stepNarratorHumanPrompt(actionLine, resolution, opts.unexpected),
      {
        agent: 'Narrador:Step',
        turn: state.turnNumber,
        temperature: this.temperature,
        ...(opts.onToken ? { onToken: opts.onToken } : {}),
        ...(opts.signal ? { signal: opts.signal } : {}),
      },
    );
  }
}
