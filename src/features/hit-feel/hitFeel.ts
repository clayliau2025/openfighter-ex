import type { HitStrength } from '../../fight/types';

/** Optional per-move feel, written as `"feel": { ... }` in a move. Anything left out follows the hit's strength. */
export interface HitFeel {
  /** Freeze on a clean hit, in ticks (48 = 1 second). Both fighters freeze alike, so it does not change who recovers first. */
  hitstop?: number;
  /** Screen shake after the freeze, 0 = none. */
  shake?: number;
  /** 'x' suits charges and straight punches, 'y' suits uppercuts and slams. */
  shakeDir?: 'x' | 'y' | 'both';
  /** Where the sparks fly, in degrees: 0 = forward, 90 = up, -90 = down. */
  sparkAngle?: number;
  sparkScale?: number;
  /** 'snap' throws the opponent back at once and then brakes. The distance stays the same. */
  pushback?: 'smooth' | 'snap';
}

export type HitOutcomeKind = 'block' | 'normal' | 'counter' | 'punish_counter';

const within = (lo: number, hi: number) => (v: unknown): boolean => typeof v === 'number' && v >= lo && v <= hi;
const CHECKS: Record<keyof HitFeel, (v: unknown) => boolean> = {
  hitstop: (v) => Number.isInteger(v) && within(1, 20)(v),
  shake: within(0, 10),
  shakeDir: (v) => v === 'x' || v === 'y' || v === 'both',
  sparkAngle: within(-180, 180),
  sparkScale: within(0.4, 2),
  pushback: (v) => v === 'smooth' || v === 'snap',
};

/** Lists what is wrong with a `feel` block; an empty list means it is fine. */
export function checkHitFeel(feel: unknown): string[] {
  if (typeof feel !== 'object' || feel === null || Array.isArray(feel)) return ['feel 必須是 { "欄位": 數值 }'];
  return Object.entries(feel).flatMap(([key, value]) => {
    if (!Object.hasOwn(CHECKS, key)) return [`feel 沒有 "${key}" 這個欄位`];
    return CHECKS[key as keyof HitFeel](value) ? [] : [`feel.${key} 的值 ${JSON.stringify(value)} 不正確`];
  });
}

interface CounterStep {
  counter: number;
  punish: number;
}
/** The heavier the attack, the more a counter stands out; a jab counter stays quick. */
const COUNTER_HITSTOP: Record<HitStrength, CounterStep> = {
  light: { counter: 1, punish: 2 },
  medium: { counter: 3, punish: 5 },
  heavy: { counter: 5, punish: 7 },
  special: { counter: 5, punish: 7 },
  ex: { counter: 5, punish: 6 },
  superMid: { counter: 2, punish: 4 },
  superFinal: { counter: 0, punish: 2 },
};
const MAX_HITSTOP = 18;

export interface HitstopInput {
  strength: HitStrength;
  outcome: HitOutcomeKind;
  /** Freeze from the strength alone, already shortened for a block. */
  base: number;
  /** A hit of a multi-hit move that is not the last one. */
  midHit: boolean;
  /** Only the defender freezes, so a longer pause would hand the attacker free time. */
  isProjectile: boolean;
  feel?: HitFeel;
}

export function resolveHitstop({ strength, outcome, base, midHit, isProjectile, feel }: HitstopInput): number {
  const own = midHit || feel?.hitstop === undefined || !CHECKS.hitstop(feel.hitstop) ? null : feel.hitstop;
  if (outcome === 'block') return own === null ? base : Math.max(1, own - 2);
  const start = own ?? base;
  if (outcome === 'normal') return start;
  const punish = outcome === 'punish_counter';
  if (isProjectile || midHit) {
    if (strength === 'superFinal' && !punish) return start;
    return Math.max(start, Math.min(punish ? 16 : 13, start + (punish ? 4 : 2)));
  }
  const step = COUNTER_HITSTOP[strength];
  return Math.max(start, Math.min(MAX_HITSTOP, start + (punish ? step.punish : step.counter)));
}

export type Weight = 'light' | 'medium' | 'heavy';
export function weightOf(strength: HitStrength): Weight {
  if (strength === 'light') return 'light';
  return strength === 'medium' || strength === 'superMid' ? 'medium' : 'heavy';
}

/** Ticks of slow motion after a punish counter. */
export const PUNISH_SLOWMO: Record<Weight, number> = { light: 4, medium: 6, heavy: 8 };
/** How far the fighter who was hit trembles during the freeze, in pixels. */
export const COUNTER_TREMBLE: Record<Weight, number> = { light: 2, medium: 3, heavy: 4 };

/** Camera reaction to a counter: shake, push towards the blow, zoom, ticks of darkened background. */
export const COUNTER_CAMERA: Record<'counter' | 'punish', Record<Weight, { shake: number; kick: number; zoom: number; dim: number }>> = {
  counter: {
    light: { shake: 3, kick: 2, zoom: 1.02, dim: 1 },
    medium: { shake: 5, kick: 4, zoom: 1.035, dim: 2 },
    heavy: { shake: 7, kick: 5, zoom: 1.05, dim: 2 },
  },
  punish: {
    light: { shake: 5, kick: 3, zoom: 1.04, dim: 2 },
    medium: { shake: 7, kick: 5, zoom: 1.055, dim: 2 },
    heavy: { shake: 9, kick: 7, zoom: 1.07, dim: 2 },
  },
};
