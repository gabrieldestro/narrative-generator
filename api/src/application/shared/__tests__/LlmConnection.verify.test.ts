import { describe, it, expect, vi } from 'vitest';
import { ChatOpenAI } from '@langchain/openai';
import { FakeListChatModel } from '@langchain/core/utils/testing';
import { createChatModel, LlmModelPool, resolveLlmConnection } from '../LlmConnection.js';

describe('LlmConnection (factory and pool)', () => {
  it('should normalize apiUrl (trim + strip trailing slashes) and fall back to defaults', () => {
    const defaults = {
      apiUrl: 'http://localhost:1234/v1',
      model: 'gemma-4b',
      apiToken: 'lm-studio',
      temperature: 0.7,
    };

    const resolved = resolveLlmConnection(
      {
        model: '  qwen-8b  ',
        apiToken: 'token-b',
        apiUrl: '  http://127.0.0.1:4321/v1///  ',
      },
      defaults,
    );

    expect(resolved).toEqual({
      apiUrl: 'http://127.0.0.1:4321/v1',
      model: 'qwen-8b',
      apiToken: 'token-b',
      temperature: 0.7,
    });

    const fallback = resolveLlmConnection({ model: '   ', apiUrl: '' }, defaults);
    expect(fallback).toEqual(defaults);
  });

  it('should construct an immutable ChatOpenAI instance via createChatModel', () => {
    const model = createChatModel({
      model: 'qwen-8b',
      apiToken: 'tok-123',
      apiUrl: 'http://127.0.0.1:5000/v1/',
    });

    expect(model).toBeInstanceOf(ChatOpenAI);
    const inspected = model as unknown as Record<string, unknown>;
    expect(inspected['model']).toBe('qwen-8b');
  });

  it('should cache identical configs and isolate distinct configs in LlmModelPool', () => {
    const factory = vi.fn(() => new FakeListChatModel({ responses: ['ok'] }));
    const pool = new LlmModelPool(
      { apiUrl: 'http://localhost:1234/v1', model: 'gemma-4b', apiToken: 'lm-studio', temperature: 0.7 },
      { factory, maxEntries: 10 },
    );

    const m1 = pool.get({ model: 'gemma-4b', apiUrl: 'http://localhost:1234/v1/' });
    const m2 = pool.get({ model: 'gemma-4b', apiUrl: 'http://localhost:1234/v1' });
    const m3 = pool.get({ model: 'qwen-8b', apiUrl: 'http://localhost:1234/v1' });

    expect(m1).toBe(m2);
    expect(m1).not.toBe(m3);
    expect(factory).toHaveBeenCalledTimes(2);
    expect(pool.size).toBe(2);
  });

  it('should evict least-recently-used models when maxEntries is exceeded', () => {
    const factory = vi.fn(() => new FakeListChatModel({ responses: ['ok'] }));
    const pool = new LlmModelPool(
      { apiUrl: 'http://localhost:1234/v1', model: 'm0', apiToken: 'tok', temperature: 0.7 },
      { factory, maxEntries: 2 },
    );

    const mA = pool.get({ model: 'mA' });
    const mB = pool.get({ model: 'mB' });
    // Refresh mA so mB becomes the oldest
    expect(pool.get({ model: 'mA' })).toBe(mA);
    // Adding mC should evict mB, keeping mA and mC
    pool.get({ model: 'mC' });
    expect(pool.size).toBe(2);
    expect(pool.get({ model: 'mA' })).toBe(mA);
    // Requesting mB now creates a new instance
    const mB2 = pool.get({ model: 'mB' });
    expect(mB2).not.toBe(mB);
  });
});
