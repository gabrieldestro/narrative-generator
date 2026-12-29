import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { FakeListChatModel } from '@langchain/core/utils/testing';
import { buildApp } from '../server.js';
import { SessionRepository } from '../../infrastructure/persistence/SessionRepository.js';
import { CheckpointRepository } from '../../infrastructure/persistence/CheckpointRepository.js';
import { WorldTemplateRepository } from '../../infrastructure/persistence/WorldTemplateRepository.js';

/**
 * Settings de gameplay por campanha — zero contaminação entre campanhas.
 * `Math.random` mockado (0.5 ⇒ dado normal = 11): godMode ⇔ 20 determinístico.
 * Contra o código antigo (global last-wins), o 2º start de A daria 11.
 */
describe('settings por campanha (F2: R2/R3)', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let saveDir: string;

  beforeEach(async () => {
    saveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'saves-iso-test-'));
    const fakeLlm = new FakeListChatModel({
      responses: [
        'Narrativa inicial de teste.',
        '{"allow": true, "channel": "saw", "why": "viu", "who": "Elara"}',
        '{"newCharacters": [], "removedCharacters": [], "newLocations": []}',
        '{"Elara": "Biblioteca"}',
        'Resolução lógica: Sucesso.',
        'Narrativa do turno: avanço.',
      ],
    });
    app = await buildApp({
      llmModel: fakeLlm,
      sessionRepo: new SessionRepository(),
      worldRepo: new WorldTemplateRepository(),
      checkpointRepo: new CheckpointRepository(saveDir),
    });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.rm(saveDir, { recursive: true, force: true });
  });

  async function createGame(settings?: Record<string, unknown>): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
        ...(settings ? { settings } : {}),
      },
    });
    expect(res.statusCode).toBe(201);
    return (JSON.parse(res.payload).sessionId as string);
  }

  async function start(sessionId: string, body: Record<string, unknown> = { playerText: 'Avanço.' }) {
    const res = await app.inject({ method: 'POST', url: `/api/games/${sessionId}/turn/start`, payload: body });
    expect(res.statusCode).toBe(201);
    return JSON.parse(res.payload) as { turnId: string; diceRoll: { roll: number; isGodMode?: boolean } };
  }

  async function cancel(sessionId: string, turnId: string) {
    const res = await app.inject({ method: 'POST', url: `/api/games/${sessionId}/turn/${turnId}/cancel` });
    expect(res.statusCode).toBe(200);
  }

  it('godMode de A não vaza para B; B não apaga o de A (ida e volta)', async () => {
    const a = await createGame({ godMode: true });
    const b = await createGame({ godMode: false });

    const s1 = await start(a);
    expect(s1.diceRoll.roll).toBe(20);

    const sB = await start(b);
    expect(sB.diceRoll.roll).toBe(11);

    await cancel(a, s1.turnId);
    const s2 = await start(a);
    expect(s2.diceRoll.roll).toBe(20);
  });

  it('settings no payload do start valem só para a campanha', async () => {
    const a = await createGame();
    const b = await createGame();

    const s1 = await start(a, { playerText: 'Avanço.', settings: { godMode: true } });
    expect(s1.diceRoll.roll).toBe(20);

    const sB = await start(b);
    expect(sB.diceRoll.roll).toBe(11);

    await cancel(a, s1.turnId);
    const s2 = await start(a);
    expect(s2.diceRoll.roll).toBe(20);
  });

  it('should isolate LLM model and apiUrl per campaign without mutating a global model', async () => {
    const modelsByName = new Map<string, { invocations: number; model: FakeListChatModel }>();
    const makeTrackedModel = (label: string) => {
      const m = new FakeListChatModel({
        responses: Array.from({ length: 20 }, () =>
          '{"allow": false, "channel": "none", "why": "longe", "who": "Elara"}',
        ),
      });
      const entry = { invocations: 0, model: m };
      const origInvoke = m.invoke.bind(m);
      m.invoke = async (...args: Parameters<typeof m.invoke>) => {
        entry.invocations++;
        return origInvoke(...args);
      };
      modelsByName.set(label, entry);
      return m;
    };

    const isolatedApp = await buildApp({
      llmModelFactory: (settings) => {
        const key = `${settings?.apiUrl ?? 'default'}|${settings?.model ?? 'default'}`;
        return modelsByName.get(key)?.model ?? makeTrackedModel(key);
      },
      sessionRepo: new SessionRepository(),
      worldRepo: new WorldTemplateRepository(),
      checkpointRepo: new CheckpointRepository(saveDir),
    });

    const createResA = await isolatedApp.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
        settings: { model: 'model-A', apiUrl: 'http://host-a:1234/v1' },
      },
    });
    const sessionA = JSON.parse(createResA.payload).sessionId as string;

    const createResB = await isolatedApp.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
        settings: { model: 'model-B', apiUrl: 'http://host-b:5678/v1' },
      },
    });
    const sessionB = JSON.parse(createResB.payload).sessionId as string;

    const startA = await isolatedApp.inject({
      method: 'POST',
      url: `/api/games/${sessionA}/turn/start`,
      payload: { playerText: 'Ação na campanha A.' },
    });
    expect(startA.statusCode).toBe(201);

    const startB = await isolatedApp.inject({
      method: 'POST',
      url: `/api/games/${sessionB}/turn/start`,
      payload: { playerText: 'Ação na campanha B.' },
    });
    expect(startB.statusCode).toBe(201);

    expect(modelsByName.get('http://host-a:1234/v1|model-A')?.invocations).toBeGreaterThan(0);
    expect(modelsByName.get('http://host-b:5678/v1|model-B')?.invocations).toBeGreaterThan(0);

    // Updating campaign A via PUT /settings must not affect campaign B
    const putRes = await isolatedApp.inject({
      method: 'PUT',
      url: `/api/games/${sessionA}/settings`,
      payload: { model: 'model-A2', apiUrl: 'http://host-a2:1234/v1' },
    });
    expect(putRes.statusCode).toBe(200);

    await isolatedApp.inject({
      method: 'POST',
      url: `/api/games/${sessionA}/turn/${JSON.parse(startA.payload).turnId}/cancel`,
    });
    await isolatedApp.inject({
      method: 'POST',
      url: `/api/games/${sessionB}/turn/${JSON.parse(startB.payload).turnId}/cancel`,
    });

    const beforeB = modelsByName.get('http://host-b:5678/v1|model-B')!.invocations;
    const startA2 = await isolatedApp.inject({
      method: 'POST',
      url: `/api/games/${sessionA}/turn/start`,
      payload: { playerText: 'Segunda ação em A.' },
    });
    expect(startA2.statusCode).toBe(201);
    expect(modelsByName.get('http://host-a2:1234/v1|model-A2')?.invocations).toBeGreaterThan(0);

    const startB2 = await isolatedApp.inject({
      method: 'POST',
      url: `/api/games/${sessionB}/turn/start`,
      payload: { playerText: 'Segunda ação em B.' },
    });
    expect(startB2.statusCode).toBe(201);
    expect(modelsByName.get('http://host-b:5678/v1|model-B')!.invocations).toBeGreaterThan(beforeB);

    await isolatedApp.close();
  });

  it('should use campaign-scoped LLM settings during initial game creation', async () => {
    const invokedModels: string[] = [];
    const scopedApp = await buildApp({
      llmModelFactory: (settings) => {
        const label = settings?.model ?? 'default-model';
        const m = new FakeListChatModel({
          responses: ['Narrativa de abertura customizada.', '{}'],
        });
        const origInvoke = m.invoke.bind(m);
        m.invoke = async (...args: Parameters<typeof m.invoke>) => {
          invokedModels.push(label);
          return origInvoke(...args);
        };
        return m;
      },
      sessionRepo: new SessionRepository(),
      worldRepo: new WorldTemplateRepository(),
      checkpointRepo: new CheckpointRepository(saveDir),
    });

    const res = await scopedApp.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
        settings: { model: 'custom-opening-model', apiUrl: 'http://custom:1234/v1' },
      },
    });
    expect(res.statusCode).toBe(201);
    expect(invokedModels.length).toBeGreaterThan(0);
    expect(invokedModels.every((m) => m === 'custom-opening-model')).toBe(true);

    await scopedApp.close();
  });
});
