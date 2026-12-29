import type { GameState } from '../types.js';

export function formatWorldConcepts(state: GameState): string {
  if (!state.concepts || state.concepts.length === 0) return '';
  const typeLabels: Record<string, string> = {
    item: 'Item',
    faction: 'Facção',
    state: 'Estado/Nação',
    region: 'Região',
    place: 'Lugar',
    custom: 'Conceito',
  };
  const lines = state.concepts.map((c) => {
    const label = typeLabels[c.type] || 'Conceito';
    return `- [${label}] ${c.name}: ${c.description}`;
  });
  return ['Conhecimento do Mundo:', ...lines].join('\n');
}

export function contextReductionNote(level: number): string {
  return `Atenção: parte do histórico foi condensada para caber no contexto (nível de redução ${level}). Continue coerente com o resumo e com as ações deste turno.`;
}
