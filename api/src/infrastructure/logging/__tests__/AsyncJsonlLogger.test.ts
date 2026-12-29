import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { LlmCallLogger } from '../LlmCallLogger.js';
import { LlmContentLogger } from '../LlmContentLogger.js';
import type { ILogger } from '../../../domain/ports.js';

describe('Async JSONL LLM Loggers', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'llm-log-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('should write LlmCallLogger records asynchronously in order and flush cleanly', async () => {
    const logPath = path.join(tempDir, 'calls.jsonl');
    const logger = new LlmCallLogger(logPath);

    await logger.measure('Narrador', 1, async () => ({ content: 'ok', usage_metadata: { input_tokens: 10, output_tokens: 5, total_tokens: 15 } }));
    await logger.measure('Arbitro', 2, async () => ({ content: 'ok' }));
    await logger.flush();

    const lines = (await fs.readFile(logPath, 'utf-8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(lines).toHaveLength(2);
    expect(lines[0].agent).toBe('Narrador');
    expect(lines[0].totalTokens).toBe(15);
    expect(lines[1].agent).toBe('Arbitro');
  });

  it('should rotate log files when exceeding maxBytes and keep at most maxFiles backups', async () => {
    const logPath = path.join(tempDir, 'content.jsonl');
    const logger = new LlmContentLogger(logPath, { maxBytes: 1024, maxFiles: 2 });

    const bigText = 'x'.repeat(600);
    for (let i = 0; i < 6; i++) {
      logger.record({
        timestamp: new Date().toISOString(),
        turnNumber: i,
        agent: `Agent-${i}`,
        fullPrompt: bigText,
        fullResponse: bigText,
        status: 'success',
        durationMs: 1,
      });
    }
    await logger.flush();

    const files = await fs.readdir(tempDir);
    expect(files).toContain('content.jsonl');
    expect(files).toContain('content.jsonl.1');
    expect(files).toContain('content.jsonl.2');
    expect(files).not.toContain('content.jsonl.3');
  });

  it('should never fail LLM call if log writing fails, logging a warning instead', async () => {
    const warnSpy = vi.fn();
    const mockLogger: ILogger = {
      trace: () => {},
      debug: () => {},
      info: () => {},
      warn: warnSpy,
      error: () => {},
      fatal: () => {},
      child: () => mockLogger,
    };

    // Pass a path whose parent is a regular file so fs.mkdir/appendFile fails
    const blockerFile = path.join(tempDir, 'not-a-dir');
    await fs.writeFile(blockerFile, 'blocker', 'utf-8');
    const badLogPath = path.join(blockerFile, 'calls.jsonl');

    const callLogger = new LlmCallLogger(badLogPath, { logger: mockLogger });
    const result = await callLogger.measure('Narrador', 1, async () => 'llm-ok');
    await callLogger.flush();

    expect(result).toBe('llm-ok');
    expect(warnSpy).toHaveBeenCalled();
  });
});
