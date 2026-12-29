import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { PinoLogger } from '../PinoLogger.js';

describe('PinoLogger redaction', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pino-redact-test-'));
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('should never serialize apiToken or authorization in log files', async () => {
    const logFile = path.join(tempDir, 'test.log');
    const logger = new PinoLogger({ level: 'debug', logFile, consolePretty: false });

    logger.info('payload recebido', {
      apiToken: 'sk-top-secret-1',
      settings: { apiToken: 'sk-top-secret-2', model: 'gemma-4b' },
      authorization: 'Bearer secret-bearer',
    });

    const content = await fs.readFile(logFile, 'utf-8');
    expect(content).not.toContain('sk-top-secret-1');
    expect(content).not.toContain('sk-top-secret-2');
    expect(content).not.toContain('secret-bearer');
    expect(content).toContain('[REDACTED]');
    expect(content).toContain('gemma-4b');
  });
});
