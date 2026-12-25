import { createHash } from 'node:crypto';
import { FightAI } from '../../fight/ai';
import { getAssistSpec } from '../../fight/assistData';
import { getCharacterSpec } from '../../fight/frameData';
import { FightSimulator } from '../../fight/simulation';
import type { CharacterId, Dir, RawInputFrame } from '../../fight/types';
import { ASSISTS, CINEMATIC, FIGHTERS, MEDIC, PAL, SUPER, advancePastIntro, macro, makeInput, makeRules, press } from './arena';

export interface GoldenSnapshot {
  version: string;
  /** Compiled numbers of every test fighter and partner. */
  fighters: Record<string, string>;
  partners: Record<string, string>;
  /** One fixed input script per fighter. */
  scripted: Record<string, string>;
  /** Full CPU matches; one hash per 500 ticks, so a mismatch shows roughly when it began. */
  matches: Record<string, string[]>;
}

/** JSON with sorted keys, so property order never changes a hash. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

const digest = (text: string, len = 24) => createHash('sha256').update(text).digest('hex').slice(0, len);

/** Everything a player could notice: positions, health, meters, moves, projectiles, effects and sounds. */
function worldState(sim: FightSimulator): string {
  const w = sim.world;
  return JSON.stringify([
    w.roundPhase, w.roundNumber, w.roundTimerTicks,
    w.fighters.map((f) => [f.xFx, f.yFx, f.hp, f.guard, f.meter, f.maxGauge, f.facing, f.state, f.currentMoveId, f.moveTick, f.comboCountOnMe]),
    w.assists.map((a) => [a.phase, a.phaseTick, a.x, a.activeMoveIdx, a.cooldownRemaining]),
    w.projectiles.map((p) => [p.kind, p.xFx, p.yFx, p.lifeTicks, p.damage]),
    w.vfxEvents.map((e) => e.type),
    w.audioEvents.map((e) => e.type),
  ]);
}

function scripted(id: CharacterId, seed: number): string {
  const sim = new FightSimulator(
    makeRules({ p1Char: id, p2Char: id === 'test_shoto' ? 'test_grappler' : 'test_shoto', p1Assist: PAL, p2Assist: MEDIC, startingSuperBars: 3, startingMaxPct: 100 }),
    seed
  );
  advancePastIntro(sim);
  const script = new Map<number, RawInputFrame>();
  const motion = (at: number, dirs: Dir[], btn: 'HP' | 'HK') => dirs.forEach((d, i) => script.set(at + i * 2, i === dirs.length - 1 ? press(btn, d) : makeInput(d)));
  for (let t = 0; t < 60; t++) script.set(t, makeInput(6));
  script.set(62, press('LP'));
  script.set(72, press('MP'));
  script.set(84, press('HP'));
  script.set(110, macro({ maxBurst: true }));
  script.set(118, macro({ macroAssist: true }));
  motion(135, [2, 3, 6], 'HP');
  motion(180, [2, 1, 4], 'HK');
  motion(230, [2, 1, 4], 'HP');
  motion(280, [2, 3, 6], 'HK');
  script.set(330, macro({ macroThrow: true }));
  motion(390, SUPER, 'HP');
  const trail: string[] = [];
  for (let t = 0; t < 640; t++) {
    sim.step([script.get(t) ?? makeInput(), makeInput()]);
    trail.push(worldState(sim));
  }
  return digest(trail.join('\n'));
}

function cpuMatch(p1Char: CharacterId, p2Char: CharacterId, seed: number): string[] {
  const sim = new FightSimulator(makeRules({ mode: '1p_cpu', cpuDifficulty: 'hard', p1Char, p2Char, p1Assist: PAL, p2Assist: MEDIC }), seed);
  const ai = [new FightAI(0, 'hard', seed + 5), new FightAI(1, 'hard', seed + 9)];
  const hash = createHash('sha256');
  const marks: string[] = [];
  for (let t = 1; t <= 4000; t++) {
    sim.step([ai[0].decide(sim.world), ai[1].decide(sim.world)]);
    hash.update(worldState(sim));
    if (t % 500 === 0) marks.push(hash.copy().digest('hex').slice(0, 12));
  }
  return marks;
}

export function computeGoldenSnapshot(): GoldenSnapshot {
  const cast = [...FIGHTERS, CINEMATIC];
  const each = <T>(ids: string[], fn: (id: string, i: number) => T) => Object.fromEntries(ids.map((id, i) => [id, fn(id, i)]));
  return {
    version: '1',
    fighters: each(cast, (id) => digest(canonicalJson(getCharacterSpec(id)))),
    partners: each(ASSISTS, (id) => digest(canonicalJson(getAssistSpec(id)))),
    scripted: each(cast, (id, i) => scripted(id, 500 + i)),
    matches: Object.fromEntries(
      cast.map((id, i) => {
        const foe = cast[(i * 3 + 2) % cast.length];
        return [`${id} vs ${foe}`, cpuMatch(id, foe, 900 + i)];
      })
    ),
  };
}
