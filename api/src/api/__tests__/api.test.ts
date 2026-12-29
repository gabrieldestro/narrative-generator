import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { FakeListChatModel } from '@langchain/core/utils/testing';
import { buildApp } from '../server.js';
import { SessionRepository } from '../../infrastructure/persistence/SessionRepository.js';
import { CheckpointRepository } from '../../infrastructure/persistence/CheckpointRepository.js';
import { WorldTemplateRepository } from '../../infrastructure/persistence/WorldTemplateRepository.js';

describe('Fastify Game API', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let sessionRepo: SessionRepository;
  let saveDir: string;
  let checkpointRepo: CheckpointRepository;

  beforeEach(async () => {
    saveDir = await fs.mkdtemp(path.join(os.tmpdir(), 'saves-api-test-'));
    checkpointRepo = new CheckpointRepository(saveDir);

    const fakeLlm = new FakeListChatModel({
      responses: [
        'Narrativa inicial de teste.',
        'Resolução lógica: Sucesso.',
        'Narrativa do turno 1: O jogador avança.',
        '{"newCharacters": [], "removedCharacters": [], "newLocations": []}',
        '{"Elara": "Biblioteca"}',
      ],
    });

    sessionRepo = new SessionRepository();
    const worldRepo = new WorldTemplateRepository();

    app = await buildApp({
      llmModel: fakeLlm,
      sessionRepo,
      worldRepo,
      checkpointRepo,
    });
  });

  afterEach(async () => {
    await fs.rm(saveDir, { recursive: true, force: true });
  });

  it('GET /api/worlds deve listar templates de mundo', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/worlds',
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBeGreaterThan(0);
    expect(body[0]).toHaveProperty('name');
  });

  it('POST /api/games/new deve criar uma nova sessão a partir de um template', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
      },
    });

    expect(response.statusCode).toBe(201);
    const body = JSON.parse(response.payload);
    expect(body).toHaveProperty('sessionId');
    expect(body).toHaveProperty('initialNarrative');
    expect(body).toHaveProperty('state');
    expect(body.state.narrativeStyle).toBeDefined();

    // Garante que salvou no repositório de sessão
    expect(sessionRepo.hasSession(body.sessionId)).toBe(true);
  });

  it('POST /api/games/new deve retornar 400 se o payload for inválido', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        invalidField: 'foo',
      },
    });

    expect(response.statusCode).toBe(400);
  });

  /**
   * Executa 1 turno completo (1 ação + reações) pelas fases:
   * start → react* → arbiter → narrate → finish.
   */
  async function runFullTurn(sessionId: string, payload: Record<string, unknown>) {
    const startRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/turn/start`,
      payload,
    });
    expect(startRes.statusCode).toBe(201);
    const started = JSON.parse(startRes.payload);
    expect(started).toHaveProperty('turnId');
    expect(started).toHaveProperty('actor');
    expect(started).toHaveProperty('diceRoll');

    let pending = started.reactionsPending as number;
    while (pending > 0) {
      const reactRes = await app.inject({
        method: 'POST',
        url: `/api/games/${sessionId}/turn/${started.turnId}/react`,
      });
      expect(reactRes.statusCode).toBe(200);
      pending = JSON.parse(reactRes.payload).reactionsPending as number;
    }

    const arbiterRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/turn/${started.turnId}/arbiter`,
    });
    expect(arbiterRes.statusCode).toBe(200);
    expect(JSON.parse(arbiterRes.payload)).toHaveProperty('resolutionLine');

    const narrateRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/turn/${started.turnId}/narrate`,
    });
    expect(narrateRes.statusCode).toBe(200);
    expect(JSON.parse(narrateRes.payload)).toHaveProperty('narration');

    const finishRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/turn/${started.turnId}/finish`,
    });
    return { finishRes, started };
  }

  it('POST /api/games/:sessionId/turn/start+react+arbiter+narrate+finish deve processar a ação do jogador com enricher de skills', async () => {
    // 1. Cria um jogo primeiro
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
      },
    });
    const { sessionId } = JSON.parse(createRes.payload);

    // 2. Turno por fases com actionType 'speak' e actionIntent 'intimidating'
    const { finishRes: turnRes, started } = await runFullTurn(sessionId, {
      actionType: 'speak',
      actionIntent: 'intimidating',
      playerText: 'Onde fica a saída?',
    });

    expect(turnRes.statusCode).toBe(200);
    expect(started.actor).toBe('Darian');
    const turnBody = JSON.parse(turnRes.payload);
    expect(turnBody).toHaveProperty('narrative');
    expect(turnBody).toHaveProperty('logicalResolution');
    expect(turnBody).toHaveProperty('updatedState');
    expect(turnBody).toHaveProperty('nextActor');
  });

  it('GET /turn/:turnId/status expõe a fase; cada fase devolve visual imediato', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: { mode: 'template', templateName: 'fantasia_masmorra.json' },
    });
    const { sessionId } = JSON.parse(createRes.payload);

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/turn/start`,
      payload: { playerText: 'Olho ao redor.' },
    });
    expect(startRes.statusCode).toBe(201);
    const started = JSON.parse(startRes.payload);
    const { turnId } = started;
    expect(started.diceRoll).toHaveProperty('roll');

    const statusRes = await app.inject({
      method: 'GET',
      url: `/api/games/${sessionId}/turn/${turnId}/status`,
    });
    expect(statusRes.statusCode).toBe(200);
    const status = JSON.parse(statusRes.payload);
    expect(status.actor).toBe('Darian');
    expect(status.phase).toMatch(/awaiting_reactions|awaiting_arbiter/);

    // Segundo start sem finish → 409 TURN_IN_PROGRESS
    const conflictRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/turn/start`,
      payload: { playerText: 'Outra ação.' },
    });
    expect(conflictRes.statusCode).toBe(409);
    expect(JSON.parse(conflictRes.payload).code).toBe('TURN_IN_PROGRESS');
  });

  it('start sem playerText com jogador na vez → 409 AWAITING_PLAYER; rotação Zé/João', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: { mode: 'template', templateName: 'fantasia_masmorra.json' },
    });
    const { sessionId } = JSON.parse(createRes.payload);

    // Vez de Darian (jogador) sem ação ⇒ 409 com o próximo ator.
    const waitingRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/turn/start`,
      payload: {},
    });
    expect(waitingRes.statusCode).toBe(409);
    const waiting = JSON.parse(waitingRes.payload);
    expect(waiting.code).toBe('AWAITING_PLAYER');
    expect(waiting.nextActor).toBe('Darian');

    // Turno 1: Darian age.
    const { finishRes: t1Res } = await runFullTurn(sessionId, { playerText: 'Avanço com cuidado.' });
    expect(t1Res.statusCode).toBe(200);
    const t1 = JSON.parse(t1Res.payload);
    expect(t1.awaitingPlayer).toBe(false);
    expect(t1.nextActor).toBe('Elara');
    const t1Session = t1.sessionId as string;

    // Turno 2: Elara age sozinha (NPC avança sem playerText).
    const npcStartRes = await app.inject({
      method: 'POST',
      url: `/api/games/${t1Session}/turn/start`,
      payload: {},
    });
    expect(npcStartRes.statusCode).toBe(201);
    expect(JSON.parse(npcStartRes.payload).actor).toBe('Elara');
  });

  it('POST /api/games/:sessionId/observe deve detalhar a cena sem avançar o turno', async () => {
    const fakeLlm = new FakeListChatModel({
      responses: [
        'Narrativa inicial de teste.',
        '{}',
        'Observação detalhada da cena: a porta de carvalho range com o vento.',
      ],
    });
    sessionRepo = new SessionRepository();
    app = await buildApp({
      llmModel: fakeLlm,
      sessionRepo,
      worldRepo: new WorldTemplateRepository(),
      checkpointRepo: new CheckpointRepository(saveDir),
    });

    // 1. Cria um jogo
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
      },
    });
    const { sessionId } = JSON.parse(createRes.payload);
    const createdState = JSON.parse(createRes.payload).state;
    const turnBefore = createdState.turnNumber;

    // 2. Executa uma observação
    const observeRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/observe`,
      payload: {
        playerText: 'O que percebo na porta de carvalho?',
      },
    });

    expect(observeRes.statusCode).toBe(200);
    const body = JSON.parse(observeRes.payload);
    expect(body).toHaveProperty('observation');
    expect(body.observation).toContain('porta de carvalho');
    expect(body).toHaveProperty('updatedState');

    // A observação entra no histórico mas não avança o turno
    expect(body.updatedState.turnNumber).toBe(turnBefore);
    const lastEntry = body.updatedState.history[body.updatedState.history.length - 1];
    expect(lastEntry).toContain(`Observação (Turno ${turnBefore}):`);
  });

  it('POST /api/games/:sessionId/observe deve retornar 400 sem playerText', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
      },
    });
    const { sessionId } = JSON.parse(createRes.payload);

    const observeRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/observe`,
      payload: {},
    });

    expect(observeRes.statusCode).toBe(400);
  });

  it('POST /api/games/:sessionId/observe deve retornar 404 para sessão inexistente', async () => {
    const observeRes = await app.inject({
      method: 'POST',
      url: '/api/games/nao-existe/observe',
      payload: { playerText: 'Observo o ambiente.' },
    });

    expect(observeRes.statusCode).toBe(404);
  });

  it('POST /api/games/:sessionId/narrate deve narrar a declaração do jogador e resolver o estado sem avançar o turno', async () => {
    const fakeLlm = new FakeListChatModel({
      responses: [
        'Narrativa inicial de teste.',
        '{}',
        'Narração declarada: Darian atravessa a porta de carvalho e revela a biblioteca proibida, onde poeira dourada dança no ar.',
        '{"inventoryChanges": [{"characterName": "Darian", "action": "add", "item": "Chave da Biblioteca"}]}',
        'A Biblioteca Proibida, coberta de teias de aranha e poeira dourada.',
        '{"Darian": "Biblioteca Proibida"}',
      ],
    });
    sessionRepo = new SessionRepository();
    app = await buildApp({
      llmModel: fakeLlm,
      sessionRepo,
      worldRepo: new WorldTemplateRepository(),
      checkpointRepo: new CheckpointRepository(saveDir),
    });

    // 1. Cria um jogo
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
      },
    });
    const { sessionId } = JSON.parse(createRes.payload);
    const createdState = JSON.parse(createRes.payload).state;
    const turnBefore = createdState.turnNumber;

    // 2. Executa uma narração declarada
    const narrateRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/narrate`,
      payload: {
        playerText: 'Darian empurra a porta de carvalho que range, revelando a biblioteca proibida.',
      },
    });

    expect(narrateRes.statusCode).toBe(200);
    const body = JSON.parse(narrateRes.payload);
    expect(body).toHaveProperty('narration');
    expect(body.narration).toContain('porta de carvalho');
    expect(body).toHaveProperty('updatedState');

    // A narração entra no histórico mas não avança o turno
    expect(body.updatedState.turnNumber).toBe(turnBefore);
    const lastEntry = body.updatedState.history[body.updatedState.history.length - 1];
    expect(lastEntry).toContain(`Narração (Turno ${turnBefore}):`);

    // O estado do mundo foi resolvido: novo item no inventário, novo contexto e nova localização
    const darian = body.updatedState.characters.find((c: { name: string }) => c.name === 'Darian');
    expect(darian.inventory).toContain('Chave da Biblioteca');
    expect(darian.currentLocation).toBe('Biblioteca Proibida');
    expect(body.updatedState.worldContext).toContain('Biblioteca Proibida');
  });

  it('POST /api/games/:sessionId/narrate deve retornar 400 sem playerText', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
      },
    });
    const { sessionId } = JSON.parse(createRes.payload);

    const narrateRes = await app.inject({
      method: 'POST',
      url: `/api/games/${sessionId}/narrate`,
      payload: {},
    });

    expect(narrateRes.statusCode).toBe(400);
  });

  it('POST /api/games/:sessionId/narrate deve retornar 404 para sessão inexistente', async () => {
    const narrateRes = await app.inject({
      method: 'POST',
      url: '/api/games/nao-existe/narrate',
      payload: { playerText: 'Narro a cena.' },
    });

    expect(narrateRes.statusCode).toBe(404);
  });

  it('GET /api/games/:sessionId/state deve consultar o estado atual do jogo', async () => {
    // 1. Cria um jogo
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
      },
    });
    const { sessionId } = JSON.parse(createRes.payload);

    // 2. Consulta o estado
    const stateRes = await app.inject({
      method: 'GET',
      url: `/api/games/${sessionId}/state`,
    });

    expect(stateRes.statusCode).toBe(200);
    const body = JSON.parse(stateRes.payload);
    expect(body.sessionId).toBe(sessionId);
    expect(body.state.characters).toBeDefined();
  });

  it('GET /api/games/:sessionId/state deve retornar 404 para sessão inexistente', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/games/nao-existe',
    });

    expect(response.statusCode).toBe(404);
  });

  it('POST /api/games/new -> GET /api/saves lista a partida com metadados corretos', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
      },
    });
    const { sessionId } = JSON.parse(createRes.payload);

    const listRes = await app.inject({ method: 'GET', url: '/api/saves' });
    expect(listRes.statusCode).toBe(200);

    const summaries = JSON.parse(listRes.payload);
    const summary = summaries.find((b: { id: string }) => b.id === sessionId);
    expect(summary).toBeDefined();
    expect(summary.mode).toBe('template');
    expect(summary.title).toBeDefined();
    expect(summary.turnNumber).toBe(1);
    expect(summary.rootId).toBe(sessionId);
    expect(summary.parentId).toBeNull();
    expect(summary.branchId).toBe(0);
    expect(summary.createdAt).toBeDefined();
    expect(summary.updatedAt).toBeDefined();
    expect(summary.lastNarrative).toBeDefined();
  });

  it('POST turn gera novo checkpoint imutável e preserva checkpoint pai', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
      },
    });
    const { sessionId: parentId } = JSON.parse(createRes.payload);

    const { finishRes: turnRes } = await runFullTurn(parentId, { playerText: 'Avanço pela masmorra com cuidado.' });
    expect(turnRes.statusCode).toBe(200);
    const { sessionId: newCheckpointId } = JSON.parse(turnRes.payload);

    expect(newCheckpointId).not.toBe(parentId);

    // Pai permanece intacto em disco
    const parentSaveRes = await app.inject({ method: 'GET', url: `/api/saves/${parentId}` });
    const parentBundle = JSON.parse(parentSaveRes.payload);
    expect(parentBundle.turnNumber).toBe(1);

    // Novo checkpoint possui novo turnNumber e parentId correto
    const afterRes = await app.inject({ method: 'GET', url: `/api/saves/${newCheckpointId}` });
    const afterBundle = JSON.parse(afterRes.payload);
    expect(afterBundle.turnNumber).toBe(2);
    expect(afterBundle.parentId).toBe(parentId);
    expect(afterBundle.rootId).toBe(parentId);
    expect(afterBundle.branchId).toBe(0);

    // GET /api/saves (tela inicial) retorna apenas 1 item (o mais recente da campanha)
    const listRes = await app.inject({ method: 'GET', url: '/api/saves' });
    const summaries = JSON.parse(listRes.payload);
    expect(summaries.length).toBe(1);
    expect(summaries[0].id).toBe(newCheckpointId);
    expect(summaries[0].turnNumber).toBe(2);

    // GET /api/saves/:rootId/history retorna o histórico completo (2 checkpoints)
    const historyRes = await app.inject({ method: 'GET', url: `/api/saves/${parentId}/history` });
    const history = JSON.parse(historyRes.payload);
    expect(history.length).toBe(2);
    expect(history[0].id).toBe(newCheckpointId);
    expect(history[1].id).toBe(parentId);
  });

  it('bifurcação de turnos a partir do mesmo checkpoint incrementa branchId', async () => {
    const fakeLlm = new FakeListChatModel({
      responses: [
        'Narrativa inicial de teste.',
        '{}',
        'Narrativa do turno 1a.',
        '{}',
        'Narrativa do turno 1b.',
        '{}',
      ],
    });
    sessionRepo = new SessionRepository();
    app = await buildApp({
      llmModel: fakeLlm,
      sessionRepo,
      worldRepo: new WorldTemplateRepository(),
      checkpointRepo: new CheckpointRepository(saveDir),
    });

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: { mode: 'template', templateName: 'fantasia_masmorra.json' },
    });
    const { sessionId: rootId } = JSON.parse(createRes.payload);

    // Fork 1 a partir da raiz
    const { finishRes: fork1Res } = await runFullTurn(rootId, { playerText: 'Vou para a esquerda.' });
    const { sessionId: fork1Id } = JSON.parse(fork1Res.payload);

    // Fork 2 a partir da mesma raiz
    const { finishRes: fork2Res } = await runFullTurn(rootId, { playerText: 'Vou para a direita.' });
    const { sessionId: fork2Id } = JSON.parse(fork2Res.payload);

    const f1Save = JSON.parse((await app.inject({ method: 'GET', url: `/api/saves/${fork1Id}` })).payload);
    const f2Save = JSON.parse((await app.inject({ method: 'GET', url: `/api/saves/${fork2Id}` })).payload);

    expect(f1Save.branchId).toBe(0);
    expect(f2Save.branchId).toBe(1);

    const historyRes = await app.inject({ method: 'GET', url: `/api/saves/${rootId}/history` });
    const history = JSON.parse(historyRes.payload);
    expect(history.length).toBe(3);
  });

  it('POST /api/saves/prune remove checkpoints antigos e mantém apenas o mais recente', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: { mode: 'template', templateName: 'fantasia_masmorra.json' },
    });
    const { sessionId: rootId } = JSON.parse(createRes.payload);

    const { finishRes: turnRes } = await runFullTurn(rootId, { playerText: 'Avanço.' });
    const { sessionId: t2Id } = JSON.parse(turnRes.payload);

    const pruneRes = await app.inject({
      method: 'POST',
      url: '/api/saves/prune',
      payload: { rootId },
    });
    expect(pruneRes.statusCode).toBe(200);
    const pruneBody = JSON.parse(pruneRes.payload);
    expect(pruneBody.deleted).toBe(1);
    expect(pruneBody.kept).toBe(t2Id);

    const historyRes = await app.inject({ method: 'GET', url: `/api/saves/${rootId}/history` });
    const history = JSON.parse(historyRes.payload);
    expect(history.length).toBe(1);
    expect(history[0].id).toBe(t2Id);
  });

  it('restart simulado: novo buildApp com o mesmo diretório de saves mantém a sessão', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
      },
    });
    const { sessionId } = JSON.parse(createRes.payload);

    const restartedApp = await buildApp({
      llmModel: new FakeListChatModel({ responses: [] }),
      sessionRepo: new SessionRepository(),
      worldRepo: new WorldTemplateRepository(),
      checkpointRepo: new CheckpointRepository(saveDir),
    });

    const stateRes = await restartedApp.inject({
      method: 'GET',
      url: `/api/games/${sessionId}/state`,
    });
    expect(stateRes.statusCode).toBe(200);
    const body = JSON.parse(stateRes.payload);
    expect(body.sessionId).toBe(sessionId);
    expect(body.state.history.length).toBeGreaterThan(0);
  });

  it('DELETE /api/saves/:id remove do disco e do cache', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
      },
    });
    const { sessionId } = JSON.parse(createRes.payload);

    const delRes = await app.inject({ method: 'DELETE', url: `/api/saves/${sessionId}` });
    expect(delRes.statusCode).toBe(204);

    const getSave = await app.inject({ method: 'GET', url: `/api/saves/${sessionId}` });
    expect(getSave.statusCode).toBe(404);

    const getState = await app.inject({ method: 'GET', url: `/api/games/${sessionId}/state` });
    expect(getState.statusCode).toBe(404);
  });

  it('DELETE /api/saves/campaign/:rootId apaga a campanha inteira (card não volta no F5)', async () => {
    const base: any = {
      schemaVersion: 5,
      rootId: 'camp-x',
      parentId: null,
      branchId: 0,
      depth: 1,
      mode: 'template',
      title: 'Campanha X',
      createdAt: '2026-01-01T00:00:00.000Z',
      narrativeStyle: 'Fantasia',
      writingStyle: 'Épico',
      turnNumber: 1,
      playerCharacterName: 'Aric',
      lastNarrative: 'Narrativa.',
      state: {
        worldContext: 'Ctx',
        narrativeStyle: 'Fantasia',
        writingStyle: 'Épico',
        turnNumber: 1,
        history: [],
        characters: [],
        locations: [],
        lastSceneLocation: 'Ponto de Partida',
      },
    };
    await checkpointRepo.save({ ...base, id: 'camp-x-t1', updatedAt: '2026-01-01T10:00:00.000Z' });
    await checkpointRepo.save({ ...base, id: 'camp-x-t2', parentId: 'camp-x-t1', turnNumber: 2, updatedAt: '2026-01-01T11:00:00.000Z' });

    const delRes = await app.inject({ method: 'DELETE', url: '/api/saves/campaign/camp-x' });
    expect(delRes.statusCode).toBe(200);
    expect(JSON.parse(delRes.payload).deleted).toBe(2);

    // Nenhum checkpoint da campanha resta
    const listRes = await app.inject({ method: 'GET', url: '/api/saves?all=true' });
    const ids = (JSON.parse(listRes.payload) as any[]).map((b) => b.id);
    expect(ids).not.toContain('camp-x-t1');
    expect(ids).not.toContain('camp-x-t2');
  });

  it('bundle de save não deve conter settings', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: {
        mode: 'template',
        templateName: 'fantasia_masmorra.json',
        settings: { debug: true },
      },
    });
    const { sessionId } = JSON.parse(createRes.payload);

    const saveRes = await app.inject({ method: 'GET', url: `/api/saves/${sessionId}` });
    const bundle = JSON.parse(saveRes.payload);
    expect(bundle).not.toHaveProperty('settings');
    expect(bundle.state).not.toHaveProperty('settings');
  });

  it('POST /api/games/enrich deve retornar texto enriquecido', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/games/enrich',
      payload: {
        field: 'Descrição de Aria',
        value: 'Ladina ágil',
        context: {
          narrativeStyle: 'Fantasia Medieval',
          writingStyle: 'Épico',
          worldContext: 'Mundo sombrio',
          characters: [{ name: 'Aria', description: 'Ladina ágil' }],
        },
      },
    });

    expect(response.statusCode).toBe(200);
    const body = JSON.parse(response.payload);
    expect(body).toHaveProperty('enriched');
    expect(typeof body.enriched).toBe('string');
    expect(body.enriched.length).toBeGreaterThan(0);
  });

  it('POST /api/games/enrich deve retornar 400 sem field/value', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/games/enrich',
      payload: { field: 'x' },
    });
    expect(response.statusCode).toBe(400);
  });

  it('POST /api/games/new (mode custom + world) deve criar jogo estruturado', async () => {
    const world = {
      name: 'Mundo Custom',
      description: 'desc',
      narrativeStyle: 'Fantasia Medieval',
      writingStyle: 'Épico',
      worldContext: 'Um mundo de teste',
      characters: [
        { name: 'Aria', description: 'Ladina', personality: 'Astuta', isPlayer: true, initialLocation: 'Taverna', inventory: ['Adaga'] },
        { name: 'Brenn', description: 'Guerreiro', personality: 'Leal', isPlayer: false },
      ],
      locations: [{ id: 'l1', name: 'Taverna', description: '', connectedTo: [] }],
      concepts: [{ id: 'c1', type: 'faction', name: 'Ladinos', description: '' }],
    };

    const response = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: { mode: 'custom', world },
    });

    expect(response.statusCode).toBe(201);
    const body = JSON.parse(response.payload);
    expect(body).toHaveProperty('sessionId');
    expect(body.state.characters.length).toBe(2);
    expect(body.state.characters[0].name).toBe('Aria');
    expect(body.state.characters[0].currentLocation).toBe('Taverna');
    expect(body.state.characters[0].inventory).toEqual(['Adaga']);
    expect(body.state.characters[0].isPlayer).toBe(true);
    expect(body.state.locations.length).toBe(1);
    expect(body.state.concepts.length).toBe(1);
    expect(body.state.lastSceneLocation).toBe('Taverna');
  });

  it('should return 400 when sessionId or rootId contains invalid or traversal characters', async () => {
    const res1 = await app.inject({
      method: 'GET',
      url: '/api/saves/..%2F.env',
    });
    expect(res1.statusCode).toBe(400);

    const res2 = await app.inject({
      method: 'GET',
      url: '/api/games/bad.id/state',
    });
    expect(res2.statusCode).toBe(400);

    const res3 = await app.inject({
      method: 'GET',
      url: '/api/saves/bad.root/history',
    });
    expect(res3.statusCode).toBe(400);

    const res4 = await app.inject({
      method: 'DELETE',
      url: '/api/saves/campaign/..%5Csecret',
    });
    expect(res4.statusCode).toBe(400);
  });

  it('PUT /api/games/:sessionId/settings should validate GameSettings schema', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/games/new',
      payload: { mode: 'template', templateName: 'fantasia_masmorra.json' },
    });
    const { sessionId } = JSON.parse(createRes.payload);

    const invalidRes = await app.inject({
      method: 'PUT',
      url: `/api/games/${sessionId}/settings`,
      payload: { memoryWindowSize: -5, unknownKey: true },
    });
    expect(invalidRes.statusCode).toBe(400);

    const validRes = await app.inject({
      method: 'PUT',
      url: `/api/games/${sessionId}/settings`,
      payload: { godMode: true, memoryWindowSize: 10, narrationSize: 'concise' },
    });
    expect(validRes.statusCode).toBe(200);
  });
});