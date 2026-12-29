export interface EnrichPromptContext {
  narrativeStyle?: string | undefined;
  writingStyle?: string | undefined;
  worldContext?: string | undefined;
  characters?: { name?: string | undefined; description?: string | undefined }[] | undefined;
  locations?: { name?: string | undefined; description?: string | undefined }[] | undefined;
  concepts?: { name?: string | undefined; type?: string | undefined; description?: string | undefined }[] | undefined;
}

function summaryOfField(
  label: string,
  values: { name?: string | undefined; description?: string | undefined; type?: string | undefined }[] | undefined,
): string {
  if (!values || values.length === 0) return '';
  const lines = values.map((v) => `- ${v.name ?? '?'}${v.type ? ` (${v.type})` : ''}: ${v.description ?? ''}`).join('\n');
  return `\n${label}:\n${lines}`;
}

function buildContextSummary(context: EnrichPromptContext): string {
  const ctxParts: string[] = [];
  if (context.narrativeStyle) ctxParts.push(`Gênero: ${context.narrativeStyle}`);
  if (context.writingStyle) ctxParts.push(`Estilo: ${context.writingStyle}`);
  if (context.worldContext) ctxParts.push(`Contexto do mundo: ${context.worldContext}`);
  ctxParts.push(summaryOfField('Personagens', context.characters));
  ctxParts.push(summaryOfField('Lugares', context.locations));
  ctxParts.push(summaryOfField('Itens/Conceitos', context.concepts));
  return ctxParts.filter((p) => p && p.trim().length > 0).join('\n');
}

export function enrichFieldSystemPrompt(): string {
  return [
    'Você é um assistente de criação de mundos para RPG narrativo.',
    'Sua função é reescrever um único campo de um formulário, tornando-o mais rico, vívido e imersivo.',
    'Mantenha a intenção original do usuário e seja coerente com o restante do mundo informado como contexto.',
    'Responda APENAS com o texto melhorado, sem explicações, sem prefixos e sem aspas.',
  ].join('\n');
}

export function enrichFieldHumanPrompt(field: string, value: string, context: EnrichPromptContext): string {
  const contextStr = buildContextSummary(context);
  return [
    `Campo a enriquecer: ${field}`,
    '',
    '--- Texto atual do campo ---',
    value && value.trim() ? value : '(vazio — crie uma descrição adequada ao contexto do mundo)',
    '',
    '--- Contexto dos outros campos preenchidos ---',
    contextStr || '(nenhum outro campo preenchido)',
    '',
    'Instruções:',
    '- Expanda o texto do campo, preservando a intenção original.',
    '- Torne a descrição mais vívida e imersiva, coerente com o contexto do mundo.',
    '- Se o campo estiver vazio, gere uma descrição padrão adequada ao gênero/estilo.',
    '- Retorne APENAS o texto melhorado.',
  ].join('\n');
}

export function summarizeFieldSystemPrompt(): string {
  return [
    'Você é um assistente de criação de mundos para RPG narrativo.',
    'Sua função é condensar um único campo de um formulário, preservando todos os fatos, nomes próprios e informações-chave.',
    'Corte floreios, repetições e adjetivos redundantes, mantendo a intenção original.',
    'Responda APENAS com o texto resumido, sem explicações, sem prefixos e sem aspas.',
  ].join('\n');
}

export function summarizeFieldHumanPrompt(field: string, value: string, context: EnrichPromptContext): string {
  const contextStr = buildContextSummary(context);
  return [
    `Campo a resumir: ${field}`,
    '',
    '--- Texto atual do campo ---',
    value,
    '',
    '--- Contexto dos outros campos preenchidos ---',
    contextStr || '(nenhum outro campo preenchido)',
    '',
    'Instruções:',
    '- Condense o texto para 30-50% do tamanho original (ou no máximo 3-5 frases).',
    '- Preserve todos os fatos, nomes próprios, relações e informações-chave.',
    '- Corte floreios, repetições e detalhes redundantes.',
    '- Mantenha o mesmo idioma do texto original.',
    '- Retorne APENAS o texto resumido.',
  ].join('\n');
}
