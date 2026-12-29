import type { GameState } from '../types.js';

export function extractLocationSystemPrompt(): string {
  return 'Você é um assistente de RPG que extrai a localização atual dos personagens com base na narração.';
}

export const LOCATION_MAP_FORMAT_SPEC = `{
  "Nome do Personagem 1": "Nome do local",
  "Nome do Personagem 2": "Nome do local"
}`;

export function extractLocationHumanPrompt(
  characters: { id: string; name: string; currentLocation: string | undefined }[],
  narration: string,
): string {
  const chars = characters.map((c) => `- ${c.name} (local atual: ${c.currentLocation ?? 'desconhecido'})`).join('\n');
  return [
    'Com base na narração abaixo, determine o local/ambiente onde cada personagem terminou este turno.',
    'Se um personagem não mudou de local, mantenha o local anterior.',
    'Se houver dúvida, mantenha o local anterior do personagem.',
    'Retorne APENAS um JSON válido com o nome de cada personagem como chave e o local como valor.',
    '',
    'Formato esperado:',
    LOCATION_MAP_FORMAT_SPEC,
    '',
    'Personagens:',
    chars,
    '',
    'Narração:',
    narration,
    '',
    'JSON:',
  ].join('\n');
}

export function extractStateChangesSystemPrompt(): string {
  return [
    'Você é um parser analítico de RPG especializado em extrair mutações estruturais de estado a partir de narrativas textuais literárias.',
    'Sua resposta deve ser estritamente um objeto JSON válido, sem texto explicativo antes ou depois, sem blocos markdown extras se possível, ou encapsulado em ```json ```.',
    'Siga atentamente as seguintes regras para identificar alterações:',
    '',
    '1. ALTERAÇÃO DE INVENTÁRIO (inventoryChanges):',
    '   - Detecte se algum personagem obteve/pegou (action: "add") ou descartou/perdeu/usou até acabar (action: "remove") itens tangíveis.',
    '   - Exemplo: "Elias pega a chave" -> add "Chave de Bronze" (ou similar); "Morgana joga fora sua lanterna quebrada" -> remove "Lanterna Quebrada".',
    '',
    '2. DESCOBERTA DE LOCAIS (locationChanges):',
    '   - Se a narrativa revelar explicitamente uma nova área física conectada (ex: uma porta secreta se abre para o "Porão", ou eles descem para o "Túnel Sombrio"), adicione essa área em "discovered" com um id descritivo (camelCase), o nome legível, descrição concisa e conectividade inicial.',
    '   - Adicione também conexões bidirecionais se apropriado em "newConnections" (ex: de local_atual para novo_local).',
    '',
    '3. DESCOBERTA DE CONCEITOS DO MUNDO (conceptChanges):',
    '   - Se a narrativa revelar explicitamente um novo elemento abstrato relevante do mundo (item especial/lendário, facção ativa, estado/nação, região geográfica, lugar central/cidade no geral, costume ou elemento mágico novo), adicione em "discovered" com id (camelCase), type ("item" | "faction" | "state" | "region" | "place" | "custom"), nome legível (name) e descrição concisa.',
    '',
    '4. CICLO DE VIDA DE PERSONAGENS (characterLifecycle):',
    '   - Morte ou Desaparecimento: Se um personagem ativo morreu, foi pulverizado, desintegrou-se ou sumiu/perdeu-se na neblina sem rumo, defina seu status como "dead" ou "lost".',
    '   - Novo Personagem: Se um novo NPC apareceu ativamente e interagiu ou foi introduzido em detalhes, defina seu status como "discovered" e preencha descrição, personalidade e a localização inicial dele.',
    '',
    'Qualquer campo não modificado não deve constar na resposta JSON. Mantenha os arrays vazios se não houver modificações correspondentes.',
  ].join('\n');
}

export const STATE_CHANGES_FORMAT_SPEC = `{
  "inventoryChanges": [
    { "characterName": "Nome", "action": "add" | "remove", "item": "Nome do Item" }
  ],
  "locationChanges": {
    "discovered": [
      { "id": "id_unico", "name": "Nome", "description": "Breve descrição", "connectedTo": ["ids_vizinhos"] }
    ],
    "newConnections": [
      { "from": "id_origem", "to": "id_destino" }
    ]
  },
  "conceptChanges": {
    "discovered": [
      { "id": "id_unico", "type": "item" | "faction" | "state" | "region" | "place" | "custom", "name": "Nome", "description": "Descrição detalhada" }
    ]
  },
  "characterLifecycle": [
    { "characterName": "Nome", "status": "dead" | "lost" | "active" | "discovered", "description": "Se discovered", "personality": "Se discovered", "location": "ID do local se discovered" }
  ]
}`;

export function extractStateChangesHumanPrompt(state: GameState, lastNarration: string): string {
  const charsInfo = state.characters
    .map((c) => `- ${c.name} (Status: ${c.status || 'active'}, Local: ${c.currentLocation ?? 'Ponto de Partida'}, Inventário: [${c.inventory ? c.inventory.join(', ') : ''}])`)
    .join('\n');
  const locationsInfo = (state.locations || [])
    .map((l) => `- ID: ${l.id} ("${l.name}", Conecta com: [${l.connectedTo ? l.connectedTo.join(', ') : ''}])`)
    .join('\n');
  const conceptsInfo = (state.concepts || [])
    .map((c) => `- ID: ${c.id} (Tipo: ${c.type}, "${c.name}": ${c.description})`)
    .join('\n');

  return [
    '### ESTADO ATUAL DO JOGO:',
    'Personagens:',
    charsInfo,
    '',
    'Mapa de Localizações Conhecidas:',
    locationsInfo,
    '',
    'Conceitos do Mundo Conhecidos:',
    conceptsInfo,
    '',
    '### ÚLTIMA NARRATIVA LITERÁRIA DO TURNO:',
    lastNarration,
    '',
    '### INSTRUÇÕES:',
    'Gere o JSON com as alterações incrementais do estado do jogo com base APENAS na Última Narrativa Literária acima.',
    'Formato esperado:',
    STATE_CHANGES_FORMAT_SPEC,
    '',
    'JSON:',
  ].join('\n');
}

export function extractCharacterFromHistorySystemPrompt(): string {
  return [
    'Você é um parser de RPG especializado em criar fichas de personagens a partir de textos narrativos.',
    'Sua tarefa é analisar um trecho de história e extrair dados estruturados de um personagem específico mencionado nela.',
    'Responda APENAS com um JSON válido, sem texto antes ou depois.',
  ].join('\n');
}

export const CHARACTER_SHEET_FORMAT_SPEC = `{
  "name": "Nome exato do personagem",
  "description": "Aparência, ocupação e background (1-2 frases)",
  "personality": "Traços de personalidade observados no texto (poucas palavras)",
  "currentLocation": "Último local onde o personagem foi visto no texto"
}`;

export function extractCharacterFromHistoryHumanPrompt(
  characterName: string,
  historyExcerpt: string,
  narrativeStyle: string,
): string {
  return [
    `Analise o texto abaixo e extraia os dados do personagem chamado "${characterName}".`,
    `A história é do gênero: ${narrativeStyle}.`,
    '',
    '### TRECHO DO HISTÓRICO:',
    historyExcerpt,
    '',
    '### INSTRUÇÕES:',
    `Com base APENAS no texto acima, gere a ficha do personagem "${characterName}".`,
    'Se algum campo não puder ser inferido do texto, invente algo coerente com o gênero da história.',
    '',
    'Responda APENAS com o JSON no formato:',
    CHARACTER_SHEET_FORMAT_SPEC,
    '',
    'JSON:',
  ].join('\n');
}
