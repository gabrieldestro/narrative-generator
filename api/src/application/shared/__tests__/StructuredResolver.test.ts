import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { StepResolutionSchema } from '@narrative/contracts';
import {
  PromptJsonResolver,
  clearStructuredCapabilityCache,
  getStructuredCapability,
} from '../StructuredResolver.js';
import { LlmClient, toStrictJsonSchema } from '../LlmClient.js';
import type { LlmCallLogger, LlmCallRecord } from '../../../infrastructure/logging/LlmCallLogger.js';

describe('StructuredResolver & LlmClient (json_schema + fallback)', () => {
  beforeEach(() => {
    clearStructuredCapabilityCache();
  });

  it('should convert Zod schema to strict JSON Schema with additionalProperties: false', () => {
    const jsonSchema = toStrictJsonSchema(StepResolutionSchema);
    expect(jsonSchema.type).toBe('object');
    expect(jsonSchema.additionalProperties).toBe(false);
    expect(jsonSchema.$schema).toBeUndefined();
    expect(jsonSchema.properties).toBeDefined();
  });

  it('should send response_format json_schema and parse valid response on attempt 1', async () => {
    const invoke = vi.fn().mockResolvedValue({
      content: JSON.stringify({
        outcome: 'success',
        violent: false,
        reason: 'A fechadura cedeu.',
        hit: [],
      }),
    });
    const fakeLlm = { invoke } as unknown as BaseChatModel;
    const records: LlmCallRecord[] = [];
    const callLogger = {
      record: (r: LlmCallRecord) => records.push(r),
      measure: async <T>(
        agent: string,
        turn: number,
        fn: () => Promise<T>,
        attempt = 1,
        meta?: { role?: 'structured' | 'reasoning' | 'creative'; model?: string; structuredMode?: 'json-schema' | 'prompt-json' | 'tool-call' },
      ) => {
        const res = await fn();
        records.push({
          timestamp: new Date().toISOString(),
          agent,
          turnNumber: turn,
          durationMs: 1,
          attempt,
          status: 'success',
          ...meta,
        });
        return res;
      },
    } as unknown as LlmCallLogger;

    const resolver = new PromptJsonResolver(
      fakeLlm,
      callLogger,
      undefined,
      { structuredMode: 'json-schema', apiUrl: 'http://localhost:1234/v1', model: 'gemma-4b' },
      undefined,
      { role: 'reasoning', model: 'gemma-4b', apiUrl: 'http://localhost:1234/v1' },
    );

    const result = await resolver.resolveJson({
      agent: 'Árbitro:Step',
      turn: 1,
      system: 'sys',
      human: 'hum',
      schemaSpec: '{}',
      validate: (v) => StepResolutionSchema.safeParse(v).success,
      zodSchema: StepResolutionSchema,
      schemaName: 'step_resolution',
    });

    expect(result).not.toBeNull();
    expect(result?.attempt).toBe(1);
    expect(result?.value).toEqual({
      outcome: 'success',
      violent: false,
      reason: 'A fechadura cedeu.',
      hit: [],
    });

    expect(invoke).toHaveBeenCalledTimes(1);
    const callOpts = invoke.mock.calls[0]?.[1] as { response_format?: { type: string; json_schema?: { name: string; strict: boolean } } };
    expect(callOpts?.response_format?.type).toBe('json_schema');
    expect(callOpts?.response_format?.json_schema?.name).toBe('step_resolution');
    expect(callOpts?.response_format?.json_schema?.strict).toBe(true);
    expect(records[0]?.structuredMode).toBe('json-schema');
    expect(records[0]?.role).toBe('reasoning');
    expect(records[0]?.model).toBe('gemma-4b');
  });

  it('should downgrade and cache prompt-json when backend rejects response_format', async () => {
    const validJson = JSON.stringify({
      outcome: 'partial',
      violent: false,
      reason: 'Quase conseguiu.',
      hit: [],
    });

    const invoke = vi
      .fn()
      .mockRejectedValueOnce(new Error('400 unsupported_parameter: response_format json_schema not supported'))
      .mockResolvedValue({ content: validJson });

    const fakeLlm = { invoke } as unknown as BaseChatModel;
    const resolver = new PromptJsonResolver(
      fakeLlm,
      undefined,
      undefined,
      { structuredMode: 'json-schema', apiUrl: 'http://legacy:8000/v1', model: 'legacy-7b' },
      undefined,
      { role: 'structured', model: 'legacy-7b', apiUrl: 'http://legacy:8000/v1' },
    );

    const first = await resolver.resolveJson({
      agent: 'Árbitro:Step',
      turn: 1,
      system: 'sys',
      human: 'hum',
      schemaSpec: '{}',
      validate: (v) => StepResolutionSchema.safeParse(v).success,
      zodSchema: StepResolutionSchema,
      schemaName: 'step_resolution',
    });

    expect(first?.value).toEqual({
      outcome: 'partial',
      violent: false,
      reason: 'Quase conseguiu.',
      hit: [],
    });
    expect(getStructuredCapability('http://legacy:8000/v1\0legacy-7b')).toBe('prompt-json');

    // Segunda chamada deve pular response_format direto (não receber 400 novamente)
    await resolver.resolveJson({
      agent: 'Árbitro:Step',
      turn: 2,
      system: 'sys',
      human: 'hum',
      schemaSpec: '{}',
      validate: (v) => StepResolutionSchema.safeParse(v).success,
      zodSchema: StepResolutionSchema,
      schemaName: 'step_resolution',
    });

    expect(invoke).toHaveBeenCalledTimes(3);
    const thirdCallOpts = invoke.mock.calls[2]?.[1] as { response_format?: unknown } | undefined;
    expect(thirdCallOpts?.response_format).toBeUndefined();
  });

  it('should stream tokens and record ttftMs in LlmClient.streamText', async () => {
    async function* fakeStream() {
      yield { content: 'A porta ' };
      yield { content: 'se abriu.' };
    }
    const fakeLlm = {
      invoke: vi.fn(),
      stream: vi.fn().mockResolvedValue(fakeStream()),
    } as unknown as BaseChatModel;

    const recorded: LlmCallRecord[] = [];
    const callLogger = {
      record: (entry: LlmCallRecord) => recorded.push(entry),
    } as unknown as LlmCallLogger;

    const client = new LlmClient(fakeLlm, callLogger, undefined, undefined, {
      role: 'creative',
      model: 'gemma-12b',
    });

    const tokens: string[] = [];
    const result = await client.streamText('sys', 'hum', {
      agent: 'Narrador:Step',
      turn: 3,
      onToken: (t) => tokens.push(t),
    });

    expect(tokens).toEqual(['A porta ', 'se abriu.']);
    expect(result.text).toBe('A porta se abriu.');
    expect(result.ttftMs).toBeGreaterThanOrEqual(0);
    expect(recorded[0]?.ttftMs).toBeDefined();
    expect(recorded[0]?.role).toBe('creative');
    expect(recorded[0]?.model).toBe('gemma-12b');
  });
});
