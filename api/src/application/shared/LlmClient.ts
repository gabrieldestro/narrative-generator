import { z } from 'zod';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { SystemMessage, HumanMessage } from '@langchain/core/messages';
import type { ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';
import type { LlmRole, StructuredMode } from '../../domain/types.js';
import type { LlmCallLogger } from '../../infrastructure/logging/LlmCallLogger.js';
import type { LlmContentLogger } from '../../infrastructure/logging/LlmContentLogger.js';

export interface LlmInvokeOptions {
  agent?: string;
  turn?: number;
  attempt?: number;
  /** Temperatura por chamada (nem todo backend honra por invoke, ex.: LM Studio). */
  temperature?: number;
  signal?: AbortSignal | undefined;
  structuredMode?: StructuredMode | undefined;
}

export interface LlmStructuredInvokeOptions extends LlmInvokeOptions {
  schemaName: string;
}

export interface LlmStreamOptions extends LlmInvokeOptions {
  onToken?: (token: string) => void;
}

export interface LlmClientMeta {
  role?: LlmRole | undefined;
  model?: string | undefined;
}

/**
 * Converte um schema Zod em JSON Schema compatível com `response_format: { type: 'json_schema' }`
 * de OpenAI / LM Studio / llama.cpp (enforçando `additionalProperties: false` nos objetos).
 */
export function toStrictJsonSchema(schema: z.ZodType): Record<string, unknown> {
  const raw = z.toJSONSchema(schema, { unrepresentable: 'any' }) as Record<string, unknown>;
  const enforceStrict = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(enforceStrict);
    if (typeof node !== 'object' || node === null) return node;
    const obj = { ...(node as Record<string, unknown>) };
    delete obj.$schema;
    if (obj.type === 'object' && obj.additionalProperties === undefined) {
      obj.additionalProperties = false;
    }
    if (obj.properties && typeof obj.properties === 'object') {
      const nextProps: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj.properties as Record<string, unknown>)) {
        nextProps[k] = enforceStrict(v);
      }
      obj.properties = nextProps;
    }
    if (obj.items !== undefined) {
      obj.items = enforceStrict(obj.items);
    }
    for (const combinator of ['anyOf', 'oneOf', 'allOf'] as const) {
      if (Array.isArray(obj[combinator])) {
        obj[combinator] = (obj[combinator] as unknown[]).map(enforceStrict);
      }
    }
    return obj;
  };
  return enforceStrict(raw) as Record<string, unknown>;
}

/**
 * Detecta erros indicando que o servidor LLM não suporta `response_format: json_schema`.
 */
export function isUnsupportedStructuredFormatError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const status = (err as { status?: number; statusCode?: number })?.status
    ?? (err as { status?: number; statusCode?: number })?.statusCode;
  if (
    msg.includes('response_format') ||
    msg.includes('json_schema') ||
    msg.includes('unsupported_parameter') ||
    msg.includes('structured output') ||
    msg.includes('grammar')
  ) {
    return true;
  }
  return status === 400 && (msg.includes('invalid') || msg.includes('unsupported'));
}

/**
 * Wrapper fino sobre o `BaseChatModel`.
 * Único dono do modelo dentro do pacote `llm/`; agentes nunca chamam
 * `llm.invoke` direto. Preserva os loggers existentes (`LlmCallLogger` +
 * `LlmContentLogger`) e suporta structured output nativo (`json_schema`),
 * streaming de tokens e cancelamento via `AbortSignal`.
 */
export class LlmClient {
  private readonly appLogger: ILogger;

  constructor(
    private readonly llm: BaseChatModel,
    private readonly callLogger?: LlmCallLogger,
    appLogger?: ILogger,
    private readonly contentLogger?: LlmContentLogger,
    private readonly meta: LlmClientMeta = {},
  ) {
    this.appLogger = appLogger ?? nullLogger;
  }

  get role(): LlmRole | undefined {
    return this.meta.role;
  }

  get modelName(): string | undefined {
    return this.meta.model;
  }

  async invoke(systemPrompt: string, humanPrompt: string, opts: LlmInvokeOptions = {}): Promise<string> {
    const messages = [new SystemMessage(systemPrompt), new HumanMessage(humanPrompt)];
    const agent = opts.agent ?? 'llm';
    const turn = opts.turn ?? 0;
    const attempt = opts.attempt ?? 1;
    const invokeOpts = opts.signal ? { signal: opts.signal } : undefined;
    const callMeta = {
      role: this.meta.role,
      model: this.meta.model,
      structuredMode: opts.structuredMode,
    };

    const doInvoke = () => {
      const exec = () => this.llm.invoke(messages, invokeOpts);
      if (this.callLogger) {
        return this.callLogger.measure(agent, turn, exec, attempt, callMeta);
      }
      return exec();
    };

    if (this.contentLogger) {
      const fullPrompt = systemPrompt + '\n' + humanPrompt;
      const response = await this.contentLogger.measure(agent, turn, fullPrompt, doInvoke);
      return response.content as string;
    }

    const response = await doInvoke();
    return response.content as string;
  }

  async invokeStructured<T>(
    schema: z.ZodType<T>,
    systemPrompt: string,
    humanPrompt: string,
    opts: LlmStructuredInvokeOptions,
  ): Promise<{ raw: string; parsed: T | null }> {
    const messages = [new SystemMessage(systemPrompt), new HumanMessage(humanPrompt)];
    const agent = opts.agent ?? 'llm';
    const turn = opts.turn ?? 0;
    const attempt = opts.attempt ?? 1;
    const jsonSchema = toStrictJsonSchema(schema);
    const callOptions: Record<string, unknown> = {
      response_format: {
        type: 'json_schema',
        json_schema: {
          name: opts.schemaName,
          strict: true,
          schema: jsonSchema,
        },
      },
      ...(opts.signal ? { signal: opts.signal } : {}),
    };
    const callMeta = {
      role: this.meta.role,
      model: this.meta.model,
      structuredMode: 'json-schema' as const,
    };

    const doInvoke = () => {
      const exec = () => this.llm.invoke(messages, callOptions as Parameters<BaseChatModel['invoke']>[1]);
      if (this.callLogger) {
        return this.callLogger.measure(agent, turn, exec, attempt, callMeta);
      }
      return exec();
    };

    const response = this.contentLogger
      ? await this.contentLogger.measure(agent, turn, systemPrompt + '\n' + humanPrompt, doInvoke)
      : await doInvoke();

    const raw = typeof response.content === 'string' ? response.content : String(response.content ?? '');
    try {
      const json: unknown = JSON.parse(raw);
      const checked = schema.safeParse(json);
      if (checked.success) {
        return { raw, parsed: checked.data };
      }
      this.appLogger.debug('[LLM] resposta json_schema não passou no safeParse', {
        agent,
        turn,
        issues: checked.error.issues.length,
      });
      return { raw, parsed: null };
    } catch {
      return { raw, parsed: null };
    }
  }

  /**
   * Stream de texto via `llm.stream()` com propagação de `AbortSignal` e medição de TTFT.
   * Quando o modelo mockado não implementa `stream()` (testes unitários), faz fallback para `invoke()`.
   */
  async streamText(
    systemPrompt: string,
    humanPrompt: string,
    opts: LlmStreamOptions = {},
  ): Promise<{ text: string; ttftMs: number }> {
    const messages = [new SystemMessage(systemPrompt), new HumanMessage(humanPrompt)];
    const agent = opts.agent ?? 'llm';
    const turn = opts.turn ?? 0;
    const attempt = opts.attempt ?? 1;
    const start = Date.now();
    let ttftMs: number | undefined;

    const llmWithStream = this.llm as BaseChatModel & {
      stream?: (input: unknown, options?: Record<string, unknown>) => Promise<AsyncIterable<{ content?: unknown }>>;
    };

    if (typeof llmWithStream.stream !== 'function') {
      const text = await this.invoke(systemPrompt, humanPrompt, opts);
      ttftMs = Date.now() - start;
      if (text) opts.onToken?.(text);
      return { text, ttftMs };
    }

    let accumulated = '';
    try {
      const stream = await llmWithStream.stream(
        messages,
        opts.signal ? { signal: opts.signal } : undefined,
      );
      for await (const chunk of stream) {
        if (opts.signal?.aborted) {
          throw new Error('AbortError');
        }
        const piece = typeof chunk?.content === 'string' ? chunk.content : '';
        if (!piece) continue;
        if (ttftMs === undefined) {
          ttftMs = Date.now() - start;
        }
        accumulated += piece;
        opts.onToken?.(piece);
      }
      const durationMs = Date.now() - start;
      const resolvedTtft = ttftMs ?? durationMs;
      this.callLogger?.record({
        timestamp: new Date().toISOString(),
        agent,
        turnNumber: turn,
        durationMs,
        attempt,
        status: 'success',
        ttftMs: resolvedTtft,
        ...(this.meta.role ? { role: this.meta.role } : {}),
        ...(this.meta.model ? { model: this.meta.model } : {}),
      });
      this.contentLogger?.record({
        timestamp: new Date().toISOString(),
        turnNumber: turn,
        agent,
        fullPrompt: systemPrompt + '\n' + humanPrompt,
        fullResponse: accumulated,
        status: 'success',
        durationMs,
      });
      return { text: accumulated, ttftMs: resolvedTtft };
    } catch (err) {
      const durationMs = Date.now() - start;
      this.callLogger?.record({
        timestamp: new Date().toISOString(),
        agent,
        turnNumber: turn,
        durationMs,
        attempt,
        status: 'error',
        errorMessage: err instanceof Error ? err.message : String(err),
        ...(this.meta.role ? { role: this.meta.role } : {}),
        ...(this.meta.model ? { model: this.meta.model } : {}),
      });
      throw err;
    }
  }
}
