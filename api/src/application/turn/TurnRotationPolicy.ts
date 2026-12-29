import type { Character, GameState, GateCandidate, GateChannel, GateRuling } from '../../domain/types.js';
import { normalizeForGrounding } from '../../domain/utils/grounding.js';

/** Ruling permitida: o gate garante `allow=true` ⇒ `channel != none`. */
export type AllowedRuling = GateRuling & { channel: Exclude<GateChannel, 'none'> };

export function isAllowedRuling(r: GateRuling): r is AllowedRuling {
  return r.allow && r.channel !== 'none';
}

/** Personagens que podem agir/reagir: ativos (sem `status` = ativo). */
export function selectActiveRoster(state: GameState): Character[] {
  return state.characters.filter((c) => !c.status || c.status === 'active');
}

/** Spotlight rotativo cobrindo todos os ativos não-caídos: players, depois NPCs. */
export function computeSpotlightOrder(roster: Character[]): Character[] {
  const eligible = roster.filter((c) => (c.vitality ?? 'ileso') !== 'caído');
  return [
    ...eligible.filter((c) => c.isPlayer === true),
    ...eligible.filter((c) => c.isPlayer !== true),
  ];
}

/**
 * Heurística de stake: deriva `isTarget` (nome citado) e `ownsItem` (item do
 * inventário citado) a partir do texto da ação.
 */
export function computeStakeFlags(
  actionText: string,
  actorName: string,
  roster: Character[],
): Map<string, { isTarget: boolean; ownsItem: boolean }> {
  const haystack = normalizeForGrounding(actionText);
  const flags = new Map<string, { isTarget: boolean; ownsItem: boolean }>();
  for (const c of roster) {
    if (c.name.toLowerCase() === actorName.toLowerCase()) continue;
    const nameHit = c.name.length >= 3 && haystack.includes(normalizeForGrounding(c.name));
    let ownsHit = false;
    for (const item of c.inventory ?? []) {
      if (item.length >= 4 && haystack.includes(normalizeForGrounding(item))) {
        ownsHit = true;
        break;
      }
    }
    if (nameHit || ownsHit) {
      flags.set(c.name.toLowerCase(), { isTarget: nameHit, ownsItem: ownsHit });
    }
  }
  return flags;
}

/** Único corte determinístico sem LLM: ativo + não-caído + não é o ator. */
export function selectEligibleCandidates(
  roster: Character[],
  actor: Character,
  actionText: string,
): GateCandidate[] {
  const flags = computeStakeFlags(actionText, actor.name, roster);
  const out: GateCandidate[] = [];
  for (const c of roster) {
    if (c.name === actor.name) continue;
    if (c.status && c.status !== 'active') continue;
    if ((c.vitality ?? 'ileso') === 'caído') continue;
    const flag = flags.get(c.name.toLowerCase()) ?? { isTarget: false, ownsItem: false };
    out.push({ name: c.name, where: c.currentLocation ?? 'local desconhecido', ...flag });
  }
  return out;
}

/** Primeiro nome citado (ordem do roster) — `StepAction.target`. */
export function inferActionTarget(
  actionText: string,
  actorName: string,
  roster: Character[],
): string | undefined {
  const haystack = normalizeForGrounding(actionText);
  for (const c of roster) {
    if (c.name.toLowerCase() === actorName.toLowerCase()) continue;
    if (c.name.length >= 3 && haystack.includes(normalizeForGrounding(c.name))) {
      return c.name;
    }
  }
  return undefined;
}

/** Identifica NPCs que falharam na mesma ação 2x seguidas nos últimos 6 eventos. */
export function findSpamDemotedActors(state: GameState): Set<string> {
  const recent = (state.events ?? []).slice(-6);
  const failures = new Map<string, Map<string, number>>();
  for (const e of recent) {
    if (e.outcome !== 'failure') continue;
    const key = e.who.toLowerCase();
    if (!failures.has(key)) failures.set(key, new Map());
    const byDid = failures.get(key)!;
    byDid.set(e.did, (byDid.get(e.did) ?? 0) + 1);
  }
  const demoted = new Set<string>();
  for (const [who, byDid] of failures) {
    for (const count of byDid.values()) {
      if (count >= 2) {
        demoted.add(who);
        break;
      }
    }
  }
  return demoted;
}

/**
 * Ordena reatores por prioridade de stake sem filtrar por local nem cortar
 * por número: stake (alvo/dono) > saw/mesmo local > demais. NPCs com spam de
 * falhas repetidas caem para o fim da fila.
 */
export function orderAllowedReactors(
  state: GameState,
  actorWhere: string,
  allowed: AllowedRuling[],
): AllowedRuling[] {
  const here = actorWhere.toLowerCase();
  const demoted = findSpamDemotedActors(state);
  const whereOf = (name: string) =>
    state.characters.find((c) => c.name === name)?.currentLocation ?? 'local desconhecido';

  const tier = (r: AllowedRuling): number => {
    if (r.channel === 'stake') return 0;
    const where = whereOf(r.who).toLowerCase();
    if (r.channel === 'saw' || where === here) return 1;
    return 2;
  };

  return [...allowed].sort((a, b) => {
    const penaltyA = demoted.has(a.who.toLowerCase()) ? 10 : 0;
    const penaltyB = demoted.has(b.who.toLowerCase()) ? 10 : 0;
    return tier(a) + penaltyA - (tier(b) + penaltyB);
  });
}

/** Primeiras 6 palavras da ação — fato curto para o ledger de eventos. */
export function shortDid(actionText: string): string {
  const words = actionText.trim().split(/\s+/).slice(0, 6).join(' ');
  return words.length > 0 ? words : '(ação)';
}
