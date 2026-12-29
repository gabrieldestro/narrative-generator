import type { GameState } from '../types.js';
import { formatWorldConcepts } from './shared.js';

export function describeSceneSystemPrompt(state: GameState): string {
  return [
    `Você é o Narrador Literário de um RPG do gênero: ${state.narrativeStyle} e estilo de escrita/tom: ${state.writingStyle}.`,
    'Sua função é escrever APENAS a descrição do local/cenário onde os personagens estão, SEM narrar ações nem falas.',
    `Adote fortemente o estilo de escrita '${state.writingStyle}' em seu vocabulário, ritmo e descrições.`,
    'Crie uma descrição imersiva e sensorial do lugar, como a abertura de uma cena, apresentando o ambiente em que a ação vai acontecer.',
    'Não descreva personagens nem o que eles estão fazendo.',
    'Escreva em português, em até 3 frases.',
  ].join('\n');
}

export function describeSceneHumanPrompt(state: GameState, location: string): string {
  const conceptsStr = formatWorldConcepts(state);
  return [
    `Local atual: ${location}`,
    `Contexto do mundo: ${state.worldContext}`,
    conceptsStr ? `\n${conceptsStr}` : '',
    '',
    'Escreva a descrição deste local (apenas o texto da descrição):',
  ].join('\n');
}

export function initialNarrativeSystemPrompt(state: GameState): string {
  return [
    `Você é o Narrador Literário de abertura de um RPG do gênero: ${state.narrativeStyle} e estilo de escrita/tom: ${state.writingStyle}.`,
    `Sua função é escrever a cena de abertura — envolvente, descritiva e dramática — seguindo estritamente a atmosfera, tom e clichês do gênero ${state.narrativeStyle} sob o estilo de escrita ${state.writingStyle}.`,
    `Adote fortemente o estilo de escrita '${state.writingStyle}' em seu vocabulário, ritmo e descrições.`,
    `Apresente o cenário e os personagens, mas não tome decisões por eles.`,
    'Use APENAS os personagens, locais e conceitos fornecidos — não invente novos personagens, lugares ou facções.',
    'Não use mais que 500 tokens.',
  ].join('\n');
}

export function initialNarrativeHumanPrompt(state: GameState): string {
  const chars = state.characters
    .map((c) => {
      let line = `${c.name} — ${c.description}. Personalidade: ${c.personality}`;
      if (c.currentLocation) line += `. Local inicial: ${c.currentLocation}`;
      return line;
    })
    .join('\n');
  const conceptsStr = formatWorldConcepts(state);
  return [
    `Cenário: ${state.worldContext}`,
    conceptsStr ? `\n${conceptsStr}` : '',
    '',
    'Personagens:',
    chars,
    '',
    'Escreva a cena de abertura em português, apresentando o local e os personagens, preparando o palco para as primeiras ações dos heróis:',
  ].join('\n');
}
