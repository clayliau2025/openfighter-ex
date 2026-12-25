import type { CinematicSuperScript } from '../fight/frameData';
import type {
  CharacterId,
  CharacterSpec,
  HoldTicksSpec,
  MoveId,
  MoveSpec,
  NormalMoveId,
} from '../fight/types';
import type {
  AssistManifest,
  FighterArchetype,
  FighterManifest,
  FighterSuperSpec,
  FighterVisualManifest,
  MoveDslSpec,
} from './manifestTypes';
import type {
  AssistUiMeta,
  FighterAiPolicy,
  FighterAudioProfile,
  FighterThemeTokens,
  FighterUiMeta,
} from './registry';
import { getThrowStyle, isThrowStyle } from '../render/throwStyles';
import rawTemplates from './archetypeTemplates.json';

type ArchetypeTemplate = Pick<CharacterSpec, 'mobility' | 'hurtbox' | 'moves' | 'targetCombos'>;

/** Neutral starting data for every archetype; a fighter manifest overrides whatever it wants to change. */
const ARCHETYPE_TEMPLATES = rawTemplates as unknown as Record<FighterArchetype, ArchetypeTemplate>;

const NORMAL_MOVE_IDS: ReadonlySet<string> = new Set<NormalMoveId>([
  '5LP', '5MP', '5HP', '5LK', '5MK', '5HK',
  '2LP', '2MP', '2HP', '2LK', '2MK', '2HK',
  'jLP', 'jMP', 'jHP', 'jLK', 'jMK', 'jHK',
]);

export interface CompiledFighterResult {
  spec: CharacterSpec;
  moveDsls: Partial<Record<MoveId, MoveDslSpec>>;
  superSpec?: FighterSuperSpec;
  cinematicScript?: CinematicSuperScript;
  animHolds?: {
    idle?: number[];
    walkFwd?: number[];
    walkBack?: number[];
  };
  uiMeta: FighterUiMeta;
  winQuotes?: Partial<Record<CharacterId | 'default', string>>;
  vsTaunt?: string;
  theme: FighterThemeTokens;
  audio: FighterAudioProfile;
  aiPolicy: FighterAiPolicy;
}

function deepClone<T>(val: T): T {
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map((item) => deepClone(item)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
    out[k] = deepClone(v);
  }
  return out as T;
}

function deepFreeze<T>(val: T): T {
  if (val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) {
    for (const item of val) deepFreeze(item);
    return Object.freeze(val);
  }
  for (const v of Object.values(val as Record<string, unknown>)) {
    deepFreeze(v);
  }
  return Object.freeze(val);
}

function clampInt(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.round(n)));
}

function buildAutoHoldTicks(move: MoveSpec): HoldTicksSpec {
  const startup = Math.max(0, Math.round(move.startup));
  const active = Math.max(0, Math.round(move.active));
  const recovery = Math.max(0, Math.round(move.recovery));
  const flash = Math.max(0, Math.round(move.flash));
  return {
    ...(flash > 0 ? { flash: [flash] } : {}),
    startup: startup > 0 ? [startup] : [],
    active: active > 0 ? [active] : [],
    recovery: recovery > 0 ? [recovery] : [],
    totalTicks: flash + startup + active + recovery,
  };
}

function buildDefaultTheme(archetype: FighterArchetype): FighterThemeTokens {
  switch (archetype) {
    case 'rushdown':
      return { accent: '#f472b6', bg1: '#4c133e', bg2: '#170826', glow: 'rgba(244, 114, 182, 0.42)' };
    case 'zoner':
      return { accent: '#22d3ee', bg1: '#0b4147', bg2: '#06181f', glow: 'rgba(34, 211, 238, 0.42)' };
    case 'grappler':
      return { accent: '#eab308', bg1: '#4a2c0a', bg2: '#1c1004', glow: 'rgba(234, 179, 8, 0.44)' };
    case 'trickster':
      return { accent: '#e879f9', bg1: '#3b1354', bg2: '#140826', glow: 'rgba(232, 121, 249, 0.42)' };
    case 'boss':
      return { accent: '#facc15', bg1: '#5c1916', bg2: '#1c1012', glow: 'rgba(220, 38, 38, 0.48)' };
    case 'shoto':
    default:
      return { accent: '#38bdf8', bg1: '#0b395c', bg2: '#06162b', glow: 'rgba(56, 189, 248, 0.42)' };
  }
}

function buildDefaultAiPolicy(archetype: FighterArchetype, moves: Record<MoveId, MoveSpec>): FighterAiPolicy {
  const hasM6 = Boolean(moves.M6 && !moves.M6.disabled);
  const hasM7 = Boolean(moves.M7 && !moves.M7.disabled);
  const hasM8 = Boolean(moves.M8 && !moves.M8.disabled);
  const hasM11 = Boolean(moves.M11 && !moves.M11.disabled);
  const hasM13 = Boolean(moves.M13 && !moves.M13.disabled);
  const midRangeMoves: MoveId[] = [];
  if (hasM8) midRangeMoves.push('M8');
  if (hasM13) midRangeMoves.push('M13');

  return {
    archetype: archetype === 'boss' ? 'trickster' : archetype === 'shoto' ? 'balanced' : archetype,
    projMove: hasM6 ? 'M6' : undefined,
    aaMove: hasM7 ? 'M7' : undefined,
    cmdThrowMove: hasM11 ? 'M11' : undefined,
    midRangeMoves,
    hasCounterStance: Boolean(moves.M12 && !moves.M12.disabled),
    preferredMinRange: archetype === 'grappler' ? 60 : archetype === 'zoner' ? 120 : 85,
    preferredMaxRange: archetype === 'grappler' ? 140 : archetype === 'zoner' ? 240 : 195,
  };
}

function buildAutoUiMeta(
  manifest: FighterManifest,
  spec: CharacterSpec,
  theme: FighterThemeTokens
): FighterUiMeta {
  if (manifest.uiMeta) return deepClone(manifest.uiMeta);
  const dmgMult = manifest.scaling?.dmgMult ?? 1.0;
  const hpBar = clampInt(Math.round(((spec.hp - 850) / 350) * 6), 1, 6);
  const spdBar = clampInt(Math.round(((spec.mobility.walkFwd - 1.6) / 1.4) * 6), 1, 6);
  const atkBar = clampInt(Math.round(dmgMult * 4), 1, 6);
  const techBar = clampInt(
    Math.round(((manifest.targetCombos?.length ?? spec.targetCombos?.length ?? 0) + (spec.moves.M12 ? 2 : 1)) * 1.2),
    1,
    6
  );

  const defaultSkills = [
    spec.moves.M6 && !spec.moves.M6.disabled ? { icon: '⚡', name: spec.moves.M6.name } : null,
    spec.moves.M7 && !spec.moves.M7.disabled ? { icon: '🌀', name: spec.moves.M7.name } : null,
    spec.moves.M10 && !spec.moves.M10.disabled ? { icon: '🔥', name: spec.moves.M10.name } : null,
  ].filter((s): s is { icon: string; name: string } => s !== null);

  return {
    code: manifest.id.slice(0, 2).toUpperCase(),
    enName: manifest.enName,
    zhName: manifest.name,
    themeClass: `theme-${manifest.id}`,
    role: manifest.bio?.role ?? manifest.archetype.toUpperCase(),
    hpBar,
    spdBar,
    atkBar,
    techBar,
    color: theme.accent,
    highlights: manifest.bio?.highlights ?? defaultSkills.map((s) => s.name),
    skills: manifest.bio?.skills ?? defaultSkills,
  };
}

/**
 * Keeps derived fields in step with what the author actually wrote. Without this, changing only `damage`
 * or `startup` would leave the template's hit list, cancel window and L/M/H variants in charge.
 */
function reconcileMoveOverride(existing: MoveSpec, fields: Partial<MoveSpec>, merged: MoveSpec): void {
  const timingChanged =
    fields.startup !== undefined ||
    fields.active !== undefined ||
    fields.recovery !== undefined ||
    fields.flash !== undefined;
  const damageChanged = fields.damage !== undefined || fields.hits !== undefined;

  if (fields.hits !== undefined && fields.damage === undefined) {
    merged.damage = merged.hits.reduce((sum, h) => sum + h, 0);
  } else if (fields.damage !== undefined && fields.hits === undefined) {
    const oldTotal = existing.hits.reduce((sum, h) => sum + h, 0);
    if (existing.hits.length > 0 && oldTotal > 0) {
      merged.hits = existing.hits.map((h) => Math.round((h / oldTotal) * merged.damage));
      const drift = merged.damage - merged.hits.reduce((sum, h) => sum + h, 0);
      merged.hits[merged.hits.length - 1] += drift;
    }
  }
  if (damageChanged && fields.maxDamage === undefined) merged.maxDamage = merged.damage;

  const shift = merged.startup - existing.startup;
  if (fields.hitTicks === undefined && merged.hitTicks && (timingChanged || merged.hits.length !== merged.hitTicks.length)) {
    const lastTick = merged.startup + Math.max(1, merged.active) - 1;
    if (merged.hits.length === merged.hitTicks.length) {
      merged.hitTicks = merged.hitTicks.map((t) => Math.min(lastTick, t + shift));
    } else {
      const step = Math.max(1, Math.floor(merged.active / Math.max(1, merged.hits.length)));
      merged.hitTicks = merged.hits.map((_, i) => Math.min(lastTick, merged.startup + i * step));
    }
  }
  if (timingChanged && fields.cancelWindow === undefined && merged.cancelWindow) {
    merged.cancelWindow = [merged.cancelWindow[0] + shift, merged.cancelWindow[1] + shift];
  }
  if ((timingChanged || damageChanged) && fields.variants === undefined) delete merged.variants;

  if (timingChanged && !fields.holdTicks) {
    merged.holdTicks = buildAutoHoldTicks(merged);
    merged.totalTicks = merged.holdTicks.totalTicks;
  } else if (timingChanged && fields.totalTicks === undefined) {
    merged.totalTicks = merged.flash + merged.startup + merged.active + merged.recovery;
  }
}

/** Lays the written fields over a move and returns a new one, with the fields that depend on them kept in step. */
export function mergeMove(mid: MoveId, existing: MoveSpec, fields: Partial<MoveSpec>): MoveSpec {
  const merged: MoveSpec = { ...deepClone(existing), ...deepClone(fields), id: mid };
  reconcileMoveOverride(existing, fields, merged);
  // A throw style brings its own timing; the pack may still set its own
  if ((mid === 'M5' || mid === 'M11') && isThrowStyle(fields.throwStyle)) {
    const style = getThrowStyle(fields.throwStyle, mid);
    merged.throwImpactTick = fields.throwImpactTick ?? style.ticks ?? (mid === 'M11' ? 28 : 24);
    merged.throwCarry = fields.throwCarry ?? style.carry;
  }
  return merged;
}

export function buildAutoAssistUiMeta(manifest: AssistManifest): AssistUiMeta {
  const theme = buildDefaultTheme('shoto');
  const { spec } = manifest;
  return {
    enName: manifest.id.toUpperCase().replace(/_/g, ' '),
    shortName: spec.name,
    emblem: '★',
    color: theme.accent,
    bg1: theme.bg1,
    bg2: theme.bg2,
    tierLabel: 'PARTNER',
    roleBadge: spec.roleSummary ?? 'Partner',
    slotRoles: [spec.moves[0].roleTag ?? '', spec.moves[1].roleTag ?? '', spec.moves[2].roleTag ?? ''],
    portraitUrl: manifest.visuals?.portraitUrl ?? '',
  };
}

/**
 * Cold-path compiler: expands a declarative FighterManifest from an archetype template
 * (deep-cloned so shared templates are never mutated) and freezes the compiled spec.
 */
export function compileFighterManifest(
  manifest: FighterManifest,
  visuals?: FighterVisualManifest
): CompiledFighterResult {
  const base = deepClone(ARCHETYPE_TEMPLATES[manifest.archetype] ?? ARCHETYPE_TEMPLATES.shoto);

  const mobility = {
    ...base.mobility,
    ...(manifest.stats.mobility ?? {}),
  };
  const hurtbox = {
    ...base.hurtbox,
    ...(manifest.stats.hurtbox ?? {}),
  };

  const moves = base.moves;
  const dmgMult = manifest.scaling?.dmgMult ?? 1.0;
  const guardMult = manifest.scaling?.guardMult ?? 1.0;
  const reachMult = manifest.scaling?.reachMult ?? 1.0;
  const startupOffset = manifest.scaling?.startupOffset ?? 0;

  if (dmgMult !== 1.0 || guardMult !== 1.0 || reachMult !== 1.0 || startupOffset !== 0) {
    for (const [mid, mv] of Object.entries(moves) as Array<[MoveId, MoveSpec]>) {
      if (!mv || mv.disabled) continue;
      if (dmgMult !== 1.0) {
        mv.damage = Math.max(0, Math.round(mv.damage * dmgMult));
        mv.maxDamage = Math.max(0, Math.round(mv.maxDamage * dmgMult));
        mv.chip = Math.max(0, Math.round(mv.chip * dmgMult));
      }
      if (guardMult !== 1.0) {
        mv.guardDamage = Math.max(0, Math.round(mv.guardDamage * guardMult));
      }
      if (reachMult !== 1.0) {
        mv.reach = Math.max(0, Math.round(mv.reach * reachMult));
      }
      if (startupOffset !== 0 && NORMAL_MOVE_IDS.has(mid)) {
        mv.startup = Math.max(2, mv.startup + startupOffset);
        mv.totalTicks = mv.flash + mv.startup + mv.active + mv.recovery;
        mv.holdTicks = buildAutoHoldTicks(mv);
      }
    }
  }

  const moveDsls: Partial<Record<MoveId, MoveDslSpec>> = {};
  if (manifest.moves) {
    for (const [rawMid, rawOverride] of Object.entries(manifest.moves)) {
      if (!rawOverride) continue;
      const mid = rawMid as MoveId;
      moveDsls[mid] = deepClone(rawOverride);
      const { projectileDsl: _p, exOverride: _e, onTickFx: _fx, ...moveFields } = rawOverride;
      const existing = moves[mid];
      if (!existing) continue;
      moves[mid] = mergeMove(mid, existing, moveFields);
    }
  }

  const spec: CharacterSpec = {
    id: manifest.id,
    name: manifest.name,
    hp: manifest.stats.hp,
    guardMax: manifest.stats.guardMax,
    meterMult: manifest.stats.meterMult,
    mobility,
    hurtbox,
    moves,
    targetCombos: manifest.targetCombos ? deepClone(manifest.targetCombos) : base.targetCombos,
  };

  deepFreeze(spec);

  const theme = visuals?.theme ? deepClone(visuals.theme) : buildDefaultTheme(manifest.archetype);
  const uiMeta = buildAutoUiMeta(manifest, spec, theme);
  const audio: FighterAudioProfile = {
    stingerSfx: manifest.audio?.stingerSfx ?? 'ui_confirm',
    voiceUrl: manifest.audio?.voiceUrl,
    superVoiceUrl: manifest.audio?.superVoiceUrl,
  };
  const aiPolicy: FighterAiPolicy = manifest.aiPolicy
    ? deepClone(manifest.aiPolicy)
    : buildDefaultAiPolicy(manifest.archetype, spec.moves);

  return {
    spec,
    moveDsls,
    superSpec: manifest.superSpec ? deepClone(manifest.superSpec) : undefined,
    cinematicScript:
      manifest.superSpec?.mode === 'cinematic' && manifest.superSpec.cinematicScript
        ? deepFreeze(deepClone(manifest.superSpec.cinematicScript))
        : undefined,
    animHolds: manifest.animHolds ? deepClone(manifest.animHolds) : undefined,
    uiMeta,
    winQuotes: manifest.bio?.winQuotes ? deepClone(manifest.bio.winQuotes) : undefined,
    vsTaunt: manifest.bio?.vsTaunt,
    theme,
    audio,
    aiPolicy,
  };
}
