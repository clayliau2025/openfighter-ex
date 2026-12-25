import { getAssistSpec } from './assistData';
import {
  computeBasicAnimKeyframe,
  getCharacterSpec,
  getCinematicSuperScript,
  getMoveSpec,
  resolveKeyframeAtTick,
} from './frameData';
import { packRegistry } from '../packs/registry';
import { COUNTER_TREMBLE, PUNISH_SLOWMO, resolveHitstop, weightOf } from '../features/hit-feel/hitFeel';
import type { FighterBehaviorContext, ProjectileVariantDsl, SuperStageSpawnDsl } from '../packs/manifestTypes';
import {
  createEmptyRawInput,
  isBackDir,
  isDownDir,
  isUpDir,
  MotionParser,
  toRelativeDir,
} from './motionParser';
import {
  EX_MAX_MODE_COST,
  EX_METER_COST,
  FX,
  KO_SLOWMO_SCALE,
  KO_SLOWMO_TICKS,
  MAX_GAUGE_MAX,
  MAX_METER,
  MAX_MODE_DMG_MULT,
  MAX_MODE_GUARD_MULT,
  MAX_MODE_SPEED_MULT,
  MAX_MODE_SUPER_DMG_MULT,
  MAX_MODE_TICKS,
  MAX_PLAYER_SEPARATION,
  MAX_SUPER_METER_COST,
  ROUND_SECONDS,
  SIM_HZ,
  STAGE_WIDTH,
  SUPER_FLASH_TICKS,
  SUPER_LV1_DMG_MULT,
  SUPER_LV1_METER_COST,
  SUPER_LV2_DMG_MULT,
  SUPER_LV3_DMG_MULT,
  SUPER_METER_COST,
  VIEWPORT_WIDTH,
} from './types';

function getSuperLevelDmgMult(lvl: 0 | 1 | 2 | 3): number {
  if (lvl === 1) return SUPER_LV1_DMG_MULT;
  if (lvl === 3) return SUPER_LV3_DMG_MULT;
  return SUPER_LV2_DMG_MULT;
}

function addMaxGauge(f: FighterRuntime, amount: number): void {
  if (f.maxModeTicks > 0 || amount <= 0) return;
  f.maxGauge = Math.min(MAX_GAUGE_MAX, (f.maxGauge ?? 0) + Math.round(amount));
}
import type {
  AssistId,
  AssistMoveDef,
  AssistMoveSlot,
  AssistSlotState,
  AssistSpec,
  AudioEvent,
  AudioEventType,
  Btn,
  CancelTag,
  CharacterId,
  FighterActionState,
  FighterId,
  FighterRuntime,
  FightRules,
  FightWorld,
  GuardLevel,
  HitStrength,
  HitWindow,
  HurtboxDef,
  InvulnFlag,
  MoveId,
  MoveSpec,
  OnHitBehavior,
  ParsedCommand,
  ProjectileKind,
  ProjectileRuntime,
  ProjectileTag,
  PushbackJob,
  RawInputFrame,
  Rect,
  TargetComboStep,
  TrainingConfig,
  TrainingInputHistoryEntry,
} from './types';

type HitOutcome = 'block' | 'normal' | 'counter' | 'punish_counter';

function toFx(px: number): number {
  return Math.round(px * FX);
}

function toPx(fx: number): number {
  return Math.round(fx / FX);
}

function nextRng(world: FightWorld): number {
  world.rngState = (world.rngState * 1664525 + 1013904223) >>> 0;
  return world.rngState / 4294967296;
}

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function worldRect(originX: number, originY: number, facing: 1 | -1, local: Rect): Rect {
  const x = facing === 1 ? originX + local.x : originX - local.x - local.w;
  return { x, y: originY + local.y, w: local.w, h: local.h };
}

const DYNAMIC_SUPPORTED_MOVES = new Map<string, ReadonlySet<MoveId>>();

function getSupportedMovesForChar(charId: CharacterId): ReadonlySet<MoveId> {
  let cached = DYNAMIC_SUPPORTED_MOVES.get(charId);
  const spec = getCharacterSpec(charId);
  if (!cached && spec) {
    const s = new Set<MoveId>();
    for (const mid of Object.keys(spec.moves) as MoveId[]) {
      if (!spec.moves[mid]?.disabled) s.add(mid);
    }
    cached = s;
    DYNAMIC_SUPPORTED_MOVES.set(charId, cached);
  }
  return cached ?? new Set<MoveId>();
}

function makeBehaviorContext(world: FightWorld, f: FighterRuntime): FighterBehaviorContext {
  const opp = world.fighters[1 - f.id];
  return {
    world,
    fighter: f,
    opponent: opp,
    fighterId: f.id,
    nextRng: () => nextRng(world),
    emitSfx: (type, pitchScale, volume) => emitAudio(world, type, f.x, { pitchScale, volume }),
    triggerShake: (amp) => triggerShake(world, amp),
  };
}

function spawnDslProjectileVariant(
  world: FightWorld,
  f: FighterRuntime,
  moveId: 'M6' | 'M9' | 'M10' | 'M13' | 'M14P' | 'M14K',
  kind: ProjectileKind,
  tags: ProjectileTag[],
  v: ProjectileVariantDsl,
  offsetX: number,
  offsetY: number,
  isEX: boolean,
  meterGain: number
): void {
  const guardLevel = (v.level && v.level !== '—' ? v.level : 'H') as Exclude<GuardLevel, '—'>;
  const strength: HitStrength = moveId === 'M10' ? 'superMid' : isEX ? 'ex' : 'special';
  world.projectiles.push({
    id: world.nextProjectileId++,
    ownerId: f.id,
    moveId,
    kind,
    tags: [...tags],
    durability: v.durability,
    nullifies: [],
    xFx: toFx(f.x + f.facing * offsetX),
    yFx: toFx(f.y + offsetY),
    x: f.x + f.facing * offsetX,
    y: f.y + offsetY,
    prevX: f.x + f.facing * offsetX,
    prevY: f.y + offsetY,
    vxFx: toFx(v.vx * f.facing),
    vyFx: toFx(v.vy ?? 0),
    gravityFx: v.gravity ? toFx(v.gravity) : undefined,
    groundBounce: v.groundBounce,
    noHitstun: v.noHitstun,
    slowTicks: v.slowTicks,
    width: v.width,
    height: v.height,
    lifeTicks: v.lifeTicks,
    maxLifeTicks: v.lifeTicks,
    hitstopTicks: 0,
    damage: v.damage,
    chip: v.chipDamage ?? Math.round(v.damage * 0.15),
    guardDamage: v.guardDamage ?? Math.round(v.damage * 1.1),
    meterGain: isEX ? 0 : meterGain,
    hitstun: v.noHitstun ? 0 : 18,
    blockstun: 12,
    pushbackHit: 12,
    pushbackBlock: 10,
    guardLevel,
    strength,
    inputMethod: f.currentMoveInputMethod,
    isEX,
    hitUsers: new Set<FighterId>(),
  });
}

function spawnSuperStageProjectile(
  world: FightWorld,
  f: FighterRuntime,
  item: SuperStageSpawnDsl
): void {
  const superMult = getSuperLevelDmgMult(f.currentMoveSuperLevel);
  const dmg = Math.max(1, Math.round(item.damage * superMult));
  world.projectiles.push({
    id: world.nextProjectileId++,
    ownerId: f.id,
    moveId: 'M10',
    kind: item.kind,
    tags: ['super'],
    durability: item.durability ?? 5,
    nullifies: ['pellet', 'gas'],
    nonClashing: true,
    xFx: toFx(f.x + f.facing * (item.offsetX ?? 42)),
    yFx: toFx(f.y + (item.offsetY ?? 48)),
    x: f.x + f.facing * (item.offsetX ?? 42),
    y: f.y + (item.offsetY ?? 48),
    prevX: f.x + f.facing * (item.offsetX ?? 42),
    prevY: f.y + (item.offsetY ?? 48),
    vxFx: toFx(item.vx * f.facing),
    vyFx: toFx(item.vy ?? 0),
    width: item.width,
    height: item.height,
    lifeTicks: item.lifeTicks,
    maxLifeTicks: item.lifeTicks,
    hitstopTicks: 0,
    damage: dmg,
    chip: Math.round(dmg * 0.2),
    guardDamage: Math.round(dmg * 1.2),
    meterGain: 0,
    hitstun: 22,
    blockstun: 16,
    pushbackHit: 16,
    pushbackBlock: 14,
    guardLevel: 'H',
    strength: 'superMid',
    inputMethod: f.currentMoveInputMethod,
    isEX: false,
    hitUsers: new Set<FighterId>(),
  });
  if (item.sfx) {
    emitAudio(world, item.sfx, f.x);
  }
}

function isCinematicHitConfirmSuper(charId: CharacterId): boolean {
  return (
    Boolean(getCinematicSuperScript(charId))
  );
}

function emitAudio(
  world: FightWorld,
  type: AudioEventType,
  worldX?: number,
  opts?: { pitchScale?: number; volume?: number }
): void {
  const x = worldX ?? world.camera.x;
  const rawPan = (x - world.camera.x) / 320;
  const pan = Math.max(-0.55, Math.min(0.55, rawPan));
  const ev: AudioEvent = { type, x, pan };
  if (opts?.pitchScale !== undefined) ev.pitchScale = opts.pitchScale;
  if (opts?.volume !== undefined) ev.volume = opts.volume;
  world.audioEvents.push(ev);
}

function maybeEmitAttackWhoosh(world: FightWorld, f: FighterRuntime, move: MoveSpec): void {
  if (move.kind === 'T' || move.kind === 'H') return;
  if (move.kind === 'P') return;
  if (f.moveTick === Math.max(1, move.startup - 1)) {
    const tier = move.strengthOverride;
    const pitchScale = tier === 'light' ? 1.22 : tier === 'medium' ? 1.0 : 0.8;
    emitAudio(world, 'attack_whoosh', f.x, { pitchScale });
  }
}

const TRAINING_HISTORY_TRACKER = new WeakMap<FightWorld, { sig: string; nextSeq: number }>();

function recordTrainingInputHistory(world: FightWorld, raw: RawInputFrame, facing: 1 | -1): void {
  if (world.rules.mode !== 'training') return;
  let tracker = TRAINING_HISTORY_TRACKER.get(world);
  if (!tracker) {
    tracker = { sig: '', nextSeq: 1 };
    TRAINING_HISTORY_TRACKER.set(world, tracker);
  }
  const relDir = toRelativeDir(raw.absDir, facing);
  const btns: Btn[] = (['LP', 'MP', 'HP', 'LK', 'MK', 'HK'] as const).filter(
    (b) => raw.held[b] || raw.pressed[b]
  );
  const macroThrow = raw.macroThrow;
  if (relDir === 5 && btns.length === 0 && !macroThrow) {
    tracker.sig = '';
    return;
  }
  const sig = `${relDir}|${btns.join(',')}|${macroThrow ? 1 : 0}`;
  const hasNewBtnPress = (['LP', 'MP', 'HP', 'LK', 'MK', 'HK'] as const).some((b) => raw.pressed[b]);
  const list = world.trainingInputHistory ? [...world.trainingInputHistory] : [];
  if (tracker.sig === sig && !hasNewBtnPress && list.length > 0) {
    list[0] = { ...list[0], holdTicks: Math.min(99, list[0].holdTicks + 1) };
  } else {
    const entry: TrainingInputHistoryEntry = {
      seq: tracker.nextSeq++,
      relDir,
      btns,
      macroThrow,
      holdTicks: 1,
    };
    list.unshift(entry);
    if (list.length > 14) list.length = 14;
    tracker.sig = sig;
  }
  world.trainingInputHistory = list;
}

function isAirNormal(id: MoveId | null): boolean {
  return id === 'jLP' || id === 'jMP' || id === 'jHP' || id === 'jLK' || id === 'jMK' || id === 'jHK';
}

function isCrouchNormal(id: MoveId | null): boolean {
  return id === '2LP' || id === '2MP' || id === '2HP' || id === '2LK' || id === '2MK' || id === '2HK';
}

function getMoveRank(moveId: MoveId, isEX: boolean): number {
  if (moveId === 'M10') return 6;
  if (isEX) return 5;
  if (
    moveId === 'M6' ||
    moveId === 'M7' ||
    moveId === 'M8' ||
    moveId === 'M9' ||
    moveId === 'M11' ||
    moveId === 'M12' ||
    moveId === 'M13' ||
    moveId === 'M14P' ||
    moveId === 'M14K'
  ) {
    return 4;
  }
  if (
    moveId === '5HP' ||
    moveId === '2HP' ||
    moveId === '5HK' ||
    moveId === '2HK' ||
    moveId === 'jHP' ||
    moveId === 'jHK' ||
    moveId === '6HK' ||
    moveId === '6HP' ||
    moveId === '4HP' ||
    moveId === '4HK'
  ) {
    return 3;
  }
  if (
    moveId === '5MP' ||
    moveId === '2MP' ||
    moveId === '5MK' ||
    moveId === '2MK' ||
    moveId === 'jMP' ||
    moveId === 'jMK' ||
    moveId === '6MP' ||
    moveId === '6MK' ||
    moveId === '4MP' ||
    moveId === '4MK'
  ) {
    return 2;
  }
  if (
    moveId === '5LP' ||
    moveId === '2LP' ||
    moveId === '5LK' ||
    moveId === '2LK' ||
    moveId === 'jLP' ||
    moveId === 'jLK' ||
    moveId === '6LP' ||
    moveId === '6LK' ||
    moveId === '4LP' ||
    moveId === '4LK'
  ) {
    return 1;
  }
  return 0; // M5 throw
}

function getEffectiveMoveSpec(f: FighterRuntime, baseMove: MoveSpec): MoveSpec {
  if (baseMove.variants && f.currentMoveStrength) {
    const v = baseMove.variants[f.currentMoveStrength];
    if (v) return { ...baseMove, ...v };
  }
  return baseMove;
}

function getStrengthForMove(move: MoveSpec, isEX: boolean, hitIdx: number, totalHits: number): HitStrength {
  if (move.kind === 'S') {
    return hitIdx === totalHits - 1 ? 'superFinal' : 'superMid';
  }
  if (isEX) return 'ex';
  if (move.strengthOverride) return move.strengthOverride;
  if (move.kind === 'P' || move.kind === 'DP' || move.kind === 'R' || move.kind === 'H') return 'special';
  return 'heavy';
}

function getBaseHitstop(strength: HitStrength, isBlock: boolean): number {
  let base = 6;
  switch (strength) {
    case 'light': base = 6; break;
    case 'medium': base = 8; break;
    case 'heavy': base = 11; break;
    case 'special': base = 11; break;
    case 'ex': base = 12; break;
    case 'superMid': base = 5; break;
    case 'superFinal': base = 14; break;
  }
  return isBlock ? Math.max(1, base - 2) : base;
}

function getMultiHitHitstop(
  strength: HitStrength,
  hitIdx: number,
  totalHits: number,
  isBlock: boolean
): number {
  if (totalHits > 1 && strength !== 'superMid' && strength !== 'superFinal' && hitIdx < totalHits - 1) {
    // 11_ §2.5: non-Super multi-hit mid hits use 5t (block 3t), final hit uses full move strength
    return isBlock ? 3 : 5;
  }
  return getBaseHitstop(strength, isBlock);
}

function getShakeAmp(strength: HitStrength, isCounter: boolean, isBlock: boolean): number {
  if (isBlock) {
    return strength === 'heavy' || strength === 'special' || strength === 'ex' || strength === 'superFinal' ? 1 : 0;
  }
  if (isCounter && strength !== 'superFinal') return 6;
  switch (strength) {
    case 'light': return 0;
    case 'medium': return 2;
    case 'heavy':
    case 'special': return 3;
    case 'ex': return 4;
    case 'superMid': return 2;
    case 'superFinal': return 8;
  }
}

function getHitShakeAmp(strength: HitStrength, isCounter: boolean): number {
  if (isCounter) return COUNTER_TREMBLE[weightOf(strength)];
  if (strength === 'ex' || strength === 'superFinal') return 4;
  if (strength === 'heavy' || strength === 'special') return 3;
  if (strength === 'medium' || strength === 'superMid') return 2;
  return 1;
}

function getCharColor(charId: CharacterId): string {
  switch (charId) {
    default: return '#FACC15';
  }
}

function triggerShake(world: FightWorld, amp: number): void {
  if (amp > world.camera.shakeAmp) {
    world.camera.shakeAmp = amp;
  }
}

function createFighterRuntime(
  id: FighterId,
  charId: CharacterId,
  isCpu: boolean,
  useAltColor: boolean
): FighterRuntime {
  const spec = getCharacterSpec(charId);
  const startX = id === 0 ? 360 : 600;
  const facing: 1 | -1 = id === 0 ? 1 : -1;

  const f: FighterRuntime = {
    id,
    characterId: charId,
    isCpu,
    useAltColor,
    xFx: toFx(startX),
    yFx: 0,
    vxFx: 0,
    vyFx: 0,
    x: startX,
    y: 0,
    prevX: startX,
    prevY: 0,
    facing,
    jumpDir: 0,
    jumpOriginSide: id === 0 ? -1 : 1,
    hp: spec.hp,
    maxHp: spec.hp,
    guard: spec.guardMax,
    maxGuard: spec.guardMax,
    guardRegenDelay: 0,
    meter: 0,
    maxGauge: 0,
    maxModeTicks: 0,
    state: 'IDLE',
    stateTick: 1,
    localTick: 0,
    currentMoveId: null,
    currentMoveIsEX: false,
    currentMoveSuperLevel: 0,
    crossoverSuperActive: false,
    crossoverAssistId: null,
    currentMoveInputMethod: 'normal',
    currentMoveCrouchVariant: false,
    moveTick: 0,
    flashTick: 0,
    currentKeyframe: 1,
    currentAnimPhase: undefined,
    skipStartupDrawings: false,
    hasContacted: false,
    hitGroupsUsed: new Set<number>(),
    hitstunTicks: 0,
    blockstunTicks: 0,
    hitstopTicks: 0,
    hitShakeOffset: 0,
    hitShakeAmp: 0,
    hitZone: undefined,
    guardCrushTicks: 0,
    isCrouchHeld: false,
    guardGraceTicks: 0,
    lastGuardPosture: null,
    knockdownPhaseTick: 0,
    isHardKnockdown: false,
    groundBounceCount: 0,
    juggleCount: 0,
    wallBounceUsed: false,
    comboChainCount: 0,
    comboRankUsed: 0,
    exCancelUsedInCombo: false,
    tcStepIndex: 0,
    tcUsedInComboMask: 0,
    currentTcDmgScale: 1,
    currentTcMeterScale: 1,
    currentTcRouteStep: null,
    chargeBackTicks: 0,
    chargeReadyRatio: 0,
    comboCountOnMe: 0,
    comboMoveIndexOnMe: 0,
    comboScaleOnMe: 1.0,
    comboStarterIsLight: false,
    lastPushDir: facing === 1 ? -1 : 1,
    slowTimer: 0,
    wallBonusActive: false,
    superArmorHits: 0,
    zoneBuffTicks: 0,
    throwTargetId: null,
    throwDir: facing,
    throwTechTimer: 0,
    throwSequenceTotalTicks: 0,
    throwImpactTick: 0,
    throwCarryFx: 0,
    throwImpactApplied: false,
    postStunThrowProtectTicks: 0,
    postWakeupThrowProtectTicks: 0,
    customVars: new Int32Array(8),
    activePushbox: { x: startX - spec.hurtbox.push / 2, y: 0, w: spec.hurtbox.push, h: Math.round(spec.hurtbox.h * 0.9) },
    activeHurtboxes: [],
    activeHitboxes: [],
    activeProximityGuard: null,
    activeThrowBox: null,
  };
  rebuildFighterBoxes(f);
  return f;
}

function createAssistSlotState(ownerId: FighterId, assistId: AssistId | null): AssistSlotState {
  const spec = assistId ? getAssistSpec(assistId) : null;
  return {
    ownerId,
    assistId,
    phase: 'STANDBY',
    phaseTick: 0,
    activeMoveIdx: 0,
    lastMoveIdx: null,
    cooldownRemaining: 0,
    cooldownMax: spec ? spec.cooldownTicks : 0,
    xFx: 0,
    yFx: 0,
    vxFx: 0,
    vyFx: 0,
    x: 0,
    y: 0,
    prevX: 0,
    prevY: 0,
    facing: ownerId === 0 ? 1 : -1,
    hitstopTicks: 0,
    armorHits: 0,
    hasContacted: false,
    isInterrupted: false,
    isCrossoverFollowup: false,
    buffApplied: false,
    callBufferTicks: 0,
    hitGroupsUsedMask: 0,
    activeHitboxWorld: { x: 0, y: 0, w: 0, h: 0 },
    hasActiveHitbox: false,
    activeHurtboxWorld: { x: 0, y: 0, w: 0, h: 0 },
    hasActiveHurtbox: false,
  };
}

function resetAssistSlotInPlace(slot: AssistSlotState): void {
  const spec = slot.assistId ? getAssistSpec(slot.assistId) : null;
  slot.phase = 'STANDBY';
  slot.phaseTick = 0;
  slot.activeMoveIdx = 0;
  slot.lastMoveIdx = null;
  slot.cooldownRemaining = 0;
  slot.cooldownMax = spec ? spec.cooldownTicks : 0;
  slot.xFx = 0;
  slot.yFx = 0;
  slot.vxFx = 0;
  slot.vyFx = 0;
  slot.x = 0;
  slot.y = 0;
  slot.prevX = 0;
  slot.prevY = 0;
  slot.facing = slot.ownerId === 0 ? 1 : -1;
  slot.hitstopTicks = 0;
  slot.armorHits = 0;
  slot.hasContacted = false;
  slot.isInterrupted = false;
  slot.isCrossoverFollowup = false;
  slot.isGuardCancel = false;
  slot.counterCallRefunded = false;
  slot.buffApplied = false;
  slot.callBufferTicks = 0;
  slot.hitGroupsUsedMask = 0;
  slot.hasActiveHitbox = false;
  slot.hasActiveHurtbox = false;
}

function resolveRoundTicks(rules: FightRules): number {
  return Math.max(1, Math.round((rules.roundSeconds || ROUND_SECONDS) * SIM_HZ));
}

function applyStartingResources(f: FighterRuntime, rules: FightRules, keepHigher: boolean): void {
  const targetSuper =
    rules.startingSuperBars === 'infinite'
      ? MAX_METER
      : Math.min(MAX_METER, Math.max(0, (rules.startingSuperBars ?? 0) * 1000));
  const targetMax =
    rules.startingMaxPct === 100
      ? MAX_GAUGE_MAX
      : rules.startingMaxPct === 50
        ? Math.round(MAX_GAUGE_MAX / 2)
        : 0;
  f.meter = keepHigher ? Math.max(f.meter, targetSuper) : targetSuper;
  f.maxGauge = keepHigher ? Math.max(f.maxGauge ?? 0, targetMax) : targetMax;
}

export function createFightWorld(rules: FightRules, seed = 20261217): FightWorld {
  const mirror = rules.p1Char === rules.p2Char;
  const p1 = createFighterRuntime(0, rules.p1Char, false, false);
  const p2 = createFighterRuntime(1, rules.p2Char, rules.mode === '1p_cpu', mirror);
  applyStartingResources(p1, rules, false);
  applyStartingResources(p2, rules, false);

  return {
    rules: { ...rules },
    roundNumber: 1,
    roundPhase: 'INTRO',
    phaseTick: 0,
    roundTimerTicks: resolveRoundTicks(rules),
    worldTick: 0,
    realTick: 0,
    matchSeed: seed >>> 0,
    superFlash: {
      active: false,
      casterId: null,
      moveId: null,
      moveName: '',
      ticksRemaining: 0,
      superLevel: 2,
    },
    superCinematic: {
      active: false,
      casterId: null,
      victimId: null,
      characterId: null,
      tick: 0,
      duration: 0,
      superLevel: 2,
      casterWorldX: 0,
      targetWorldX: 0,
      facing: 1,
      comboScale: 1,
      nextHitIndex: 0,
      crossoverActive: false,
      crossoverAssistId: null,
      crossoverStartTick: 0,
      crossoverTriggered: false,
      crossoverPhaseTick: 0,
      crossoverHitStage: 0,
    },
    crossoverWindowOpen: [false, false],
    koSlowMo: {
      ticksRemaining: 0,
      accum: 0,
      winnerId: null,
      isPerfect: false,
      isTimeOver: false,
    },
    punishSlowMoTicks: 0,
    lastHitOutcome: null,
    fighters: [p1, p2],
    assists: [
      createAssistSlotState(0, rules.p1Assist ?? null),
      createAssistSlotState(1, rules.p2Assist ?? null),
    ],
    projectiles: [],
    slowZones: [],
    pushbackJobs: [],
    nextProjectileId: 1,
    roundWins: [0, 0],
    matchWinner: null,
    lastRoundWinner: null,
    camera: { x: 480, y: 0, shakeAmp: 0, shakeX: 0, shakeY: 0 },
    comboHud: [
      { count: 0, scalePct: 100, displayTicks: 0 },
      { count: 0, scalePct: 100, displayTicks: 0 },
    ],
    vfxEvents: [],
    audioEvents: [],
    rngState: seed >>> 0,
    ...(rules.mode === 'training'
      ? {
          trainingInputHistory: [],
          trainingConfig: { autoHeal: true, infiniteMeter: true },
        }
      : {}),
  };
}

function resetFighterForNewRound(
  f: FighterRuntime,
  keepMeter: boolean,
  bonusMeter: number
): void {
  const spec = getCharacterSpec(f.characterId);
  const startX = f.id === 0 ? 360 : 600;
  f.xFx = toFx(startX);
  f.yFx = 0;
  f.vxFx = 0;
  f.vyFx = 0;
  f.x = startX;
  f.y = 0;
  f.facing = f.id === 0 ? 1 : -1;
  f.jumpDir = 0;
  f.hp = spec.hp;
  f.guard = spec.guardMax;
  f.guardRegenDelay = 0;
  f.meter = Math.min(MAX_METER, (keepMeter ? f.meter : 0) + bonusMeter);
  f.state = 'IDLE';
  f.stateTick = 1;
  f.currentMoveId = null;
  f.currentMoveIsEX = false;
  f.currentMoveSuperLevel = 0;
  f.crossoverSuperActive = false;
  f.crossoverAssistId = null;
  f.currentMoveCrouchVariant = false;
  f.moveTick = 0;
  f.flashTick = 0;
  f.currentKeyframe = 1;
  f.currentAnimPhase = undefined;
  f.skipStartupDrawings = false;
  f.hasContacted = false;
  f.hitGroupsUsed.clear();
  f.hitstunTicks = 0;
  f.blockstunTicks = 0;
  f.hitstopTicks = 0;
  f.hitShakeOffset = 0;
  f.hitShakeAmp = 0;
  f.hitZone = undefined;
  f.guardCrushTicks = 0;
  f.isCrouchHeld = false;
  f.guardGraceTicks = 0;
  f.lastGuardPosture = null;
  f.knockdownPhaseTick = 0;
  f.isHardKnockdown = false;
  f.juggleCount = 0;
  f.wallBounceUsed = false;
  f.comboChainCount = 0;
  f.comboRankUsed = 0;
  f.exCancelUsedInCombo = false;
  f.maxModeTicks = 0;
  f.maxGauge = Math.min(MAX_GAUGE_MAX, Math.round((f.maxGauge ?? 0) * 0.5));
  f.tcStepIndex = 0;
  f.tcUsedInComboMask = 0;
  f.currentTcDmgScale = 1;
  f.currentTcMeterScale = 1;
  f.currentTcRouteStep = null;
  f.chargeBackTicks = 0;
  f.chargeReadyRatio = 0;
  f.comboCountOnMe = 0;
  f.comboMoveIndexOnMe = 0;
  f.comboScaleOnMe = 1.0;
  f.comboStarterIsLight = false;
  f.slowTimer = 0;
  f.wallBonusActive = false;
  f.superArmorHits = 0;
  f.customVars.fill(0);
  f.zoneBuffTicks = 0;
  f.throwTargetId = null;
  f.throwTechTimer = 0;
  f.throwImpactTick = 0;
  f.throwImpactApplied = false;
  f.postStunThrowProtectTicks = 0;
  f.postWakeupThrowProtectTicks = 0;
  rebuildFighterBoxes(f);
}

function isCrouchingState(f: FighterRuntime): boolean {
  if (f.state === 'CROUCH' || f.state === 'GUARD_CROUCH') return true;
  if (f.state === 'GUARD_STUN' && f.isCrouchHeld) return true;
  if (isCrouchNormal(f.currentMoveId) || f.currentMoveCrouchVariant) return true;
  return false;
}

function isMoveInState(state: FighterActionState): boolean {
  return (
    state === 'ATTACK' ||
    state === 'SPECIAL' ||
    state === 'EX_SPECIAL' ||
    state === 'SUPER' ||
    state === 'THROW_STARTUP' ||
    state === 'THROW_WHIFF' ||
    state === 'COUNTER_STRIKE'
  );
}

function isAttackActiveState(f: FighterRuntime): boolean {
  return (
    Boolean(f.currentMoveId) &&
    (isMoveInState(f.state) || (f.state === 'AIRBORNE' && isAirNormal(f.currentMoveId)))
  );
}

const ROLL_TICKS = 22;
const ROLL_INVULN_END = 15;
const ROLL_FWD_DIST = 148;
const ROLL_BACK_DIST = 128;

function isActionableGroundState(state: FighterActionState): boolean {
  return (
    state === 'IDLE' ||
    state === 'WALK_FWD' ||
    state === 'WALK_BACK' ||
    state === 'CROUCH' ||
    state === 'GUARD_STAND' ||
    state === 'GUARD_CROUCH'
  );
}

function isGuardableState(f: FighterRuntime): boolean {
  const wakeupDur = f.isHardKnockdown ? 14 : 10;
  // Tripguard: air-normal whiff landing lag cannot block low sweeps/punishes
  const landingTripguard = f.state === 'LANDING' && f.currentMoveId !== null && !f.hasContacted;
  return (
    f.yFx === 0 &&
    !landingTripguard &&
    (f.state === 'IDLE' ||
      f.state === 'WALK_FWD' ||
      f.state === 'WALK_BACK' ||
      f.state === 'LANDING' ||
      f.state === 'CROUCH' ||
      f.state === 'GUARD_STAND' ||
      f.state === 'GUARD_CROUCH' ||
      f.state === 'GUARD_STUN' ||
      (f.state === 'WAKEUP' && f.knockdownPhaseTick >= wakeupDur - 1))
  );
}

function hasInvuln(f: FighterRuntime, flag: InvulnFlag): boolean {
  if (f.state === 'COUNTER_STANCE') return false;
  const spec = getCharacterSpec(f.characterId);
  const wakeupInvulnEnd = f.isHardKnockdown ? 13 : 9;
  if (f.state === 'WAKEUP' && f.knockdownPhaseTick <= wakeupInvulnEnd) return true;
  if (f.state === 'COUNTER_STRIKE' && f.moveTick <= 8) return true;
  if (f.state === 'DASH_BACK' && f.stateTick <= spec.mobility.dashBack.invulnTicks + 1) return true;
  if ((f.state === 'ROLL_FWD' || f.state === 'ROLL_BACK') && f.stateTick <= ROLL_INVULN_END) {
    return flag === 'strike' || flag === 'projectile';
  }
  if (f.state === 'SUPER' && f.currentMoveId === 'M10') {
    const m10 = spec.moves.M10;
    const totalElapsed = f.flashTick > 0 ? f.flashTick : m10.flash + f.moveTick;
    if (m10.invuln && totalElapsed >= m10.invuln.ticks[0] && totalElapsed <= m10.invuln.ticks[1]) {
      return true;
    }
  }
  if (isMoveInState(f.state) && f.currentMoveId) {
    const move = spec.moves[f.currentMoveId];
    if (move.invuln) {
      const range = f.currentMoveIsEX && move.invuln.exTicks ? move.invuln.exTicks : move.invuln.ticks;
      if (f.moveTick >= range[0] && f.moveTick <= range[1]) {
        if (move.invuln.flags.includes('full')) return true;
        if (move.invuln.flags.includes(flag)) return true;
        if (flag === 'throw' && f.currentMoveIsEX && move.invuln.throwInvuln) return true;
      }
    }
  }
  return false;
}

function resolveMoveLocalHitbox(move: MoveSpec): Rect {
  let boxY = move.level === 'L' ? 4 : 34;
  let boxH = move.level === 'L' ? 22 : 34;
  let boxX = 12;
  let boxW = Math.max(24, move.reach - 12);

  if (move.hitboxOverride) {
    boxX = move.hitboxOverride.x;
    boxY = move.hitboxOverride.y;
    boxW = move.hitboxOverride.w;
    boxH = move.hitboxOverride.h;
  }

  if (move.kind === 'DP' && !move.hitboxOverride) {
    boxX = 6;
    boxW = Math.max(36, move.reach - 6);
    boxY = 24;
    boxH = 56;
  } else if (move.kind === 'S' && !move.hitboxOverride) {
    boxX = -30;
    boxW = 200;
    boxY = 8;
    boxH = 84;
  }

  return { x: boxX, y: boxY, w: boxW, h: boxH };
}

function rebuildFighterBoxes(f: FighterRuntime): void {
  const spec = getCharacterSpec(f.characterId);
  const hb = spec.hurtbox;
  const crouch = isCrouchingState(f);
  const rolling = f.state === 'ROLL_FWD' || f.state === 'ROLL_BACK';
  const airborne = f.yFx > 0;
  const pbH = Math.round(hb.h * 0.9 * (crouch ? 0.62 : 1));

  // Pushbox (disabled while airborne or rolling so evasive roll passes cleanly through opponent)
  f.activePushbox = {
    x: f.x - Math.floor(hb.push / 2),
    y: f.y,
    w: rolling ? 0 : hb.push,
    h: airborne || rolling ? 0 : pbH,
  };

  // Hurtboxes (legs -> body -> head, stacked bottom-up)
  let hScale = 1.0;
  if (rolling) hScale = 0.56;
  else if (crouch) hScale = 0.62;
  else if (airborne) hScale = 0.85;

  if (f.currentMoveId && isMoveInState(f.state)) {
    const move = spec.moves[f.currentMoveId];
    if (move.lowProfile && f.moveTick >= move.lowProfile.ticks[0] && f.moveTick <= move.lowProfile.ticks[1]) {
      hScale = move.lowProfile.heightScale;
    }
  }

  const legsH = Math.round(hb.legs[1] * hScale);
  const bodyH = Math.round(hb.body[1] * hScale);
  const headH = Math.round(hb.head[1] * hScale);

  const hurtboxes: HurtboxDef[] = [
    {
      part: 'legs',
      rect: { x: f.x - Math.floor(hb.legs[0] / 2), y: f.y, w: hb.legs[0], h: legsH },
    },
    {
      part: 'body',
      rect: { x: f.x - Math.floor(hb.body[0] / 2), y: f.y + legsH, w: hb.body[0], h: bodyH },
    },
    {
      part: 'head',
      rect: {
        x: f.x - Math.floor(hb.head[0] / 2),
        y: Math.max(f.y, f.y + legsH + bodyH),
        w: hb.head[0],
        h: headH,
      },
    },
  ];

  f.activeHurtboxes = hurtboxes;
    if (f.currentMoveId && isMoveInState(f.state)) {
      const activeMove = getEffectiveMoveSpec(f, spec.moves[f.currentMoveId]);
      const inActivePhase =
        f.moveTick >= activeMove.startup && f.moveTick <= activeMove.startup + activeMove.active - 1;
      const inWhiffRecovery =
        !f.hasContacted &&
        f.moveTick >= activeMove.startup + activeMove.active &&
        f.moveTick <= activeMove.startup + activeMove.active + Math.ceil(activeMove.recovery * 0.65);
      if (
        (inActivePhase || inWhiffRecovery) &&
        activeMove.reach > 0 &&
        activeMove.kind !== 'P'
      ) {
        const hbLocal = resolveMoveLocalHitbox(activeMove);
        const limbH = Math.max(20, Math.min(28, hbLocal.h));
        const limbY = Math.max(0, hbLocal.y + Math.floor((hbLocal.h - limbH) / 2));
        if (hbLocal.x < 0) {
          // Bidirectional attacks (e.g. a split kick) extend limb hurtbox both ways
          const frontEnd = hbLocal.x + hbLocal.w;
          const backStart = hbLocal.x;
          f.activeHurtboxes.push({
            part: 'limb',
            rect: worldRect(f.x, f.y, f.facing, { x: backStart, y: limbY, w: Math.max(16, frontEnd - backStart), h: limbH }),
          });
        } else {
          const limbStart = Math.max(hbLocal.x, Math.round(activeMove.reach * 0.4));
          const limbEnd = Math.max(limbStart + 12, Math.max(activeMove.reach, hbLocal.x + hbLocal.w));
          f.activeHurtboxes.push({
            part: 'limb',
            rect: worldRect(f.x, f.y, f.facing, { x: limbStart, y: limbY, w: limbEnd - limbStart, h: limbH }),
          });
        }
      }
    }

  // Hitboxes, Proximity Guard, Throw Box
  f.activeHitboxes = [];
  f.activeProximityGuard = null;
  f.activeThrowBox = null;

  if (!isAttackActiveState(f) || !f.currentMoveId) return;
  const move = getEffectiveMoveSpec(f, spec.moves[f.currentMoveId]);

  // Throw box during active ticks of M5 / M11
  if (move.kind === 'T' && f.state === 'THROW_STARTUP' && move.throwBoxExtension) {
    const ext = move.throwBoxExtension;
    const tbLocal: Rect = { x: Math.floor(hb.push / 2), y: legsH, w: ext, h: bodyH };
    f.activeThrowBox = worldRect(f.x, f.y, f.facing, tbLocal);
    return;
  }

  if (f.state === 'COUNTER_STRIKE' && f.currentMoveId === 'M12') {
    const move = spec.moves.M12;
    if (f.moveTick >= 3 && f.moveTick <= 10) {
      f.activeHitboxes.push({
        hitGroup: 1,
        startTick: 3,
        endTick: 10,
        rect: worldRect(f.x, f.y, f.facing, { x: 8, y: 20, w: move.reach, h: 52 }),
        guardLevel: 'H',
        strength: 'heavy',
        damage: move.damage,
        chip: 0,
        guardDamage: move.guardDamage,
        meterGainHit: move.meterGain,
        meterGainBlock: Math.round(move.meterGain * 0.5),
        hitstun: move.hitstun ?? 28,
        blockstun: 16,
        pushbackHit: move.pushbackHit ?? 24,
        pushbackBlock: move.pushbackBlock ?? 16,
        onHit: 'hardKnockdown',
        launch: { vx: 4.8, vy: 5.8 },
        juggle: move.juggle,
      });
    }
    return;
  }

  // Compute local strike hitbox geometry
  const resolvedLocal = resolveMoveLocalHitbox(move);
  let boxX = resolvedLocal.x;
  let boxY = resolvedLocal.y;
  let boxW = resolvedLocal.w;
  let boxH = resolvedLocal.h;

  // Proximity Guard during startup + active
  const lastActiveTick = move.startup + move.active - 1;
  if (f.moveTick >= 1 && f.moveTick <= lastActiveTick) {
    const pgLocal: Rect = {
      x: boxX,
      y: Math.max(0, boxY - 16),
      w: boxW + 48,
      h: boxH + 32,
    };
    f.activeProximityGuard = worldRect(f.x, f.y, f.facing, pgLocal);
  }

  // Build HitWindows if this is a melee/rush/DP/Super move (projectiles spawn ProjectileRuntime)
  if (
    move.kind === 'P'
  ) {
    return;
  }

  let hitTicks = move.hitTicks ?? [];
  let hitsArr = move.hits;
  let activeEnd = move.startup + move.active - 1;
  const exDsl = f.currentMoveIsEX ? packRegistry.getMoveDsl(f.characterId, move.id)?.exOverride : undefined;
  if (exDsl?.hitTicks) {
    hitTicks = exDsl.hitTicks;
    if (exDsl.hits) hitsArr = exDsl.hits;
    activeEnd = Math.max(activeEnd, hitTicks[hitTicks.length - 1] + 2);
  }
  if (hitTicks.length === 0) return;

  const isMulti = hitTicks.length > 1;
  for (let k = 0; k < hitTicks.length; k++) {
    const startT = hitTicks[k];
    const endT =
      k < hitTicks.length - 1
        ? hitTicks[k + 1] - 1
        : activeEnd;
    if (f.moveTick >= startT && f.moveTick <= endT) {
      let strength = getStrengthForMove(move, f.currentMoveIsEX, k, hitTicks.length);
      const isFinal = k === hitTicks.length - 1;
      if (isFinal && f.currentTcRouteStep && strength === 'medium') {
        strength = 'heavy';
      }
      const rawHitDmg =
        move.kind === 'S'
          ? Math.round((hitsArr[k] ?? move.damage) * getSuperLevelDmgMult(f.currentMoveSuperLevel))
          : f.currentMoveIsEX && exDsl?.damage !== undefined && !exDsl.hits
            ? Math.round(exDsl.damage / Math.max(1, hitTicks.length))
            : hitsArr[k] ?? move.damage;
      const dmg = Math.max(1, Math.round(rawHitDmg * (f.currentTcDmgScale ?? 1)));
      let hitstun = isFinal
        ? move.hitstun ?? 18
        : move.nonFinalHitstun[k] ?? 12;
      let blockstun = isFinal
        ? move.blockstun ?? 14
        : Math.max(6, (move.blockstun ?? 14) - 4);
      let pbHit = isFinal ? move.pushbackHit ?? 8 : Math.min(4, move.pushbackHit ?? 4);
      const pbBlk = isFinal ? move.pushbackBlock ?? 10 : Math.min(5, move.pushbackBlock ?? 5);
      let onHit: OnHitBehavior = isFinal
        ? move.onHit ?? 'stand'
        : move.kind === 'DP'
          ? 'launch'
          : 'stand';
      if (isFinal && f.currentTcRouteStep) {
        onHit = f.currentTcRouteStep.onFinalHit ?? onHit;
        if (f.currentTcRouteStep.finalBlockAdv !== undefined) {
          blockstun = Math.max(8, (move.active - 1 + move.recovery) + f.currentTcRouteStep.finalBlockAdv);
        }
        if (f.currentTcRouteStep.finalHitstun !== undefined) {
          hitstun = f.currentTcRouteStep.finalHitstun;
        } else if (onHit === 'stand') {
          hitstun = Math.max(hitstun, (move.active - 1 + move.recovery) + 6);
        }
      }
      if (isFinal && f.currentMoveIsEX) {
        if (exDsl?.onHit) onHit = exDsl.onHit;
        if (exDsl?.pushbackHit !== undefined) pbHit = exDsl.pushbackHit;
      }

      const hitTotal = hitTicks.length;
      const baseChipSrc = f.currentMoveIsEX && exDsl?.chipDamage !== undefined ? exDsl.chipDamage : move.chip;
      const baseChip = Math.floor(baseChipSrc / hitTotal);
      const chip = isFinal ? baseChipSrc - baseChip * (hitTotal - 1) : baseChip;
      const rawGd =
        f.currentMoveIsEX && exDsl?.guardDamage !== undefined
          ? exDsl.guardDamage
          : move.guardDamage;
      const baseGd = Math.floor(rawGd / hitTotal);
      const guardDamage = isFinal ? rawGd - baseGd * (hitTotal - 1) : baseGd;
      const effectiveMeterGain = f.currentMoveIsEX ? 0 : Math.round(move.meterGain * (f.currentTcMeterScale ?? 1));
      const baseMeter = Math.floor(effectiveMeterGain / hitTotal);
      const meterGainHit = isFinal ? effectiveMeterGain - baseMeter * (hitTotal - 1) : baseMeter;
      const meterGainBlock = Math.round(meterGainHit * 0.5);

      const rectWorld = worldRect(f.x, f.y, f.facing, { x: boxX, y: boxY, w: boxW, h: boxH });
      f.activeHitboxes.push({
        hitGroup: k + 1,
        startTick: startT,
        endTick: Math.max(startT, endT),
        rect: rectWorld,
        guardLevel: (move.level === '—' ? 'H' : move.level) as Exclude<GuardLevel, '—'>,
        strength,
        damage: dmg,
        chip,
        guardDamage,
        meterGainHit,
        meterGainBlock,
        hitstun,
        blockstun,
        pushbackHit: pbHit,
        pushbackBlock: pbBlk,
        onHit,
        launch:
          isFinal && f.currentMoveIsEX && exDsl?.launch
            ? exDsl.launch
            : onHit === 'launch' || move.kind === 'DP'
                  ? { vx: 1.5 + (f.currentMoveIsEX ? 1.0 : 0), vy: 7.0 + (f.currentMoveIsEX ? 1.0 : 0) }
                  : onHit === 'knockdown' || onHit === 'hardKnockdown' || onHit === 'wallBounce' || onHit === 'groundBounce'
                    ? { vx: 4.5, vy: 5.5 }
                    : undefined,
        juggle: isMulti && !isFinal ? { start: move.juggle?.start, add: 0, limit: move.juggle?.limit ?? 6 } : move.juggle,
      });
    }
  }
}

function getEffectiveMoveCost(cmd: ParsedCommand, inMaxMode = false): number {
  if (cmd.moveId === 'M10') {
    if (cmd.superLevel === 3) return MAX_SUPER_METER_COST;
    if (cmd.superLevel === 1) return SUPER_LV1_METER_COST;
    return SUPER_METER_COST;
  }
  if (cmd.isEX) return inMaxMode ? EX_MAX_MODE_COST : EX_METER_COST;
  return 0;
}

function findTargetComboMatch(
  f: FighterRuntime,
  nextMoveId: MoveId
): { routeIdx: number; stepIdx: number; step: TargetComboStep; isFinal: boolean } | null {
  if (!f.currentMoveId || !f.hasContacted) return null;
  const spec = getCharacterSpec(f.characterId);
  const routes = spec.targetCombos;
  if (!routes) return null;
  const curId = f.currentMoveId;
  const curMove = spec.moves[curId];
  const stepIdx = f.tcStepIndex ?? 0;
  for (let rIdx = 0; rIdx < routes.length; rIdx++) {
    const route = routes[rIdx];
    if (((f.tcUsedInComboMask ?? 0) & (1 << rIdx)) !== 0) continue;
    const step = route.steps[stepIdx];
    if (!step || step.from !== curId || step.to !== nextMoveId) continue;
    if (step.requireContact && !f.hasContacted) continue;
    const winStart = step.cancelWindow ? step.cancelWindow[0] : curMove.startup;
    const winEnd = step.cancelWindow
      ? step.cancelWindow[1]
      : Math.max(curMove.startup + curMove.active - 1 + 4, curMove.cancelWindow?.[1] ?? 0);
    if (f.moveTick >= winStart && f.moveTick <= winEnd) {
      return { routeIdx: rIdx, stepIdx, step, isFinal: stepIdx === route.steps.length - 1 };
    }
  }
  return null;
}

function canCancelCurrentMove(f: FighterRuntime, cmd: ParsedCommand): boolean {
  if (!f.currentMoveId) return false;
  const spec = getCharacterSpec(f.characterId);
  const curMove = spec.moves[f.currentMoveId];
  if (curMove.kind === 'T') return false;

  // M6/M14P Projectile Super-Cancel: allow canceling M6 -> M10 after projectile fires
  if (
    curMove.kind === 'P' &&
    !f.currentMoveIsEX &&
    cmd.moveId === 'M10' &&
    curMove.cancel.includes('SU') &&
    curMove.cancelWindow &&
    f.moveTick >= curMove.startup &&
    f.moveTick <= curMove.cancelWindow[1]
  ) {
    return true;
  }

  if (!f.hasContacted) return false;

  // Air normals cancel upon landing into ground normals/specials
  if (isAirNormal(f.currentMoveId) && f.state === 'LANDING') {
    return getMoveRank(cmd.moveId, cmd.isEX) >= 1 && !cmd.isThrow;
  }

  if (cmd.isThrow) return false;

  // Target Combo strict unidirectional route check (requires contact)
  if (!cmd.isEX && cmd.moveId !== 'M10' && findTargetComboMatch(f, cmd.moveId)) {
    return true;
  }

  if (!curMove.cancelWindow) return false;
  if (f.moveTick < curMove.cancelWindow[0] || f.moveTick > curMove.cancelWindow[1]) return false;

  const targetRank = getMoveRank(cmd.moveId, cmd.isEX);
  const curRank = getMoveRank(f.currentMoveId, f.currentMoveIsEX);
  const allowedCancels = f.currentTcRouteStep?.finalCancel ?? curMove.cancel;

  // 6-button Target Chain: 1(Light) -> 2(Medium) -> 3(Heavy) -> 4(Special) -> 5(EX) -> 6(Super)
  let requiredTag: CancelTag | null = null;
  if (targetRank === 6) requiredTag = 'SU';
  else if (targetRank === 5) {
    if (curRank === 4) {
      if (f.exCancelUsedInCombo) return false;
      requiredTag = 'EC';
    } else {
      requiredTag = 'SC';
    }
  } else if (targetRank === 4) requiredTag = 'SC';
  else if (targetRank >= 1 && targetRank <= 3) requiredTag = 'CH';

  if (!requiredTag || !allowedCancels.includes(requiredTag)) return false;

  if (requiredTag === 'CH') {
    if (targetRank === 1) {
      // Light chain max 3 total lights
      if (curRank > 1 || f.comboChainCount >= 3) return false;
      return true;
    }
    return targetRank > curRank;
  }

  // Cannot cancel into same or lower rank unless EC from special -> EX
  if (targetRank <= curRank && requiredTag !== 'EC') return false;
  return true;
}

function startMove(
  world: FightWorld,
  f: FighterRuntime,
  cmd: ParsedCommand,
  isCancel: boolean
): void {
  const spec = getCharacterSpec(f.characterId);
  let moveId = cmd.moveId;
  let isEX = cmd.isEX;
  let superLevel = cmd.superLevel;

  // Auto-face opponent on fresh grounded move startup so side-switches never whiff backwards
  if (!isCancel && f.yFx === 0 && f.state !== 'AIRBORNE' && spec.moves[moveId]?.kind !== 'T') {
    const opp = world.fighters[1 - f.id];
    if (opp && opp.x !== f.x) {
      f.facing = opp.x >= f.x ? 1 : -1;
    }
  }

  // Guard disabled v2.1 placeholder moves
  if (spec.moves[moveId]?.disabled) {
    moveId = '5HK';
    isEX = false;
    superLevel = 0;
  }

  // Pay meter (fallback cleanly across Lv3 -> Lv2 -> Lv1 -> M6 if insufficient)
  const cost = getEffectiveMoveCost({ ...cmd, moveId, isEX, superLevel }, (f.maxModeTicks ?? 0) > 0);
  if (cost > f.meter) {
    if (moveId === 'M10' && f.meter >= SUPER_METER_COST) {
      superLevel = 2;
      f.meter -= SUPER_METER_COST;
    } else if (moveId === 'M10' && f.meter >= SUPER_LV1_METER_COST) {
      superLevel = 1;
      f.meter -= SUPER_LV1_METER_COST;
    } else if (moveId === 'M10') {
      moveId = 'M6';
      superLevel = 0;
      isEX = false;
    } else {
      isEX = false;
    }
  } else {
    f.meter -= cost;
  }

  const move = spec.moves[moveId];
  const prevRank = f.currentMoveId ? getMoveRank(f.currentMoveId, f.currentMoveIsEX) : 0;
  const nextRank = getMoveRank(moveId, isEX);
  const tcMatch = isCancel && !isEX && moveId !== 'M10' ? findTargetComboMatch(f, moveId) : null;

  if (!isCancel) {
    f.comboChainCount = nextRank === 1 ? 1 : 0;
    f.exCancelUsedInCombo = false;
    f.tcStepIndex = 0;
    f.tcUsedInComboMask = 0;
    f.currentTcDmgScale = 1;
    f.currentTcMeterScale = 1;
    f.currentTcRouteStep = null;
  } else {
    if (nextRank === 1) f.comboChainCount++;
    if (prevRank === 4 && nextRank === 5) f.exCancelUsedInCombo = true;
    if (tcMatch) {
      f.tcStepIndex = tcMatch.stepIdx + 1;
      if (tcMatch.isFinal) {
        f.tcUsedInComboMask = (f.tcUsedInComboMask ?? 0) | (1 << tcMatch.routeIdx);
      }
      f.currentTcDmgScale = tcMatch.step.dmgScale ?? 0.88;
      f.currentTcMeterScale = tcMatch.step.meterScale ?? 0.5;
      f.currentTcRouteStep = tcMatch.isFinal ? tcMatch.step : null;
    } else {
      f.tcStepIndex = 0;
      f.currentTcDmgScale = 1;
      f.currentTcMeterScale = 1;
      f.currentTcRouteStep = null;
    }
    if (nextRank < 6) {
      world.vfxEvents.push({
        type: 'cancel_flash',
        fighterId: f.id,
        kind: nextRank >= 4 ? 'sc' : 'tc',
        x: f.x + f.facing * 18,
        y: f.y + 46,
      });
      emitAudio(world, 'cancel_flash', f.x, { volume: 0.65 });
    }
  }

  f.currentMoveId = moveId;
  f.currentMoveIsEX = isEX;
  f.currentMoveSuperLevel = superLevel;
  f.crossoverSuperActive = false;
  f.crossoverAssistId = null;
  f.currentMoveInputMethod = cmd.inputMethod;
  f.currentMoveCrouchVariant = cmd.crouchVariant;
  f.currentMoveStrength = cmd.strengthButton;
  f.moveTick = 1;
  f.flashTick = 0;
  f.skipStartupDrawings = isCancel;
  f.hasContacted = false;
  f.hitGroupsUsed.clear();
  f.wallBonusActive = false;
  const startDsl = packRegistry.getMoveDsl(f.characterId, moveId);
  f.superArmorHits = 0;
  if (
    isEX &&
    startDsl?.exOverride?.armorHits &&
    (!startDsl.exOverride.armorWindow || (1 >= startDsl.exOverride.armorWindow[0] && 1 <= startDsl.exOverride.armorWindow[1]))
  ) {
    f.superArmorHits = startDsl.exOverride.armorHits;
  }
  const startBehavior = packRegistry.getFighterBehavior(f.characterId);
  if (startBehavior?.onMoveStart) {
    startBehavior.onMoveStart(makeBehaviorContext(world, f), moveId, isEX);
  }
  f.vxFx = 0;

  if (moveId === 'M12') {
    f.state = 'COUNTER_STANCE';
    {
      emitAudio(world, 'dash', f.x, { pitchScale: 1.3 });
    }
  } else if (move.kind === 'T') {
    f.state = 'THROW_STARTUP';
    // Reach toward the opponent; a back throw turns around once the grab connects
    f.throwDir = cmd.throwDirection;
  } else if (move.kind === 'S') {
    f.state = 'SUPER';
    f.flashTick = 1;
    f.moveTick = 0; // Startup begins after 22f Flash!
    const flashLevel: 1 | 2 | 3 = superLevel === 3 ? 3 : superLevel === 1 ? 1 : 2;
    world.superFlash = {
      active: true,
      casterId: f.id,
      moveId,
      moveName: move.name,
      ticksRemaining: SUPER_FLASH_TICKS,
      superLevel: flashLevel,
    };
    world.roundPhase = 'SUPER_FLASH';
    world.vfxEvents.push({
      type: 'super_flash',
      casterId: f.id,
      characterId: f.characterId,
      moveName: move.name,
      superLevel: flashLevel,
    });
    emitAudio(world, 'super_flash', f.x);
    // Hit-confirm cinematic supers play their callout voice on actual hit lock-in (not on whiff/block!).
    if (!isCinematicHitConfirmSuper(f.characterId)) {
      emitAudio(world, `voice_super_${f.characterId}` as AudioEvent['type'], f.x, { volume: 1.0 });
    }
  } else if (isEX) {
    f.state = 'EX_SPECIAL';
    emitAudio(world, 'ex_flash', f.x);
    world.vfxEvents.push({
      type: 'afterimage',
      fighterId: f.id,
      color: '#FACC15',
      isEX: true,
      x: f.x,
      y: f.y,
      facing: f.facing,
      keyframe: 1,
    });
  } else if (move.kind === 'N') {
    f.state = 'ATTACK';
  } else {
    f.state = 'SPECIAL';
  }

  f.stateTick = 1;

  if (move.kind === 'R' || move.kind === 'DP') {
    world.vfxEvents.push({
      type: 'smear',
      fighterId: f.id,
      color: getCharColor(f.characterId),
      x: f.x,
      y: f.y,
      facing: f.facing,
    });
  }

  rebuildFighterBoxes(f);
}

function spawnProjectile(world: FightWorld, f: FighterRuntime, baseMove: MoveSpec): void {
  const move = getEffectiveMoveSpec(f, baseMove);
  const sp = move.spawnProjectile;
  if (!sp) return;
  const isEX = f.currentMoveIsEX;
  const spawnX = f.x + f.facing * 38;
  const spawnY = f.y + 46;
  let dmg = move.hits[0] ?? move.damage;
  if (isEX && move.id === 'M14P') dmg = Math.round(dmg * 1.25);
  emitAudio(world, 'attack_whoosh', f.x, { pitchScale: 1.15 });

  world.projectiles.push({
    id: world.nextProjectileId++,
    ownerId: f.id,
    moveId: move.id as 'M6' | 'M9' | 'M10' | 'M13',
    kind: sp.kind,
    tags: [sp.kind as ProjectileTag],
    durability: sp.durability,
    nullifies: [],
    nonClashing: false,
    xFx: toFx(spawnX),
    yFx: toFx(spawnY),
    x: spawnX,
    y: spawnY,
    prevX: spawnX,
    prevY: spawnY,
    vxFx: toFx(sp.vx * (isEX ? 1.15 : 1.0) * f.facing),
    vyFx: toFx(sp.vy ?? 0),
    spinTick: 0,
    width: sp.width,
    height: sp.height,
    lifeTicks: sp.lifeTicks,
    maxLifeTicks: sp.lifeTicks,
    hitstopTicks: 0,
    damage: dmg,
    chip: isEX ? Math.max(move.chip, 20) : move.chip,
    guardDamage: isEX ? Math.max(move.guardDamage, 115) : move.guardDamage,
    meterGain: isEX ? 0 : Math.round(move.meterGain),
    hitstun: (isEX ? Math.max(move.hitstun ?? 20, 24) : move.hitstun ?? 20),
    blockstun: (isEX ? Math.max(move.blockstun ?? 14, 18) : move.blockstun ?? 14),
    pushbackHit: move.pushbackHit ?? 10,
    pushbackBlock: move.pushbackBlock ?? 12,
    guardLevel: 'H',
    strength: isEX ? 'ex' : 'special',
    inputMethod: f.currentMoveInputMethod,
    isEX,
    hitUsers: new Set<FighterId>(),
    crossoverBonus: (move.id as string) === 'M10' && Boolean(f.crossoverSuperActive),
  });
}

function isInSlowZone(world: FightWorld, f: FighterRuntime): boolean {
  return world.slowZones.some((z) => z.ownerId !== f.id && f.x >= z.x && f.x <= z.x + z.width);
}

function stepFighterMotion(
  world: FightWorld,
  f: FighterRuntime,
  opponent: FighterRuntime,
  parser: MotionParser,
  rawRoll = false
): void {
  const spec = getCharacterSpec(f.characterId);
  const latest = parser.ring.getLatest();
  const absDir = latest ? latest.frame.absDir : 5;
  const relDir = toRelativeDir(absDir, f.facing);
  f.isCrouchHeld = isDownDir(absDir);

  if (f.guardGraceTicks > 0) f.guardGraceTicks--;
  if (f.yFx === 0 && isGuardableState(f) && isBackDir(relDir)) {
    const curPosture = isDownDir(absDir) ? 'crouch' : 'stand';
    if (f.lastGuardPosture !== null && f.lastGuardPosture !== curPosture) {
      f.guardGraceTicks = 2;
    }
    f.lastGuardPosture = curPosture;
  } else if (f.state !== 'GUARD_STUN') {
    f.lastGuardPosture = null;
  }

  if (f.slowTimer > 0) f.slowTimer--;
  if (f.zoneBuffTicks > 0) f.zoneBuffTicks--;
  if (f.postStunThrowProtectTicks > 0) f.postStunThrowProtectTicks--;
  if (f.postWakeupThrowProtectTicks > 0) f.postWakeupThrowProtectTicks--;

  // Guard gauge regen after 120 ticks without blocking (+2/tick)
  if (f.state !== 'GUARD_STUN' && f.state !== 'GUARD_CRUSH') {
    if (f.guardRegenDelay > 0) f.guardRegenDelay--;
    else if (f.guard < f.maxGuard) {
      f.guard = Math.min(f.maxGuard, f.guard + 2);
    }
  }

  // Handle non-actionable states
  if (f.state === 'HITSTUN') {
    if (f.hitstunTicks <= 0) {
      f.state = isDownDir(absDir) ? 'CROUCH' : 'IDLE';
      f.stateTick = 1;
      f.postStunThrowProtectTicks = 3;
      f.comboCountOnMe = 0;
      f.comboMoveIndexOnMe = 0;
      f.comboScaleOnMe = 1.0;
      f.comboStarterIsLight = false;
      f.crumpleTicks = 0;
      f.hitZone = undefined;
      if (opponent.x !== f.x) f.facing = opponent.x >= f.x ? 1 : -1;
    } else {
      f.stateTick++;
      f.hitstunTicks--;
      if (f.crumpleTicks && f.crumpleTicks > 0) f.crumpleTicks--;
      return;
    }
  }

  if (f.state === 'GUARD_STUN') {
    // Guard Cancel Roll (costs 1000 meter) to escape pressure / dodge projectiles
    if (rawRoll && f.meter >= EX_METER_COST) {
      const wantsBack = isBackDir(relDir);
      f.meter -= EX_METER_COST;
      f.blockstunTicks = 0;
      f.state = wantsBack ? 'ROLL_BACK' : 'ROLL_FWD';
      f.stateTick = 1;
      world.vfxEvents.push({
        type: 'cancel_flash',
        fighterId: f.id,
        kind: 'sc',
        x: f.x,
        y: f.y + 44,
      });
      world.vfxEvents.push({
        type: 'roll_dodge',
        fighterId: f.id,
        x: f.x,
        y: 0,
        facing: f.facing,
        dir: wantsBack ? -1 : 1,
        guardCancel: true,
      });
      emitAudio(world, 'ex_flash', f.x);
      return;
    }
    if (f.blockstunTicks <= 0) {
      f.state = isDownDir(absDir) ? 'CROUCH' : 'IDLE';
      f.stateTick = 1;
      f.postStunThrowProtectTicks = 3;
      if (opponent.x !== f.x) f.facing = opponent.x >= f.x ? 1 : -1;
    } else {
      f.stateTick++;
      f.blockstunTicks--;
      return;
    }
  }

  if (f.state === 'GUARD_CRUSH') {
    f.guardCrushTicks--;
    if (f.guardCrushTicks <= 0) {
      f.guard = Math.round(f.maxGuard * 0.5);
      f.state = 'IDLE';
      f.stateTick = 1;
      f.comboCountOnMe = 0;
      f.comboMoveIndexOnMe = 0;
      f.comboScaleOnMe = 1.0;
      f.comboStarterIsLight = false;
      f.crumpleTicks = 0;
      f.hitZone = undefined;
    }
    return;
  }

  if (f.state === 'THROW_TECH') {
    f.stateTick++;
    f.xFx += f.vxFx;
    if (f.stateTick >= 12) {
      f.vxFx = 0;
      f.state = 'IDLE';
      f.stateTick = 1;
    }
    return;
  }

  if (f.state === 'COUNTER_STANCE') {
    f.moveTick++;
    f.stateTick++;
    const maxStanceTick = 28;
    if (f.moveTick > maxStanceTick) {
      f.currentMoveId = null;
      f.state = isDownDir(absDir) ? 'CROUCH' : 'IDLE';
      f.stateTick = 1;
    }
    return;
  }

  if (f.state === 'THROW_EXEC') {
    f.stateTick++;
    if (f.throwTechTimer > 0) {
      f.throwTechTimer--;
    }
    if (!f.throwImpactApplied && f.throwCarryFx) stepThrowCarry(f, opponent);
    if (!f.throwImpactApplied && f.throwTargetId !== null && f.stateTick >= (f.throwImpactTick ?? 14)) {
      f.throwImpactApplied = true;
      applyThrowImpact(world, f, opponent);
    }
    if (f.stateTick >= f.throwSequenceTotalTicks) {
      f.currentMoveId = null;
      f.throwTargetId = null;
      f.throwImpactTick = 0;
      f.throwImpactApplied = false;
      f.state = 'IDLE';
      f.stateTick = 1;
    }
    return;
  }

  if (f.state === 'LAUNCHED' || f.state === 'KNOCKDOWN_FALL' || f.state === 'KO_FALL') {
    f.xFx += f.vxFx;
    const halfPush = toFx(spec.hurtbox.push / 2);
    const minXFx = halfPush;
    const maxXFx = toFx(STAGE_WIDTH) - halfPush;
    if (f.xFx < minXFx) {
      f.xFx = minXFx;
      if (f.vxFx < 0) f.vxFx = Math.trunc(-f.vxFx * 0.45);
    } else if (f.xFx > maxXFx) {
      f.xFx = maxXFx;
      if (f.vxFx > 0) f.vxFx = Math.trunc(-f.vxFx * 0.45);
    }

    f.yFx += f.vyFx;
    f.vyFx -= toFx(spec.mobility.gravity);
    if (f.yFx <= 0) {
      if (f.state === 'LAUNCHED' && f.groundBounceCount === 0 && Math.abs(f.vyFx) >= toFx(6.5)) {
        f.groundBounceCount = 1;
        f.yFx = 1;
        f.vyFx = toFx(7.2);
        f.vxFx = toFx(1.5 * Math.sign(f.vxFx || f.facing));
        world.vfxEvents.push({ type: 'ground_impact', fighterId: f.id, x: toPx(f.xFx), y: 0, heavy: true });
        world.vfxEvents.push({ type: 'dust', x: toPx(f.xFx), y: 0, facing: f.facing });
        emitAudio(world, 'knockdown_thud', toPx(f.xFx));
        triggerShake(world, 4);
        return;
      }
      const heavyImpact =
        f.groundBounceCount === 0 &&
        (f.state === 'KO_FALL' || f.isHardKnockdown || Math.abs(f.vyFx) >= toFx(4.5));
      if (heavyImpact) {
        // Phase 3 -> Phase 4: Ground Impact + Secondary Ground Bounce!
        f.groundBounceCount = 1;
        f.yFx = 1;
        f.vyFx = toFx(f.state === 'KO_FALL' ? 3.5 : 2.6);
        f.vxFx = Math.trunc(f.vxFx * 0.55);
        f.knockdownPhaseTick = 1;
        world.vfxEvents.push({
          type: 'ground_impact',
          fighterId: f.id,
          x: toPx(f.xFx),
          y: 0,
          heavy: f.state === 'KO_FALL' || f.isHardKnockdown,
        });
        world.vfxEvents.push({ type: 'dust', x: toPx(f.xFx), y: 0, facing: f.facing });
        emitAudio(world, 'knockdown_thud', toPx(f.xFx));
        triggerShake(world, f.state === 'KO_FALL' ? 5 : 3);
        return;
      }

      f.yFx = 0;
      f.vyFx = 0;
      f.vxFx = 0;
      f.groundBounceCount = 0;
      f.juggleCount = 0;
      f.wallBounceUsed = false;
      f.comboCountOnMe = 0;
      f.comboMoveIndexOnMe = 0;
      f.comboScaleOnMe = 1.0;
      f.comboStarterIsLight = false;
      f.hitZone = undefined;
      f.state = 'KNOCKDOWN_LIE';
      f.knockdownPhaseTick = 1;
      world.vfxEvents.push({
        type: 'ground_impact',
        fighterId: f.id,
        x: toPx(f.xFx),
        y: 0,
        heavy: false,
      });
      world.vfxEvents.push({ type: 'dust', x: toPx(f.xFx), y: 0, facing: f.facing });
      emitAudio(world, 'land', toPx(f.xFx));
    }
    return;
  }

  if (f.state === 'KNOCKDOWN_LIE') {
    f.knockdownPhaseTick++;
    // Hard knockdown (2HK/M5/M10) stays down 40t; soft knockdown auto-rises at 22t (or quick-rise 14..22t on input)
    const anyQuickInput =
      latest &&
      (latest.frame.pressed.LP ||
        latest.frame.pressed.MP ||
        latest.frame.pressed.HP ||
        latest.frame.pressed.LK ||
        latest.frame.pressed.MK ||
        latest.frame.pressed.HK ||
        isUpDir(absDir) ||
        isDownDir(absDir));
    const quickRiseReady = !f.isHardKnockdown && f.knockdownPhaseTick >= 14 && Boolean(anyQuickInput);
    const lieMax = f.isHardKnockdown ? 40 : 22;
    if (f.hp > 0 && (f.knockdownPhaseTick >= lieMax || quickRiseReady)) {
      f.state = 'WAKEUP';
      f.knockdownPhaseTick = 1;
      f.stateTick = 1;
    }
    return;
  }

  if (f.state === 'WAKEUP') {
    f.knockdownPhaseTick++;
    // Full wakeup invuln covers ticks 1..(wakeupDur-1); at wakeupDur transition & fall through immediately
    // so defender can block or execute reversal/jump on frame 1 without a meaty gap.
    const wakeupDur = f.isHardKnockdown ? 14 : 10;
    if (f.knockdownPhaseTick >= wakeupDur) {
      f.state = isDownDir(absDir) ? 'CROUCH' : 'IDLE';
      f.stateTick = 1;
      f.postWakeupThrowProtectTicks = 8;
      f.isHardKnockdown = false;
      if (opponent.x !== f.x) f.facing = opponent.x >= f.x ? 1 : -1;
    } else {
      return;
    }
  }

  if (f.state === 'ROLL_FWD' || f.state === 'ROLL_BACK') {
    const rollDir = f.state === 'ROLL_FWD' ? 1 : -1;
    const totalDist = f.state === 'ROLL_FWD' ? ROLL_FWD_DIST : ROLL_BACK_DIST;
    f.stateTick++;
    // Front-loaded ease-out speed curve so start feels snappy and end settles cleanly
    const tNorm = Math.min(1, f.stateTick / ROLL_TICKS);
    const speedMult = tNorm < 0.72 ? 1.18 : 0.54;
    const stepSpeed = (totalDist / ROLL_TICKS) * speedMult;
    const halfPush = toFx(spec.hurtbox.push / 2);
    f.xFx = Math.max(halfPush, Math.min(toFx(STAGE_WIDTH) - halfPush, f.xFx + toFx(stepSpeed * f.facing * rollDir)));
    if (f.stateTick === 2) {
      world.vfxEvents.push({ type: 'dust', x: f.x, y: 0, facing: (f.facing * rollDir) as 1 | -1 });
      emitAudio(world, 'dash', f.x, { pitchScale: 1.25 });
    }
    if (f.stateTick > ROLL_TICKS) {
      f.state = isDownDir(absDir) ? 'CROUCH' : 'IDLE';
      f.stateTick = 1;
      // Immediately face opponent upon finishing roll through/away
      if (opponent.x !== f.x) f.facing = opponent.x >= f.x ? 1 : -1;
    }
    return;
  }

  if (f.state === 'DASH_FWD') {
    f.stateTick++;
    const stepSpeed = spec.mobility.dashFwd.dist / spec.mobility.dashFwd.ticks;
    f.xFx += toFx(stepSpeed * f.facing);
    if (f.stateTick === 2) {
      world.vfxEvents.push({ type: 'dust', x: f.x, y: 0, facing: f.facing });
      emitAudio(world, 'dash', f.x);
    }
    // v4.0: Allow canceling DASH_FWD at 60%+ into attacks or jump
    if (f.stateTick >= Math.floor(spec.mobility.dashFwd.ticks * 0.6)) {
      const dashCmd = parser.consumeBestCommand(f.localTick);
      if (dashCmd) {
        startMove(world, f, dashCmd, false);
        return;
      }
      const dashJmp = parser.consumeJump(f.localTick);
      if (dashJmp) {
        f.state = 'PREJUMP';
        f.stateTick = 1;
        f.jumpDir = relDir === 9 ? 1 : relDir === 7 ? -1 : dashJmp.dir;
        return;
      }
    }
    if (f.stateTick > spec.mobility.dashFwd.ticks) {
      f.state = 'IDLE';
      f.stateTick = 1;
      if (opponent.x !== f.x) f.facing = opponent.x >= f.x ? 1 : -1;
    }
    return;
  }

  if (f.state === 'DASH_BACK') {
    f.stateTick++;
    const stepSpeed = spec.mobility.dashBack.dist / spec.mobility.dashBack.ticks;
    f.xFx -= toFx(stepSpeed * f.facing);
    if (f.stateTick === 2) {
      emitAudio(world, 'dash', f.x);
    }
    if (f.stateTick > spec.mobility.dashBack.ticks) {
      f.state = 'IDLE';
      f.stateTick = 1;
      if (opponent.x !== f.x) f.facing = opponent.x >= f.x ? 1 : -1;
    }
    return;
  }

  if (f.state === 'PREJUMP') {
    f.stateTick++;
    // Smooth diagonal jump (#65 §2): continuously latch relDir 7/9 during prejump ticks 1..4
    if (relDir === 9) f.jumpDir = 1;
    else if (relDir === 7) f.jumpDir = -1;

    if (f.stateTick > spec.mobility.prejump) {
      f.state = 'AIRBORNE';
      f.stateTick = 1;
      f.vyFx = toFx(spec.mobility.jumpVy0);
      if (f.jumpDir === 1) f.vxFx = toFx(spec.mobility.jumpFwd * f.facing);
      else if (f.jumpDir === -1) f.vxFx = toFx(-spec.mobility.jumpBack * f.facing);
      else f.vxFx = 0;
      f.jumpOriginSide = f.xFx <= opponent.xFx ? -1 : 1;
      f.yFx = 1; // airborne from tick 5
      emitAudio(world, 'jump', f.x);
    }
    return;
  }

  if (f.state === 'LANDING') {
    f.stateTick++;
    // Allow cancel of landing lag after air normal into ground move
    const buffered = parser.peekBestCommand(f.localTick);
    if (buffered && canCancelCurrentMove(f, buffered)) {
      parser.markCommandConsumed(buffered);
      startMove(world, f, buffered, true);
      return;
    }
    if (f.stateTick > spec.mobility.landingLag) {
      f.currentMoveId = null;
      f.state = isDownDir(absDir) ? 'CROUCH' : 'IDLE';
      f.stateTick = 1;
      if (opponent.x !== f.x) f.facing = opponent.x >= f.x ? 1 : -1;
    }
    return;
  }

  if (f.state === 'AIRBORNE') {
    // Check air attack input (jLP..jHK) if not already attacking in air
    if (!f.currentMoveId) {
      const cmd = parser.peekBestCommand(f.localTick);
      if (cmd && isAirNormal(cmd.moveId)) {
        parser.markCommandConsumed(cmd);
        f.currentMoveId = cmd.moveId;
        f.currentMoveIsEX = false;
        f.currentMoveSuperLevel = 0;
        f.currentMoveInputMethod = 'normal';
        f.currentMoveCrouchVariant = false;
        f.moveTick = 1;
        f.hasContacted = false;
        f.hitGroupsUsed.clear();
        maybeEmitAttackWhoosh(world, f, spec.moves[cmd.moveId]);
      }
    } else {
      f.moveTick++;
      const move = spec.moves[f.currentMoveId];
      if (f.moveTick > move.totalTicks) {
        f.currentMoveId = null;
      } else {
        maybeEmitAttackWhoosh(world, f, move);
      }
    }

    f.xFx += f.vxFx;
    f.yFx += f.vyFx;
    f.vyFx -= toFx(spec.mobility.gravity);
    f.stateTick++;

    if (f.yFx <= 0) {
      f.yFx = 0;
      f.vyFx = 0;
      f.vxFx = 0;
      f.state = 'LANDING';
      f.stateTick = 1;
      world.vfxEvents.push({ type: 'dust', x: f.x, y: 0, facing: f.facing });
      emitAudio(world, 'land', f.x);
    }
    return;
  }

  // Active move progression (ATTACK / SPECIAL / EX_SPECIAL / SUPER / THROW_STARTUP / THROW_WHIFF)
  if (isMoveInState(f.state) && f.currentMoveId) {
    const move = getEffectiveMoveSpec(f, spec.moves[f.currentMoveId]);

    // Kara Upgrade within ticks 1..2 of Light / Medium normal
    if (f.moveTick <= 2 && getMoveRank(f.currentMoveId, f.currentMoveIsEX) <= 2) {
      const kara = parser.peekBestCommand(f.localTick);
      if (kara && kara.priority >= 60) {
        parser.markCommandConsumed(kara);
        startMove(world, f, kara, false);
        return;
      }
    }

    // Cancel chain check
    const cancelCmd = parser.peekBestCommand(f.localTick);
    if (cancelCmd && canCancelCurrentMove(f, cancelCmd)) {
      parser.markCommandConsumed(cancelCmd);
      startMove(world, f, cancelCmd, true);
      return;
    }

    // Projectile spawns
    if (move.kind === 'P') {
      if (move.spawnProjectile) {
        const sp = move.spawnProjectile;
        const fireT = sp.fireTick ?? move.startup;
        if (f.moveTick === fireT) {
          spawnProjectile(world, f, move);
        }
      } else if (f.moveTick === move.startup) {
        spawnProjectile(world, f, move);
      }
    }

    // Data-driven v4.0 command normal & charge special armor window
    if (move.armorWindow) {
      if (f.moveTick === move.armorWindow[0]) f.superArmorHits = move.armorHits ?? 1;
      else if (f.moveTick === move.armorWindow[1] + 1) f.superArmorHits = 0;
    }

    // Data-driven v4.0 horizontal/arc motion displacement (6/4+P/K, M14P/M14K)
    if (move.motionDisplacement) {
      const md = move.motionDisplacement;
      if (f.moveTick >= md.startTick && f.moveTick <= md.endTick) {
        f.xFx += toFx(md.dxPerTick * f.facing);
        if (md.dyPeak && md.dyPeak > 0) {
          const span = Math.max(1, md.endTick - md.startTick);
          const u = (f.moveTick - md.startTick) / span;
          f.yFx = toFx(Math.round(Math.sin(u * Math.PI) * md.dyPeak));
        }
      } else if (md.dyPeak && md.dyPeak > 0 && f.moveTick === md.endTick + 1) {
        f.yFx = 0;
      }
    }
    if (move.chargeRequired && f.moveTick >= Math.max(1, move.startup - 6) && f.moveTick < move.startup && f.moveTick % 2 === 0) {
      world.vfxEvents.push({
        type: 'afterimage',
        fighterId: f.id,
        color: f.currentMoveIsEX ? '#FACC15' : '#38BDF8',
        isEX: f.currentMoveIsEX,
        x: f.x,
        y: f.y,
        facing: f.facing,
        keyframe: Math.max(1, f.currentKeyframe),
      });
    }

    // Counter Strike lunge during ticks 2..7
    if (f.state === 'COUNTER_STRIKE' && f.moveTick >= 2 && f.moveTick <= 7) {
      f.xFx += toFx(4.2 * f.facing);
    }

    // Rush forward movement (M8)
    if ((move.id === 'M8')) {
      const startMoveT = move.startup - 2;
      const endMoveT = move.startup + move.active - 1;
      if (f.moveTick >= startMoveT && f.moveTick <= endMoveT) {
        const dist =
          140;
        const mult =
          1.0;
        const dur = Math.max(1, endMoveT - startMoveT + 1);
        f.xFx += toFx(((dist * mult) / dur) * f.facing);
      }
    }

    // DP upward arc (M7)
    if (move.kind === 'DP') {
      const startAir = move.startup;
      const endAir = move.startup + move.active - 1;
      if (f.moveTick === startAir) {
        const wallMul = f.wallBonusActive ? 2.0 : 1.0;
        f.vxFx = toFx(2.2 * wallMul * f.facing);
          f.vyFx = toFx(5.2 * (f.wallBonusActive ? 1.25 : 1.0));
      }
      if (f.moveTick >= startAir && f.moveTick <= endAir + 10) {
        f.xFx += f.vxFx;
        f.yFx = Math.max(0, f.yFx + f.vyFx);
        f.vyFx -= toFx(0.36);
      } else if (f.yFx > 0) {
        f.yFx = Math.max(0, f.yFx + f.vyFx);
        f.vyFx -= toFx(0.5);
      }
    }

    // Hit-Confirm Cinematic M10 forward lunge dashes (stops at close contact so caster never overshoots)
    if (
      move.id === 'M10' &&
      !world.superCinematic.active &&
      !f.hasContacted &&
      isCinematicHitConfirmSuper(f.characterId) &&
      Math.abs(f.x - opponent.x) > 58
    ) {
      const maxLungeTick = 12;
      if (f.moveTick >= 1 && f.moveTick <= maxLungeTick) {
        const speed =
          6.0;
        const stepPx = Math.min(speed, Math.max(0, Math.abs(f.x - opponent.x) - 58));
        f.xFx += toFx(stepPx * f.facing);
      }
    }

    // Declarative DSL & Behavior Hook Runner
    const activeDsl = packRegistry.getMoveDsl(f.characterId, move.id);
    if (activeDsl) {
      if (f.currentMoveIsEX && activeDsl.exOverride?.armorWindow) {
        const [awStart, awEnd] = activeDsl.exOverride.armorWindow;
        if (f.moveTick === awStart) f.superArmorHits = activeDsl.exOverride.armorHits ?? 1;
        else if (f.moveTick === awEnd + 1) f.superArmorHits = 0;
      }
      if (activeDsl.onTickFx) {
        for (let i = 0; i < activeDsl.onTickFx.length; i++) {
          const fx = activeDsl.onTickFx[i];
          if (fx.tick !== f.moveTick) continue;
          if (fx.exOnly && !f.currentMoveIsEX) continue;
          if (fx.normalOnly && f.currentMoveIsEX) continue;
          if (fx.sfx) emitAudio(world, fx.sfx, f.x, { pitchScale: fx.sfxPitch, volume: fx.sfxVolume });
          if (fx.vfxClipId) {
            world.vfxEvents.push({
              type: 'pack_clip',
              clipId: fx.vfxClipId,
              x: f.x + f.facing * (fx.offsetX ?? 0),
              y: f.y + (fx.offsetY ?? 46),
              facing: f.facing,
              scale: fx.scale ?? 1,
            });
          }
          if (fx.shake) triggerShake(world, fx.shake);
          if (fx.armorSet !== undefined) f.superArmorHits = fx.armorSet;
          if (fx.vxSet !== undefined) f.vxFx = toFx(fx.vxSet * f.facing);
          if (fx.vySet !== undefined) f.vyFx = toFx(fx.vySet);
        }
      }
      if (activeDsl.projectileDsl) {
        const pDsl = activeDsl.projectileDsl;
        const spawnTicks =
          f.currentMoveIsEX && pDsl.exSpawnTicks
            ? pDsl.exSpawnTicks
            : [pDsl.spawnTick ?? move.startup];
        if (spawnTicks.includes(f.moveTick)) {
          const activeCount = pDsl.cap
            ? world.projectiles.reduce((n, p) => n + (p.ownerId === f.id && p.kind === pDsl.kind ? 1 : 0), 0)
            : 0;
          if (!pDsl.cap || activeCount < pDsl.cap) {
            const strength = f.currentMoveStrength ?? 'M';
            const variant = f.currentMoveIsEX
              ? pDsl.variants?.EX ?? pDsl.variants?.H ?? pDsl.variants?.M
              : pDsl.variants?.[strength] ?? pDsl.variants?.M ?? pDsl.variants?.L;
            if (variant) {
              const pMoveId = (
                move.id === 'M6' || move.id === 'M9' || move.id === 'M10' || move.id === 'M13' || move.id === 'M14P' || move.id === 'M14K'
                  ? move.id
                  : 'M6'
              ) as 'M6' | 'M9' | 'M10' | 'M13' | 'M14P' | 'M14K';
              spawnDslProjectileVariant(
                world,
                f,
                pMoveId,
                pDsl.kind,
                pDsl.tags ?? ['pellet'],
                variant,
                pDsl.offsetX ?? 38,
                pDsl.offsetY ?? 46,
                f.currentMoveIsEX,
                move.meterGain
              );
            }
          }
        }
      }
    }
    if (move.id === 'M10') {
      const superSpec = packRegistry.getFighterSuperSpec(f.characterId);
      if (superSpec?.mode === 'action' && superSpec.onStageSpawns) {
        for (let i = 0; i < superSpec.onStageSpawns.length; i++) {
          const sp = superSpec.onStageSpawns[i];
          if (sp.tick === f.moveTick) {
            spawnSuperStageProjectile(world, f, sp);
          }
        }
      }
    }
    const tickBehavior = packRegistry.getFighterBehavior(f.characterId);
    if (tickBehavior?.onMoveTick) {
      tickBehavior.onMoveTick(makeBehaviorContext(world, f), move.id, f.moveTick, f.currentMoveIsEX);
    }

    // EX afterimage trail
    if (f.currentMoveIsEX && f.moveTick % 2 === 0) {
      world.vfxEvents.push({
        type: 'afterimage',
        fighterId: f.id,
        color: '#FACC15',
        isEX: true,
        x: f.x,
        y: f.y,
        facing: f.facing,
        keyframe: f.currentKeyframe,
      });
    }

    maybeEmitAttackWhoosh(world, f, move);

    // Advance moveTick
    f.moveTick++;
    f.stateTick++;
    if (
      f.currentMoveIsEX &&
      activeDsl?.exOverride?.armorWindow &&
      f.moveTick > activeDsl.exOverride.armorWindow[1]
    ) {
      f.superArmorHits = 0;
    }

    // Throw whiff transition if THROW_STARTUP passes active without grabbing
    if (f.state === 'THROW_STARTUP' && f.moveTick > move.startup + move.active - 1) {
      f.state = 'THROW_WHIFF';
      emitAudio(world, 'throw_whiff', f.x);
    }

    const maxTick = move.kind === 'S' ? move.totalTicks - move.flash : move.totalTicks;
    if (f.moveTick > maxTick) {
      f.yFx = 0;
      f.vyFx = 0;
      f.vxFx = 0;
      f.currentMoveId = null;
      f.currentMoveIsEX = false;
      f.currentMoveSuperLevel = 0;
      f.currentMoveCrouchVariant = false;
      f.currentMoveStrength = undefined;
      f.currentTcDmgScale = 1;
      f.currentTcMeterScale = 1;
      f.currentTcRouteStep = null;
      f.superArmorHits = 0;
      f.state = isDownDir(absDir) ? 'CROUCH' : 'IDLE';
      f.stateTick = 1;
    } else {
      return;
    }
  }

  // Actionable ground states
  if (isActionableGroundState(f.state)) {
    // 0. LS / Shift Evasive Roll (invuln to strikes & projectiles ticks 1..15, crosses through opponent)
    if (rawRoll) {
      const wantsBack = isBackDir(relDir);
      f.state = wantsBack ? 'ROLL_BACK' : 'ROLL_FWD';
      f.stateTick = 1;
      world.vfxEvents.push({
        type: 'roll_dodge',
        fighterId: f.id,
        x: f.x,
        y: 0,
        facing: f.facing,
        dir: wantsBack ? -1 : 1,
      });
      return;
    }

    // 1. Buffered Attack / Special / Throw
    const cmd = parser.consumeBestCommand(f.localTick);
    if (cmd) {
      startMove(world, f, cmd, false);
      return;
    }

    // 2. Buffered Jump OR Held-Up Jump upon becoming actionable
    const jmp = parser.consumeJump(f.localTick);
    if (jmp) {
      f.state = 'PREJUMP';
      f.stateTick = 1;
      f.jumpDir = jmp.dir;
      if (relDir === 9) f.jumpDir = 1;
      else if (relDir === 7) f.jumpDir = -1;
      return;
    }
    if (isUpDir(absDir)) {
      f.state = 'PREJUMP';
      f.stateTick = 1;
      f.jumpDir = relDir === 9 ? 1 : relDir === 7 ? -1 : 0;
      return;
    }

    const underThreat = isFighterUnderAttackThreat(world, f, opponent);

    // 3. Double-tap Dash / Backdash (suppress DASH_BACK under threat so human blocking stays reliable!)
    const dash = parser.consumeDash(f.localTick);
    if (dash === 'fwd') {
      f.state = 'DASH_FWD';
      f.stateTick = 1;
      return;
    } else if (dash === 'back' && !underThreat) {
      f.state = 'DASH_BACK';
      f.stateTick = 1;
      return;
    }

    // 4. Proximity Guard check (holding back)
    if (underThreat && isBackDir(relDir)) {
      f.state = isDownDir(absDir) ? 'GUARD_CROUCH' : 'GUARD_STAND';
      f.stateTick++;
      return;
    }

    // 5. Crouch / Walk / Idle
    if (isDownDir(absDir)) {
      f.state = 'CROUCH';
      f.stateTick++;
    } else if (relDir === 6) {
      f.state = 'WALK_FWD';
      f.stateTick++;
      let spd = spec.mobility.walkFwd;
      if (f.slowTimer > 0) spd *= 0.8;
      if (f.zoneBuffTicks > 0) spd *= 1.08;
      if ((f.maxModeTicks ?? 0) > 0) spd *= MAX_MODE_SPEED_MULT;
      if (isInSlowZone(world, f)) spd *= 0.8;
      f.xFx += toFx(spd * f.facing);
    } else if (relDir === 4) {
      f.state = 'WALK_BACK';
      f.stateTick++;
      let spd = spec.mobility.walkBack;
      if (f.slowTimer > 0) spd *= 0.8;
      if ((f.maxModeTicks ?? 0) > 0) spd *= MAX_MODE_SPEED_MULT;
      if (isInSlowZone(world, f)) spd *= 0.8;
      f.xFx -= toFx(spd * f.facing);
    } else {
      f.state = 'IDLE';
      f.stateTick++;
    }
  }
}

function isFighterUnderAttackThreat(world: FightWorld, f: FighterRuntime, opponent: FighterRuntime): boolean {
  if (opponent.activeProximityGuard && rectsOverlap(f.activePushbox, opponent.activeProximityGuard)) {
    return true;
  }
  if (
    Math.abs(opponent.x - f.x) <= 175 &&
    (opponent.state === 'ATTACK' ||
      opponent.state === 'SPECIAL' ||
      opponent.state === 'EX_SPECIAL' ||
      opponent.state === 'SUPER' ||
      (opponent.state === 'AIRBORNE' && isAirNormal(opponent.currentMoveId)))
  ) {
    return true;
  }
  for (let i = 0; i < world.projectiles.length; i++) {
    const p = world.projectiles[i];
    if (p.ownerId !== f.id && p.durability > 0 && Math.abs(p.x - f.x) <= p.width + 88) {
      return true;
    }
  }
  return false;
}

function resolvePushboxesAndWalls(world: FightWorld): void {
  const [p1, p2] = world.fighters;
  const spec1 = getCharacterSpec(p1.characterId);
  const spec2 = getCharacterSpec(p2.characterId);
  const half1 = toFx(spec1.hurtbox.push / 2);
  const half2 = toFx(spec2.hurtbox.push / 2);

  // Stage wall clamps first
  p1.xFx = Math.max(half1, Math.min(toFx(STAGE_WIDTH) - half1, p1.xFx));
  p2.xFx = Math.max(half2, Math.min(toFx(STAGE_WIDTH) - half2, p2.xFx));

  // Ground-ground (or low-arc non-crossing special <42px) Pushbox overlap separation
  // Skip while either fighter is executing an evasive roll so they smoothly cross through!
  const p1Rolling = p1.state === 'ROLL_FWD' || p1.state === 'ROLL_BACK';
  const p2Rolling = p2.state === 'ROLL_FWD' || p2.state === 'ROLL_BACK';
  const lowArcMaxFx = toFx(42);
  const p1LowArcBlock =
    !p1Rolling &&
    (p1.yFx === 0 ||
    (p1.yFx < lowArcMaxFx &&
      p1.currentMoveId !== null &&
      isMoveInState(p1.state) &&
      spec1.moves[p1.currentMoveId]?.allowCrossup === false));
  const p2LowArcBlock =
    !p2Rolling &&
    (p2.yFx === 0 ||
    (p2.yFx < lowArcMaxFx &&
      p2.currentMoveId !== null &&
      isMoveInState(p2.state) &&
      spec2.moves[p2.currentMoveId]?.allowCrossup === false));
  if (p1LowArcBlock && p2LowArcBlock) {
    const minSep = half1 + half2;
    const diff = p2.xFx - p1.xFx;
    const absDiff = Math.abs(diff);
    if (absDiff < minSep) {
      const overlap = minSep - absDiff;
      let dir = Math.sign(diff);
      if (dir === 0) {
        // Deterministic tie-breaker using jumpOriginSide
        dir = p1.jumpOriginSide <= 0 ? 1 : -1;
      }
      const p1AtWall = p1.xFx <= half1 || p1.xFx >= toFx(STAGE_WIDTH) - half1;
      const p2AtWall = p2.xFx <= half2 || p2.xFx >= toFx(STAGE_WIDTH) - half2;
      if (p1AtWall && !p2AtWall) {
        p2.xFx += dir * overlap;
      } else if (p2AtWall && !p1AtWall) {
        p1.xFx -= dir * overlap;
      } else {
        const halfOv = Math.round(overlap / 2);
        p1.xFx -= dir * halfOv;
        p2.xFx += dir * (overlap - halfOv);
      }
      p1.xFx = Math.max(half1, Math.min(toFx(STAGE_WIDTH) - half1, p1.xFx));
      p2.xFx = Math.max(half2, Math.min(toFx(STAGE_WIDTH) - half2, p2.xFx));
    }
  }

  // Screen Wall: max separation 560px (10_ §3.2)
  const maxSepFx = toFx(MAX_PLAYER_SEPARATION);
  const sep = p2.xFx - p1.xFx;
  if (Math.abs(sep) > maxSepFx) {
    const excess = Math.abs(sep) - maxSepFx;
    const sign = Math.sign(sep);
    const p1Retreating = p1.state === 'WALK_BACK' || p1.state === 'DASH_BACK';
    const p2Retreating = p2.state === 'WALK_BACK' || p2.state === 'DASH_BACK';
    if (p1Retreating && !p2Retreating) {
      p1.xFx += sign * excess;
    } else if (p2Retreating && !p1Retreating) {
      p2.xFx -= sign * excess;
    } else {
      const halfEx = Math.round(excess / 2);
      p1.xFx += sign * halfEx;
      p2.xFx -= sign * (excess - halfEx);
    }
  }

  p1.x = toPx(p1.xFx);
  p1.y = toPx(p1.yFx);
  p2.x = toPx(p2.xFx);
  p2.y = toPx(p2.yFx);
}

function canAutoTurnState(state: FighterActionState): boolean {
  return (
    isActionableGroundState(state) ||
    state === 'DASH_FWD' ||
    state === 'DASH_BACK' ||
    state === 'LANDING' ||
    state === 'WAKEUP'
  );
}

function updateFacings(world: FightWorld): void {
  const [p1, p2] = world.fighters;
  if (p1.yFx === 0 && canAutoTurnState(p1.state) && p1.x !== p2.x) {
    p1.facing = p2.x >= p1.x ? 1 : -1;
  }
  if (p2.yFx === 0 && canAutoTurnState(p2.state) && p1.x !== p2.x) {
    p2.facing = p1.x >= p2.x ? 1 : -1;
  }
}

function stepProjectiles(world: FightWorld): void {
  // Reflecting shield: absorb 1 projectile (normal -> +160 meter) or reflect up to 2 (EX)
  for (const {} of world.fighters) {
    continue;
  }

  // v4.0 guardPointWindow: absorb 1-hit non-super projectile
  for (const fighter of world.fighters) {
    if (!fighter.currentMoveId || !isMoveInState(fighter.state)) continue;
    const gMove = getCharacterSpec(fighter.characterId).moves[fighter.currentMoveId];
    if (!gMove?.guardPointWindow) continue;
    if (fighter.moveTick < gMove.guardPointWindow[0] || fighter.moveTick > gMove.guardPointWindow[1]) continue;
    const gpRect = worldRect(fighter.x, fighter.y, fighter.facing, { x: 12, y: 16, w: 54, h: 64 });
    for (const p of world.projectiles) {
      if (p.ownerId === fighter.id || p.nonClashing || p.durability <= 0 || p.lifeTicks <= 0) continue;
      if (p.tags.includes('super')) continue;
      const pRect: Rect = { x: p.x - p.width / 2, y: p.y - p.height / 2, w: p.width, h: p.height };
      if (!rectsOverlap(gpRect, pRect)) continue;
      if (p.durability <= 1) {
        p.durability = 0;
        fighter.meter = Math.min(MAX_METER, fighter.meter + 60);
        world.vfxEvents.push({ type: 'projectile_break', tags: p.tags, kind: p.kind, x: p.x, y: p.y });
        emitAudio(world, 'guard_block', p.x);
      }
    }
  }

  for (const p of world.projectiles) {
    p.prevX = p.x;
    p.prevY = p.y;
    if (p.hitstopTicks > 0) {
      p.hitstopTicks--;
      continue;
    }
    if (p.gravityFx) {
      p.vyFx -= p.gravityFx;
    }
    p.xFx += p.vxFx;
    p.yFx += p.vyFx;
    p.x = toPx(p.xFx);
    p.y = toPx(p.yFx);
    p.spinTick = (p.spinTick ?? 0) + 1;
    p.lifeTicks--;
  }

  // Projectile vs Projectile collisions (non-clashing ones are skipped)
  for (let i = 0; i < world.projectiles.length; i++) {
    const a = world.projectiles[i];
    if (a.nonClashing || a.durability <= 0 || a.lifeTicks <= 0) continue;
    const rectA: Rect = { x: a.x - a.width / 2, y: a.y - a.height / 2, w: a.width, h: a.height };

    for (let j = i + 1; j < world.projectiles.length; j++) {
      const b = world.projectiles[j];
      if (b.nonClashing || b.ownerId === a.ownerId || b.durability <= 0 || b.lifeTicks <= 0) continue;
      const rectB: Rect = { x: b.x - b.width / 2, y: b.y - b.height / 2, w: b.width, h: b.height };
      if (!rectsOverlap(rectA, rectB)) continue;

      const aIsSuper = a.tags.includes('super');
      const bIsSuper = b.tags.includes('super');
      if (aIsSuper && !bIsSuper) {
        b.durability = 0;
        continue;
      }
      if (bIsSuper && !aIsSuper) {
        a.durability = 0;
        continue;
      }

      const aNullifiesB = a.nullifies.some((t) => b.tags.includes(t));
      const bNullifiesA = b.nullifies.some((t) => a.tags.includes(t));

      if (aNullifiesB && !bNullifiesA) {
        b.durability = 0;
        world.vfxEvents.push({ type: 'projectile_break', tags: b.tags, kind: b.kind, x: b.x, y: b.y });
      } else if (bNullifiesA && !aNullifiesB) {
        a.durability = 0;
        world.vfxEvents.push({ type: 'projectile_break', tags: a.tags, kind: a.kind, x: a.x, y: a.y });
      } else {
        // Mutual durability trade
        a.durability--;
        b.durability--;
        world.vfxEvents.push({ type: 'projectile_break', tags: a.tags, kind: a.kind, x: Math.round((a.x + b.x) / 2), y: a.y });
      }
    }
  }

  world.projectiles = world.projectiles.filter(
    (p) =>
      p.durability > 0 &&
      p.lifeTicks > 0 &&
      p.x >= -80 &&
      p.x <= STAGE_WIDTH + 80 &&
      (p.dotMaxDamage === undefined || (p.dotDamageDealt ?? 0) < p.dotMaxDamage)
  );
}

function isThrowable(f: FighterRuntime, wasStruckThisTick: boolean): boolean {
  if (wasStruckThisTick) return false;
  if (f.yFx > 0) return false;
  if (f.state === 'HITSTUN' || f.state === 'GUARD_STUN' || f.state === 'LAUNCHED' || f.state === 'KNOCKDOWN_FALL' || f.state === 'KNOCKDOWN_LIE' || f.state === 'KO_FALL') {
    return false;
  }
  if (f.postStunThrowProtectTicks > 0 || f.postWakeupThrowProtectTicks > 0) return false;
  if (hasInvuln(f, 'throw') || hasInvuln(f, 'full')) return false;
  return true;
}

function triggerThrowTech(world: FightWorld, a: FighterRuntime, b: FighterRuntime): void {
  a.state = 'THROW_TECH';
  b.state = 'THROW_TECH';
  a.stateTick = 1;
  b.stateTick = 1;
  a.yFx = 0;
  b.yFx = 0;
  a.vyFx = 0;
  b.vyFx = 0;
  a.y = 0;
  b.y = 0;
  a.hitstunTicks = 0;
  b.hitstunTicks = 0;
  a.blockstunTicks = 0;
  b.blockstunTicks = 0;
  a.currentMoveId = null;
  b.currentMoveId = null;
  a.throwTargetId = null;
  b.throwTargetId = null;
  a.throwTechTimer = 0;
  b.throwTechTimer = 0;
  a.throwImpactTick = 0;
  b.throwImpactTick = 0;
  a.throwImpactApplied = false;
  b.throwImpactApplied = false;
  a.hitstopTicks = 8;
  b.hitstopTicks = 8;
  const dir = a.x <= b.x ? 1 : -1;
  a.vxFx = toFx(-2.0 * dir); // 24px over 12 ticks
  b.vxFx = toFx(2.0 * dir);
  const midX = Math.round((a.x + b.x) / 2);
  world.vfxEvents.push({ type: 'hit_spark', level: 5, x: midX, y: 48 });
  world.vfxEvents.push({ type: 'tech_throw', x: midX, y: 68 });
  world.audioEvents.push({ type: 'throw_tech' });
}

/** Moves both fighters of a travelling throw by this tick's share. */
function stepThrowCarry(f: FighterRuntime, opponent: FighterRuntime): void {
  const carry = getCharacterSpec(f.characterId).moves[f.currentMoveId ?? 'M5']?.throwCarry;
  if (!carry) return;
  const total = f.throwCarryFx ?? 0;
  const done = (tick: number) => {
    const u = Math.max(0, Math.min(1, (tick / Math.max(1, f.throwImpactTick ?? 1) - carry.from) / (carry.to - carry.from)));
    return Math.round(total * u);
  };
  const step = done(f.stateTick) - done(f.stateTick - 1);
  for (const who of [f, opponent]) {
    who.xFx += step;
    who.x = toPx(who.xFx);
  }
}

function applyThrowImpact(world: FightWorld, attacker: FighterRuntime, defender: FighterRuntime): void {
  if (!attacker.currentMoveId) return;
  const spec = getCharacterSpec(attacker.characterId);
  const move = spec.moves[attacker.currentMoveId];
  const exMult = attacker.currentMoveIsEX ? 1.2 : 1.0;
  const finalDmg = Math.floor(move.damage * exMult);
  const wallBonus =
    0;
  const totalDmg = finalDmg + wallBonus;

  // The victim lands in front of the thrower: a back throw really swaps sides
  const landing = attacker.xFx + attacker.facing * Math.abs(defender.xFx - attacker.xFx);
  const half = toFx(getCharacterSpec(defender.characterId).hurtbox.push / 2);
  defender.xFx = Math.max(half, Math.min(toFx(STAGE_WIDTH) - half, landing));
  defender.x = toPx(defender.xFx);
  defender.facing = attacker.facing === 1 ? -1 : 1;

  defender.hp = Math.max(0, defender.hp - totalDmg);
  attacker.meter = Math.min(MAX_METER, attacker.meter + Math.round(move.meterGain * spec.meterMult));
  defender.meter = Math.min(MAX_METER, defender.meter + Math.round(totalDmg * 0.6));

  if (defender.hp <= 0) {
    defender.state = 'KO_FALL';
    defender.knockdownPhaseTick = 0;
    defender.vxFx = toFx(-4.0 * defender.facing);
    defender.vyFx = toFx(6.0);
    defender.yFx = toFx(12);
  } else {
    defender.state = 'LAUNCHED';
    defender.isHardKnockdown = move.onHit !== 'wallBounce';
    const dir = attacker.facing;
    defender.vxFx = toFx((move.onHit === 'wallBounce' ? -3.0 : 4.2) * dir);
    defender.vyFx = toFx(5.2);
    defender.yFx = toFx(12);
    if (move.onHit === 'wallBounce') {
      world.vfxEvents.push({ type: 'wall_bounce', x: dir > 0 ? STAGE_WIDTH - 24 : 24, y: 40 });
    }
  }

  const isCmdThrow = move.id === 'M11';
  attacker.hitstopTicks = isCmdThrow ? 12 : 10;
  defender.hitstopTicks = isCmdThrow ? 12 : 10;
  defender.hitShakeAmp = isCmdThrow ? 3 : 2;
  defender.hitZone = 'body';
  world.vfxEvents.push({ type: 'hit_spark', level: isCmdThrow ? 3 : 2, strength: isCmdThrow ? 'heavy' : 'medium', facing: attacker.facing, x: defender.x, y: 14, characterId: attacker.characterId });
  world.vfxEvents.push({ type: 'ground_impact', fighterId: defender.id, x: defender.x, y: 0, heavy: isCmdThrow });
  world.vfxEvents.push({ type: 'dust', x: defender.x, y: 0, facing: attacker.facing });
  emitAudio(world, isCmdThrow ? 'command_throw' : 'throw_grab', defender.x);
  triggerShake(world, isCmdThrow ? 6 : 4);
}

function resolveThrows(world: FightWorld, parsers: [MotionParser, MotionParser]): void {
  const [p1, p2] = world.fighters;

  // Check active throw tech window on defender (with 5f simultaneous LP+LK leniency)
  for (const [attacker, defender] of [
    [p1, p2],
    [p2, p1],
  ] as const) {
    if (attacker.state === 'THROW_EXEC' && attacker.throwTechTimer > 0) {
      const defMove = getCharacterSpec(attacker.characterId).moves[attacker.currentMoveId ?? 'M5'];
      if ((defMove.techWindow ?? 0) > 0) {
        const defRing = parsers[defender.id].ring;
        const defLatest = defRing.getLatest();
        if (defLatest) {
          const lpOk = defLatest.frame.held.LP || defRing.wasPressedRecently('LP', defLatest.localTick, 5);
          const lkOk = defLatest.frame.held.LK || defRing.wasPressedRecently('LK', defLatest.localTick, 5);
          const pressedTech =
            defLatest.frame.macroThrow ||
            (defLatest.frame.pressed.LP && lkOk) ||
            (defLatest.frame.pressed.LK && lpOk);
          if (pressedTech) {
            triggerThrowTech(world, attacker, defender);
            defender.meter = Math.min(MAX_METER, defender.meter + 100);
            return;
          }
        }
      }
    }
  }

  // Check if either/both are attempting throw grab
  const p1Grab =
    p1.state === 'THROW_STARTUP' &&
    p1.activeThrowBox !== null &&
    p2.activeHurtboxes.some((h) => h.part === 'body' && rectsOverlap(p1.activeThrowBox!, h.rect)) &&
    isThrowable(p2, false);
  const p2Grab =
    p2.state === 'THROW_STARTUP' &&
    p2.activeThrowBox !== null &&
    p1.activeHurtboxes.some((h) => h.part === 'body' && rectsOverlap(p2.activeThrowBox!, h.rect)) &&
    isThrowable(p1, false);

  if (p1Grab && p2Grab) {
    triggerThrowTech(world, p1, p2);
    return;
  }

  for (const [grabbed, attacker, defender] of [
    [p1Grab, p1, p2],
    [p2Grab, p2, p1],
  ] as const) {
    if (!grabbed || !attacker.currentMoveId) continue;
    const spec = getCharacterSpec(attacker.characterId);
    const move = spec.moves[attacker.currentMoveId];
    const baseSeq = move.holdTicks.totalTicks;
    const techWin = move.techWindow ?? 0;
    const baseImpact = Math.min(18, Math.max(techWin + 8, Math.round(baseSeq * 0.58)));
    const impactTick = move.throwImpactTick ? Math.max(techWin + 2, move.throwImpactTick) : baseImpact;
    const totalSeq = baseSeq + impactTick - baseImpact;

    attacker.state = 'THROW_EXEC';
    attacker.stateTick = 1;
    attacker.throwTargetId = defender.id;
    attacker.throwSequenceTotalTicks = totalSeq;
    attacker.throwTechTimer = techWin;
    attacker.throwImpactTick = impactTick;
    attacker.throwImpactApplied = false;

    // Position swap on back throw
    if (move.id === 'M5' && attacker.throwDir !== attacker.facing) {
      attacker.facing = attacker.throwDir;
    }

    // Travel only as far as the stage allows for both
    const carry = move.throwCarry;
    attacker.throwCarryFx = 0;
    if (carry && (carry.always || (defender.x - attacker.x) * attacker.facing > 0)) {
      const gap = Math.abs(defender.x - attacker.x);
      const front = attacker.x + attacker.facing * gap;
      const room = Math.max(0, attacker.facing === 1 ? STAGE_WIDTH - 24 - front : front - 24);
      attacker.throwCarryFx = toFx(Math.min(carry.px, Math.floor(room))) * attacker.facing;
    }

    // Hold defender locked grounded until choreographed impactTick fires
    defender.state = 'HITSTUN';
    defender.hitstunTicks = totalSeq;
    defender.yFx = 0;
    defender.vyFx = 0;
    defender.vxFx = 0;
    defender.y = 0;
    defender.currentMoveId = null;
    world.vfxEvents.push({
      type: 'hit_spark',
      level: 1,
      strength: 'light',
      facing: attacker.facing,
      // A back throw pulls the opponent to the other side, so measure from where they are held
      x: Math.round(attacker.x + (attacker.facing * Math.abs(defender.x - attacker.x)) / 2),
      y: 44,
      characterId: attacker.characterId,
    });
    world.audioEvents.push({ type: 'throw_grab' });
  }
}

function addPushbackJob(
  world: FightWorld,
  targetId: FighterId,
  sourceId: FighterId,
  totalPx: number,
  durationTicks: number,
  transferToSource: boolean,
  snap = false
): void {
  if (totalPx <= 0 || durationTicks <= 0) return;
  world.pushbackJobs.push({
    targetId,
    sourceId,
    totalFx: toFx(totalPx),
    durationTicks: Math.max(1, durationTicks),
    elapsed: 0,
    transferToSource,
    snap,
  });
}

function stepPushbacks(world: FightWorld): void {
  const remaining: PushbackJob[] = [];
  for (const job of world.pushbackJobs) {
    const target = world.fighters[job.targetId];
    const source = world.fighters[job.sourceId];
    if (target.hitstopTicks > 0) {
      remaining.push(job);
      continue;
    }

    const T = job.durationTicks;
    const t = job.elapsed++;
    const stepFx = job.snap
      ? Math.round((job.totalFx * 6 * (T - t) ** 2) / (T * (T + 1) * (2 * T + 1)))
      : Math.round((job.totalFx * 2 * (T - t)) / (T * (T + 1)));
    const dir = Math.sign(target.xFx - source.xFx) || target.lastPushDir;
    target.lastPushDir = dir >= 0 ? 1 : -1;

    const specT = getCharacterSpec(target.characterId);
    const halfT = toFx(specT.hurtbox.push / 2);
    const stageLimit = dir > 0 ? toFx(STAGE_WIDTH) - halfT - target.xFx : target.xFx - halfT;

    // Also bounded by 560px screen wall
    const sepLimit = toFx(MAX_PLAYER_SEPARATION) - Math.abs(target.xFx - source.xFx);
    const room = Math.max(0, Math.min(stageLimit, sepLimit));
    const moved = Math.min(stepFx, room);
    target.xFx += dir * moved;

    const overflow = stepFx - moved;
    if (overflow > 0 && job.transferToSource && source.yFx === 0 && stageLimit <= sepLimit) {
      const specS = getCharacterSpec(source.characterId);
      const halfS = toFx(specS.hurtbox.push / 2);
      const maxSourceOverflow = Math.max(0, sepLimit - moved);
      const clampedOverflow = Math.min(overflow, maxSourceOverflow);
      source.xFx = Math.max(halfS, Math.min(toFx(STAGE_WIDTH) - halfS, source.xFx - dir * clampedOverflow));
    }

    target.x = toPx(target.xFx);
    source.x = toPx(source.xFx);

    if (job.elapsed < T) remaining.push(job);
  }
  world.pushbackJobs = remaining;
}

function resolveHits(world: FightWorld, parsers: [MotionParser, MotionParser]): void {
  const [p1, p2] = world.fighters;

  // 1. Clash Check (melee hitboxes overlap and neither touches hurtbox)
  if (p1.hitstopTicks === 0 && p2.hitstopTicks === 0 && p1.activeHitboxes.length > 0 && p2.activeHitboxes.length > 0) {
    const p1Unused = p1.activeHitboxes.filter((a) => !p1.hitGroupsUsed.has(a.hitGroup));
    const p2Unused = p2.activeHitboxes.filter((b) => !p2.hitGroupsUsed.has(b.hitGroup));
    if (p1Unused.length > 0 && p2Unused.length > 0) {
      const clashGroupsA = new Set<number>();
      const clashGroupsB = new Set<number>();
      for (const a of p1Unused) {
        for (const b of p2Unused) {
          if (rectsOverlap(a.rect, b.rect)) {
            clashGroupsA.add(a.hitGroup);
            clashGroupsB.add(b.hitGroup);
          }
        }
      }
      const p1HitsP2 = p1Unused.some((a) =>
        p2.activeHurtboxes.some((h) => rectsOverlap(a.rect, h.rect))
      );
      const p2HitsP1 = p2Unused.some((b) =>
        p1.activeHurtboxes.some((h) => rectsOverlap(b.rect, h.rect))
      );
      if (clashGroupsA.size > 0 && !p1HitsP2 && !p2HitsP1) {
        p1.hitstopTicks = 7;
        p2.hitstopTicks = 7;
        p1.hasContacted = true;
        p2.hasContacted = true;
        for (const g of clashGroupsA) p1.hitGroupsUsed.add(g);
        for (const g of clashGroupsB) p2.hitGroupsUsed.add(g);
        const midX = Math.round((p1.x + p2.x) / 2);
        world.vfxEvents.push({ type: 'hit_spark', level: 1, x: midX, y: 48 });
        world.audioEvents.push({ type: 'hit_light' });
        return;
      }
    }
  }

  // 2. Collect symmetric melee hits & projectile hits before applying
  interface PendingHit {
    attacker: FighterRuntime;
    defender: FighterRuntime;
    hw: HitWindow;
    hitZone: 'head' | 'body' | 'legs';
    isProjectile: boolean;
    projectile?: ProjectileRuntime;
    isBlocked: boolean;
    hitOutcome: HitOutcome;
    sparkX: number;
    sparkY: number;
  }

  const pending: PendingHit[] = [];

  for (const [attacker, defender] of [
    [p1, p2],
    [p2, p1],
  ] as const) {
    if (attacker.hitstopTicks > 0) continue;
    const moveSpec = attacker.currentMoveId ? getCharacterSpec(attacker.characterId).moves[attacker.currentMoveId] : null;
    const totalHits = moveSpec ? (moveSpec.hitTicks?.length ?? 1) : 1;

    for (const hw of attacker.activeHitboxes) {
      if (attacker.hitGroupsUsed.has(hw.hitGroup)) continue;
      if (hasInvuln(defender, 'strike') || hasInvuln(defender, 'full')) continue;
      if (hw.guardLevel === 'L' && hasInvuln(defender, 'low')) continue;
      if (
        hasInvuln(defender, 'antiair') &&
        moveSpec?.kind !== 'S' &&
        (attacker.yFx > 0 || isAirNormal(attacker.currentMoveId))
      ) {
        continue;
      }

      const hitPart = defender.activeHurtboxes.find(
        (h) => !(h.part === 'head' && hasInvuln(defender, 'antiair')) && rectsOverlap(hw.rect, h.rect)
      );
      if (!hitPart) continue;

      // Counter Attack Stance Parry check (M12 active window ticks 2..18; cannot parry kind === 'S' supers)
      if (
        defender.state === 'COUNTER_STANCE' &&
        defender.moveTick >= 2 &&
        defender.moveTick <= (18) &&
        moveSpec?.kind !== 'S'
      ) {
        attacker.hitGroupsUsed.add(hw.hitGroup);
        attacker.hitstopTicks = 10;
        defender.state = 'COUNTER_STRIKE';
        defender.currentMoveId = 'M12';
        defender.moveTick = 1;
        defender.stateTick = 1;
        defender.hasContacted = false;
        defender.hitGroupsUsed.clear();
        defender.hitstopTicks = 6;
        defender.facing = attacker.x >= defender.x ? 1 : -1;
        defender.meter = Math.min(MAX_METER, defender.meter + 80);
        const parryX = Math.round((attacker.x + defender.x) / 2);
        world.vfxEvents.push({ type: 'counter_parry', defenderId: defender.id, attackerId: attacker.id, x: parryX, y: 52 });
        emitAudio(world, 'counter_parry', parryX);
        triggerShake(world, 6);
        break;
      }

      // Juggle check when defender is airborne
      if (defender.yFx > 0) {
        if (!hw.juggle) {
          // Air Reset
          defender.vyFx = toFx(3.5);
          defender.vxFx = toFx(-2.0 * defender.facing);
          defender.hitGroupsUsed.add(hw.hitGroup);
          continue;
        }
        if (defender.juggleCount >= hw.juggle.limit) {
          continue;
        }
      }

      // Guard check (direction relative to attacker center X + 2-tick guard posture transition grace!)
      const defLatest = parsers[defender.id].ring.getLatest();
      const defRelToAttacker: 1 | -1 = attacker.x >= defender.x ? 1 : -1;
      const defDir = defLatest ? toRelativeDir(defLatest.frame.absDir, defRelToAttacker) : 5;
      let isBlocked = false;
      if (isGuardableState(defender) && isBackDir(defDir)) {
        const downHeld = isDownDir(defLatest?.frame.absDir ?? 5);
        const graceStand = defender.guardGraceTicks > 0 && defender.lastGuardPosture === 'stand';
        const graceCrouch = defender.guardGraceTicks > 0 && defender.lastGuardPosture === 'crouch';
        if (hw.guardLevel === 'H') isBlocked = true;
        else if (hw.guardLevel === 'M' && (!downHeld || graceStand)) isBlocked = true;
        else if (hw.guardLevel === 'L' && (downHeld || graceCrouch)) isBlocked = true;
      }

      const hitOutcome: HitOutcome = isBlocked ? 'block' : classifyCounterOutcome(defender, hitPart.part);

      const sparkX = Math.round((Math.max(hw.rect.x, hitPart.rect.x) + Math.min(hw.rect.x + hw.rect.w, hitPart.rect.x + hitPart.rect.w)) / 2);
      const sparkY = Math.round((Math.max(hw.rect.y, hitPart.rect.y) + Math.min(hw.rect.y + hw.rect.h, hitPart.rect.y + hitPart.rect.h)) / 2);

      const hitZone: 'head' | 'body' | 'legs' =
        hitPart.part === 'limb' ? (hw.guardLevel === 'L' ? 'legs' : 'body') : hitPart.part;

      pending.push({
        attacker,
        defender,
        hw,
        hitZone,
        isProjectile: false,
        isBlocked,
        hitOutcome,
        sparkX,
        sparkY,
      });
      // Mark hitGroup only after collecting
      attacker.hitGroupsUsed.add(hw.hitGroup);
      break; // max 1 hitWindow per tick per attacker
    }

    // Projectile hits
    for (const proj of world.projectiles) {
      if (proj.ownerId !== attacker.id || proj.durability <= 0 || proj.hitUsers.has(defender.id)) continue;
      if (hasInvuln(defender, 'projectile') || hasInvuln(defender, 'full')) continue;

      const projRect: Rect =
        { x: proj.x - proj.width / 2, y: proj.y - proj.height / 2, w: proj.width, h: proj.height };
      const hitPart = defender.activeHurtboxes.find((h) => rectsOverlap(projRect, h.rect));
      if (!hitPart) continue;

      // Lingering hazards cause zero hitstun/blockstun (anti-stunlock)
      if (proj.noHitstun) {
        proj.hitUsers.add(defender.id);
        const defLatest = parsers[defender.id].ring.getLatest();
        const projDir: 1 | -1 = defender.x >= proj.x ? -1 : 1;
        const defDir = defLatest ? toRelativeDir(defLatest.frame.absDir, projDir) : 5;
        const isBlocked = isGuardableState(defender) && isBackDir(defDir);
        const dealt = isBlocked ? proj.chip : proj.damage;
        if (isBlocked) {
          defender.hp = Math.max(1, defender.hp - dealt);
          defender.guard = Math.max(0, defender.guard - proj.guardDamage);
          defender.guardRegenDelay = 120;
        } else {
          defender.hp = Math.max(0, defender.hp - dealt);
          if (defender.hp <= 0) {
            const dir = defender.x >= proj.x ? 1 : -1;
            defender.state = 'KO_FALL';
            defender.knockdownPhaseTick = 0;
            defender.vxFx = toFx(3.0 * dir);
            defender.vyFx = toFx(5.0);
            defender.yFx = Math.max(1, defender.yFx);
          }
        }
        if (proj.slowTicks) {
          defender.slowTimer = Math.max(defender.slowTimer, proj.slowTicks);
        }
        proj.dotDamageDealt = (proj.dotDamageDealt ?? 0) + dealt;
        emitAudio(world, 'hazard_tick', proj.x, { volume: 0.6 });
        continue;
      }

      // Counter Attack Stance Parry check against projectiles (M12 active window ticks 2..18; cannot parry supers)
      if (
        defender.state === 'COUNTER_STANCE' &&
        defender.moveTick >= 2 &&
        defender.moveTick <= (18) &&
        !proj.tags.includes('super') &&
        proj.moveId !== 'M10'
      ) {
        proj.hitUsers.add(defender.id);
        proj.durability = 0;
        defender.state = 'COUNTER_STRIKE';
        defender.currentMoveId = 'M12';
        defender.moveTick = 1;
        defender.stateTick = 1;
        defender.hasContacted = false;
        defender.hitGroupsUsed.clear();
        defender.hitstopTicks = 6;
        defender.facing = attacker.x >= defender.x ? 1 : -1;
        defender.meter = Math.min(MAX_METER, defender.meter + 80);
        world.vfxEvents.push({ type: 'counter_parry', defenderId: defender.id, attackerId: attacker.id, x: proj.x, y: proj.y });
        emitAudio(world, 'counter_parry', proj.x);
        triggerShake(world, 5);
        continue;
      }

      const defLatest = parsers[defender.id].ring.getLatest();
      const projDir: 1 | -1 =
        proj.vxFx === 0
            ? (defender.x >= proj.x ? -1 : 1)
            : proj.vxFx > 0
              ? -1
              : 1; // direction toward projectile origin (or owner on EX M9 zoomies)
      const defDir = defLatest ? toRelativeDir(defLatest.frame.absDir, projDir) : 5;
      const isBlocked = isGuardableState(defender) && isBackDir(defDir);

      const ownerInSuperLock =
        Boolean(proj.fromAssist && proj.crossoverBonus) && attacker.state === 'SUPER' && attacker.currentMoveId === 'M10';
      const projOnHit: OnHitBehavior = ownerInSuperLock
        ? 'stand'
        : 'stand';

      const hw: HitWindow = {
        hitGroup: 1,
        startTick: 1,
        endTick: 1,
        rect: projRect,
        guardLevel: proj.guardLevel,
        strength: proj.strength,
        damage: proj.damage,
        chip: proj.chip,
        guardDamage: proj.guardDamage,
        meterGainHit: proj.meterGain,
        meterGainBlock: Math.round(proj.meterGain * 0.5),
        hitstun: ownerInSuperLock ? Math.max(proj.hitstun, 24) : proj.hitstun,
        blockstun: proj.blockstun,
        pushbackHit: ownerInSuperLock ? 0 : proj.pushbackHit,
        pushbackBlock: proj.pushbackBlock,
        onHit: projOnHit,
        launch:
          projOnHit !== 'stand'
              ? { vx: 5.6, vy: 6.2 }
              : undefined,
        juggle: { add: 2, limit: 6 },
      };

      const projHitZone: 'head' | 'body' | 'legs' =
        hitPart.part === 'limb' ? (proj.guardLevel === 'L' ? 'legs' : 'body') : hitPart.part;

      pending.push({
        attacker,
        defender,
        hw,
        hitZone: projHitZone,
        isProjectile: true,
        projectile: proj,
        isBlocked,
        hitOutcome: isBlocked ? 'block' : classifyCounterOutcome(defender, hitPart.part),
        sparkX: proj.x,
        sparkY: proj.y,
      });
      proj.hitUsers.add(defender.id);
      proj.durability--;
    }

    void totalHits;
  }

  // 3. Apply all pending hits
  for (const hit of pending) {
    const { attacker, defender, hw, isBlocked, hitOutcome, isProjectile, projectile } = hit;
    const isCounter = hitOutcome === 'counter';
    const isPunishCounter = hitOutcome === 'punish_counter';
    const isAnyCounter = isCounter || isPunishCounter;
    world.lastHitOutcome = hitOutcome;
    const specA = getCharacterSpec(attacker.characterId);
    const moveSpec = attacker.currentMoveId ? specA.moves[attacker.currentMoveId] : null;
    const totalHits = !isProjectile && moveSpec ? (moveSpec.hitTicks?.length ?? 1) : 1;
    const hitIdx = Math.max(0, hw.hitGroup - 1);

    if (!isProjectile || (projectile && !projectile.fromAssist && attacker.currentMoveId === projectile.moveId)) {
      attacker.hasContacted = true;
    }

    const baseHitstop = getMultiHitHitstop(hw.strength, hitIdx, totalHits, isBlocked);
    const feel = isProjectile
      ? projectile && !projectile.fromAssist
        ? specA.moves[projectile.moveId]?.feel
        : undefined
      : moveSpec
        ? getEffectiveMoveSpec(attacker, moveSpec).feel
        : undefined;
    const finalHitstop = resolveHitstop({
      strength: hw.strength,
      outcome: hitOutcome,
      base: baseHitstop,
      midHit: hitIdx < totalHits - 1,
      isProjectile,
      feel,
    });
    defender.hitShakeAmp = getHitShakeAmp(hw.strength, isAnyCounter);

    if (isProjectile && projectile) {
      // 11_ §2.5: projectile hitstop freezes defender & projectile only!
      defender.hitstopTicks = finalHitstop;
      projectile.hitstopTicks = finalHitstop;
    } else {
      const isHeavyOrUp =
        !isBlocked &&
        (hw.strength === 'heavy' ||
          hw.strength === 'special' ||
          hw.strength === 'ex' ||
          hw.strength === 'superFinal');
      attacker.hitstopTicks = isHeavyOrUp ? Math.max(1, finalHitstop - 1) : finalHitstop;
      defender.hitstopTicks = finalHitstop;
    }

    const usedEX = isProjectile && projectile ? projectile.isEX : attacker.currentMoveIsEX;

    if (isBlocked) {
      // Chip damage (never KOs!)
      if (hw.chip > 0) {
        const chipDmg = usedEX ? Math.round(hw.damage * 0.2) : hw.chip;
        defender.hp = Math.max(1, defender.hp - chipDmg);
      }

      // Guard gauge (MAX Mode boosts guard crush pressure +25%)
      const guardDmgEff = Math.round(hw.guardDamage * ((attacker.maxModeTicks ?? 0) > 0 ? MAX_MODE_GUARD_MULT : 1.0));
      defender.guard = Math.max(0, defender.guard - guardDmgEff);
      defender.guardRegenDelay = 120;
      attacker.meter = Math.min(MAX_METER, attacker.meter + Math.round(hw.meterGainBlock * specA.meterMult));
      defender.meter = Math.min(MAX_METER, defender.meter + 15);
      addMaxGauge(defender, 35);

      if (defender.guard <= 0) {
        defender.state = 'GUARD_CRUSH';
        defender.guardCrushTicks = 60;
        defender.currentMoveId = null;
        defender.comboCountOnMe = 0;
        defender.comboMoveIndexOnMe = 0;
        defender.comboScaleOnMe = 1.0;
        defender.comboStarterIsLight = false;
        defender.hitZone = undefined;
        world.vfxEvents.push({ type: 'guard_crush', fighterId: defender.id, x: defender.x, y: defender.y + 54 });
        emitAudio(world, 'guard_crush', defender.x);
        triggerShake(world, 6);
      } else {
        defender.state = 'GUARD_STUN';
        defender.blockstunTicks = hw.blockstun;
        world.vfxEvents.push({
          type: 'hit_spark',
          level: 4,
          strength: hw.strength,
          facing: attacker.facing,
          x: hit.sparkX,
          y: hit.sparkY,
          isGuardLow: defender.guard < Math.round(defender.maxGuard * 0.25),
        });
        emitAudio(world, 'guard_block', hit.sparkX);
        triggerShake(world, getShakeAmp(hw.strength, false, true));
      }

      addPushbackJob(world, defender.id, attacker.id, hw.pushbackBlock, hw.blockstun, !isProjectile && attacker.yFx === 0);
    } else {
      // Super armor check (cannot absorb supers)
      if (defender.superArmorHits > 0 && hw.strength !== 'superMid' && hw.strength !== 'superFinal') {
        defender.superArmorHits--;
        defender.hp = Math.max(1, defender.hp - Math.floor(hw.damage * 0.7));
        world.vfxEvents.push({ type: 'hit_spark', level: 2, x: hit.sparkX, y: hit.sparkY });
        emitAudio(world, 'hit_heavy', hit.sparkX);
        continue;
      }

      defender.hitZone = hit.hitZone;

      // Combo count & scaling by move instance (multi-hit locks at hitIdx === 0)
      const fromAssistProj = Boolean(isProjectile && projectile?.fromAssist);
      const isM10ProjHit = Boolean(isProjectile && projectile?.moveId === 'M10');
      const isNewMoveInstance =
        defender.comboCountOnMe === 0 || (!isM10ProjHit && hitIdx === 0) || (isProjectile && !isM10ProjHit);
      if (defender.comboCountOnMe === 0) {
        defender.comboStarterIsLight = !fromAssistProj && hw.strength === 'light';
      }
      const projMoveSpec = isProjectile && projectile ? specA.moves[projectile.moveId] : moveSpec;
      const isCrossoverSuperHit =
        projMoveSpec?.id === 'M10' &&
        (isProjectile ? Boolean(projectile?.crossoverBonus) : Boolean(attacker.crossoverSuperActive));
      if (isNewMoveInstance) {
        if (fromAssistProj) {
          if (projectile?.crossoverBonus) {
            defender.comboScaleOnMe = Math.max(0.5, defender.comboCountOnMe === 0 ? 0.8 : defender.comboScaleOnMe);
          } else if (defender.comboCountOnMe === 0) {
            defender.comboMoveIndexOnMe = 1;
            defender.comboScaleOnMe = 0.8;
          } else {
            defender.comboMoveIndexOnMe += 2;
            const baseDecay = Math.max(0.2, 1 - 0.12 * (defender.comboMoveIndexOnMe - 1));
            defender.comboScaleOnMe = defender.comboStarterIsLight ? Math.max(0.2, baseDecay * 0.85) : baseDecay;
          }
        } else {
          defender.comboMoveIndexOnMe++;
          const baseDecay = Math.max(0.2, 1 - 0.12 * (defender.comboMoveIndexOnMe - 1));
          let scale =
            defender.comboMoveIndexOnMe > 1 && defender.comboStarterIsLight
              ? Math.max(0.2, baseDecay * 0.85)
              : baseDecay;
          if (hw.strength === 'superMid' || hw.strength === 'superFinal' || projMoveSpec?.id === 'M10') {
            const sLvl = attacker.currentMoveSuperLevel || 2;
            const superFloor = isCrossoverSuperHit ? 0.65 : sLvl === 3 ? 0.6 : sLvl === 2 ? 0.55 : 0.5;
            scale = Math.max(superFloor, scale);
          }
          defender.comboScaleOnMe = scale;
        }
      }
      defender.comboCountOnMe++;

      const usedMotion = isProjectile && projectile ? projectile.inputMethod === 'motion' : attacker.currentMoveInputMethod === 'motion';
      const motionBonus = !fromAssistProj && usedMotion && projMoveSpec && projMoveSpec.kind !== 'N' && projMoveSpec.kind !== 'S' ? 1.1 : 1.0;
      const exBonus = !fromAssistProj && usedEX && projMoveSpec && projMoveSpec.kind !== 'S' ? 1.2 : 1.0;
      const counterBonus = isPunishCounter ? 1.2 : isCounter ? 1.15 : 1.0;
      const wallBonusDmg = !fromAssistProj && attacker.wallBonusActive && moveSpec?.wallBonus ? moveSpec.wallBonus.damageAdd : 0;
      const zoneBonus = !fromAssistProj && attacker.zoneBuffTicks > 0 ? 1.1 : 1.0;
      const isSuperHit = hw.strength === 'superMid' || hw.strength === 'superFinal' || projMoveSpec?.id === 'M10';
      const maxModeBonus =
        !fromAssistProj && (attacker.maxModeTicks ?? 0) > 0
          ? isSuperHit
            ? MAX_MODE_SUPER_DMG_MULT
            : MAX_MODE_DMG_MULT
          : 1.0;
      const crossoverSuperMult = isCrossoverSuperHit ? 1.25 : 1.0;

      const rawDamage =
        (hw.damage + wallBonusDmg) *
        motionBonus *
        exBonus *
        counterBonus *
        zoneBonus *
        maxModeBonus *
        crossoverSuperMult *
        defender.comboScaleOnMe;
      const finalDamage = Math.max(1, Math.floor(rawDamage));

      defender.hp = Math.max(0, defender.hp - finalDamage);
      const meterMult = isAnyCounter ? 1.2 : 1.0;
      attacker.meter = Math.min(
        MAX_METER,
        attacker.meter + Math.round(hw.meterGainHit * specA.meterMult * meterMult)
      );
      defender.meter = Math.min(MAX_METER, defender.meter + Math.round(finalDamage * 0.35));
      if (isPunishCounter) addMaxGauge(attacker, 160);
      else if (isCounter) addMaxGauge(attacker, 80);
      else if (fromAssistProj) addMaxGauge(attacker, 50);
      else addMaxGauge(attacker, hw.strength === 'heavy' || hw.strength === 'special' ? 65 : 45);
      addMaxGauge(defender, Math.round(finalDamage * 1.15));
      if (isPunishCounter) {
        defender.meter = Math.max(0, defender.meter - 150);
        world.punishSlowMoTicks = PUNISH_SLOWMO[weightOf(hw.strength)];
      }

      // Projectile status effects
      if (projectile?.slowTicks) {
        defender.slowTimer = projectile.slowTicks; // refreshes, doesn't stack
      }

      // Cancel interrupted opponent move
      defender.currentMoveId = null;
      defender.currentMoveIsEX = false;
      defender.currentMoveSuperLevel = 0;
      defender.currentMoveStrength = undefined;
      defender.superArmorHits = 0;

      // Update combo HUD for attacker
      world.comboHud[attacker.id] = {
        count: defender.comboCountOnMe,
        scalePct: Math.round(defender.comboScaleOnMe * 100),
        displayTicks: 90,
      };

      // Hitstun decay (11_ §2.3)
      const isThrowOrSuper = hw.strength === 'superMid' || hw.strength === 'superFinal';
      const counterStunAdd = isPunishCounter ? 6 : isCounter ? 4 : 0;
      const baseStun = hw.hitstun + counterStunAdd;
      const stunDecay = isThrowOrSuper ? 1.0 : Math.max(0.5, 1 - 0.05 * (defender.comboMoveIndexOnMe - 1));
      const finalStun = Math.max(1, Math.floor(baseStun * stunDecay));
      const triggerCrumple =
        isPunishCounter &&
        !isProjectile &&
        (attacker.currentMoveId === '5HP' || attacker.currentMoveId === '6HP') &&
        hw.onHit === 'stand' &&
        defender.hp > 0 &&
        defender.yFx === 0;

      if (defender.hp <= 0) {
        const dir = defender.x >= attacker.x ? 1 : -1;
        defender.state = 'KO_FALL';
        defender.knockdownPhaseTick = 0;
        defender.vxFx = toFx(4.2 * dir);
        defender.vyFx = toFx(6.0);
        defender.yFx = Math.max(1, defender.yFx);
      } else if (hw.onHit === 'groundBounce') {
        defender.state = 'LAUNCHED';
        defender.isHardKnockdown = false;
        defender.groundBounceCount = 0;
        if (hw.juggle) {
          if (defender.yFx === 0 && hw.juggle.start !== undefined) {
            defender.juggleCount = hw.juggle.start;
          } else {
            defender.juggleCount += hw.juggle.add;
          }
        }
        const dir = defender.x >= attacker.x ? 1 : -1;
        defender.vxFx = toFx(2.2 * dir);
        defender.vyFx = toFx(-7.2);
        defender.yFx = Math.max(toFx(12), defender.yFx);
      } else if (hw.onHit === 'launch' || hw.onHit === 'knockdown' || hw.onHit === 'hardKnockdown' || hw.onHit === 'wallBounce' || defender.yFx > 0) {
        defender.state = hw.onHit === 'launch' ? 'LAUNCHED' : 'KNOCKDOWN_FALL';
        defender.isHardKnockdown =
          hw.onHit === 'hardKnockdown' || (hw.strength === 'superFinal' && hw.onHit === 'wallBounce');
        if (hw.juggle) {
          if (defender.yFx === 0 && hw.juggle.start !== undefined) {
            defender.juggleCount = hw.juggle.start;
          } else {
            defender.juggleCount += hw.juggle.add;
          }
        }
        const ownerLockingSuper =
          Boolean(isProjectile && projectile?.fromAssist && projectile?.crossoverBonus) &&
          attacker.state === 'SUPER' &&
          attacker.currentMoveId === 'M10';
        const dir = defender.x >= attacker.x ? 1 : -1;
        const lv = hw.launch ?? { vx: 2.5, vy: 5.5 };
        defender.vxFx = ownerLockingSuper ? 0 : toFx(lv.vx * dir);
        defender.vyFx = ownerLockingSuper ? toFx(2.2) : toFx(lv.vy);
        defender.yFx = Math.max(toFx(2), defender.yFx);

        // Wall Bounce check (max 1 per combo)
        if (hw.onHit === 'wallBounce' && !defender.wallBounceUsed) {
          defender.wallBounceUsed = true;
          world.vfxEvents.push({ type: 'wall_bounce', x: dir > 0 ? STAGE_WIDTH - 24 : 24, y: defender.y + 40 });
          defender.vxFx = toFx(-3.0 * dir);
        }
      } else {
        defender.state = 'HITSTUN';
        defender.stateTick = 1;
        defender.hitstunTicks = triggerCrumple ? Math.max(24, finalStun) : finalStun;
        defender.crumpleTicks = triggerCrumple ? Math.max(24, finalStun) : 0;
        addPushbackJob(
          world,
          defender.id,
          attacker.id,
          hw.pushbackHit,
          Math.max(1, Math.round(finalStun * 0.6)),
          !isProjectile && attacker.yFx === 0,
          feel?.pushback === 'snap'
        );
      }

      if (
        usedEX &&
        moveSpec &&
        defender.hp > 0 &&
        packRegistry.getMoveDsl(attacker.characterId, moveSpec.id)?.exOverride?.sideSwitchOnHit
      ) {
        attacker.xFx = Math.max(toFx(24), Math.min(toFx(STAGE_WIDTH - 24), defender.xFx + toFx(attacker.facing * 42)));
        attacker.x = toPx(attacker.xFx);
        attacker.facing = attacker.x <= defender.x ? 1 : -1;
      }

      // VFX & SFX (pass explicit strength & attacker facing for distinct sparks & 3-tier sound)
      const sparkLevel = isAnyCounter || (fromAssistProj && projectile?.crossoverBonus)
        ? 3
        : hw.strength === 'light' || hw.strength === 'superMid'
          ? 1
          : 2;
      world.vfxEvents.push({
        type: 'hit_spark',
        level: sparkLevel,
        strength: fromAssistProj && projectile?.crossoverBonus ? 'superFinal' : hw.strength,
        facing: attacker.facing,
        x: hit.sparkX,
        y: hit.sparkY,
        counter: isAnyCounter,
        characterId: attacker.characterId,
        feel,
      });
      if (isPunishCounter) {
        world.vfxEvents.push({
          type: 'punish_counter',
          attackerId: attacker.id,
          defenderId: defender.id,
          x: hit.sparkX,
          y: hit.sparkY,
          strength: hw.strength,
        });
      }
      if (fromAssistProj && projectile?.crossoverBonus && projectile.fromAssist) {
        world.vfxEvents.push({
          type: 'assist_callout',
          ownerId: attacker.id,
          assistId: projectile.fromAssist,
          text: 'DOUBLE SMASH!!',
          x: hit.sparkX,
          y: hit.sparkY + 42,
        });
      }

      if (isPunishCounter) {
        emitAudio(world, 'punish_counter', hit.sparkX);
      } else if (isCounter) {
        emitAudio(world, 'hit_counter', hit.sparkX);
      } else if (hw.strength === 'light' || hw.strength === 'superMid') {
        emitAudio(world, 'hit_light', hit.sparkX);
      } else if (hw.strength === 'medium') {
        emitAudio(world, 'hit_medium', hit.sparkX);
      } else {
        emitAudio(world, 'hit_heavy', hit.sparkX);
      }

      triggerShake(world, isPunishCounter ? 9 : getShakeAmp(hw.strength, isCounter, false));

      // Hit-confirm lock-in for cinematic supers
      if (
        !isProjectile &&
        moveSpec?.id === 'M10' &&
        !world.superCinematic.active &&
        isCinematicHitConfirmSuper(attacker.characterId)
      ) {
        const cinChar = attacker.characterId as CharacterId;
        const script = getCinematicSuperScript(cinChar);
        if (script) {
        // Fire the character's super callout voice on confirmed hit lock-in!
        emitAudio(world, `voice_super_${attacker.characterId}` as AudioEvent['type'], attacker.x, { volume: 1.0 });
        // Hold KO at 1 HP until final cinematic blow lands!
        if (defender.hp <= 0) {
          defender.hp = 1;
        }
        world.superCinematic.active = true;
        world.superCinematic.casterId = attacker.id;
        world.superCinematic.victimId = defender.id;
        world.superCinematic.characterId = cinChar;
        const cinSuperLevel: 1 | 2 | 3 =
          attacker.currentMoveSuperLevel === 3 ? 3 : attacker.currentMoveSuperLevel === 1 ? 1 : 2;
        const hasPendingCrossover = Boolean(attacker.crossoverSuperActive && attacker.crossoverAssistId);
        world.superCinematic.tick = 0;
        world.superCinematic.duration = hasPendingCrossover ? script.duration + 48 : script.duration;
        world.superCinematic.superLevel = cinSuperLevel;
        world.superCinematic.casterWorldX = attacker.x;
        world.superCinematic.targetWorldX = defender.x;
        world.superCinematic.facing = attacker.facing;
        // Apply combo scaling with a cinematic floor so raw hits deal 100% while long combos scale down fairly
        const cinFloor = hasPendingCrossover ? 0.65 : cinSuperLevel === 3 ? 0.6 : cinSuperLevel === 2 ? 0.55 : 0.5;
        world.superCinematic.comboScale = Math.max(cinFloor, defender.comboScaleOnMe);
        world.superCinematic.nextHitIndex = 0;
        world.superCinematic.crossoverActive = hasPendingCrossover;
        world.superCinematic.crossoverAssistId = hasPendingCrossover ? attacker.crossoverAssistId! : null;
        const lastBeat = script.beats[script.beats.length - 1];
        world.superCinematic.crossoverStartTick = hasPendingCrossover
          ? (lastBeat ? lastBeat.tick : Math.round(script.duration * 0.78))
          : 0;
        world.superCinematic.crossoverTriggered = false;
        world.superCinematic.crossoverPhaseTick = 0;
        world.superCinematic.crossoverHitStage = 0;

        for (let aIdx = 0; aIdx < 2; aIdx++) {
          const as = world.assists[aIdx];
          as.hasActiveHitbox = false;
          as.hasActiveHurtbox = false;
        }

        world.pushbackJobs = [];
        attacker.vxFx = 0;
        attacker.vyFx = 0;
        attacker.hitstopTicks = 0;
        attacker.state = 'SUPER';
        defender.vxFx = 0;
        defender.vyFx = 0;
        defender.yFx = 0;
        defender.hitstopTicks = 0;
        defender.state = 'HITSTUN';
        defender.hitstunTicks = script.duration + 12;

        }
      }
    }
    const hitBehavior = packRegistry.getFighterBehavior(attacker.characterId);
    if (hitBehavior?.onHitConfirm && (moveSpec?.id || (isProjectile && projectile?.moveId))) {
      hitBehavior.onHitConfirm(
        makeBehaviorContext(world, attacker),
        (moveSpec?.id ?? projectile!.moveId) as MoveId,
        hitOutcome
      );
    }
  }
}

function classifyCounterOutcome(
  defender: FighterRuntime,
  hitPartPart: 'head' | 'body' | 'legs' | 'limb'
): 'normal' | 'counter' | 'punish_counter' {
  if (defender.state === 'THROW_EXEC') return 'normal';
  if (defender.state === 'THROW_WHIFF') return 'punish_counter';
  if (defender.state === 'COUNTER_STANCE') {
    const activeEnd = 18;
    return defender.moveTick > activeEnd ? 'punish_counter' : 'normal';
  }
  if (isAttackActiveState(defender) && defender.currentMoveId) {
    const defMove = getCharacterSpec(defender.characterId).moves[defender.currentMoveId];
    const inRecovery = defMove ? defender.moveTick >= defMove.startup + defMove.active : false;
    if (inRecovery && !defender.hasContacted) {
      return 'punish_counter';
    }
    return 'counter';
  }
  if (hitPartPart === 'limb') return 'punish_counter';
  return 'normal';
}

function setWorldRectFromLocal(out: Rect, originX: number, originY: number, facing: 1 | -1, local: Rect): void {
  out.x = facing === 1 ? originX + local.x : originX - local.x - local.w;
  out.y = originY + local.y;
  out.w = local.w;
  out.h = local.h;
}

function drawNextAssistMoveSlot(world: FightWorld, slot: AssistSlotState): AssistMoveSlot {
  const r = nextRng(world);
  if (slot.lastMoveIdx === null) {
    const idx = Math.min(2, Math.floor(r * 3)) as AssistMoveSlot;
    slot.lastMoveIdx = idx;
    return idx;
  }
  const pick = r < 0.5 ? 0 : 1;
  let idx: AssistMoveSlot = 0;
  if (slot.lastMoveIdx === 0) idx = pick === 0 ? 1 : 2;
  else if (slot.lastMoveIdx === 1) idx = pick === 0 ? 0 : 2;
  else idx = pick === 0 ? 0 : 1;
  slot.lastMoveIdx = idx;
  return idx;
}

function selectAssistMoveSlot(
  world: FightWorld,
  slot: AssistSlotState,
  owner: FighterRuntime,
  rawInput: RawInputFrame
): AssistMoveSlot {
  if (world.rules.assistControlMode === 'random') {
    return drawNextAssistMoveSlot(world, slot);
  }
  const relDir = toRelativeDir(rawInput.absDir, owner.facing);
  let idx: AssistMoveSlot = 0;
  if (relDir === 6 || relDir === 3 || relDir === 9) idx = 1;
  else if (relDir === 4 || relDir === 1 || relDir === 7) idx = 2;
  else idx = 0;
  slot.lastMoveIdx = idx;
  return idx;
}

function canOwnerCallAssist(world: FightWorld, owner: FighterRuntime): boolean {
  if (world.roundPhase !== 'FIGHT' || world.superFlash.active || world.superCinematic.active) return false;
  if (owner.hp <= 0 || owner.yFx !== 0) return false;
  if (isActionableGroundState(owner.state)) return true;
  if (
    isMoveInState(owner.state) &&
    owner.hasContacted &&
    owner.state !== 'THROW_EXEC' &&
    owner.state !== 'SUPER'
  ) {
    return true;
  }
  return false;
}

function canOwnerGuardCancelAssist(world: FightWorld, owner: FighterRuntime, rawInput: RawInputFrame): boolean {
  if (world.roundPhase !== 'FIGHT' || world.superFlash.active || world.superCinematic.active) return false;
  if (owner.hp <= 0 || owner.yFx !== 0 || owner.state !== 'GUARD_STUN') return false;
  if (owner.meter < EX_METER_COST) return false;
  const relDir = toRelativeDir(rawInput.absDir, owner.facing);
  return relDir === 6 || relDir === 3 || relDir === 9;
}

function spawnAssistProjectile(
  world: FightWorld,
  slot: AssistSlotState,
  move: AssistMoveDef,
  pIdx: number
): void {
  const cfg = move.projectile;
  if (!cfg || !slot.assistId) return;
  const spec = getAssistSpec(slot.assistId);
  const opp = world.fighters[1 - slot.ownerId];
  if (slot.isCrossoverFollowup) {
    slot.facing = opp.x >= slot.x ? 1 : -1;
  }
  const projW = slot.isCrossoverFollowup ? Math.max(cfg.width, 72) : cfg.width;
  const projH = slot.isCrossoverFollowup ? Math.max(cfg.height, 140) : cfg.height;
  const spawnX = Math.max(16, Math.min(STAGE_WIDTH - 16, slot.x + slot.facing * 26));
  const spawnY = slot.isCrossoverFollowup
    ? Math.max(Math.round(projH / 2), opp.y + 42)
    : Math.max(14, slot.y + 36);
  const vyPx = cfg.vy ? (cfg.vy[pIdx] ?? 0) : 0;
  const count = Math.max(1, cfg.count);
  const rawDmg = cfg.damageEach ?? Math.max(1, Math.round(move.damage / count));
  const crossoverBase = slot.isCrossoverFollowup
    ? Math.max(rawDmg, Math.round(spec.crossoverBonusDamage / count))
    : rawDmg;
  const dmg = slot.isCrossoverFollowup ? Math.round(crossoverBase * 1.25) : rawDmg;
  const gd = Math.max(1, Math.round(move.guardDamage / count));
  const chip = Math.max(0, Math.round(move.chip / count));

  world.projectiles.push({
    id: world.nextProjectileId++,
    ownerId: slot.ownerId,
    moveId: 'M6',
    fromAssist: slot.assistId,
    kind: cfg.kind ?? 'fireball',
    tags: [],
    durability: cfg.durability,
    nullifies: [],
    nonClashing: cfg.nonClashing,
    xFx: toFx(spawnX),
    yFx: toFx(spawnY),
    x: spawnX,
    y: spawnY,
    prevX: spawnX,
    prevY: spawnY,
    vxFx: toFx(cfg.vx * slot.facing),
    vyFx: toFx(vyPx),
    width: projW,
    height: projH,
    lifeTicks: cfg.lifeTicks,
    maxLifeTicks: cfg.lifeTicks,
    hitstopTicks: 0,
    damage: dmg,
    chip,
    guardDamage: gd,
    meterGain: 0,
    hitstun: move.hitstun,
    blockstun: move.blockstun,
    pushbackHit: Math.max(4, Math.round(move.pushbackHit / count)),
    pushbackBlock: Math.max(4, Math.round(move.pushbackBlock / count)),
    guardLevel: move.guardLevel,
    strength: move.strength,
    inputMethod: 'normal',
    isEX: false,
    slowTicks: cfg.slowTicks,
    hitUsers: new Set<FighterId>(),
    crossoverBonus: Boolean(slot.isCrossoverFollowup),
  });

  if (cfg.leavesSlowZone && pIdx === 0) {
    const zoneX = Math.max(0, Math.min(STAGE_WIDTH - 72, slot.x + slot.facing * 96 - 36));
    world.slowZones = world.slowZones.filter((wt) => !(wt.ownerId === slot.ownerId));
    world.slowZones.push({
      ownerId: slot.ownerId,
      x: zoneX,
      width: 72,
      remainingTicks: cfg.slowTicks ?? 120,
    });
  }
}

function getCrossoverMoveIdx(spec: AssistSpec): AssistMoveSlot {
  let bestIdx: AssistMoveSlot = 0;
  let bestScore = -1;
  for (let i = 0; i < 3; i++) {
    const idx = i as AssistMoveSlot;
    const m = spec.moves[idx];
    if (m.kind === 'buff') continue;
    const score = m.damage + (m.kind === 'melee' ? 5 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }
  return bestIdx;
}

function computeCrossoverFollowupPose(
  world: FightWorld,
  owner: FighterRuntime,
  opp: FighterRuntime,
  move: AssistMoveDef
): { x: number; y: number; facing: 1 | -1 } {
  const casterFacing: 1 | -1 = opp.x >= owner.x ? 1 : -1;
  if (move.kind === 'projectile') {
    const halfVp = Math.floor(VIEWPORT_WIDTH / 2);
    const camLeft = Math.max(0, Math.min(STAGE_WIDTH - VIEWPORT_WIDTH, world.camera.x - halfVp));
    const camRight = camLeft + VIEWPORT_WIDTH;
    const rawX = casterFacing === 1 ? camLeft + 52 : camRight - 52;
    const x = Math.max(24, Math.min(STAGE_WIDTH - 24, rawX));
    const y = Math.max(0, move.spawnOffsetY);
    const facing: 1 | -1 = opp.x >= x ? 1 : -1;
    return { x, y, facing };
  }
  const spaceBehindOpp = casterFacing === 1 ? STAGE_WIDTH - opp.x : opp.x;
  const crossUpAvailable = spaceBehindOpp >= 68;
  const rawX = crossUpAvailable ? opp.x + casterFacing * 58 : opp.x - casterFacing * 48;
  const x = Math.max(24, Math.min(STAGE_WIDTH - 24, rawX));
  const facing: 1 | -1 = crossUpAvailable ? (-casterFacing as 1 | -1) : casterFacing;
  return { x, y: Math.max(0, move.spawnOffsetY), facing };
}

function isCrossoverWindowOpenForSlot(world: FightWorld, slotIdx: FighterId): boolean {
  const slot = world.assists[slotIdx];
  const caster = world.fighters[slotIdx];
  if (!slot.assistId || slot.phase !== 'STANDBY' || caster.crossoverSuperActive) return false;
  const inFlash =
    world.roundPhase === 'SUPER_FLASH' && world.superFlash.active && world.superFlash.casterId === slotIdx;
  const inCin =
    world.superCinematic.active &&
    world.superCinematic.casterId === slotIdx &&
    !world.superCinematic.crossoverActive &&
    world.superCinematic.tick < 12;
  if (!inFlash && !inCin) return false;
  const superLvl = inFlash ? world.superFlash.superLevel : world.superCinematic.superLevel;
  if (superLvl === 3) return true;
  const infMeter =
    (world.rules.mode === 'training' && (world.trainingConfig?.infiniteMeter ?? true)) ||
    world.rules.startingSuperBars === 'infinite';
  return infMeter || caster.meter >= 1000;
}

function updateCrossoverWindows(world: FightWorld): void {
  world.crossoverWindowOpen[0] = isCrossoverWindowOpenForSlot(world, 0);
  world.crossoverWindowOpen[1] = isCrossoverWindowOpenForSlot(world, 1);
}

function tryTriggerCrossoverSuper(world: FightWorld, rawInputs: [RawInputFrame, RawInputFrame]): void {
  for (let i = 0; i < 2; i++) {
    const slotIdx = i as FighterId;
    if (!rawInputs[slotIdx].macroAssist) continue;
    const slot = world.assists[slotIdx];
    const caster = world.fighters[slotIdx];
    if (!slot.assistId || slot.phase !== 'STANDBY' || caster.crossoverSuperActive) continue;
    const inFlash =
      world.roundPhase === 'SUPER_FLASH' && world.superFlash.active && world.superFlash.casterId === slotIdx;
    const inCin =
      world.superCinematic.active &&
      world.superCinematic.casterId === slotIdx &&
      !world.superCinematic.crossoverActive &&
      world.superCinematic.tick <= 12;
    if (!inFlash && !inCin) continue;
    const superLvl = inFlash ? world.superFlash.superLevel : world.superCinematic.superLevel;
    const infMeter =
      (world.rules.mode === 'training' && (world.trainingConfig?.infiniteMeter ?? true)) ||
      world.rules.startingSuperBars === 'infinite';
    if (superLvl === 2 && !infMeter) {
      if (caster.meter < 1000) continue;
      caster.meter = Math.max(0, caster.meter - 1000);
    }

    const spec = getAssistSpec(slot.assistId);
    caster.crossoverSuperActive = true;
    caster.crossoverAssistId = slot.assistId;

    world.vfxEvents.push({
      type: 'crossover_super',
      casterId: caster.id,
      assistId: slot.assistId,
      title: spec.crossoverTitle,
      callout: spec.crossoverTitle,
      x: caster.x,
      y: caster.y + 64,
      facing: caster.facing,
    });
    emitAudio(world, 'crossover_super', caster.x, { volume: 1.0 });
    triggerShake(world, 6);

    if (inCin) {
      const cin = world.superCinematic;
      const cinScript = cin.characterId ? getCinematicSuperScript(cin.characterId) : null;
      if (cinScript) {
        cin.duration = cinScript.duration + 48;
      }
      const lastBeat = cinScript ? cinScript.beats[cinScript.beats.length - 1] : null;
      cin.crossoverActive = true;
      cin.crossoverAssistId = slot.assistId;
      cin.crossoverStartTick = Math.max(
        cin.tick + 2,
        lastBeat ? lastBeat.tick : Math.round(cin.duration * 0.78)
      );
      cin.crossoverTriggered = false;
      cin.crossoverPhaseTick = 0;
      cin.crossoverHitStage = 0;
      cin.comboScale = Math.max(0.5, cin.comboScale ?? 1.0);
    }
    break;
  }
  updateCrossoverWindows(world);
}

function dispatchCrossoverAssistFollowup(world: FightWorld, casterId: FighterId): void {
  const slot = world.assists[casterId];
  if (!slot.assistId || slot.phase !== 'STANDBY') return;
  const spec = getAssistSpec(slot.assistId);
  const owner = world.fighters[casterId];
  const opp = world.fighters[1 - casterId];
  const moveIdx = getCrossoverMoveIdx(spec);
  const move = spec.moves[moveIdx];
  slot.activeMoveIdx = moveIdx;
  slot.phase = 'ENTER';
  slot.phaseTick = 1;
  slot.isCrossoverFollowup = true;
  const pose = computeCrossoverFollowupPose(world, owner, opp, move);
  slot.facing = pose.facing;
  const spawnX = pose.x;
  const spawnY = pose.y;
  slot.xFx = toFx(spawnX);
  slot.yFx = toFx(spawnY);
  slot.x = spawnX;
  slot.y = spawnY;
  slot.prevX = spawnX;
  slot.prevY = spawnY;
  slot.vxFx = 0;
  slot.vyFx = 0;
  slot.armorHits = 99;
  slot.hasContacted = false;
  slot.isInterrupted = false;
  slot.buffApplied = false;
  slot.hitGroupsUsedMask = 0;
  slot.hasActiveHitbox = false;
  slot.hasActiveHurtbox = false;
  slot.cooldownMax = Math.round(spec.cooldownTicks * 1.5);

  world.vfxEvents.push({
    type: 'assist_spawn',
    ownerId: owner.id,
    assistId: slot.assistId,
    moveName: spec.crossoverTitle,
    x: spawnX,
    y: spawnY,
    facing: slot.facing,
  });
  emitAudio(world, 'assist_call', spawnX);
  world.vfxEvents.push({
    type: 'assist_callout',
    ownerId: owner.id,
    assistId: slot.assistId,
    text: spec.crossoverTitle,
    x: spawnX,
    y: spawnY + 72,
  });
}

function stepAssists(world: FightWorld, rawInputs: [RawInputFrame, RawInputFrame]): void {
  for (let i = 0; i < 2; i++) {
    const slot = world.assists[i];
    if (!slot.assistId) continue;
    const spec = getAssistSpec(slot.assistId);
    const owner = world.fighters[i];
    const opp = world.fighters[1 - i];

    slot.prevX = slot.x;
    slot.prevY = slot.y;

    if (slot.hitstopTicks > 0) {
      slot.hitstopTicks--;
      continue;
    }

    if (slot.phase === 'STANDBY') {
      if (rawInputs[i].macroAssist) {
        slot.callBufferTicks = 4;
      } else if (slot.callBufferTicks > 0) {
        slot.callBufferTicks--;
      }

      const isGuardCancel = slot.callBufferTicks > 0 && canOwnerGuardCancelAssist(world, owner, rawInputs[i]);
      if (slot.callBufferTicks > 0 && (isGuardCancel || canOwnerCallAssist(world, owner))) {
        slot.callBufferTicks = 0;
        const isCallCancel = !isGuardCancel && isMoveInState(owner.state) && owner.hasContacted;
        const moveIdx: AssistMoveSlot = isGuardCancel ? 2 : selectAssistMoveSlot(world, slot, owner, rawInputs[i]);
        const move = spec.moves[moveIdx];
        slot.activeMoveIdx = moveIdx;
        slot.facing = opp.x >= owner.x ? 1 : -1;

        const isBacklineSupport = !isGuardCancel && (move.kind === 'projectile' || move.kind === 'buff');
        const spawnX = isGuardCancel
          ? Math.max(24, Math.min(STAGE_WIDTH - 24, owner.x - slot.facing * 42))
          : isBacklineSupport
            ? Math.max(24, Math.min(STAGE_WIDTH - 24, owner.x - slot.facing * 68))
            : Math.max(24, Math.min(STAGE_WIDTH - 24, owner.x + slot.facing * move.spawnOffsetX));
        const spawnY = Math.max(0, move.spawnOffsetY);

        slot.xFx = toFx(spawnX);
        slot.yFx = toFx(spawnY);
        slot.x = spawnX;
        slot.y = spawnY;
        slot.prevX = spawnX;
        slot.prevY = spawnY;
        slot.vxFx = 0;
        slot.vyFx = 0;
        slot.armorHits = move.armorHits ?? 0;
        slot.hasContacted = false;
        slot.isInterrupted = false;
        slot.isGuardCancel = isGuardCancel;
        slot.counterCallRefunded = false;
        slot.buffApplied = false;
        slot.hitGroupsUsedMask = 0;
        slot.hasActiveHitbox = false;
        slot.hasActiveHurtbox = false;
        slot.cooldownMax = spec.cooldownTicks;

        if (isGuardCancel) {
          owner.meter -= EX_METER_COST;
          owner.state = 'IDLE';
          owner.blockstunTicks = 0;
          owner.hitstopTicks = 0;
          owner.stateTick = 1;
          slot.phase = 'STARTUP';
          slot.phaseTick = 1;
          world.vfxEvents.push({
            type: 'guard_cancel_assist',
            ownerId: owner.id,
            assistId: slot.assistId,
            x: owner.x,
            y: owner.y + 44,
          });
          emitAudio(world, 'guard_cancel_assist', owner.x);
          triggerShake(world, 4);
        } else {
          slot.phase = 'ENTER';
          // Call-Cancel compresses ENTER to 2 ticks & grants -1t recovery link grace
          slot.phaseTick = isCallCancel ? Math.max(1, spec.enterTicks - 1) : 1;
          if (isCallCancel) {
            const curMove = owner.currentMoveId ? getCharacterSpec(owner.characterId).moves[owner.currentMoveId] : null;
            if (curMove && owner.moveTick >= curMove.startup + curMove.active) {
              owner.moveTick++;
            }
            world.vfxEvents.push({
              type: 'cancel_flash',
              fighterId: owner.id,
              kind: 'assist',
              x: owner.x + owner.facing * 14,
              y: owner.y + 44,
            });
            emitAudio(world, 'cancel_flash', owner.x, { volume: 0.65 });
          }
        }

        world.vfxEvents.push({
          type: 'assist_spawn',
          ownerId: owner.id,
          assistId: slot.assistId,
          moveName: move.name,
          x: spawnX,
          y: spawnY,
          facing: slot.facing,
        });
        emitAudio(world, 'assist_call', spawnX);
        if (move.calloutText) {
          world.vfxEvents.push({
            type: 'assist_callout',
            ownerId: owner.id,
            assistId: slot.assistId,
            text: isGuardCancel ? 'GUARD CANCEL!!' : move.calloutText,
            x: spawnX,
            y: spawnY + 72,
          });
        }
      }
      continue;
    }

    if (slot.phase === 'COOLDOWN') {
      if (world.rules.mode === 'training' && (world.trainingConfig?.infiniteAssistCd ?? true)) {
        slot.cooldownRemaining = Math.min(slot.cooldownRemaining, 12);
      }
      slot.cooldownRemaining = Math.max(0, slot.cooldownRemaining - 1);
      if (slot.cooldownRemaining <= 0) {
        slot.phase = 'STANDBY';
        slot.phaseTick = 0;
        world.vfxEvents.push({
          type: 'assist_ready_ring',
          ownerId: owner.id,
          assistId: slot.assistId,
          x: owner.x,
          y: owner.y,
        });
        emitAudio(world, 'assist_ready', owner.x, { volume: 0.45 });
      }
      continue;
    }

    // Abort assist before ACTIVE if owner gets struck (crossover & guard-cancel are invincible)
    if (
      !slot.isCrossoverFollowup &&
      !slot.isGuardCancel &&
      (slot.phase === 'ENTER' || slot.phase === 'STARTUP') &&
      (owner.state === 'HITSTUN' ||
        owner.state === 'LAUNCHED' ||
        owner.state === 'KNOCKDOWN_FALL' ||
        owner.state === 'KO_FALL' ||
        owner.state === 'THROW_EXEC')
    ) {
      slot.phase = 'EXIT';
      slot.phaseTick = 1;
      slot.isInterrupted = true;
      slot.hasActiveHitbox = false;
      slot.hasActiveHurtbox = false;
      slot.armorHits = 0;
      world.vfxEvents.push({
        type: 'assist_exit',
        ownerId: owner.id,
        assistId: slot.assistId,
        x: slot.x,
        y: slot.y,
      });
      emitAudio(world, 'assist_exit', slot.x);
      continue;
    }

    const move = spec.moves[slot.activeMoveIdx];
    const hbW = spec.hurtbox.w;
    const hbH = move.lowProfile ? Math.round(spec.hurtbox.h * 0.62) : spec.hurtbox.h;

    if (slot.phase === 'ENTER') {
      slot.hasActiveHitbox = false;
      slot.hasActiveHurtbox = false;
      slot.phaseTick++;
      const enterLimit = slot.isCrossoverFollowup ? 2 : spec.enterTicks;
      if (slot.phaseTick > enterLimit) {
        slot.phase = 'STARTUP';
        slot.phaseTick = 1;
      }
      continue;
    }

    if (slot.phase === 'STARTUP') {
      slot.hasActiveHitbox = false;
      slot.hasActiveHurtbox = !slot.isCrossoverFollowup && !(slot.isGuardCancel && slot.phaseTick <= 10);
      if (slot.hasActiveHurtbox) {
        slot.activeHurtboxWorld.x = slot.x - Math.floor(hbW / 2);
        slot.activeHurtboxWorld.y = slot.y;
        slot.activeHurtboxWorld.w = hbW;
        slot.activeHurtboxWorld.h = hbH;
      }

      slot.phaseTick++;
      if (slot.phaseTick > move.startupTicks) {
        slot.phase = 'ACTIVE';
        slot.phaseTick = 1;
        if (slot.isCrossoverFollowup) {
          const pose = computeCrossoverFollowupPose(world, owner, opp, move);
          slot.facing = pose.facing;
          slot.xFx = toFx(pose.x);
          slot.yFx = toFx(pose.y);
          slot.x = pose.x;
          slot.y = pose.y;
          slot.prevX = pose.x;
          slot.prevY = pose.y;
        }
      }
      continue;
    }

    if (slot.phase === 'ACTIVE') {
      if (move.vxPerTick !== 0) {
        slot.xFx = Math.max(toFx(24), Math.min(toFx(STAGE_WIDTH - 24), slot.xFx + toFx(move.vxPerTick * slot.facing)));
      }
      if (move.vyPerTick) {
        slot.yFx = Math.max(0, slot.yFx + toFx(move.vyPerTick));
      }
      slot.x = toPx(slot.xFx);
      slot.y = toPx(slot.yFx);

      slot.hasActiveHurtbox = !slot.isCrossoverFollowup && !(slot.isGuardCancel && move.startupTicks + slot.phaseTick <= 10);
      if (slot.hasActiveHurtbox) {
        slot.activeHurtboxWorld.x = slot.x - Math.floor(hbW / 2);
        slot.activeHurtboxWorld.y = slot.y;
        slot.activeHurtboxWorld.w = hbW;
        slot.activeHurtboxWorld.h = hbH;
      }

      if (move.kind === 'buff' && !slot.buffApplied && slot.phaseTick === 1) {
        slot.buffApplied = true;
        if (owner.hp > 0 && Math.abs(owner.x - slot.x) <= (move.healRangePx ?? 95)) {
          const healHp = move.healHp ?? 45;
          const healGuard = move.healGuard ?? 200;
          owner.hp = Math.min(owner.maxHp, owner.hp + healHp);
          owner.guard = Math.min(owner.maxGuard, owner.guard + healGuard);
          world.vfxEvents.push({
            type: 'assist_heal',
            ownerId: owner.id,
            assistId: slot.assistId,
            x: owner.x,
            y: owner.y + 48,
            healHp,
            healGuard,
          });
        }
      }

      if (move.projectile) {
        for (let pIdx = 0; pIdx < move.projectile.fireTicks.length; pIdx++) {
          if (move.projectile.fireTicks[pIdx] === slot.phaseTick) {
            spawnAssistProjectile(world, slot, move, pIdx);
          }
        }
      }

      const useHitbox = move.kind !== 'buff' && (!move.projectile || Boolean(move.projectile.alsoMeleeHit));
      slot.hasActiveHitbox = false;
      if (useHitbox) {
        for (let k = 0; k < move.hitTicks.length; k++) {
          const startT = move.hitTicks[k];
          const endT = k < move.hitTicks.length - 1 ? move.hitTicks[k + 1] - 1 : move.activeTicks;
          if (slot.phaseTick >= startT && slot.phaseTick <= endT && (slot.hitGroupsUsedMask & (1 << k)) === 0) {
            setWorldRectFromLocal(slot.activeHitboxWorld, slot.x, slot.y, slot.facing, move.hitboxLocal);
            if (slot.isCrossoverFollowup) {
              slot.activeHitboxWorld.x -= 45;
              slot.activeHitboxWorld.w += 90;
              slot.activeHitboxWorld.y = 0;
              slot.activeHitboxWorld.h = 170;
            }
            slot.hasActiveHitbox = true;
            break;
          }
        }
      }

      slot.phaseTick++;
      if (slot.phaseTick > move.activeTicks) {
        slot.phase = 'RECOVERY';
        slot.phaseTick = 1;
        slot.hasActiveHitbox = false;
      }
      continue;
    }

    if (slot.phase === 'RECOVERY') {
      slot.hasActiveHitbox = false;
      slot.hasActiveHurtbox = !slot.isCrossoverFollowup;
      if (slot.hasActiveHurtbox) {
        slot.activeHurtboxWorld.x = slot.x - Math.floor(hbW / 2);
        slot.activeHurtboxWorld.y = slot.y;
        slot.activeHurtboxWorld.w = hbW;
        slot.activeHurtboxWorld.h = hbH;
      }

      slot.phaseTick++;
      if (slot.phaseTick > move.recoveryTicks) {
        slot.phase = 'EXIT';
        slot.phaseTick = 1;
        slot.hasActiveHurtbox = false;
        world.vfxEvents.push({
          type: 'assist_exit',
          ownerId: owner.id,
          assistId: slot.assistId,
          x: slot.x,
          y: slot.y,
        });
        emitAudio(world, 'assist_exit', slot.x);
      }
      continue;
    }

    if (slot.phase === 'EXIT') {
      slot.hasActiveHitbox = false;
      slot.hasActiveHurtbox = false;
      if (slot.isInterrupted) {
        slot.xFx = Math.max(toFx(16), Math.min(toFx(STAGE_WIDTH - 16), slot.xFx - toFx(3.5 * slot.facing)));
        slot.x = toPx(slot.xFx);
      }
      slot.phaseTick++;
      if (slot.phaseTick > spec.exitTicks) {
        slot.phase = 'COOLDOWN';
        slot.phaseTick = 0;
        let cd = spec.cooldownTicks;
        if (slot.isInterrupted) {
          cd = spec.cooldownTicks + 144;
        } else if (slot.isCrossoverFollowup) {
          cd = Math.round(spec.cooldownTicks * 1.5);
        } else if (slot.isGuardCancel) {
          cd = Math.round(spec.cooldownTicks * 1.25);
        }
        if (slot.counterCallRefunded) {
          cd = Math.max(60, cd - Math.round(spec.cooldownTicks * 0.15));
        }
        slot.cooldownMax = cd;
        slot.cooldownRemaining = slot.cooldownMax;
        slot.isInterrupted = false;
        slot.isCrossoverFollowup = false;
        slot.isGuardCancel = false;
        slot.counterCallRefunded = false;
      }
    }
  }
}

function resolveAssistHits(world: FightWorld, parsers: [MotionParser, MotionParser]): void {
  // 1. Assist Offense (Melee / Antiair / Rolling Buster)
  for (let i = 0; i < 2; i++) {
    const slot = world.assists[i];
    if (!slot.assistId || !slot.hasActiveHitbox || slot.hitstopTicks > 0) continue;
    const spec = getAssistSpec(slot.assistId);
    const move = spec.moves[slot.activeMoveIdx];
    const defender = world.fighters[1 - i];

    let hitIdx = -1;
    for (let k = 0; k < move.hitTicks.length; k++) {
      const startT = move.hitTicks[k];
      const endT = k < move.hitTicks.length - 1 ? move.hitTicks[k + 1] - 1 : move.activeTicks;
      if (slot.phaseTick >= startT && slot.phaseTick <= endT && (slot.hitGroupsUsedMask & (1 << k)) === 0) {
        hitIdx = k;
        break;
      }
    }
    if (hitIdx === -1) continue;

    if (hasInvuln(defender, 'strike') || hasInvuln(defender, 'full')) continue;
    if (move.guardLevel === 'L' && hasInvuln(defender, 'low')) continue;
    if (move.kind === 'projectile' && hasInvuln(defender, 'projectile')) continue;
    if (slot.y > 0 && hasInvuln(defender, 'antiair')) continue;

    const hitPart = defender.activeHurtboxes.find(
      (h) => !(h.part === 'head' && hasInvuln(defender, 'antiair')) && rectsOverlap(slot.activeHitboxWorld, h.rect)
    );
    if (!hitPart) continue;

    slot.hitGroupsUsedMask |= 1 << hitIdx;
    slot.hasContacted = true;

    // Counter stance parry check
    if (
      defender.state === 'COUNTER_STANCE' &&
      defender.moveTick >= 2 &&
      defender.moveTick <= (18)
    ) {
      slot.isInterrupted = true;
      slot.phase = 'EXIT';
      slot.phaseTick = 1;
      slot.hasActiveHitbox = false;
      slot.hasActiveHurtbox = false;
      slot.hitstopTicks = 6;
      defender.state = 'COUNTER_STRIKE';
      defender.currentMoveId = 'M12';
      defender.moveTick = 1;
      defender.stateTick = 1;
      defender.hasContacted = false;
      defender.hitGroupsUsed.clear();
      defender.hitstopTicks = 6;
      defender.facing = slot.x >= defender.x ? 1 : -1;
      defender.meter = Math.min(MAX_METER, defender.meter + 80);
      const parryX = Math.round((slot.x + defender.x) / 2);
      world.vfxEvents.push({ type: 'counter_parry', defenderId: defender.id, attackerId: slot.ownerId, x: parryX, y: 52 });
      emitAudio(world, 'counter_parry', parryX);
      triggerShake(world, 6);
      continue;
    }

    // Juggle check when airborne
    if (defender.yFx > 0) {
      if (!slot.isCrossoverFollowup && !move.juggle) {
        defender.vyFx = toFx(3.5);
        defender.vxFx = toFx(-2.0 * defender.facing);
        continue;
      }
      const juggleLimit = slot.isCrossoverFollowup ? Math.max(move.juggle?.limit ?? 0, 24) : move.juggle!.limit;
      if (defender.juggleCount >= juggleLimit) continue;
    }

    const defLatest = parsers[defender.id].ring.getLatest();
    const defRelToAssist: 1 | -1 = slot.x >= defender.x ? 1 : -1;
    const defDir = defLatest ? toRelativeDir(defLatest.frame.absDir, defRelToAssist) : 5;
    let isBlocked = false;
    if (isGuardableState(defender) && isBackDir(defDir)) {
      const downHeld = isDownDir(defLatest?.frame.absDir ?? 5);
      const graceStand = defender.guardGraceTicks > 0 && defender.lastGuardPosture === 'stand';
      const graceCrouch = defender.guardGraceTicks > 0 && defender.lastGuardPosture === 'crouch';
      if (move.guardLevel === 'H') isBlocked = true;
      else if (move.guardLevel === 'M' && (!downHeld || graceStand)) isBlocked = true;
      else if (move.guardLevel === 'L' && (downHeld || graceCrouch)) isBlocked = true;
    }

    const isCounter = !isBlocked && (isAttackActiveState(defender) || hitPart.part === 'limb') && defender.state !== 'THROW_EXEC';
    const isFinal = hitIdx === move.hitTicks.length - 1;
    const hitTotal = Math.max(1, move.hitTicks.length);
    const hitstop = getMultiHitHitstop(move.strength, hitIdx, hitTotal, isBlocked);
    const finalHitstop = isCounter ? Math.min(12, hitstop + 2) : hitstop;

    // Freeze ONLY defender and assist (never the main fighter!)
    defender.hitstopTicks = finalHitstop;
    slot.hitstopTicks = finalHitstop;
    defender.hitShakeAmp = getHitShakeAmp(move.strength, isCounter);

    const sparkX = Math.round(
      (Math.max(slot.activeHitboxWorld.x, hitPart.rect.x) +
        Math.min(slot.activeHitboxWorld.x + slot.activeHitboxWorld.w, hitPart.rect.x + hitPart.rect.w)) /
        2
    );
    const sparkY = Math.round(
      (Math.max(slot.activeHitboxWorld.y, hitPart.rect.y) +
        Math.min(slot.activeHitboxWorld.y + slot.activeHitboxWorld.h, hitPart.rect.y + hitPart.rect.h)) /
        2
    );

    if (isBlocked) {
      const baseChip = Math.floor(move.chip / hitTotal);
      const chipDmg = isFinal ? move.chip - baseChip * (hitTotal - 1) : baseChip;
      if (chipDmg > 0) defender.hp = Math.max(1, defender.hp - chipDmg);

      const baseGd = Math.floor(move.guardDamage / hitTotal);
      const gd = isFinal ? move.guardDamage - baseGd * (hitTotal - 1) : baseGd;
      defender.guard = Math.max(0, defender.guard - gd);
      defender.guardRegenDelay = 120;
      defender.meter = Math.min(MAX_METER, defender.meter + 15);

      const blkStun = isFinal ? move.blockstun : Math.max(6, move.blockstun - 4);
      const pbBlk = isFinal ? move.pushbackBlock : Math.min(5, move.pushbackBlock);
      if (defender.guard <= 0) {
        defender.state = 'GUARD_CRUSH';
        defender.guardCrushTicks = 60;
        defender.currentMoveId = null;
        defender.comboCountOnMe = 0;
        defender.comboMoveIndexOnMe = 0;
        defender.comboScaleOnMe = 1.0;
        defender.comboStarterIsLight = false;
        defender.hitZone = undefined;
        world.vfxEvents.push({ type: 'guard_crush', fighterId: defender.id, x: defender.x, y: defender.y + 54 });
        emitAudio(world, 'guard_crush', defender.x);
        triggerShake(world, 6);
      } else {
        defender.state = 'GUARD_STUN';
        defender.blockstunTicks = blkStun;
        world.vfxEvents.push({
          type: 'hit_spark',
          level: 4,
          strength: move.strength,
          facing: slot.facing,
          x: sparkX,
          y: sparkY,
          isGuardLow: defender.guard < Math.round(defender.maxGuard * 0.25),
        });
        emitAudio(world, 'guard_block', sparkX);
        triggerShake(world, getShakeAmp(move.strength, false, true));
      }
      addPushbackJob(world, defender.id, slot.ownerId, pbBlk, blkStun, false);
    } else {
      if (defender.superArmorHits > 0) {
        defender.superArmorHits--;
        const armorDmg = Math.floor((move.hits[hitIdx] ?? move.damage) * 0.7);
        defender.hp = Math.max(1, defender.hp - armorDmg);
        world.vfxEvents.push({ type: 'hit_spark', level: 2, x: sparkX, y: sparkY });
        emitAudio(world, 'hit_heavy', sparkX);
        continue;
      }

      defender.hitZone = hitPart.part === 'limb' ? (move.guardLevel === 'L' ? 'legs' : 'body') : hitPart.part;

      // Assist Proration: 0.80x as combo starter, +1 extra move index mid-combo (crossover preserves 0.50+ scaling)
      if (slot.isCrossoverFollowup) {
        defender.comboScaleOnMe = Math.max(0.5, defender.comboCountOnMe === 0 ? 0.8 : defender.comboScaleOnMe);
      } else if (defender.comboCountOnMe === 0) {
        defender.comboMoveIndexOnMe = 1;
        defender.comboScaleOnMe = 0.8;
        defender.comboStarterIsLight = false;
      } else if (hitIdx === 0) {
        defender.comboMoveIndexOnMe += 2;
        const baseDecay = Math.max(0.2, 1 - 0.12 * (defender.comboMoveIndexOnMe - 1));
        defender.comboScaleOnMe = defender.comboStarterIsLight ? Math.max(0.2, baseDecay * 0.85) : baseDecay;
      }
      defender.comboCountOnMe++;

      const rawBaseDmg = move.hits[hitIdx] ?? move.damage;
      const baseDmg = slot.isCrossoverFollowup
        ? Math.max(rawBaseDmg, Math.round(spec.crossoverBonusDamage / Math.max(1, move.hits.length)))
        : rawBaseDmg;
      const counterBonus = isCounter ? 1.15 : 1.0;
      const crossoverAssistMult = slot.isCrossoverFollowup ? 1.25 : 1.0;
      if (isCounter) {
        slot.counterCallRefunded = true;
      }
      if (slot.isGuardCancel) {
        // Guard Cancel Assist deals fixed non-lethal 35 damage total (never KOs!)
        const gcDmg = hitIdx === 0 ? 35 : 0;
        if (defender.hp > 1 && gcDmg > 0) {
          defender.hp = Math.max(1, defender.hp - gcDmg);
        }
      } else {
        const finalDamage = Math.max(
          1,
          Math.floor(baseDmg * counterBonus * crossoverAssistMult * defender.comboScaleOnMe)
        );
        defender.hp = Math.max(0, defender.hp - finalDamage);
        defender.meter = Math.min(MAX_METER, defender.meter + Math.round(finalDamage * 0.35));
      }

      defender.currentMoveId = null;
      defender.currentMoveIsEX = false;
      defender.currentMoveSuperLevel = 0;
      defender.currentMoveStrength = undefined;
      defender.superArmorHits = 0;

      world.comboHud[slot.ownerId] = {
        count: defender.comboCountOnMe,
        scalePct: Math.round(defender.comboScaleOnMe * 100),
        displayTicks: 90,
      };

      const assistOwnerInSuper =
        Boolean(slot.isCrossoverFollowup) &&
        world.fighters[slot.ownerId].state === 'SUPER' &&
        world.fighters[slot.ownerId].currentMoveId === 'M10';
      const rawStun = isFinal ? move.hitstun : 14;
      const baseStun = (assistOwnerInSuper ? Math.max(rawStun, 24) : rawStun) + (isCounter ? 4 : 0);
      const stunDecay = Math.max(0.5, 1 - 0.05 * (defender.comboMoveIndexOnMe - 1));
      const finalStun = Math.max(1, Math.floor(baseStun * stunDecay));
      const onHit: OnHitBehavior = slot.isGuardCancel ? 'knockdown' : assistOwnerInSuper ? 'stand' : isFinal ? move.onHit : 'stand';

      if (defender.hp <= 0) {
        const dir = defender.x >= slot.x ? 1 : -1;
        defender.state = 'KO_FALL';
        defender.knockdownPhaseTick = 0;
        defender.vxFx = toFx(4.2 * dir);
        defender.vyFx = toFx(6.0);
        defender.yFx = Math.max(1, defender.yFx);
      } else if (onHit === 'groundBounce') {
        defender.state = 'LAUNCHED';
        defender.isHardKnockdown = false;
        defender.groundBounceCount = 0;
        if (move.juggle) {
          if (defender.yFx === 0 && move.juggle.start !== undefined) defender.juggleCount = move.juggle.start;
          else defender.juggleCount += move.juggle.add;
        }
        const dir = defender.x >= slot.x ? 1 : -1;
        defender.vxFx = toFx(2.2 * dir);
        defender.vyFx = toFx(-7.2);
        defender.yFx = Math.max(toFx(12), defender.yFx);
      } else if (
        onHit === 'launch' ||
        onHit === 'knockdown' ||
        onHit === 'hardKnockdown' ||
        onHit === 'wallBounce' ||
        defender.yFx > 0
      ) {
        defender.state = onHit === 'launch' ? 'LAUNCHED' : 'KNOCKDOWN_FALL';
        defender.isHardKnockdown = onHit === 'hardKnockdown';
        if (move.juggle) {
          if (defender.yFx === 0 && move.juggle.start !== undefined) defender.juggleCount = move.juggle.start;
          else defender.juggleCount += move.juggle.add;
        }
        const dir = defender.x >= slot.x ? 1 : -1;
        const lv = move.launch ?? { vx: 3.4, vy: 5.5 };
        defender.vxFx = assistOwnerInSuper ? 0 : toFx(lv.vx * dir);
        defender.vyFx = assistOwnerInSuper ? toFx(2.2) : toFx(lv.vy);
        defender.yFx = Math.max(toFx(2), defender.yFx);

        if (onHit === 'wallBounce' && !defender.wallBounceUsed) {
          defender.wallBounceUsed = true;
          world.vfxEvents.push({ type: 'wall_bounce', x: dir > 0 ? STAGE_WIDTH - 24 : 24, y: defender.y + 40 });
          defender.vxFx = toFx(-3.0 * dir);
        }
      } else {
        defender.state = 'HITSTUN';
        defender.stateTick = 1;
        defender.hitstunTicks = finalStun;
        const pbHit = assistOwnerInSuper ? 0 : isFinal ? move.pushbackHit : Math.min(4, move.pushbackHit);
        addPushbackJob(world, defender.id, slot.ownerId, pbHit, Math.max(1, Math.round(finalStun * 0.6)), false);
      }

      world.vfxEvents.push({
        type: 'hit_spark',
        level: slot.isCrossoverFollowup || isCounter ? 3 : 2,
        strength: slot.isCrossoverFollowup ? 'superFinal' : move.strength,
        facing: slot.facing,
        x: sparkX,
        y: sparkY,
        counter: isCounter,
      });
      if (slot.isCrossoverFollowup && hitIdx === 0) {
        world.vfxEvents.push({
          type: 'assist_callout',
          ownerId: slot.ownerId,
          assistId: slot.assistId,
          text: 'DOUBLE SMASH!!',
          x: sparkX,
          y: sparkY + 42,
        });
      }
      emitAudio(world, isCounter ? 'hit_counter' : move.strength === 'medium' ? 'hit_medium' : 'hit_heavy', sparkX);
      triggerShake(world, getShakeAmp(move.strength, isCounter, false));
    }
  }

  // 2. Assist 1-hit Vulnerability / Interrupt check
  for (let i = 0; i < 2; i++) {
    const slot = world.assists[i];
    if (!slot.assistId || !slot.hasActiveHurtbox || slot.isInterrupted || slot.hitstopTicks > 0) continue;
    const attacker = world.fighters[1 - i];
    let struck = false;

    if (attacker.hitstopTicks === 0) {
      for (const hw of attacker.activeHitboxes) {
        if (attacker.hitGroupsUsed.has(hw.hitGroup)) continue;
        if (rectsOverlap(hw.rect, slot.activeHurtboxWorld)) {
          attacker.hitGroupsUsed.add(hw.hitGroup);
          attacker.hasContacted = true;
          attacker.hitstopTicks = 6;
          struck = true;
          break;
        }
      }
    }

    if (!struck) {
      // v4.0 guardPointWindow: absorb 1-hit non-super projectile
  for (const fighter of world.fighters) {
    if (!fighter.currentMoveId || !isMoveInState(fighter.state)) continue;
    const gMove = getCharacterSpec(fighter.characterId).moves[fighter.currentMoveId];
    if (!gMove?.guardPointWindow) continue;
    if (fighter.moveTick < gMove.guardPointWindow[0] || fighter.moveTick > gMove.guardPointWindow[1]) continue;
    const gpRect = worldRect(fighter.x, fighter.y, fighter.facing, { x: 12, y: 16, w: 54, h: 64 });
    for (const p of world.projectiles) {
      if (p.ownerId === fighter.id || p.nonClashing || p.durability <= 0 || p.lifeTicks <= 0) continue;
      if (p.tags.includes('super')) continue;
      const pRect: Rect = { x: p.x - p.width / 2, y: p.y - p.height / 2, w: p.width, h: p.height };
      if (!rectsOverlap(gpRect, pRect)) continue;
      if (p.durability <= 1) {
        p.durability = 0;
        fighter.meter = Math.min(MAX_METER, fighter.meter + 60);
        world.vfxEvents.push({ type: 'projectile_break', tags: p.tags, kind: p.kind, x: p.x, y: p.y });
        emitAudio(world, 'guard_block', p.x);
      }
    }
  }

  for (const p of world.projectiles) {
        if (p.ownerId !== attacker.id || p.durability <= 0 || p.noHitstun) continue;
        const pRect: Rect = { x: p.x - p.width / 2, y: p.y - p.height / 2, w: p.width, h: p.height };
        if (rectsOverlap(pRect, slot.activeHurtboxWorld)) {
          p.durability--;
          struck = true;
          break;
        }
      }
    }

    if (!struck) continue;

    if (slot.armorHits > 0) {
      slot.armorHits--;
      slot.hitstopTicks = 5;
      world.vfxEvents.push({ type: 'hit_spark', level: 2, x: slot.x, y: slot.y + 32 });
      emitAudio(world, 'hit_heavy', slot.x);
      continue;
    }

    slot.isInterrupted = true;
    slot.phase = 'EXIT';
    slot.phaseTick = 1;
    slot.hasActiveHitbox = false;
    slot.hasActiveHurtbox = false;
    slot.hitstopTicks = 6;
    attacker.meter = Math.min(MAX_METER, attacker.meter + 80);
    world.vfxEvents.push({ type: 'hit_spark', level: 3, x: slot.x, y: slot.y + 36, counter: true });
    world.vfxEvents.push({ type: 'assist_interrupt', ownerId: slot.ownerId, assistId: slot.assistId, x: slot.x, y: slot.y });
    emitAudio(world, 'assist_interrupt', slot.x);
    triggerShake(world, 4);
  }
}

function updateCameraAndPresentation(world: FightWorld): void {
  const [p1, p2] = world.fighters;
  const targetX = Math.max(VIEWPORT_WIDTH / 2, Math.min(STAGE_WIDTH - VIEWPORT_WIDTH / 2, (p1.x + p2.x) / 2));
  world.camera.x = Math.round(world.camera.x + (targetX - world.camera.x) * 0.25);

  const maxY = Math.max(p1.y, p2.y);
  const targetY = maxY > 120 ? Math.min(40, (maxY - 120) * 0.5) : 0;
  world.camera.y = Math.round(targetY);

  if (world.camera.shakeAmp >= 0.5) {
    const sx = nextRng(world) < 0.5 ? -1 : 1;
    const sy = nextRng(world) < 0.5 ? -1 : 1;
    world.camera.shakeX = Math.round(world.camera.shakeAmp * sx);
    world.camera.shakeY = Math.round(0.5 * world.camera.shakeAmp * sy);
    world.camera.shakeAmp *= 0.8;
  } else {
    world.camera.shakeAmp = 0;
    world.camera.shakeX = 0;
    world.camera.shakeY = 0;
  }

  // Update combo HUD decay
  for (let i = 0; i < 2; i++) {
    if (world.comboHud[i].displayTicks > 0) {
      world.comboHud[i].displayTicks--;
      if (world.comboHud[i].displayTicks === 0) {
        world.comboHud[i].count = 0;
      }
    }
  }
}

function updateKeyframes(world: FightWorld): void {
  for (const f of world.fighters) {
    if (f.currentMoveId && (isAttackActiveState(f) || f.state === 'THROW_EXEC')) {
      const move = getMoveSpec(f.characterId, f.currentMoveId);
      const inFlash = world.superFlash.active && world.superFlash.casterId === f.id;
      const tick = inFlash ? Math.max(1, f.flashTick) : Math.max(1, f.moveTick);
      const resolved = resolveKeyframeAtTick(move, tick, inFlash, f.skipStartupDrawings);
      f.currentKeyframe = resolved.keyframe;
      // Show the strike on the tick it connects; hit pause would otherwise freeze the wind-up pose
      const strikes = resolved.phase === 'startup' && move.startup > 0 && f.moveTick >= (move.hitTicks?.[0] ?? move.startup);
      f.currentAnimPhase = strikes ? 'active' : resolved.phase;
    } else {
      f.currentKeyframe = computeBasicAnimKeyframe(f.characterId, f.state, f.stateTick);
      f.currentAnimPhase = undefined;
    }
  }
}

function checkKOOrTimeOver(world: FightWorld): void {
  if (world.roundPhase !== 'FIGHT') return;
  const [p1, p2] = world.fighters;
  const p1Down = p1.hp <= 0;
  const p2Down = p2.hp <= 0;
  const timeUp = !world.rules.infiniteTime && world.roundTimerTicks <= 0;

  if (!p1Down && !p2Down && !timeUp) return;

  // Wait until hitstop finishes before triggering KO slowmo
  if ((p1Down || p2Down) && (p1.hitstopTicks > 0 || p2.hitstopTicks > 0)) return;

  let winnerId: FighterId | null = null;
  let isPerfect = false;
  if (p1Down && !p2Down) {
    winnerId = 1;
    isPerfect = p2.hp === p2.maxHp;
  } else if (p2Down && !p1Down) {
    winnerId = 0;
    isPerfect = p1.hp === p1.maxHp;
  } else if (timeUp) {
    const pct1 = p1.hp / p1.maxHp;
    const pct2 = p2.hp / p2.maxHp;
    if (pct1 > pct2) winnerId = 0;
    else if (pct2 > pct1) winnerId = 1;
  }

  const loserId: FighterId | null = winnerId === 0 ? 1 : winnerId === 1 ? 0 : null;
  const loserChar = loserId !== null ? world.fighters[loserId].characterId : null;

  world.roundPhase = 'KO_SLOWMO';
  world.phaseTick = 0;
  world.koSlowMo = {
    ticksRemaining: KO_SLOWMO_TICKS,
    accum: 0,
    winnerId,
    isPerfect,
    isTimeOver: timeUp && !p1Down && !p2Down,
  };

  world.vfxEvents.push({
    type: 'ko_burst',
    winnerId,
    loserId,
    loserChar,
    isPerfect,
    isTimeOver: world.koSlowMo.isTimeOver,
  });
  emitAudio(
    world,
    isPerfect ? 'perfect_fanfare' : 'ko_slowmo',
    loserId !== null ? world.fighters[loserId].x : world.camera.x
  );
  emitAudio(world, isPerfect ? 'voice_perfect' : 'voice_ko');
  triggerShake(world, 8);
}

function advanceRoundEnd(world: FightWorld): void {
  const { winnerId } = world.koSlowMo;
  if (winnerId !== null) {
    world.roundWins[winnerId]++;
    world.lastRoundWinner = winnerId;
    world.fighters[winnerId].state = 'WIN_POSE';
    world.fighters[winnerId].stateTick = 1;
    emitAudio(world, 'voice_you_win');
  } else {
    world.lastRoundWinner = 'draw';
  }
  world.roundPhase = 'ROUND_END';
  world.phaseTick = 0;
}

function stepEndPhaseFighters(world: FightWorld, parsers: [MotionParser, MotionParser]): void {
  const [p1, p2] = world.fighters;
  const pairs: Array<[FighterRuntime, FighterRuntime]> = [
    [p1, p2],
    [p2, p1],
  ];
  for (const [f, opp] of pairs) {
    if (
      f.state === 'KO_FALL' ||
      f.state === 'KNOCKDOWN_FALL' ||
      f.state === 'LAUNCHED' ||
      f.state === 'KNOCKDOWN_LIE'
    ) {
      stepFighterMotion(world, f, opp, parsers[f.id]);
      f.x = toPx(f.xFx);
      f.y = toPx(f.yFx);
    } else if (f.state === 'WIN_POSE') {
      f.stateTick++;
    }
  }
  resolvePushboxesAndWalls(world);
}

export function stepFightWorld(
  world: FightWorld,
  parsers: [MotionParser, MotionParser],
  rawInputs: [RawInputFrame, RawInputFrame]
): void {
  world.vfxEvents = [];
  world.audioEvents = [];
  world.realTick++;

  const [p1, p2] = world.fighters;
  p1.prevX = p1.x;
  p1.prevY = p1.y;
  p2.prevX = p2.x;
  p2.prevY = p2.y;
  parsers[0].setCharacterId(p1.characterId);
  parsers[1].setCharacterId(p2.characterId);
  parsers[0].setSupportedMoves(getSupportedMovesForChar(p1.characterId));
  parsers[1].setSupportedMoves(getSupportedMovesForChar(p2.characterId));

  // Stage 1: ALWAYS record inputs regardless of Hitstop / Super Flash / Slow-Mo — EXCEPT during superCinematic
  // (where localTick is frozen, otherwise buffered 236236+P / button inputs never expire and re-fire M10 on exit!).
  if (!world.superCinematic.active) {
    const p1AllowBackCmd = !isFighterUnderAttackThreat(world, p1, p2);
    const p2AllowBackCmd = !isFighterUnderAttackThreat(world, p2, p1);
    const p1PrevCharge = p1.chargeReadyRatio ?? 0;
    const p2PrevCharge = p2.chargeReadyRatio ?? 0;
    parsers[0].recordFrame(rawInputs[0], p1.localTick, p1.facing, p1.meter, p1.yFx === 0, p1AllowBackCmd, (p1.maxModeTicks ?? 0) > 0);
    parsers[1].recordFrame(rawInputs[1], p2.localTick, p2.facing, p2.meter, p2.yFx === 0, p2AllowBackCmd, (p2.maxModeTicks ?? 0) > 0);
    p1.chargeBackTicks = parsers[0].getChargeBackTicks();
    p2.chargeBackTicks = parsers[1].getChargeBackTicks();
    p1.chargeReadyRatio = parsers[0].getChargeReadyRatio(p1.localTick);
    p2.chargeReadyRatio = parsers[1].getChargeReadyRatio(p2.localTick);
    if (p1PrevCharge < 1 && p1.chargeReadyRatio >= 1) {
      world.vfxEvents.push({ type: 'charge_ready', fighterId: 0, x: p1.x, y: p1.y });
      emitAudio(world, 'charge_ready', p1.x, { volume: 0.45 });
    }
    if (p2PrevCharge < 1 && p2.chargeReadyRatio >= 1) {
      world.vfxEvents.push({ type: 'charge_ready', fighterId: 1, x: p2.x, y: p2.y });
      emitAudio(world, 'charge_ready', p2.x, { volume: 0.45 });
    }
  }
  if (!world.superCinematic.active && (world.roundPhase === 'FIGHT' || world.roundPhase === 'SUPER_FLASH')) {
    recordTrainingInputHistory(world, rawInputs[0], p1.facing);
  }

  if (world.roundPhase === 'MATCH_END') {
    stepEndPhaseFighters(world, parsers);
    updateCameraAndPresentation(world);
    updateKeyframes(world);
    return;
  }

  if (world.roundPhase === 'INTRO') {
    world.phaseTick++;
    if (world.phaseTick === 1) {
      p1.state = 'INTRO_POSE';
      p1.stateTick = 1;
      p2.state = 'INTRO_POSE';
      p2.stateTick = 1;
      world.audioEvents.push({ type: 'round_announce' });
      const isFinal =
        world.roundWins[0] === world.rules.roundsToWin - 1 &&
        world.roundWins[1] === world.rules.roundsToWin - 1 &&
        world.rules.roundsToWin > 1;
      world.audioEvents.push({
        type: isFinal ? 'voice_final_round' : world.roundNumber === 1 ? 'voice_round1' : 'voice_round2',
      });
    } else {
      p1.stateTick++;
      p2.stateTick++;
    }
    if (world.phaseTick >= 90) {
      world.roundPhase = 'FIGHT';
      world.phaseTick = 0;
      p1.state = 'IDLE';
      p1.stateTick = 1;
      p2.state = 'IDLE';
      p2.stateTick = 1;
      world.audioEvents.push({ type: 'voice_fight' });
      packRegistry.getFighterBehavior(p1.characterId)?.onRoundStart?.(makeBehaviorContext(world, p1));
      packRegistry.getFighterBehavior(p2.characterId)?.onRoundStart?.(makeBehaviorContext(world, p2));
    }
    updateCameraAndPresentation(world);
    updateKeyframes(world);
    return;
  }

  if (world.roundPhase === 'ROUND_END') {
    world.phaseTick++;
    stepEndPhaseFighters(world, parsers);
    if (world.phaseTick >= 90) {
      const p1Won = world.roundWins[0] >= world.rules.roundsToWin;
      const p2Won = world.roundWins[1] >= world.rules.roundsToWin;
      if (p1Won || p2Won) {
        world.matchWinner = p1Won ? 0 : 1;
        world.roundPhase = 'MATCH_END';
      } else {
        // Next round!
        world.roundNumber++;
        world.roundPhase = 'INTRO';
        world.phaseTick = 0;
        world.roundTimerTicks = resolveRoundTicks(world.rules);
        world.projectiles = [];
        world.slowZones = [];
        world.pushbackJobs = [];
        world.superCinematic.active = false;
        world.superCinematic.casterId = null;
        world.superCinematic.victimId = null;
        world.superCinematic.characterId = null;
        world.superCinematic.tick = 0;
        world.superCinematic.comboScale = 1;
        world.superCinematic.nextHitIndex = 0;
        world.superCinematic.crossoverActive = false;
        world.superCinematic.crossoverAssistId = null;
        world.superCinematic.crossoverStartTick = 0;
        world.superCinematic.crossoverTriggered = false;
        world.superCinematic.crossoverPhaseTick = 0;
        world.superCinematic.crossoverHitStage = 0;
        world.crossoverWindowOpen[0] = false;
        world.crossoverWindowOpen[1] = false;
        world.punishSlowMoTicks = 0;
        world.lastHitOutcome = null;
        const p1Aid = world.rules.comebackMeterAid && world.lastRoundWinner === 1 ? 500 : 0;
        const p2Aid = world.rules.comebackMeterAid && world.lastRoundWinner === 0 ? 500 : 0;
        resetFighterForNewRound(p1, true, p1Aid);
        resetFighterForNewRound(p2, true, p2Aid);
        applyStartingResources(p1, world.rules, true);
        applyStartingResources(p2, world.rules, true);
        resetAssistSlotInPlace(world.assists[0]);
        resetAssistSlotInPlace(world.assists[1]);
        parsers[0].reset();
        parsers[1].reset();
      }
    }
    updateCameraAndPresentation(world);
    updateKeyframes(world);
    return;
  }

  // Stage 0a: Super Flash 22f Freeze
  if (world.roundPhase === 'SUPER_FLASH' && world.superFlash.active) {
    tryTriggerCrossoverSuper(world, rawInputs);
    const caster = world.fighters[world.superFlash.casterId ?? 0];
    caster.flashTick++;
    world.superFlash.ticksRemaining--;
    if (world.superFlash.ticksRemaining <= 0) {
      world.superFlash.active = false;
      world.roundPhase = 'FIGHT';
      caster.flashTick = 0;
      caster.moveTick = 1; // Startup begins after Flash!
    }
    updateCrossoverWindows(world);
    updateCameraAndPresentation(world);
    updateKeyframes(world);
    return;
  }

  // Stage 0b: KO Slow-Mo (0.25x world clock over 24 real ticks)
  if (world.roundPhase === 'KO_SLOWMO') {
    world.koSlowMo.ticksRemaining--;
    world.koSlowMo.accum += KO_SLOWMO_SCALE;
    if (world.koSlowMo.ticksRemaining <= 0) {
      advanceRoundEnd(world);
      updateCameraAndPresentation(world);
      updateKeyframes(world);
      return;
    }
    if (world.koSlowMo.accum < 1.0) {
      updateCameraAndPresentation(world);
      updateKeyframes(world);
      return;
    }
    world.koSlowMo.accum -= 1.0;
  }

  // Stage 0d: Punish Counter 0.5x Slow-Mo (skips every other simulation tick while active)
  if ((world.punishSlowMoTicks ?? 0) > 0) {
    world.punishSlowMoTicks!--;
    if (world.punishSlowMoTicks! % 2 === 1) {
      updateCameraAndPresentation(world);
      updateKeyframes(world);
      return;
    }
  }

  // Stage 0c: Hit-Confirm Cinematic Super Freeze (freezes BOTH fighters, projectiles & inputs; syncs damage 1:1 with VFX)
  if (world.superCinematic.active && world.superCinematic.characterId !== null) {
    const cin = world.superCinematic;
    const cinChar = cin.characterId as CharacterId;
    const script = getCinematicSuperScript(cinChar)!;
    const caster = world.fighters[cin.casterId ?? 0];
    const victim = world.fighters[cin.victimId ?? 1];

    world.worldTick++;
    cin.tick++;
    if (cin.tick <= 12) {
      tryTriggerCrossoverSuper(world, rawInputs);
    } else {
      world.crossoverWindowOpen[0] = false;
      world.crossoverWindowOpen[1] = false;
    }
    caster.hitstopTicks = 0;
    caster.hitShakeOffset = 0;
    caster.vxFx = 0;
    caster.vyFx = 0;
    caster.state = 'SUPER';
    victim.hitstopTicks = 0;
    victim.vxFx = 0;
    victim.vyFx = 0;
    victim.yFx = 0;
    victim.xFx = toFx(cin.targetWorldX);
    victim.x = cin.targetWorldX;
    victim.y = 0;
    if (victim.state !== 'KO_FALL' && victim.state !== 'KNOCKDOWN_FALL') {
      victim.state = 'HITSTUN';
      victim.hitstunTicks = Math.max(victim.hitstunTicks, 20);
    }
    victim.hitShakeOffset = victim.hitShakeAmp && victim.hitShakeAmp > 0 ? (cin.tick % 2 === 0 ? victim.hitShakeAmp : -victim.hitShakeAmp) : 0;
    if (victim.hitShakeAmp && victim.hitShakeAmp > 0) {
      victim.hitShakeAmp = Math.max(0, victim.hitShakeAmp - 0.5);
    }

    const levelMult = getSuperLevelDmgMult(cin.superLevel) * ((caster.maxModeTicks ?? 0) > 0 ? MAX_MODE_SUPER_DMG_MULT : 1.0);
    const crossoverStart = cin.crossoverStartTick ?? Math.round(cin.duration * 0.78);
    if (cin.crossoverActive && cin.crossoverAssistId && cin.tick >= crossoverStart) {
      const assistSpec = getAssistSpec(cin.crossoverAssistId);
      const slot = world.assists[caster.id];
      const flankX = Math.max(24, Math.min(STAGE_WIDTH - 24, cin.targetWorldX - cin.facing * 48));
      cin.crossoverPhaseTick = (cin.crossoverPhaseTick ?? 0) + 1;

      if (!cin.crossoverTriggered) {
        cin.crossoverTriggered = true;
        cin.crossoverHitStage = 0;
        slot.phase = 'ACTIVE';
        slot.phaseTick = 1;
        slot.activeMoveIdx = getCrossoverMoveIdx(assistSpec);
        slot.isCrossoverFollowup = true;
        slot.facing = cin.facing;
        slot.xFx = toFx(flankX);
        slot.yFx = 0;
        slot.x = flankX;
        slot.y = 0;
        slot.prevX = flankX;
        slot.prevY = 0;
        slot.vxFx = 0;
        slot.vyFx = 0;
        slot.hasActiveHitbox = false;
        slot.hasActiveHurtbox = false;
        slot.cooldownMax = Math.round(assistSpec.cooldownTicks * 1.5);
        world.vfxEvents.push({
          type: 'assist_spawn',
          ownerId: caster.id,
          assistId: cin.crossoverAssistId,
          moveName: assistSpec.crossoverTitle,
          x: flankX,
          y: 0,
          facing: cin.facing,
        });
        world.vfxEvents.push({
          type: 'assist_callout',
          ownerId: caster.id,
          assistId: cin.crossoverAssistId,
          text: 'DOUBLE SMASH!!',
          x: flankX,
          y: 84,
        });
        emitAudio(world, 'crossover_super', cin.targetWorldX, { volume: 1.0 });
      } else if (slot.phase === 'ACTIVE') {
        slot.phaseTick++;
        if (cin.tick >= crossoverStart + 45) {
          slot.phase = 'EXIT';
          slot.phaseTick = 1;
          slot.hasActiveHitbox = false;
          slot.hasActiveHurtbox = false;
          world.vfxEvents.push({
            type: 'assist_exit',
            ownerId: caster.id,
            assistId: cin.crossoverAssistId,
            x: slot.x,
            y: slot.y,
          });
          emitAudio(world, 'assist_exit', slot.x);
        }
      } else if (slot.phase === 'EXIT') {
        slot.phaseTick++;
        if (slot.phaseTick > assistSpec.exitTicks) {
          slot.phase = 'COOLDOWN';
          slot.phaseTick = 0;
          slot.cooldownMax = Math.round(assistSpec.cooldownTicks * 1.5);
          slot.cooldownRemaining = slot.cooldownMax;
          slot.isInterrupted = false;
          slot.isCrossoverFollowup = false;
        }
      }

      const stage = cin.crossoverHitStage ?? 0;
      const stageTick = crossoverStart + stage * 14;
      if (stage < 3 && cin.tick >= stageTick) {
        cin.crossoverHitStage = stage + 1;
        const effectiveScale = Math.max(0.5, cin.comboScale ?? 1.0);
        cin.comboScale = effectiveScale;
        const totalBonusDmg = Math.max(
          3,
          Math.round(assistSpec.crossoverBonusDamage * 1.35 * (cin.superLevel === 3 ? 1.1 : 1.0) * effectiveScale)
        );
        const beat1 = Math.round(totalBonusDmg * 0.3);
        const beat2 = Math.round(totalBonusDmg * 0.3);
        const beatDmg = stage === 0 ? beat1 : stage === 1 ? beat2 : Math.max(1, totalBonusDmg - beat1 - beat2);
        victim.hp = victim.hp - beatDmg <= 0 ? 1 : victim.hp - beatDmg;
        victim.meter = Math.min(MAX_METER, victim.meter + Math.round(beatDmg * 0.6));
        victim.comboCountOnMe++;
        world.comboHud[caster.id] = {
          count: victim.comboCountOnMe,
          scalePct: Math.round(effectiveScale * 100),
          displayTicks: 90,
        };
        victim.hitShakeAmp = stage === 2 ? 10 : 8;
        world.vfxEvents.push({
          type: 'hit_spark',
          level: 3,
          strength: 'superFinal',
          facing: cin.facing,
          x: cin.targetWorldX,
          y: 44 + stage * 10,
          counter: false,
          characterId: caster.characterId,
        });
        emitAudio(world, 'hit_heavy', cin.targetWorldX, {
          pitchScale: stage === 0 ? 0.95 : stage === 1 ? 1.08 : 0.85,
          volume: 1.0,
        });
        triggerShake(world, 9);
      }
    }
    while (cin.nextHitIndex < script.beats.length) {
      const beat = script.beats[cin.nextHitIndex];
      const effectiveBeatTick = cin.crossoverActive && beat.isFinal ? beat.tick + 44 : beat.tick;
      if (effectiveBeatTick > cin.tick) break;
      cin.nextHitIndex++;
      if (beat.sfx) {
        emitAudio(world, beat.sfx, cin.targetWorldX, { pitchScale: beat.sfxPitch ?? 1.0, volume: 1.0 });
      }
      if (beat.vfxClipId) {
        world.vfxEvents.push({ type: 'pack_clip', clipId: beat.vfxClipId, x: cin.targetWorldX, y: 52, facing: cin.facing, scale: beat.isFinal ? 1.7 : 1.1 });
      }
      if (beat.damage > 0) {
        const cinScale = cin.comboScale ?? 1.0;
        const dmg = Math.max(1, Math.round(beat.damage * levelMult * cinScale));
        // Keep victim at 1 HP until the final scripted blow lands so the whole finisher hits cleanly
        if (!beat.isFinal && victim.hp - dmg <= 0) {
          victim.hp = 1;
        } else {
          victim.hp = Math.max(0, victim.hp - dmg);
        }
        victim.meter = Math.min(MAX_METER, victim.meter + Math.round(dmg * 0.6));
        victim.comboCountOnMe++;
        world.comboHud[caster.id] = {
          count: victim.comboCountOnMe,
          scalePct: Math.round(cinScale * 100),
          displayTicks: 90,
        };
        victim.hitShakeAmp = beat.isFinal ? 8 : 4;
        world.vfxEvents.push({
          type: 'hit_spark',
          level: beat.isFinal ? 3 : beat.strength === 'heavy' ? 2 : 1,
          strength: beat.strength,
          facing: cin.facing,
          x: cin.targetWorldX,
          y: beat.isFinal ? 54 : 44 + ((cin.nextHitIndex % 3) - 1) * 14,
          counter: false,
          characterId: caster.characterId,
        });
        triggerShake(world, beat.isFinal ? 9 : 4);
        if (beat.isFinal) {
          const dir = cin.facing;
          victim.state = victim.hp <= 0 ? 'KO_FALL' : 'KNOCKDOWN_FALL';
          victim.isHardKnockdown = true;
          victim.knockdownPhaseTick = 0;
          victim.vxFx = toFx(4.2 * dir);
          victim.vyFx = toFx(6.0);
          victim.yFx = toFx(2);
        }
      }
    }

    if (cin.tick >= cin.duration) {
      cin.active = false;
      cin.casterId = null;
      cin.victimId = null;
      cin.characterId = null;
      cin.tick = 0;
      cin.comboScale = 1;
      cin.nextHitIndex = 0;
      cin.crossoverActive = false;
      cin.crossoverAssistId = null;
      cin.crossoverStartTick = 0;
      cin.crossoverTriggered = false;
      cin.crossoverPhaseTick = 0;
      cin.crossoverHitStage = 0;
      world.crossoverWindowOpen[0] = false;
      world.crossoverWindowOpen[1] = false;
      caster.state = 'IDLE';
      caster.currentMoveId = null;
      caster.currentMoveIsEX = false;
      caster.currentMoveSuperLevel = 0;
      caster.crossoverSuperActive = false;
      caster.crossoverAssistId = null;
      caster.moveTick = 0;
      caster.stateTick = 1;
      victim.hitShakeAmp = 0;
      victim.hitShakeOffset = 0;
      for (let aIdx = 0; aIdx < 2; aIdx++) {
        const as = world.assists[aIdx];
        if (as.assistId && (as.phase === 'ENTER' || as.phase === 'STARTUP' || as.phase === 'ACTIVE' || as.phase === 'RECOVERY')) {
          as.phase = 'EXIT';
          as.phaseTick = 1;
          as.hasActiveHitbox = false;
          as.hasActiveHurtbox = false;
        }
      }
      // Clear any pre-cinematic or held motion buffers so M10 never double-fires on exit
      parsers[0].reset();
      parsers[1].reset();
      checkKOOrTimeOver(world);
    }

    updateCrossoverWindows(world);
    updateCameraAndPresentation(world);
    updateKeyframes(world);
    return;
  }

  // World clock advances
  world.worldTick++;
  if (world.roundPhase === 'FIGHT' && !world.rules.infiniteTime && world.roundTimerTicks > 0) {
    world.roundTimerTicks--;
  }

  // Decay slow zones
  for (const wt of world.slowZones) wt.remainingTicks--;
  world.slowZones = world.slowZones.filter((wt) => wt.remainingTicks > 0);

  // Pre-motion facing sync so side-switches after jump/roll/knockdown immediately align directional inputs
  updateFacings(world);

  // Stages 2-5: Hitstop & Fighter motion
  for (let i = 0; i < 2; i++) {
    const f = world.fighters[i];
    const opp = world.fighters[1 - i];
    if (f.hitstopTicks > 0) {
      f.hitstopTicks--;
      const isDefenderHitState =
        f.state === 'HITSTUN' ||
        f.state === 'LAUNCHED' ||
        f.state === 'KNOCKDOWN_FALL' ||
        f.state === 'KO_FALL' ||
        f.state === 'GUARD_STUN';
      if (isDefenderHitState) {
        const amp = f.hitShakeAmp ?? 2;
        f.hitShakeOffset = f.hitstopTicks % 2 === 0 ? amp : -amp;
      } else {
        f.hitShakeOffset = 0;
      }
      continue;
    }
    f.hitShakeOffset = 0;
    f.hitShakeAmp = 0;
    f.localTick++;
    stepFighterMotion(world, f, opp, parsers[i], Boolean(rawInputs[i].macroRoll));
  }

  // Stage 6: Pushboxes + Walls + Screen Wall
  resolvePushboxesAndWalls(world);

  // Stage 7: Facings
  updateFacings(world);

  // Stage 7b: Assists state machine
  for (let i = 0; i < 2; i++) {
    const f = world.fighters[i];
    if (!f.crossoverSuperActive) continue;
    if (f.state === 'SUPER' && f.currentMoveId === 'M10') {
      if (!isCinematicHitConfirmSuper(f.characterId) && world.assists[f.id].phase === 'STANDBY') {
        const m10 = getCharacterSpec(f.characterId).moves.M10;
        const relayTick = Math.max(12, Math.round((m10.startup + m10.active) * 0.62));
        if (f.moveTick >= relayTick) {
          dispatchCrossoverAssistFollowup(world, f.id);
        }
      }
    } else {
      if (world.assists[f.id].phase === 'STANDBY' && isActionableGroundState(f.state)) {
        dispatchCrossoverAssistFollowup(world, f.id);
      }
      f.crossoverSuperActive = false;
      f.crossoverAssistId = null;
    }
  }
  stepAssists(world, rawInputs);

  // Rebuild boxes before throws & hits
  rebuildFighterBoxes(p1);
  rebuildFighterBoxes(p2);

  // Stage 8: Projectiles
  stepProjectiles(world);

  // Stage 9: Throws & Tech
  resolveThrows(world, parsers);

  // Stage 10-11: Strikes, Assist Hits, Guards, Pushback Jobs
  resolveHits(world, parsers);
  resolveAssistHits(world, parsers);
  stepPushbacks(world);

  // Final Screen Wall safety clamp after throws/hits/pushbacks (keeps |p1.x - p2.x| <= MAX_PLAYER_SEPARATION)
  const finalMaxSepFx = toFx(MAX_PLAYER_SEPARATION);
  const finalSep = p2.xFx - p1.xFx;
  if (Math.abs(finalSep) > finalMaxSepFx) {
    const excess = Math.abs(finalSep) - finalMaxSepFx;
    const sign = Math.sign(finalSep);
    const halfEx = Math.round(excess / 2);
    const half1 = toFx(getCharacterSpec(p1.characterId).hurtbox.push / 2);
    const half2 = toFx(getCharacterSpec(p2.characterId).hurtbox.push / 2);
    p1.xFx = Math.max(half1, Math.min(toFx(STAGE_WIDTH) - half1, p1.xFx + sign * halfEx));
    p2.xFx = Math.max(half2, Math.min(toFx(STAGE_WIDTH) - half2, p2.xFx - sign * (excess - halfEx)));
  }

  // Sync pixel coordinates & guard against ±1px rounding drift past MAX_PLAYER_SEPARATION
  p1.x = toPx(p1.xFx);
  p1.y = toPx(p1.yFx);
  p2.x = toPx(p2.xFx);
  p2.y = toPx(p2.yFx);
  const finalPxSep = p2.x - p1.x;
  if (Math.abs(finalPxSep) > MAX_PLAYER_SEPARATION) {
    const pxExcess = Math.abs(finalPxSep) - MAX_PLAYER_SEPARATION;
    const pxSign = Math.sign(finalPxSep);
    const halfPx1 = Math.ceil(getCharacterSpec(p1.characterId).hurtbox.push / 2);
    const halfPx2 = Math.ceil(getCharacterSpec(p2.characterId).hurtbox.push / 2);
    const p1Step = Math.ceil(pxExcess / 2);
    const p2Step = pxExcess - p1Step;
    p1.x = Math.max(halfPx1, Math.min(STAGE_WIDTH - halfPx1, p1.x + pxSign * p1Step));
    p2.x = Math.max(halfPx2, Math.min(STAGE_WIDTH - halfPx2, p2.x - pxSign * p2Step));
    p1.xFx = toFx(p1.x);
    p2.xFx = toFx(p2.x);
  }
  rebuildFighterBoxes(p1);
  rebuildFighterBoxes(p2);

  // MAX Burst Mode activation & countdown (all modes!)
  if (world.roundPhase === 'FIGHT' && !world.superCinematic.active) {
    for (const fi of [0, 1] as const) {
      const f = world.fighters[fi];
      if ((f.maxModeTicks ?? 0) > 0) {
        f.maxModeTicks = Math.max(0, f.maxModeTicks - 1);
        f.maxGauge = Math.round((f.maxModeTicks / MAX_MODE_TICKS) * MAX_GAUGE_MAX);
      } else if (
        rawInputs[fi].maxBurst &&
        (f.maxGauge ?? 0) >= MAX_GAUGE_MAX &&
        f.state !== 'HITSTUN' &&
        f.state !== 'LAUNCHED' &&
        f.state !== 'KNOCKDOWN_FALL' &&
        f.state !== 'KO_FALL' &&
        f.state !== 'SUPER'
      ) {
        f.maxModeTicks = MAX_MODE_TICKS;
        f.maxGauge = MAX_GAUGE_MAX;
        world.vfxEvents.push({ type: 'max_burst', fighterId: fi, x: f.x, y: f.y + 44 });
        emitAudio(world, 'max_burst', f.x, { volume: 1.0 });
        triggerShake(world, 7);
      }
    }
  }

  // Party / Match Rules infinite SUPER meter
  if (world.rules.startingSuperBars === 'infinite') {
    for (const f of world.fighters) {
      f.meter = MAX_METER;
    }
  }

  // Training mode auto-refill HP & meter according to trainingConfig
  if (world.rules.mode === 'training') {
    const cfg = world.trainingConfig ?? { autoHeal: true, infiniteMeter: true };
    for (const f of world.fighters) {
      if (cfg.autoHeal && f.state === 'IDLE' && f.stateTick > 90) {
        f.hp = f.maxHp;
        f.guard = f.maxGuard;
      }
      if (cfg.infiniteMeter) {
        f.meter = MAX_METER;
        if ((f.maxModeTicks ?? 0) === 0) {
          f.maxGauge = MAX_GAUGE_MAX;
        }
      }
    }
  }

  updateCrossoverWindows(world);
  checkKOOrTimeOver(world);
  updateCameraAndPresentation(world);
  updateKeyframes(world);
}

export class FightSimulator {
  public world: FightWorld;
  public readonly parsers: [MotionParser, MotionParser] = [new MotionParser(), new MotionParser()];

  constructor(rules: FightRules, seed = 20261217) {
    this.world = createFightWorld(rules, seed);
    this.parsers[0].setCharacterId(rules.p1Char);
    this.parsers[1].setCharacterId(rules.p2Char);
    this.parsers[0].setSupportedMoves(getSupportedMovesForChar(rules.p1Char));
    this.parsers[1].setSupportedMoves(getSupportedMovesForChar(rules.p2Char));
  }

  public setComboAssist(playerId: FighterId, enabled: boolean): void {
    this.parsers[playerId].setComboAssist(enabled);
  }

  public setTrainingConfig(partial: Partial<TrainingConfig>): void {
    const cur = this.world.trainingConfig ?? { autoHeal: true, infiniteMeter: true };
    this.world.trainingConfig = { ...cur, ...partial };
  }

  public resetTrainingPositions(): void {
    const [p1, p2] = this.world.fighters;
    const cfg = this.world.trainingConfig ?? { autoHeal: true, infiniteMeter: true };
    resetFighterForNewRound(p1, false, 0);
    resetFighterForNewRound(p2, false, 0);
    resetAssistSlotInPlace(this.world.assists[0]);
    resetAssistSlotInPlace(this.world.assists[1]);
    if (cfg.infiniteMeter) {
      p1.meter = MAX_METER;
      p2.meter = MAX_METER;
      p1.maxGauge = MAX_GAUGE_MAX;
      p2.maxGauge = MAX_GAUGE_MAX;
    }
    this.world.projectiles = [];
    this.world.slowZones = [];
    this.world.pushbackJobs = [];
    this.world.superFlash.active = false;
    this.world.superFlash.ticksRemaining = 0;
    this.world.superCinematic.active = false;
    this.world.superCinematic.casterId = null;
    this.world.superCinematic.victimId = null;
    this.world.superCinematic.characterId = null;
    this.world.superCinematic.tick = 0;
    this.world.superCinematic.comboScale = 1;
    this.world.superCinematic.nextHitIndex = 0;
    this.world.superCinematic.crossoverActive = false;
    this.world.superCinematic.crossoverAssistId = null;
    this.world.superCinematic.crossoverStartTick = 0;
    this.world.superCinematic.crossoverTriggered = false;
    this.world.superCinematic.crossoverPhaseTick = 0;
    this.world.superCinematic.crossoverHitStage = 0;
    this.world.crossoverWindowOpen[0] = false;
    this.world.crossoverWindowOpen[1] = false;
    this.world.punishSlowMoTicks = 0;
    this.world.lastHitOutcome = null;
    this.world.roundPhase = 'FIGHT';
    this.world.comboHud = [
      { count: 0, scalePct: 100, displayTicks: 0 },
      { count: 0, scalePct: 100, displayTicks: 0 },
    ];
    this.world.trainingInputHistory = [];
    TRAINING_HISTORY_TRACKER.delete(this.world);
    this.parsers[0].reset();
    this.parsers[1].reset();
    rebuildFighterBoxes(p1);
    rebuildFighterBoxes(p2);
    updateCameraAndPresentation(this.world);
    updateKeyframes(this.world);
  }

  public step(rawInputs: [RawInputFrame, RawInputFrame]): void {
    stepFightWorld(this.world, this.parsers, rawInputs);
  }

  /** Advances one tick with both players idle (tests and tools) */
  public stepWithEmptyInputs(): void {
    this.step([createEmptyRawInput(), createEmptyRawInput()]);
  }
}
