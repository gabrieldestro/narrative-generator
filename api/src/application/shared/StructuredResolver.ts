import type { z } from 'zod';
import { SystemMessage, HumanMessage } from '@langchain/core/messages';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import type { LlmCallLogger } from '../../infrastructure/logging/LlmCallLogger.js';
import type { LlmContentLogger } from '../../infrastructure/logging/LlmContentLogger.js';
import type { ILogger } from '../../domain/ports.js';
import { nullLogger } from '../../domain/NullLogger.js';
import type { GameSettings, LlmRole, StructuredMode } from '../../domain/types.js';
import { SelfHealingService } from './selfHealing/SelfHealingService.js';
import { LlmClient, isUnsupportedStructuredFormatError } from './LlmClient.js';

export interface ResolveJsonOptions {
  agent: string;
  turn: number;
  system: string;
  human: string;
  schemaSpec: string;
  validate: (v: unknown) => boolean;
  /** Schema Zod para Structured Output nativo (`response_format: json_schema`). */
  zodSchema?: z.ZodType | undefined;
  /** Nome identificador do JSON Schema enviado ao servidor LLM. */
  schemaName?: string | undefined;
  /** Compactação do repair (reduz itens se truncado). Default true p/ extratores. */
  compact?: boolean;
  signal?: AbortSignal | undefined;
}

/**
 * Saída estruturada atrás de interface fina com suporte a `json_schema` nativo
 * e fallback automático para reparo via `SelfHealingService`.
 */
export interface IStructuredResolver {
  resolveJson(opts: ResolveJsonOptions): Promise<{ value: unknown; attempt: number } | null>;
}

/** Cache global de detecção de capacidade por `(apiUrl, model)` — evita repetir 400 em backends legados. */
const capabilityCache = new Map<string, StructuredMode>();

export function clearStructuredCapabilityCache(): void {
  capabilityCache.clear();
}

export function getStructuredCapability(key: string): StructuredMode | undefined {
  return capabilityCache.get(key);
}

/**
 * Resolver unificado:
 * - Quando `structuredMode === 'json-schema'` (padrão) e `opts.zodSchema` está presente,
 *   envia `response_format: { type: 'json_schema', ... }` ao servidor LLM.
 * - Se o servidor rejeitar `response_format` (400 / `unsupported_parameter`), faz downgrade
 *   automático para `'prompt-json'` no cache de capacidade e executa o fluxo com `SelfHealingService`.
 * - Se o retorno mesmo com `json_schema` falhar validação semântica/sintática, aciona o
 *   `SelfHealingService.parseWithRepair` sobre o texto já gerado (defesa em profundidade).
 */
export class PromptJsonResolver implements IStructuredResolver {
  private readonly selfHealing: SelfHealingService;
  private readonly client: LlmClient;
  private readonly appLogger: ILogger;
  private readonly structuredMode: StructuredMode;
  private readonly capabilityKey: string;
  private readonly role?: LlmRole | undefined;
  private readonly model?: string | undefined;

  constructor(
    private readonly llm: BaseChatModel,
    private readonly callLogger?: LlmCallLogger,
    appLogger?: ILogger,
    settings: Partial<GameSettings> = {},
    private readonly contentLogger?: LlmContentLogger,
    meta: { role?: LlmRole; model?: string; apiUrl?: string } = {},
  ) {
    this.appLogger = appLogger ?? nullLogger;
    this.role = meta.role;
    this.model = meta.model ?? settings.model;
    this.structuredMode = settings.structuredMode ?? 'json-schema';
    const baseUrl = meta.apiUrl ?? settings.apiUrl ?? 'default';
    this.capabilityKey = `${baseUrl}\0${this.model ?? 'default'}`;
    this.selfHealing = new SelfHealingService(llm, callLogger, appLogger, settings);
    this.client = new LlmClient(llm, callLogger, appLogger, contentLogger, {
      role: this.role,
      model: this.model,
    });
  }

  private effectiveMode(hasZodSchema: boolean): StructuredMode {
    if (!hasZodSchema) return 'prompt-json';
    if (this.structuredMode !== 'json-schema') return this.structuredMode;
    return capabilityCache.get(this.capabilityKey) ?? 'json-schema';
  }

  async resolveJson(opts: ResolveJsonOptions): Promise<{ value: unknown; attempt: number } | null> {
    const mode = this.effectiveMode(Boolean(opts.zodSchema));

    if (mode === 'json-schema' && opts.zodSchema) {
      try {
        const { raw, parsed } = await this.client.invokeStructured(
          opts.zodSchema,
          opts.system,
          opts.human,
          {
            agent: opts.agent,
            turn: opts.turn,
            schemaName: opts.schemaName ?? opts.agent.replace(/[^a-zA-Z0-9_-]/g, '_'),
            signal: opts.signal,
          },
        );
        if (parsed !== null && opts.validate(parsed)) {
          return { value: parsed, attempt: 1 };
        }
        // Defesa em profundidade: tenta reparar o texto já retornado sem refazer a chamada inicial.
        const healed = await this.selfHealing.parseWithRepair({
          agent: opts.agent,
          turn: opts.turn,
          raw,
          schemaSpec: opts.schemaSpec,
          validate: opts.validate,
          compact: opts.compact ?? true,
        });
        if (!healed) return null;
        return { value: healed.value, attempt: healed.attempt };
      } catch (err) {
        if (!isUnsupportedStructuredFormatError(err)) {
          throw err;
        }
        this.appLogger.warn(
          '[StructuredResolver] backend rejeitou response_format json_schema; fazendo fallback para prompt-json',
          {
            agent: opts.agent,
            turn: opts.turn,
            capabilityKey: this.capabilityKey,
            error: err instanceof Error ? err.message : String(err),
          },
        );
        capabilityCache.set(this.capabilityKey, 'prompt-json');
      }
    }

    const raw = await this.invokePromptJson(opts.agent, opts.turn, opts.system, opts.human, opts.signal);
    const healed = await this.selfHealing.parseWithRepair({
      agent: opts.agent,
      turn: opts.turn,
      raw,
      schemaSpec: opts.schemaSpec,
      validate: opts.validate,
      compact: opts.compact ?? true,
    });
    if (!healed) return null;
    return { value: healed.value, attempt: healed.attempt };
  }

  private async invokePromptJson(
    agent: string,
    turn: number,
    system: string,
    human: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const messages = [new SystemMessage(system), new HumanMessage(human)];
    const invokeOpts = signal ? { signal } : undefined;
    const callMeta = {
      role: this.role,
      model: this.model,
      structuredMode: 'prompt-json' as const,
    };
    const doInvoke = () => {
      const exec = () => this.llm.invoke(messages, invokeOpts);
      if (this.callLogger) {
        return this.callLogger.measure(agent, turn, exec, 1, callMeta);
      }
      return exec();
    };
    if (this.contentLogger) {
      const fullPrompt = system + '\n' + human;
      const response = await this.contentLogger.measure(agent, turn, fullPrompt, doInvoke);
      return response.content as string;
    }
    const response = await doInvoke();
    return response.content as string;
  }
}
