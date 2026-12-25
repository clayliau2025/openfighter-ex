import type { CharacterSpec, MoveId, MoveSpec } from '../../fight/types';
import { mergeMove } from '../../packs/compiler';
import { checkHitFeel } from '../hit-feel/hitFeel';

/** `packs/<packId>/move-overrides.json`: small changes laid over moves a fighter already has. */
export interface MoveOverridesFile {
  schemaVersion: 1;
  fighters: Record<string, { note?: string; moves: Partial<Record<MoveId, Partial<MoveSpec>>> }>;
}

type Check = (v: unknown) => boolean;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num: Check = (v) => typeof v === 'number' && Number.isFinite(v);
const count: Check = (v) => Number.isInteger(v) && (v as number) >= 0;
const atLeastOne: Check = (v) => Number.isInteger(v) && (v as number) >= 1;
const text: Check = (v) => typeof v === 'string';
const flag: Check = (v) => typeof v === 'boolean';
const list = (item: Check): Check => (v) => Array.isArray(v) && v.every(item);
const filled = (item: Check): Check => (v) => Array.isArray(v) && v.length > 0 && v.every(item);
const ticks: Check = (v) => Array.isArray(v) && v.length === 2 && v.every(count) && v[0] <= v[1];
const oneOf = (...allowed: string[]): Check => (v) => allowed.includes(v as string);
const orNull = (check: Check): Check => (v) => v === null || check(v);

/** Every field an override may set. Anything else is reported, so a typo never passes silently. */
const FIELDS: Partial<Record<keyof MoveSpec, Check>> = {
  name: text,
  note: text,
  level: oneOf('H', 'M', 'L', 'T', 'UB', '—'),
  startup: atLeastOne,
  active: atLeastOne,
  recovery: count,
  totalTicks: atLeastOne,
  flash: count,
  hits: filled(count),
  hitTicks: orNull(filled(count)),
  nonFinalHitstun: list(count),
  damage: count,
  maxDamage: count,
  chip: count,
  guardDamage: count,
  meterGain: count,
  meterCost: count,
  hitAdv: orNull((v) => num(v) || text(v)),
  blockAdv: orNull(num),
  hitstun: orNull(count),
  blockstun: orNull(count),
  cancel: list(oneOf('CH', 'TC', 'SC', 'EC', 'SU')),
  cancelWindow: orNull(ticks),
  onHit: orNull(oneOf('stand', 'launch', 'knockdown', 'hardKnockdown', 'wallBounce', 'groundBounce')),
  pushbackHit: orNull(num),
  pushbackBlock: orNull(num),
  juggle: orNull(isObject),
  invuln: orNull(isObject),
  lowProfile: orNull(isObject),
  wallBonus: orNull(isObject),
  reach: count,
  hitboxOverride: isObject,
  strengthOverride: oneOf('light', 'medium', 'heavy'),
  variants: isObject,
  allowCrossup: flag,
  isOverhead: flag,
  chargeRequired: flag,
  armorHits: count,
  armorWindow: ticks,
  guardPointWindow: ticks,
  motionDisplacement: isObject,
  spawnProjectile: isObject,
  throwBoxExtension: orNull(count),
  techWindow: orNull(count),
  throwImpactTick: atLeastOne,
  throwStyle: text,
  throwCarry: isObject,
  feel: (v) => checkHitFeel(v).length === 0,
};

export interface MoveOverridesResult {
  /** Only the entries that passed. */
  fighters: Map<string, Partial<Record<MoveId, Partial<MoveSpec>>>>;
  problems: string[];
}

/** Used by the game and by `npm run validate:all`, so both always agree on what is allowed. */
export function readMoveOverrides(data: unknown): MoveOverridesResult {
  const fighters: MoveOverridesResult['fighters'] = new Map();
  const problems: string[] = [];
  if (!isObject(data) || data.schemaVersion !== 1 || !isObject(data.fighters)) {
    return { fighters, problems: ['需要 "schemaVersion": 1 和 "fighters"'] };
  }
  for (const [id, entry] of Object.entries(data.fighters)) {
    if (!isObject(entry) || !isObject(entry.moves)) {
      problems.push(`${id}：需要 "moves"`);
      continue;
    }
    const moves: Partial<Record<MoveId, Partial<MoveSpec>>> = {};
    for (const [mid, fields] of Object.entries(entry.moves)) {
      if (!isObject(fields)) {
        problems.push(`${id} ${mid}：內容必須是 { "欄位": 數值 }`);
        continue;
      }
      const good = Object.entries(fields).filter(([key, value]) => {
        const check = Object.hasOwn(FIELDS, key) ? FIELDS[key as keyof MoveSpec] : undefined;
        if (!check) problems.push(`${id} ${mid}：沒有 "${key}" 這個欄位`);
        else if (key === 'feel') problems.push(...checkHitFeel(value).map((p) => `${id} ${mid}：${p}`));
        else if (!check(value)) problems.push(`${id} ${mid}：${key} 的值 ${JSON.stringify(value)} 不正確`);
        return check?.(value) ?? false;
      });
      if (good.length) moves[mid as MoveId] = Object.fromEntries(good);
    }
    fighters.set(id, moves);
  }
  return { fighters, problems };
}

/** Returns a new spec; the original is never changed. Moves the fighter does not have are reported. */
export function applyMoveOverrides(
  spec: CharacterSpec,
  overrides: Partial<Record<MoveId, Partial<MoveSpec>>>
): { spec: CharacterSpec; problems: string[] } {
  const problems: string[] = [];
  const moves = { ...spec.moves };
  for (const [mid, fields] of Object.entries(overrides) as [MoveId, Partial<MoveSpec>][]) {
    const existing = Object.hasOwn(moves, mid) ? moves[mid] : undefined;
    if (!existing || existing.disabled) problems.push(`${spec.id} 沒有 ${mid} 這一招`);
    else moves[mid] = mergeMove(mid, existing, fields);
  }
  return { spec: Object.freeze({ ...spec, moves: Object.freeze(moves) }), problems };
}
