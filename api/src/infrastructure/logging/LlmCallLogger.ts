import { resolveLogPath } from './LoggerPaths.js';
import { AsyncJsonlWriter, type AsyncJsonlWriterOptions } from './AsyncJsonlWriter.js';
import type { LlmRole, StructuredMode } from '../../domain/types.js';

export interface LlmCallMeta {
  role?: LlmRole | undefined;
  model?: string | undefined;
  structuredMode?: StructuredMode | undefined;
  ttftMs?: number | undefined;
}

export interface LlmCallRecord {
  timestamp: string; // ISO 8601
  agent: string; // Ex: 'NPC:Elara', 'Arbitro', 'Narrador', 'Sumarizador'
  turnNumber: number;
  durationMs: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  attempt: number; // 1 = primeira tentativa, 2+ = retry
  status: 'success' | 'error' | 'retry';
  errorMessage?: string;
  role?: LlmRole;
  model?: string;
  structuredMode?: StructuredMode;
  ttftMs?: number;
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
    meta?: LlmCallMeta,
  ): Promise<T> {
    const start = Date.now();
    try {
      const result = await fn();

      const usageMetadata = (result as { usage_metadata?: { input_tokens?: number; output_tokens?: number; total_tokens?: number } })?.usage_metadata;
      const record: LlmCallRecord = {
        timestamp: new Date().toISOString(),
        agent,
        turnNumber: turn,
        durationMs: Date.now() - start,
        attempt,
        status: attempt > 1 ? 'retry' : 'success',
        ...(usageMetadata?.input_tokens !== undefined ? { inputTokens: usageMetadata.input_tokens } : {}),
        ...(usageMetadata?.output_tokens !== undefined ? { outputTokens: usageMetadata.output_tokens } : {}),
        ...(usageMetadata?.total_tokens !== undefined ? { totalTokens: usageMetadata.total_tokens } : {}),
        ...(meta?.role ? { role: meta.role } : {}),
        ...(meta?.model ? { model: meta.model } : {}),
        ...(meta?.structuredMode ? { structuredMode: meta.structuredMode } : {}),
        ...(meta?.ttftMs !== undefined ? { ttftMs: meta.ttftMs } : {}),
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
        ...(meta?.role ? { role: meta.role } : {}),
        ...(meta?.model ? { model: meta.model } : {}),
        ...(meta?.structuredMode ? { structuredMode: meta.structuredMode } : {}),
      };
      this.record(record);

      throw err;
    }
  }
}
