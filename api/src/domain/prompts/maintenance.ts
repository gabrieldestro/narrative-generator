export function summarizeSystemPrompt(): string {
  return [
    'Você é um assistente de RPG encarregado de condensar a história de uma campanha.',
    'Sua tarefa é resumir o histórico de eventos anteriores em um parágrafo compacto, mantendo fatos importantes, personagens envolvidos e descobertas.',
    'Responda em português de forma direta, sem introduções ou saudações.',
  ].join('\n');
}

export function summarizeHumanPrompt(oldSummary: string | undefined, oldestTurns: string[]): string {
  const parts = [];
  if (oldSummary) {
    parts.push(`Resumo anterior das memórias de longo prazo:\n${oldSummary}\n`);
  }
  parts.push(`Novos eventos a serem incorporados e sumarizados:\n${oldestTurns.join('\n\n')}`);
  parts.push('\nPor favor, consolide as informações acima em um único parágrafo compacto que resuma toda a história até aqui.');
  return parts.join('\n');
}

export function updateWorldContextSystemPrompt(): string {
  return [
    'Você é um assistente de RPG encarregado de extrair o estado atual do ambiente e local dos personagens.',
    'Com base no contexto do cenário atual e nos novos acontecimentos, gere uma descrição concisa do novo local e estado do ambiente (onde os personagens estão, o que mudou visivelmente no espaço ao redor deles).',
    'Escreva em português, de forma direta e concisa (máximo 3 frases).',
  ].join('\n');
}

export function updateWorldContextHumanPrompt(currentContext: string, lastNarration: string): string {
  return [
    `Contexto do Cenário Atual:\n${currentContext}`,
    '',
    `Últimos Acontecimentos (Narração):\n${lastNarration}`,
    '',
    'Gere a descrição concisa do local/estado atual atualizado:',
  ].join('\n');
}

export const jsonRepairSystemPrompt = [
  'Você é um assistente especializado em corrigir respostas de IA que deveriam ser JSON estruturado.',
  'Sua resposta deve conter APENAS o JSON corrigido, sem markdown, sem texto antes ou depois.',
  'Mantenha o formato exato especificado. Se a resposta anterior estava cortada/longa demais, reduza o número de itens e retorne apenas o essencial (arrays podem ficar vazios).',
].join('\n');

export function jsonRepairHumanPrompt(invalidJson: string, schemaSpec: string, compact = false): string {
  return [
    'Sua resposta anterior não era um JSON válido para o formato pedido.',
    'Abaixo está a resposta inválida retornada:',
    '--- INÍCIO DA RESPOSTA INVÁLIDA ---',
    invalidJson,
    '--- FIM DA RESPOSTA INVÁLIDA ---',
    '',
    'Corrija-a e retorne APENAS o JSON válido, no formato exato especificado abaixo:',
    '',
    schemaSpec,
    '',
    ...(compact ? ['Se a resposta estiver muito longa e tiver sido cortada, reduza o número de itens e retorne apenas o essencial. Arrays podem ficar vazios.', ''] : []),
    'JSON:',
  ].join('\n');
}
