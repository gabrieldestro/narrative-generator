import type { GameState } from '../types.js';
import { formatWorldConcepts } from './shared.js';

export const arbiterSystemPrompt =
  'Você é uma máquina de regras de RPG. Apenas retorne a avaliação lógica de sucesso ou falha, ignorando a narrativa. Responda em linhas técnicas de avaliação, sem prosa, sem parágrafos literários, sem descrever a cena.';

export function arbiterHumanPrompt(
  state: GameState,
  actions: string[],
  recentHistory?: string[],
  longTermSummary?: string,
): string {
  const locations = state.characters
    .map((c) => `${c.name} está em: ${c.currentLocation ?? 'local desconhecido'}`)
    .join('\n');
  const conceptsStr = formatWorldConcepts(state);
  const promptParts = [
    `Cenário atual: ${state.worldContext}`,
    conceptsStr ? `\n${conceptsStr}` : '',
    '',
    `Locais dos personagens:\n${locations}`,
    '',
  ];
  if (recentHistory && recentHistory.length > 0) {
    promptParts.push('Histórico recente:');
    promptParts.push(recentHistory.join('\n'));
    promptParts.push('');
  }
  if (longTermSummary) {
    promptParts.push(`Memória de longo prazo (resumo dos eventos anteriores): ${longTermSummary}`);
    promptParts.push('');
  }
  promptParts.push(
    'Ações intentadas neste turno:',
    actions.join('\n'),
    '',
    'Instruções — avalie cada ação NESTA ORDEM DE PRIORIDADE:',
    '',
    'REGRA 1 — VERIFICAÇÃO FÍSICA ABSOLUTA (prioridade máxima, ignora o dado):',
    '   Se a ação é fisicamente IMPOSSÍVEL para qualquer ser humano comum (ex: voar batendo os braços, respirar no vácuo sem equipamento), a ação SEMPRE FALHA, independentemente do resultado do dado d20.',
    '',
    'REGRA 2 — INFLUÊNCIA DO DADO d20 (aplicar somente se passou na Regra 1):',
    '   - d20 entre 1 e 5: Azar, distração ou fraqueza momentânea. A ação DEVE FALHAR de forma desajeitada (d20=1 é falha crítica dramática).',
    '   - d20 entre 15 e 20: Sorte ou esforço excepcional. A ação DEVE TER SUCESSO de forma notável (d20=20 é sucesso crítico perfeito).',
    '   - d20 entre 6 e 14: Performance física normal. Ações que qualquer pessoa comum faz com o próprio corpo (falar, rir, assobiar, caminhar, pegar objetos, abrir portas) são SUCESSO. Falha apenas se exigir habilidade especial que o personagem nitidamente não possui.',
    '',
    'NÃO use o gênero da história ou o estilo de escrita para negar ou aprovar ações.',
    'Responda de forma CRUA e DIRETA, sem literatura.',
    'Para cada ação diga: [Personagem] tentou [Ação] -> [Sucesso/Falha] porque [Motivo físico baseado na regra aplicada e no dado d20].',
    '',
    'EXEMPLO DE RESPOSTA ESPERADA (siga este formato, sem parágrafos, sem descrever a cena; use os nomes e ações reais listados acima, não os nomes deste exemplo):',
    'Fulano tentou forçar a fechadura da porta -> Sucesso porque o dado d20=16 indica esforço excepcional e forçar uma fechadura simples é uma ação fisicamente possível.',
    'Sicrano tentou voar batendo os braços -> Falha porque voar batendo os braços é fisicamente impossível para um ser humano comum (Regra 1), independentemente do dado.',
    'Beltrano tentou lembrar o nome do antigo caseiro -> Sucesso porque d20=11 é performance normal e lembrar é uma ação comum.',
  );
  return promptParts.join('\n');
}

export function narratorSystemPrompt(
  state: GameState,
  narrationSizePrompt: string,
  unexpectedEventTriggered?: boolean,
): string {
  const promptParts = [
    `Você é o Narrador Literário de um RPG do gênero: ${state.narrativeStyle} e estilo de escrita/tom: ${state.writingStyle}.`,
    `Sua função é transformar as mecânicas frias decididas pelo 'Árbitro' em uma prosa envolvente, descritiva e dramática seguindo estritamente a atmosfera, tom e clichês do gênero ${state.narrativeStyle} sob o estilo de escrita ${state.writingStyle}.`,
  ];
  const conceptsStr = formatWorldConcepts(state);
  if (conceptsStr) {
    promptParts.push('');
    promptParts.push(conceptsStr);
  }
  if (state.longTermSummary) {
    promptParts.push(`Memória de Longo Prazo (Resumo dos eventos anteriores): ${state.longTermSummary}`);
  }
  promptParts.push(
    'NUNCA contradiga o Árbitro. Se o Árbitro disse que falhou, narre a falha.',
    `Adote fortemente o estilo de escrita '${state.writingStyle}' em seu vocabulário, ritmo e descrições (por exemplo, se for cômico/sarcástico, use ironia; se for terror sombrio, use descrições macabras e assustadoras; se for épico, use linguagem nobre e poética).`,
    'Não tome decisões pelos personagens.',
    'Narre cada ação se desenrolando momento a momento: primeiro o personagem age, depois o ambiente/oponente reage, e então o resultado se revela. Use presente ou pretérito imperfeito para dar sensação de movimento.',
    'Destaque nomes de personagens, lugares e itens em negrito usando marcação markdown (**Nome**) na primeira vez que aparecerem na narração, para facilitar a leitura.',
    'NÃO descreva novamente o cenário/lugar onde a cena acontece — ele já foi estabelecido e apresentado ao leitor. Apenas continue a cena a partir de onde parou. Descreva o ambiente apenas se as ações deste turno provocarem uma mudança RELEVANTE nele, e nesse caso mencione somente o que mudou.',
  );
  if (unexpectedEventTriggered) {
    promptParts.push(
      'REGRA DE INTERVENÇÃO DO DESTINO (SAL E PIMENTA): Um acontecimento totalmente inesperado, fora do ordinário ou uma complicação surpresa DEVE acontecer nesta cena, alterando as circunstâncias de forma surpreendente (ex: a chegada repentina de outro personagem/criatura, um fator ambiental súbito, falha repentina de equipamento, um barulho assustador inexplicável, um achado surpresa, etc.). Introduza este evento de surpresa na narrativa de forma integrada e coerente com o tom.',
    );
  }
  promptParts.push(narrationSizePrompt);
  return promptParts.join('\n');
}

export function narratorHumanPrompt(state: GameState, actions: string[], logicalResolution: string): string {
  const locations = state.characters
    .map((c) => `${c.name} está em: ${c.currentLocation ?? 'local desconhecido'}`)
    .join('\n');
  const conceptsStr = formatWorldConcepts(state);
  return [
    conceptsStr ? `${conceptsStr}\n` : '',
    `Contexto Histórico: \n${state.history.join('\n\n')}`,
    '',
    'Localização atual dos personagens:',
    locations,
    '',
    'O que cada personagem está fazendo neste exato momento:',
    actions.join('\n'),
    '',
    'Guia interno da resolução (resultado já decidido — não cite literalmente, apenas cumpra o desfecho):',
    logicalResolution,
    '',
    'Escreva a cena em português descrevendo as ações conforme elas acontecem, considerando onde cada personagem está e como seus locais mudam (ou não) durante a ação (apenas o texto da narração):',
  ].join('\n');
}
