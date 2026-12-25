import { createEmptyRawInput } from '../../fight/motionParser';
import { FightSimulator } from '../../fight/simulation';
import { FX, type AssistId, type Btn, type CharacterId, type Dir, type FightRules, type RawInputFrame } from '../../fight/types';
import type { AssistManifest, FighterManifest, FighterVisualManifest } from '../../packs/manifestTypes';
import { packRegistry } from '../../packs/registry';
// @ts-ignore plain JS module shared with the forge scripts
import { ARCHETYPE_IDS, buildArchetypeManifest, buildAssistManifest, buildStandardVisuals } from '../../../scripts/forge/lib/archetypes.mjs';

/**
 * Test cast. The engine ships without characters, so the tests register their own from the same
 * templates `npm run forge:new-fighter` uses. They exist only inside the test process.
 */
export const ARCHETYPES: string[] = ARCHETYPE_IDS;
export const FIGHTERS: CharacterId[] = ARCHETYPES.map((a) => `test_${a}`);
export const CINEMATIC: CharacterId = 'test_cinematic';
export const STAGE = 'test_stage';
/** Melee partner; slot 2 has one hit of armor. */
export const PAL: AssistId = 'test_pal';
/** Slot 0 shoots, slot 2 heals its owner. */
export const MEDIC: AssistId = 'test_medic';
export const ASSISTS: AssistId[] = [PAL, MEDIC];
export const HEAL = { hp: 35, guard: 150 };

export function buildTestFighter(archetype: string, id = `test_${archetype}`): FighterManifest {
  return { packSchemaVersion: 1, id, packId: 'test-pack', name: id, enName: id, archetype, ...buildArchetypeManifest(archetype, id) };
}

export function buildTestVisuals(archetype: string, id = `test_${archetype}`): FighterVisualManifest {
  return buildStandardVisuals(id, archetype);
}

function registerCast(): void {
  for (const a of ARCHETYPES) packRegistry.compileAndRegisterFighter(buildTestFighter(a), buildTestVisuals(a));

  const cin = buildTestFighter('shoto', CINEMATIC);
  cin.moves!.M10 = {
    name: 'Test Cinematic', kind: 'S', startup: 8, active: 14, recovery: 24, reach: 96, hits: [20], hitTicks: [8], damage: 20,
  };
  cin.superSpec = {
    mode: 'cinematic',
    durationTicks: 120,
    cinematicScript: {
      duration: 120,
      openerDamage: 20,
      beats: [
        { tick: 30, damage: 70, strength: 'superMid' },
        { tick: 70, damage: 90, strength: 'superMid' },
        { tick: 110, damage: 130, strength: 'superFinal', isFinal: true },
      ],
    },
  };
  packRegistry.compileAndRegisterFighter(cin, buildTestVisuals('shoto', CINEMATIC));

  const pal: AssistManifest = buildAssistManifest(PAL, 'test-pack', 'PAL', 'PAL');
  pal.spec.moves[2] = { ...pal.spec.moves[2], armorHits: 1, startupTicks: 30 };
  packRegistry.compileAndRegisterAssist(pal);

  const medic: AssistManifest = buildAssistManifest(MEDIC, 'test-pack', 'MEDIC', 'MEDIC');
  medic.spec.moves[0] = {
    ...medic.spec.moves[0],
    kind: 'projectile',
    vxPerTick: 0,
    projectile: { count: 1, fireTicks: [1], kind: 'test_medic_shot', vx: 7, width: 24, height: 24, durability: 1, lifeTicks: 90 },
  };
  medic.spec.moves[2] = { ...medic.spec.moves[2], kind: 'buff', healHp: HEAL.hp, healGuard: HEAL.guard, healRangePx: 400 };
  packRegistry.compileAndRegisterAssist(medic);
}

registerCast();

export function makeRules(overrides: Partial<FightRules> = {}): FightRules {
  return {
    mode: '2p_local',
    roundsToWin: 2,
    roundSeconds: 99,
    infiniteTime: false,
    cpuDifficulty: 'normal',
    p1Char: 'test_shoto',
    p2Char: 'test_grappler',
    stageId: STAGE,
    comebackMeterAid: true,
    ...overrides,
  };
}

export interface Macros {
  macroThrow?: boolean;
  macroAssist?: boolean;
  macroRoll?: boolean;
  maxBurst?: boolean;
}

export function makeInput(
  absDir: Dir = 5,
  pressed: Partial<Record<Btn, boolean>> = {},
  held: Partial<Record<Btn, boolean>> = {},
  macros: Macros = {}
): RawInputFrame {
  const f = createEmptyRawInput();
  f.absDir = absDir;
  for (const k of Object.keys(pressed) as Btn[]) {
    if (pressed[k]) f.pressed[k] = f.held[k] = true;
  }
  for (const k of Object.keys(held) as Btn[]) {
    if (held[k]) f.held[k] = true;
  }
  f.macroThrow = Boolean(macros.macroThrow);
  f.macroAssist = Boolean(macros.macroAssist);
  f.macroRoll = Boolean(macros.macroRoll);
  f.maxBurst = Boolean(macros.maxBurst);
  return f;
}

export const press = (btn: Btn, dir: Dir = 5): RawInputFrame => makeInput(dir, { [btn]: true });
export const macro = (m: Macros, dir: Dir = 5): RawInputFrame => makeInput(dir, {}, {}, m);
export const QCF: Dir[] = [2, 3, 6];
export const SUPER: Dir[] = [2, 3, 6, 2, 3, 6];

export function idle(sim: FightSimulator, ticks: number, p2Dir: Dir = 5): void {
  for (let i = 0; i < ticks; i++) sim.step([makeInput(), makeInput(p2Dir)]);
}

export function advancePastIntro(sim: FightSimulator): void {
  for (let i = 0; i < 240 && sim.world.roundPhase !== 'FIGHT'; i++) sim.stepWithEmptyInputs();
  if (sim.world.roundPhase !== 'FIGHT') throw new Error('the intro never ended');
}

/** A match that is already past the intro, with both fighters standing `dist` pixels apart. */
export function startFight(overrides: Partial<FightRules> = {}, dist?: number, seed = 1001): FightSimulator {
  const sim = new FightSimulator(makeRules(overrides), seed);
  advancePastIntro(sim);
  if (dist !== undefined) place(sim, 440, 440 + dist);
  return sim;
}

export function place(sim: FightSimulator, x1: number, x2: number): void {
  const xs = [x1, x2];
  sim.world.fighters.forEach((f, i) => {
    f.x = xs[i];
    f.xFx = xs[i] * FX;
  });
}

/** Directions are screen directions: mirror them yourself for a fighter facing left. */
export function motion(sim: FightSimulator, slot: 0 | 1, dirs: Dir[], btns: Partial<Record<Btn, boolean>>): void {
  dirs.forEach((d, i) => {
    const inp = makeInput(d, i === dirs.length - 1 ? btns : {});
    sim.step(slot === 0 ? [inp, makeInput()] : [makeInput(), inp]);
  });
}

/** Steps until `done` is true. Fails the test when it never happens. */
export function runUntil(
  sim: FightSimulator,
  done: () => boolean,
  what: string,
  maxTicks = 300,
  input: (t: number) => [RawInputFrame, RawInputFrame] = () => [makeInput(), makeInput()]
): number {
  for (let t = 0; t < maxTicks; t++) {
    if (done()) return t;
    sim.step(input(t));
  }
  if (!done()) throw new Error(`never happened within ${maxTicks} ticks: ${what}`);
  return maxTicks;
}

/** Runs for a while and collects every event type that was emitted. */
export function collect(
  sim: FightSimulator,
  ticks: number,
  input: (t: number) => [RawInputFrame, RawInputFrame] = () => [makeInput(), makeInput()]
): { vfx: Set<string>; audio: Set<string>; states: [Set<string>, Set<string>] } {
  const out = { vfx: new Set<string>(), audio: new Set<string>(), states: [new Set<string>(), new Set<string>()] as [Set<string>, Set<string>] };
  for (let t = 0; t < ticks; t++) {
    sim.step(input(t));
    for (const e of sim.world.vfxEvents) out.vfx.add(e.type);
    for (const e of sim.world.audioEvents) out.audio.add(e.type);
    sim.world.fighters.forEach((f, i) => out.states[i].add(f.state));
  }
  return out;
}
