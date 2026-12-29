import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { ChatOpenAI } from '@langchain/openai';
import type { ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';

export interface LlmConnectionOptions {
  apiUrl?: string | undefined;
  model?: string | undefined;
  apiToken?: string | undefined;
  temperature?: number | undefined;
}

export interface LlmConnectionConfig {
  apiUrl: string;
  model: string;
  apiToken: string;
  temperature: number;
}

export type LlmModelFactory = (config: LlmConnectionConfig) => BaseChatModel;

export function getDefaultLlmConnection(): LlmConnectionConfig {
  return {
    apiUrl: (process.env.OPENAI_API_BASE || 'http://localhost:1234/v1').trim().replace(/\/+$/, ''),
    model: (process.env.OPENAI_API_MODEL || 'gemma-4b').trim(),
    apiToken: process.env.OPENAI_API_KEY || 'lm-studio',
    temperature: 0.7,
  };
}

export function resolveLlmConnection(
  opts?: LlmConnectionOptions,
  defaults: LlmConnectionConfig = getDefaultLlmConnection(),
): LlmConnectionConfig {
  const apiUrl =
    typeof opts?.apiUrl === 'string' && opts.apiUrl.trim().length > 0
      ? opts.apiUrl.trim().replace(/\/+$/, '')
      : defaults.apiUrl;
  const model =
    typeof opts?.model === 'string' && opts.model.trim().length > 0
      ? opts.model.trim()
      : defaults.model;
  const apiToken =
    typeof opts?.apiToken === 'string' && opts.apiToken.length > 0
      ? opts.apiToken
      : defaults.apiToken;
  const temperature =
    typeof opts?.temperature === 'number' && Number.isFinite(opts.temperature)
      ? opts.temperature
      : defaults.temperature;

  return { apiUrl, model, apiToken, temperature };
}

/**
 * Instancia um `ChatOpenAI` imutável a partir das configurações de conexão.
 * Evita mutação in-place de propriedades internas do SDK.
 */
export function createChatModel(
  opts?: LlmConnectionOptions,
  defaults?: LlmConnectionConfig,
): ChatOpenAI {
  const cfg = resolveLlmConnection(opts, defaults);
  return new ChatOpenAI({
    temperature: cfg.temperature,
    model: cfg.model,
    apiKey: cfg.apiToken,
    configuration: {
      baseURL: cfg.apiUrl,
    },
  });
}

export interface LlmModelPoolOptions {
  maxEntries?: number;
  factory?: LlmModelFactory;
  logger?: ILogger;
}

/**
 * Pool LRU de instâncias imutáveis de `BaseChatModel` indexadas por
 * `(apiUrl, model, apiToken, temperature)`. Garante isolamento completo entre
 * campanhas sem vazar memória nem mutar conexões compartilhadas.
 */
export class LlmModelPool {
  private readonly cache = new Map<string, BaseChatModel>();
  private readonly defaults: LlmConnectionConfig;
  private readonly maxEntries: number;
  private readonly factory: LlmModelFactory;
  private readonly logger: ILogger;

  constructor(defaults?: Partial<LlmConnectionConfig>, options: LlmModelPoolOptions = {}) {
    const envDefaults = getDefaultLlmConnection();
    this.defaults = {
      apiUrl: defaults?.apiUrl?.trim().replace(/\/+$/, '') || envDefaults.apiUrl,
      model: defaults?.model?.trim() || envDefaults.model,
      apiToken: defaults?.apiToken || envDefaults.apiToken,
      temperature: defaults?.temperature ?? envDefaults.temperature,
    };
    this.maxEntries = Math.max(1, options.maxEntries ?? 32);
    this.factory = options.factory ?? ((cfg) => createChatModel(cfg, this.defaults));
    this.logger = options.logger ?? nullLogger;
  }

  get(opts?: LlmConnectionOptions): BaseChatModel {
    const cfg = resolveLlmConnection(opts, this.defaults);
    const key = `${cfg.apiUrl}\0${cfg.model}\0${cfg.apiToken}\0${cfg.temperature}`;

    const existing = this.cache.get(key);
    if (existing) {
      this.cache.delete(key);
      this.cache.set(key, existing);
      return existing;
    }

    const created = this.factory(cfg);
    this.cache.set(key, created);
    this.logger.info('[LLM] nova instância de modelo criada no pool', {
      model: cfg.model,
      apiUrl: cfg.apiUrl,
      hasToken: cfg.apiToken.length > 0,
      poolSize: this.cache.size,
    });

    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }

    return created;
  }

  get size(): number {
    return this.cache.size;
  }

  clear(): void {
    this.cache.clear();
  }
}
