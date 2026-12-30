import {
  CharacterSheetSchema,
  ConditionsDeltaSchema,
  FactSheetLlmSchema,
  GateRulingsResponseSchema,
  InventoryDeltaSchema,
  LocationMapSchema,
  MovementDeltaSchema,
  SceneDeltaSchema,
  StateChangesSchema,
  StepResolutionSchema,
} from '@narrative/contracts';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

export function validateStateChanges(value: unknown): boolean {
  return StateChangesSchema.safeParse(value).success;
}

export function normalizeStateChanges(value: unknown): {
  inventoryChanges: unknown[];
  locationChanges: { discovered: unknown[]; newConnections: unknown[] };
  conceptChanges: { discovered: unknown[] };
  characterLifecycle: unknown[];
} {
  const parsed = StateChangesSchema.safeParse(value);
  const record = parsed.success ? parsed.data : {};
  return {
    inventoryChanges: Array.isArray(record.inventoryChanges) ? record.inventoryChanges : [],
    locationChanges: {
      discovered: Array.isArray(record.locationChanges?.discovered) ? record.locationChanges.discovered : [],
      newConnections: Array.isArray(record.locationChanges?.newConnections)
        ? record.locationChanges.newConnections
        : [],
    },
    conceptChanges: {
      discovered: Array.isArray(record.conceptChanges?.discovered) ? record.conceptChanges.discovered : [],
    },
    characterLifecycle: Array.isArray(record.characterLifecycle) ? record.characterLifecycle : [],
  };
}

export function validateCharacterSheet(value: unknown): boolean {
  return CharacterSheetSchema.safeParse(value).success;
}

export function validateLocationMap(value: unknown): boolean {
  return LocationMapSchema.safeParse(value).success;
}

// Árbitro do step por ação. Validador puro, sem LLM:
// checa forma; `hit` subset de personagens é filtrado na engine/agente.
export function validateStepArbiter(value: unknown): boolean {
  return StepResolutionSchema.safeParse(value).success;
}

// Extratores por categoria. Validadores puros:
// checam forma no topo; a fusão (`applyStepUpdates`) descarta a ENTRADA
// inválida (nome desconhecido, sem grounding), não o objeto inteiro.

function isWhoItemEntry(value: unknown, itemKey: 'item' | 'to' | 'add'): boolean {
  if (!isRecord(value)) return false;
  return isNonEmptyString(value.who) && isNonEmptyString(value[itemKey]);
}

export function validateInventoryDelta(value: unknown): boolean {
  return InventoryDeltaSchema.safeParse(value).success;
}

export function validateMovementDelta(value: unknown): boolean {
  return MovementDeltaSchema.safeParse(value).success;
}

export function validateConditionsDelta(value: unknown): boolean {
  return ConditionsDeltaSchema.safeParse(value).success;
}

function cleanEntries<T>(value: unknown, key: string, itemKey: 'item' | 'to' | 'add'): T[] {
  if (!isRecord(value)) return [];
  const list = value[key];
  if (!Array.isArray(list)) return [];
  return list.filter((e): e is T => isWhoItemEntry(e, itemKey));
}

/** Normaliza descartando só as entradas malformadas (nunca o objeto). */
export function normalizeInventoryDelta(value: unknown): {
  grab: { who: string; item: string }[];
  drop: { who: string; item: string }[];
} {
  return {
    grab: cleanEntries(value, 'grab', 'item'),
    drop: cleanEntries(value, 'drop', 'item'),
  };
}

export function normalizeMovementDelta(value: unknown): { move: { who: string; to: string }[] } {
  return { move: cleanEntries(value, 'move', 'to') };
}

export function normalizeConditionsDelta(value: unknown): { conditions: { who: string; add: string }[] } {
  return { conditions: cleanEntries(value, 'conditions', 'add') };
}

// Árbitro de percepção — validador puro, sem LLM.
const GATE_CHANNELS = ['saw', 'heard', 'stake', 'none'] as const;

export function validateGateRulings(value: unknown): boolean {
  return GateRulingsResponseSchema.safeParse(value).success;
}

export function normalizeGateRulings(
  value: unknown,
): { rulings: { who: string; allow: boolean; channel: string; why: string }[] } {
  if (!isRecord(value) || !Array.isArray(value.rulings)) return { rulings: [] };
  const rulings: { who: string; allow: boolean; channel: string; why: string }[] = [];
  for (const r of value.rulings) {
    if (!isRecord(r)) continue;
    if (!isNonEmptyString(r.who)) continue;
    if (typeof r.allow !== 'boolean') continue;
    if (typeof r.channel !== 'string' || !(GATE_CHANNELS as readonly string[]).includes(r.channel)) continue;
    rulings.push({
      who: r.who,
      allow: r.allow,
      channel: r.channel,
      why: typeof r.why === 'string' ? r.why : '',
    });
  }
  return { rulings };
}

// Cena-extrator e memória factual — validadores puros.
export function validateSceneDelta(value: unknown): boolean {
  return SceneDeltaSchema.safeParse(value).success;
}

export interface NormalizedSceneDelta {
  new_locations: { name: string; desc: string }[];
  new_npcs: { name: string; desc: string; where: string }[];
  dead: string[];
  lost: string[];
  healed: { who: string; what?: string }[];
}

export function normalizeSceneDelta(value: unknown): NormalizedSceneDelta {
  const empty: NormalizedSceneDelta = { new_locations: [], new_npcs: [], dead: [], lost: [], healed: [] };
  if (!isRecord(value)) return empty;
  const out: NormalizedSceneDelta = { new_locations: [], new_npcs: [], dead: [], lost: [], healed: [] };
  if (Array.isArray(value.new_locations)) {
    for (const l of value.new_locations) {
      if (isRecord(l) && isNonEmptyString(l.name)) {
        out.new_locations.push({ name: l.name, desc: typeof l.desc === 'string' ? l.desc : '' });
      }
    }
  }
  if (Array.isArray(value.new_npcs)) {
    for (const n of value.new_npcs) {
      if (isRecord(n) && isNonEmptyString(n.name)) {
        out.new_npcs.push({
          name: n.name,
          desc: typeof n.desc === 'string' ? n.desc : '',
          where: typeof n.where === 'string' ? n.where : '',
        });
      }
    }
  }
  for (const key of ['dead', 'lost'] as const) {
    if (Array.isArray(value[key])) {
      out[key] = (value[key] as unknown[]).filter((n): n is string => typeof n === 'string' && n.length > 0);
    }
  }
  if (Array.isArray(value.healed)) {
    for (const h of value.healed) {
      if (isRecord(h) && isNonEmptyString(h.who)) {
        out.healed.push(
          typeof h.what === 'string' && h.what.length > 0 ? { who: h.who, what: h.what } : { who: h.who },
        );
      }
    }
  }
  return out;
}

const FACT_MAX = 10;
const THREAD_MAX = 10;

export function validateFactSheet(value: unknown): boolean {
  return FactSheetLlmSchema.safeParse(value).success;
}

export interface NormalizedFactSheet {
  facts: string[];
  threads: { id: string; text: string; status: 'open' | 'closed' }[];
}

/** Replace limitado: max 10 facts + max 10 threads ABERTAS. */
export function normalizeFactSheet(value: unknown): NormalizedFactSheet {
  const empty: NormalizedFactSheet = { facts: [], threads: [] };
  if (!isRecord(value)) return empty;
  const facts = Array.isArray(value.facts)
    ? (value.facts as unknown[]).filter((f): f is string => typeof f === 'string' && f.length > 0).slice(0, FACT_MAX)
    : [];
  let threads: NormalizedFactSheet['threads'] = [];
  if (Array.isArray(value.threads)) {
    for (const t of value.threads) {
      if (!isRecord(t) || !isNonEmptyString(t.id) || typeof t.text !== 'string') continue;
      if (t.status !== 'open' && t.status !== 'closed') continue;
      threads.push({ id: t.id, text: t.text, status: t.status });
    }
    const open = threads.filter((t) => t.status === 'open').slice(0, THREAD_MAX);
    const closed = threads.filter((t) => t.status === 'closed');
    const room = Math.max(0, THREAD_MAX - open.length);
    threads = [...open, ...closed.slice(0, room)];
  }
  return { facts, threads };
}
