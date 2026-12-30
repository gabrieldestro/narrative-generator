import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { BaseChatModel } from '@langchain/core/language_models/chat_models';
import { buildApp } from '../server.js';
import { CheckpointRepository } from '../../infrastructure/persistence/CheckpointRepository.js';
import { SessionRepository } from '../../infrastructure/persistence/SessionRepository.js';

interface ParsedSseEvent {
  event: string;
  data: Record<string, unknown>;
}

function parseSseBody(raw: string): ParsedSseEvent[] {
  const events: ParsedSseEvent[] = [];
  for (const block of raw.split(/\r?\n\r?\n/)) {
    const trimmed = block.trim();
    if (!trimmed || trimmed.startsWith(':')) continue;
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: JSON.parse(dataLines.join('\n')) });
    }
  }
  return events;
}

describe('POST /api/games/:sessionId/turn/stream (SSE)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'narrative-sse-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('should stream turn lifecycle events and incremental narrative tokens via SSE', async () => {
    const invoke = vi.fn().mockImplementation(async (messages: unknown[]) => {
      const text = JSON.stringify(messages);
      if (text.includes('Gate') || text.includes('rulings')) {
        return { content: JSON.stringify({ rulings: [] }) };
      }
      if (text.includes('outcome') || text.includes('Árbitro') || text.includes('violent')) {
        return {
          content: JSON.stringify({
            outcome: 'success',
            violent: false,
            reason: 'Ação bem-sucedida.',
            hit: [],
          }),
        };
      }
      return { content: '{}' };
    });

    async function* fakeStream() {
      yield { content: 'A tocha ' };
      yield { content: 'ilumina ' };
      yield { content: 'o corredor.' };
    }
    const stream = vi.fn().mockImplementation(async () => fakeStream());
    const fakeLlm = { invoke, stream } as unknown as BaseChatModel;

    const app = await buildApp({
      llmModel: fakeLlm,
      checkpointRepo: new CheckpointRepository(tmpDir),
      sessionRepo: new SessionRepository(),
    });

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'custom',
        world: {
          name: 'Teste SSE',
          description: 'Cenário de teste',
          narrativeStyle: 'Fantasia',
          writingStyle: 'Direto',
          worldContext: 'Um corredor antigo.',
          characters: [
            {
              name: 'Aria',
              description: 'Exploradora',
              personality: 'Curiosa',
              isPlayer: true,
              initialLocation: 'Corredor',
            },
          ],
          locations: [{ id: 'corredor', name: 'Corredor', description: 'Escuro', connectedTo: [] }],
        },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const { sessionId } = JSON.parse(createRes.payload) as { sessionId: string };

    const streamRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/turn/stream`,
      payload: { playerText: 'Acendo a tocha', actionType: 'interact', actionIntent: 'curious' },
    });

    expect(streamRes.statusCode).toBe(200);
    expect(streamRes.headers['content-type']).toContain('text/event-stream');

    const events = parseSseBody(streamRes.payload);
    const names = events.map((e) => e.event);
    expect(names).toContain('turn:started');
    expect(names).toContain('turn:arbiter');
    expect(names).toContain('narrative:delta');
    expect(names).toContain('narrative:done');
    expect(names).toContain('turn:committed');
    expect(names).toContain('state:synced');
    expect(names.indexOf('turn:committed')).toBeLessThan(names.indexOf('state:synced'));

    const deltas = events
      .filter((e) => e.event === 'narrative:delta')
      .map((e) => e.data.token as string);
    expect(deltas).toEqual(['A tocha ', 'ilumina ', 'o corredor.']);

    const committed = events.find((e) => e.event === 'turn:committed');
    expect(committed?.data.sessionId).toBeDefined();
    expect(committed?.data.sessionId).not.toBe(sessionId);

    await app.close();
  });

  it('should stream over real HTTP without premature abort and release TurnStore lock on client disconnect', async () => {
    let streamCalls = 0;
    const invoke = vi.fn().mockImplementation(async (messages: unknown[]) => {
      const text = JSON.stringify(messages);
      if (text.includes('Gate') || text.includes('rulings')) {
        return { content: JSON.stringify({ rulings: [] }) };
      }
      if (text.includes('outcome') || text.includes('Árbitro') || text.includes('violent')) {
        return {
          content: JSON.stringify({
            outcome: 'success',
            violent: false,
            reason: 'Ok.',
            hit: [],
          }),
        };
      }
      return { content: '{}' };
    });

    const stream = vi.fn().mockImplementation(async (_msgs: unknown, opts?: { signal?: AbortSignal }) => {
      streamCalls++;
      const callIndex = streamCalls;
      return (async function* () {
        yield { content: 'Primeiro ' };
        if (callIndex === 1) {
          // Aguarda aborto do cliente na primeira chamada
          await new Promise<void>((resolve) => {
            if (opts?.signal?.aborted) return resolve();
            opts?.signal?.addEventListener('abort', () => resolve(), { once: true });
            setTimeout(resolve, 2000);
          });
        }
        yield { content: 'token.' };
      })();
    });

    const fakeLlm = { invoke, stream } as unknown as BaseChatModel;
    const app = await buildApp({
      llmModel: fakeLlm,
      checkpointRepo: new CheckpointRepository(tmpDir),
      sessionRepo: new SessionRepository(),
    });

    const address = await app.listen({ port: 0, host: '127.0.0.1' });

    const createRes = await fetch(`${address}/api/games/new`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'custom',
        world: {
          name: 'HTTP Real SSE',
          description: 'Teste socket real',
          narrativeStyle: 'Fantasia',
          writingStyle: 'Direto',
          worldContext: 'Um salão silencioso.',
          characters: [
            {
              name: 'Aria',
              description: 'Exploradora',
              personality: 'Curiosa',
              isPlayer: true,
              initialLocation: 'Salão',
            },
          ],
          locations: [{ id: 'salao', name: 'Salão', description: 'Grande', connectedTo: [] }],
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const { sessionId } = (await createRes.json()) as { sessionId: string };

    // 1) Cliente desconecta no meio do stream
    const ac = new AbortController();
    try {
      const res1 = await fetch(`${address}/api/games/${sessionId}/turn/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ playerText: 'Abro a porta' }),
        signal: ac.signal,
      });
      const reader = res1.body!.getReader();
      const firstChunk = await reader.read();
      expect(firstChunk.done).toBe(false);
      ac.abort();
    } catch {
      // AbortError esperado no lado do cliente
    }

    // Pequena espera para o servidor processar o evento `close` do socket e cancelar o turno
    await new Promise((r) => setTimeout(r, 100));

    // 2) Novo turno na mesma sessão deve completar 100% em HTTP real (prova que não há turno zumbi nem aborto prematuro)
    const res2 = await fetch(`${address}/api/games/${sessionId}/turn/stream`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playerText: 'Caminho adiante' }),
    });
    expect(res2.status).toBe(200);
    const rawBody = await res2.text();
    const events = parseSseBody(rawBody);
    const names = events.map((e) => e.event);
    expect(names).toContain('turn:started');
    expect(names).toContain('narrative:delta');
    expect(names).toContain('turn:committed');
    expect(names).toContain('state:synced');

    await app.close();
  });
});
