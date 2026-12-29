import * as fs from 'fs/promises';
import { dirname } from 'path';
import type { ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';

export interface AsyncJsonlWriterOptions {
  /** Tamanho máximo em bytes antes de rotacionar o arquivo (padrão: 20 MB). */
  maxBytes?: number;
  /** Número máximo de arquivos rotacionados mantidos além do ativo (padrão: 5). */
  maxFiles?: number;
  logger?: ILogger;
}

const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_FILES = 5;

/**
 * Escritor JSONL assíncrono com fila serializada e rotação por tamanho.
 * Nunca bloqueia o event loop (usa `fs/promises`) e nunca propaga falhas
 * de I/O para derrubar chamadas LLM.
 */
export class AsyncJsonlWriter {
  private readonly maxBytes: number;
  private readonly maxFiles: number;
  private readonly logger: ILogger;
  private dirEnsured = false;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly logPath: string,
    options: AsyncJsonlWriterOptions = {},
  ) {
    this.maxBytes = Math.max(1024, options.maxBytes ?? DEFAULT_MAX_BYTES);
    this.maxFiles = Math.max(1, options.maxFiles ?? DEFAULT_MAX_FILES);
    this.logger = options.logger ?? nullLogger;
  }

  enqueue(entry: unknown): void {
    let line: string;
    try {
      line = JSON.stringify(entry) + '\n';
    } catch (err) {
      this.logger.warn('Falha ao serializar registro JSONL', {
        logPath: this.logPath,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    this.queue = this.queue
      .then(() => this.writeLine(line))
      .catch((err) => {
        this.logger.warn('Falha ao gravar log JSONL assíncrono', {
          logPath: this.logPath,
          error: err instanceof Error ? err.message : String(err),
        });
      });
  }

  async flush(): Promise<void> {
    await this.queue;
  }

  private async writeLine(line: string): Promise<void> {
    if (!this.dirEnsured) {
      await fs.mkdir(dirname(this.logPath), { recursive: true });
      this.dirEnsured = true;
    }

    const incomingBytes = Buffer.byteLength(line, 'utf-8');
    await this.rotateIfNeeded(incomingBytes);
    await fs.appendFile(this.logPath, line, 'utf-8');
  }

  private async rotateIfNeeded(incomingBytes: number): Promise<void> {
    let currentSize: number;
    try {
      const stats = await fs.stat(this.logPath);
      currentSize = stats.size;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
        return;
      }
      throw err;
    }

    if (currentSize + incomingBytes <= this.maxBytes) {
      return;
    }

    // Remove o arquivo mais antigo fora da janela de retenção
    const oldest = `${this.logPath}.${this.maxFiles}`;
    await fs.unlink(oldest).catch((err) => {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    });

    // Desloca .N-1 -> .N ... .1 -> .2
    for (let i = this.maxFiles - 1; i >= 1; i--) {
      const src = `${this.logPath}.${i}`;
      const dst = `${this.logPath}.${i + 1}`;
      await fs.rename(src, dst).catch((err) => {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
      });
    }

    // Move ativo -> .1
    await fs.rename(this.logPath, `${this.logPath}.1`).catch((err) => {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    });
  }
}
