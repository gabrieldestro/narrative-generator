import { describe, it, expect, vi } from 'vitest';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { LlmModelPool } from '../LlmConnection.js';
import { DEFAULT_ROLE_TEMPERATURES, LlmRouter } from '../LlmRouter.js';

describe('LlmRouter (Model Tiering)', () => {
  it('should fallback to base model and apply calibrated role temperatures when modelProfiles is omitted', () => {
    const created: { model: string; apiUrl: string; temperature: number }[] = [];
    const pool = new LlmModelPool(
      { apiUrl: 'http://localhost:1234/v1', model: 'gemma-4b', apiToken: 'lm-studio', temperature: 0.7 },
      {
        factory: (cfg) => {
          created.push({ model: cfg.model, apiUrl: cfg.apiUrl, temperature: cfg.temperature });
          return { invoke: vi.fn(), _cfg: cfg } as unknown as BaseChatModel;
        },
      },
    );

    const router = new LlmRouter((opts) => pool.get(opts));
    const structured = router.getForRole('structured', { model: 'gemma-4b' });
    const reasoning = router.getForRole('reasoning', { model: 'gemma-4b' });
    const creative = router.getForRole('creative', { model: 'gemma-4b' });

    expect(structured.config.model).toBe('gemma-4b');
    expect(structured.config.temperature).toBe(DEFAULT_ROLE_TEMPERATURES.structured);
    expect(reasoning.config.temperature).toBe(DEFAULT_ROLE_TEMPERATURES.reasoning);
    expect(creative.config.temperature).toBe(DEFAULT_ROLE_TEMPERATURES.creative);
    expect(created).toHaveLength(3);
  });

  it('should route roles to distinct models and reuse pool instances for identical configs', () => {
    const factory = vi.fn((cfg) => ({ invoke: vi.fn(), _cfg: cfg }) as unknown as BaseChatModel);
    const pool = new LlmModelPool(
      { apiUrl: 'http://localhost:1234/v1', model: 'gemma-4b', apiToken: 'lm-studio', temperature: 0.7 },
      { factory },
    );

    const router = new LlmRouter((opts) => pool.get(opts));
    const settings = {
      apiUrl: 'http://localhost:1234/v1',
      model: 'gemma-4b',
      modelProfiles: {
        structured: { model: 'qwen-3b-fast', temperature: 0.05 },
        creative: { apiUrl: 'https://api.example.com/v1', model: 'storyteller-12b', temperature: 0.85 },
      },
    };

    const s1 = router.getForRole('structured', settings);
    const s2 = router.getForRole('structured', settings);
    const c1 = router.getForRole('creative', settings);
    const r1 = router.getForRole('reasoning', settings);

    expect(s1.model).toBe(s2.model);
    expect(s1.config.model).toBe('qwen-3b-fast');
    expect(s1.config.temperature).toBe(0.05);
    expect(c1.config.model).toBe('storyteller-12b');
    expect(c1.config.apiUrl).toBe('https://api.example.com/v1');
    expect(r1.config.model).toBe('gemma-4b');
    expect(factory).toHaveBeenCalledTimes(3);
  });
});
