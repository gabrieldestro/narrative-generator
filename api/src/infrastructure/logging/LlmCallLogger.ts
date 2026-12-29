import { resolveLogPath } from './LoggerPaths.js';
import { AsyncJsonlWriter, type AsyncJsonlWriterOptions } from './AsyncJsonlWriter.js';

export interface LlmCallRecord {
  timestamp: string;       // ISO 8601
  agent: string;           // Ex: 'NPC:Elara', 'Arbitro', 'Narrador', 'Sumarizador'
  turnNumber: number;
  durationMs: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  attempt: number;         // 1 = primeira tentativa, 2+ = retry
  status: 'success' | 'error' | 'retry';
  errorMessage?: string;
}

export class LlmCallLogger {
  private readonly writer: AsyncJsonlWriter;

  constructor(
    logPath = resolveLogPath('llm_calls.jsonl'),
    options: AsyncJsonlWriterOptions = {},
  ) {
    this.writer = new AsyncJsonlWriter(logPath, options);
  }

  record(entry: LlmCallRecord): void {
    this.writer.enqueue(entry);
  }

  async flush(): Promise<void> {
    await this.writer.flush();
  }

  /**
   * Wraps an async LLM call, measuring duration and logging the result.
   */
  async measure<T>(
    agent: string,
    turn: number,
    fn: () => Promise<T>,
    attempt = 1,
  ): Promise<T> {
    const start = Date.now();
    try {
      const result = await fn();

      const usageMetadata = (result as any)?.usage_metadata;
      const record: LlmCallRecord = {
        timestamp: new Date().toISOString(),
        agent,
        turnNumber: turn,
        durationMs: Date.now() - start,
        attempt,
        status: attempt > 1 ? 'retry' : 'success',
        inputTokens: usageMetadata?.input_tokens,
        outputTokens: usageMetadata?.output_tokens,
        totalTokens: usageMetadata?.total_tokens,
      };
      this.record(record);

      return result;
    } catch (err) {
      const record: LlmCallRecord = {
        timestamp: new Date().toISOString(),
        agent,
        turnNumber: turn,
        durationMs: Date.now() - start,
        attempt,
        status: attempt > 1 ? 'retry' : 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
      };
      this.record(record);

      throw err;
    }
  }
}
