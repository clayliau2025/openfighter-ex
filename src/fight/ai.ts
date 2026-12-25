import { getMoveSpec } from './frameData';
import { createEmptyRawInput } from './motionParser';
import { packRegistry } from '../packs/registry';
import type {
  Btn,
  CharacterId,
  CpuDifficulty,
  Dir,
  FighterActionState,
  FighterId,
  FighterRuntime,
  FightWorld,
  MoveId,
  RawInputFrame,
} from './types';

interface AiPerceptionSnapshot {
  oppX: number;
  oppY: number;
  oppState: FighterRuntime['state'];
  oppMoveId: MoveId | null;
  oppMoveTick: number;
  oppFacing: 1 | -1;
  oppIsThrowing: boolean;
  oppWakeupProtected: boolean;
  hasIncomingProjectile: boolean;
}

interface DifficultyProfile {
  perceptionDelay: number;
  guardChance: number;
  correctGuardMixChance: number;
  techChance: number;
  antiAirChance: number;
  comboCancelChance: number;
  blockStringMedChance: number;
  blockStringSpecialChance: number;
  exUseChance: number;
  superUseChance: number;
  throwChance: number;
  assistChance: number;
  crossoverAssistChance: number;
  attackCooldownMin: number;
  attackCooldownMax: number;
  postBlockPauseMin: number;
  postBlockPauseMax: number;
}

const PROFILES: Record<CpuDifficulty, DifficultyProfile> = {
  easy: {
    perceptionDelay: 18,
    guardChance: 0.16,
    correctGuardMixChance: 0.4,
    techChance: 0.0,
    antiAirChance: 0.15,
    comboCancelChance: 0.15,
    blockStringMedChance: 0.1,
    blockStringSpecialChance: 0.0,
    exUseChance: 0.08,
    superUseChance: 0.15,
    throwChance: 0.01,
    assistChance: 0.12,
    crossoverAssistChance: 0.0,
    attackCooldownMin: 48,
    attackCooldownMax: 74,
    postBlockPauseMin: 26,
    postBlockPauseMax: 40,
  },
  normal: {
    perceptionDelay: 10,
    guardChance: 0.52,
    correctGuardMixChance: 0.75,
    techChance: 0.22,
    antiAirChance: 0.55,
    comboCancelChance: 0.62,
    blockStringMedChance: 0.25,
    blockStringSpecialChance: 0.08,
    exUseChance: 0.35,
    superUseChance: 0.55,
    throwChance: 0.025,
    assistChance: 0.42,
    crossoverAssistChance: 0.35,
    attackCooldownMin: 34,
    attackCooldownMax: 56,
    postBlockPauseMin: 16,
    postBlockPauseMax: 28,
  },
  hard: {
    perceptionDelay: 5,
    guardChance: 0.86,
    correctGuardMixChance: 0.94,
    techChance: 0.55,
    antiAirChance: 0.88,
    comboCancelChance: 0.9,
    blockStringMedChance: 0.45,
    blockStringSpecialChance: 0.12,
    exUseChance: 0.72,
    superUseChance: 0.85,
    throwChance: 0.055,
    assistChance: 0.78,
    crossoverAssistChance: 0.7,
    attackCooldownMin: 18,
    attackCooldownMax: 30,
    postBlockPauseMin: 8,
    postBlockPauseMax: 16,
  },
};

function preferredRange(charId: CharacterId): number {
  switch (charId) {
    default: return packRegistry.getFighterAiPolicy(charId)?.preferredMinRange ?? 90;
  }
}

function isIdleLikeState(state: FighterActionState): boolean {
  return state === 'IDLE' || state === 'WALK_FWD' || state === 'WALK_BACK' || state === 'CROUCH';
}

function isActionableGround(state: FighterActionState): boolean {
  return (
    state === 'IDLE' ||
    state === 'WALK_FWD' ||
    state === 'WALK_BACK' ||
    state === 'CROUCH' ||
    state === 'GUARD_STAND' ||
    state === 'GUARD_CROUCH'
  );
}

interface QueuedMotionStep {
  relDir: Dir;
  held?: Partial<Record<Btn, boolean>>;
  macroThrow?: boolean;
}

export class FightAI {
  private readonly myId: FighterId;
  private difficulty: CpuDifficulty;
  private perceptionQueue: AiPerceptionSnapshot[] = [];
  private prevHeld: Record<Btn, boolean> = {
    LP: false,
    MP: false,
    HP: false,
    LK: false,
    MK: false,
    HK: false,
  };
  private rngState: number;

  private actionCooldown = 0;
  private guardHoldTicks = 0;
  private guardCrouch = false;
  private moveDecisionTicks = 0;
  private moveDirChoice: -1 | 0 | 1 = 0;
  private dashQueue: Dir[] = [];
  private motionQueue: QueuedMotionStep[] = [];
  private prevOppState: FighterActionState = 'IDLE';
  private oppPostWakeupWindow = 0;
  private didBlockCancelThisString = false;
  private wasAttackBlocked = false;
  private throwCooldownTicks = 0;
  private assistCooldownTicks = 0;
  private crossoverWindowEvaluated = false;
  private oppCrouchStreak = 0;
  private lastSuperGuardRollTick = -999;

  constructor(playerId: FighterId, difficulty: CpuDifficulty, seed = 987654321) {
    this.myId = playerId;
    this.difficulty = difficulty;
    this.rngState = seed >>> 0;
  }

  private rand(): number {
    this.rngState = (this.rngState * 1664525 + 1013904223) >>> 0;
    return this.rngState / 4294967296;
  }

  private toAbsDir(relDir: Dir, facing: 1 | -1): Dir {
    if (facing === 1) return relDir;
    switch (relDir) {
      case 1: return 3;
      case 3: return 1;
      case 4: return 6;
      case 6: return 4;
      case 7: return 9;
      case 9: return 7;
      default: return relDir;
    }
  }

  private finalizeFrame(
    absDir: Dir,
    wantHeld: Partial<Record<Btn, boolean>>,
    macroThrow = false,
    macroAssist = false
  ): RawInputFrame {
    const out = createEmptyRawInput();
    out.absDir = absDir;
    out.macroThrow = macroThrow;
    out.macroAssist = macroAssist;

    const btns: Btn[] = ['LP', 'MP', 'HP', 'LK', 'MK', 'HK'];
    for (const b of btns) {
      const h = Boolean(wantHeld[b]);
      out.held[b] = h;
      out.pressed[b] = h && !this.prevHeld[b];
      out.released[b] = !h && this.prevHeld[b];
      this.prevHeld[b] = h;
    }
    return out;
  }

  private queueQcf(isEX = false): void {
    this.motionQueue = [
      { relDir: 2 },
      { relDir: 3 },
      { relDir: 6, held: isEX ? { MP: true, HP: true } : { HP: true } },
    ];
  }

  private queueQcfKick(isEX = false): void {
    this.motionQueue = [
      { relDir: 2 },
      { relDir: 3 },
      { relDir: 6, held: isEX ? { MK: true, HK: true } : { HK: true } },
    ];
  }

  private queueDp(isEX = false): void {
    this.motionQueue = [
      { relDir: 6 },
      { relDir: 2 },
      { relDir: 3, held: isEX ? { MP: true, HP: true } : { HP: true } },
    ];
  }

  private queueQcbKick(isEX = false): void {
    this.motionQueue = [
      { relDir: 2 },
      { relDir: 1 },
      { relDir: 4, held: isEX ? { MK: true, HK: true } : { HK: true } },
    ];
  }

  private queueQcbKickStrength(btn: 'LK' | 'MK' | 'HK'): void {
    this.motionQueue = [
      { relDir: 2 },
      { relDir: 1 },
      { relDir: 4, held: { [btn]: true } },
    ];
  }

  private queueSuper(): void {
    this.motionQueue = [
      { relDir: 2 },
      { relDir: 3 },
      { relDir: 6 },
      { relDir: 2 },
      { relDir: 3 },
      { relDir: 6, held: { HP: true } },
    ];
  }

  public decide(world: FightWorld): RawInputFrame {
    const me = world.fighters[this.myId];
    const opp = world.fighters[1 - this.myId];
    const profile = PROFILES[this.difficulty];

    // Track opponent wakeup protection window
    if (this.prevOppState === 'WAKEUP' && opp.state !== 'WAKEUP') {
      this.oppPostWakeupWindow = 10;
    } else if (this.oppPostWakeupWindow > 0) {
      this.oppPostWakeupWindow--;
    }
    this.prevOppState = opp.state;

    const wakeupProtected =
      opp.state === 'KNOCKDOWN_FALL' ||
      opp.state === 'KNOCKDOWN_LIE' ||
      opp.state === 'WAKEUP' ||
      opp.postWakeupThrowProtectTicks > 0 ||
      this.oppPostWakeupWindow > 0;

    // Record current snapshot into delayed perception queue
    const hasProj = world.projectiles.some(
      (p) => (p.ownerId === opp.id && Math.abs(p.x - me.x) < 260)
    );
    if (opp.state === 'CROUCH' || opp.state === 'GUARD_CROUCH') this.oppCrouchStreak++;
    else this.oppCrouchStreak = 0;

    this.perceptionQueue.push({
      oppX: opp.x,
      oppY: opp.y,
      oppState: opp.state,
      oppMoveId: opp.currentMoveId,
      oppMoveTick: opp.moveTick,
      oppFacing: opp.facing,
      oppIsThrowing: opp.state === 'THROW_STARTUP' || (opp.state === 'THROW_EXEC' && opp.throwTechTimer > 0),
      oppWakeupProtected: wakeupProtected,
      hasIncomingProjectile: hasProj,
    });

    const snap =
      this.perceptionQueue.length > profile.perceptionDelay
        ? this.perceptionQueue.shift()!
        : this.perceptionQueue[0];

    if (this.throwCooldownTicks > 0) this.throwCooldownTicks--;
    if (this.assistCooldownTicks > 0) this.assistCooldownTicks--;

    // 0. Crossover Super Trigger (available during Super Flash 22f or Super Cinematic first 12f)
    if (world.crossoverWindowOpen[this.myId]) {
      if (!this.crossoverWindowEvaluated) {
        this.crossoverWindowEvaluated = true;
        if (profile.crossoverAssistChance > 0 && this.rand() < profile.crossoverAssistChance) {
          return this.finalizeFrame(5, {}, false, true);
        }
      }
    } else {
      this.crossoverWindowEvaluated = false;
    }

    if (world.roundPhase !== 'FIGHT') {
      if (world.roundPhase !== 'SUPER_FLASH') {
        this.motionQueue = [];
        this.dashQueue = [];
      }
      return this.finalizeFrame(5, {});
    }

    // Idle-only cooldown decrement (#65 §4): guarantees clear punish/recovery gaps!
    if (isIdleLikeState(me.state)) {
      if (this.wasAttackBlocked) {
        this.wasAttackBlocked = false;
        this.didBlockCancelThisString = false;
        const pause =
          profile.postBlockPauseMin +
          Math.floor(this.rand() * (profile.postBlockPauseMax - profile.postBlockPauseMin + 1));
        this.actionCooldown = Math.max(this.actionCooldown, pause);
      }
      if (this.actionCooldown > 0) this.actionCooldown--;
    }

    // Step queued classic motion inputs over real frames
    if (this.motionQueue.length > 0) {
      const step = this.motionQueue.shift()!;
      return this.finalizeFrame(this.toAbsDir(step.relDir, me.facing), step.held ?? {}, Boolean(step.macroThrow));
    }

    // Step queued dash inputs
    if (this.dashQueue.length > 0) {
      const nextRel = this.dashQueue.shift()!;
      return this.finalizeFrame(this.toAbsDir(nextRel, me.facing), {});
    }

    const dist = Math.abs(snap.oppX - me.x);
    const ideal = preferredRange(me.characterId);

    // 1. THROW TECH reaction
    if (snap.oppIsThrowing && dist < 110 && this.rand() < profile.techChance) {
      return this.finalizeFrame(5, {}, true);
    }

    // 2. HIT-CONFIRM vs BLOCK-STRING BRANCHING (#65 §4)
    if (
      me.hasContacted &&
      me.currentMoveId &&
      (me.state === 'ATTACK' || me.state === 'SPECIAL')
    ) {
      const curSpec = packRegistry.getFighterSpec(me.characterId)?.moves[me.currentMoveId] ?? getMoveSpec(me.characterId, me.currentMoveId);
      if (
        curSpec.cancelWindow &&
        me.moveTick >= curSpec.cancelWindow[0] &&
        me.moveTick <= curSpec.cancelWindow[1]
      ) {
        const oppIsHit = opp.state === 'HITSTUN' || opp.state === 'LAUNCHED';
        const oppIsBlocked = opp.state === 'GUARD_STUN';

        if (oppIsBlocked) {
          this.wasAttackBlocked = true;
          if (!this.didBlockCancelThisString) {
            this.didBlockCancelThisString = true;
            // On block: cap at Light -> Medium (or rare <15% safe fireball), never burn Super!
            if (
              (me.currentMoveId === '5LP' || me.currentMoveId === '2LP' || me.currentMoveId === '5LK' || me.currentMoveId === '2LK') &&
              this.rand() < profile.blockStringMedChance
            ) {
              return this.finalizeFrame(this.toAbsDir(2, me.facing), { MK: true });
            }
            if (
              (me.currentMoveId === '5MP' || me.currentMoveId === '2MP' || me.currentMoveId === '2MK') &&
              this.rand() < profile.blockStringSpecialChance
            ) {
              this.queueQcf(false);
              const first = this.motionQueue.shift()!;
              return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
            }
          }
        } else if (oppIsHit && this.rand() < profile.comboCancelChance) {
          // v4.0 Target Combo confirm when on an active TC route (step 0 or step 1)
          const tcRoutes = packRegistry.getFighterSpec(me.characterId)?.targetCombos;
          if (tcRoutes && this.difficulty !== 'easy') {
            for (let r = 0; r < tcRoutes.length; r++) {
              const step = tcRoutes[r].steps[me.tcStepIndex ?? 0];
              if (step && step.from === me.currentMoveId && this.rand() < 0.55) {
                const inp = this.moveIdToInput(step.to, me.facing);
                if (inp) return this.finalizeFrame(inp.absDir, inp.held);
              }
            }
          }
          // On hit: clean target-chain confirm!
          if (me.currentMoveId === '5LP' || me.currentMoveId === '2LP' || me.currentMoveId === '5LK' || me.currentMoveId === '2LK') {
            return this.finalizeFrame(5, { MP: true });
          }
          if (me.currentMoveId === '5MP' || me.currentMoveId === '2MP') {
            return this.finalizeFrame(5, { HP: true });
          }
          if (me.currentMoveId === '5MK' || me.currentMoveId === '2MK') {
            if (me.meter >= 2000 && this.rand() < profile.superUseChance) {
              this.queueSuper();
              const first = this.motionQueue.shift()!;
              return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
            }
            const useEX = me.meter >= 1000 && this.rand() < profile.exUseChance;
            this.queueQcbKick(useEX);
            const first = this.motionQueue.shift()!;
            return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
          }
          if (me.currentMoveId === '5HP' || me.currentMoveId === '2HP') {
            if (me.meter >= 2000 && this.rand() < profile.superUseChance) {
              this.queueSuper();
              const first = this.motionQueue.shift()!;
              return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
            }
            const useEX = me.meter >= 1000 && this.rand() < profile.exUseChance;
            this.queueQcbKick(useEX);
            const first = this.motionQueue.shift()!;
            return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
          }
          if ((me.currentMoveId === 'M6' || me.currentMoveId === 'M8') && me.meter >= 2000 && this.rand() < profile.superUseChance) {
            this.queueSuper();
            const first = this.motionQueue.shift()!;
            return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
          }
          // Assist combo extension when special/heavy hit confirms
          const myAssistCombo = world.assists[this.myId];
          if (
            myAssistCombo.assistId &&
            myAssistCombo.phase === 'STANDBY' &&
            this.assistCooldownTicks === 0 &&
            !world.superFlash.active &&
            !world.superCinematic.active &&
            oppIsHit &&
            dist <= 185 &&
            this.rand() < profile.assistChance
          ) {
            this.assistCooldownTicks = this.difficulty === 'easy' ? 120 : this.difficulty === 'normal' ? 48 : 16;
            const comboRelDir: Dir = dist > 95 ? 6 : 5;
            return this.finalizeFrame(this.toAbsDir(comboRelDir, me.facing), {}, false, true);
          }
        }
      }
    }

    // 2.5 ASSIST NEUTRAL / ANTI-AIR / SCRAMBLE / GUARD CANCEL CALL
    const myAssist = world.assists[this.myId];
    if (
      myAssist.assistId &&
      myAssist.phase === 'STANDBY' &&
      this.assistCooldownTicks === 0 &&
      world.roundPhase === 'FIGHT' &&
      !world.superFlash.active &&
      !world.superCinematic.active &&
      me.hp > 0 &&
      me.yFx === 0
    ) {
      // Guard Cancel Assist (Alpha Counter) on hard difficulty when pressured in GUARD_STUN
      if (
        this.difficulty === 'hard' &&
        me.state === 'GUARD_STUN' &&
        me.meter >= 1000 &&
        me.guard < me.maxGuard * 0.45 &&
        dist < 140 &&
        this.rand() < profile.assistChance * 0.55
      ) {
        this.assistCooldownTicks = 32;
        return this.finalizeFrame(this.toAbsDir(6, me.facing), {}, false, true);
      }
      if (isActionableGround(me.state)) {
        const wantAntiAirAssist = snap.oppY > 35 && dist < 170 && this.rand() < profile.assistChance * 0.6;
        const wantPunishAssist = snap.oppState === 'THROW_WHIFF' && dist < 145 && this.rand() < profile.assistChance * 0.65;
        const wantCoverAssist =
          this.actionCooldown === 0 &&
          dist > 150 &&
          !snap.oppWakeupProtected &&
          this.rand() < profile.assistChance * 0.45;
        if (wantAntiAirAssist || wantPunishAssist || wantCoverAssist) {
          this.assistCooldownTicks = this.difficulty === 'easy' ? 120 : this.difficulty === 'normal' ? 48 : 16;
          let assistRelDir: Dir = 5;
          if (wantAntiAirAssist || me.hp < me.maxHp * 0.35) assistRelDir = 4;
          else if (wantCoverAssist && dist < 240) assistRelDir = 6;
          if (wantCoverAssist) {
            this.dashQueue = [6, 5, 6];
          }
          return this.finalizeFrame(this.toAbsDir(assistRelDir, me.facing), {}, false, true);
        }
      }
    }

    // 3. DEFENSE: Stand/Crouch guard against incoming attack or projectile
    const oppAttacking =
      snap.oppState === 'ATTACK' ||
      snap.oppState === 'SPECIAL' ||
      snap.oppState === 'EX_SPECIAL' ||
      snap.oppState === 'SUPER';

    if (this.guardHoldTicks > 0) {
      this.guardHoldTicks--;
      const rel: Dir = this.guardCrouch ? 1 : 4;
      return this.finalizeFrame(this.toAbsDir(rel, me.facing), {});
    }

    if ((oppAttacking && dist < 175) || snap.hasIncomingProjectile) {
      let shouldGuard = false;
      if (snap.oppState === 'SUPER') {
        if (world.worldTick - this.lastSuperGuardRollTick >= 40) {
          this.lastSuperGuardRollTick = world.worldTick;
          const superGuardChance =
            this.difficulty === 'easy' ? 0.1 : this.difficulty === 'normal' ? 0.28 : 0.58;
          shouldGuard = this.rand() < superGuardChance;
        }
      } else {
        shouldGuard = this.rand() < profile.guardChance;
      }
      if (shouldGuard) {
        let shouldCrouch = this.rand() < 0.45;
        if (snap.oppMoveId && this.rand() < profile.correctGuardMixChance) {
          const oppMove = packRegistry.getFighterSpec(opp.characterId)?.moves[snap.oppMoveId];
          if (oppMove?.level === 'M') shouldCrouch = false;
          else if (oppMove?.level === 'L') shouldCrouch = true;
        }
        this.guardCrouch = shouldCrouch;
        this.guardHoldTicks = 10;
        return this.finalizeFrame(this.toAbsDir(shouldCrouch ? 1 : 4, me.facing), {});
      }
    }

    // 4. AIRBORNE jump-in attack (no ground actions while airborne)
    if (me.state === 'AIRBORNE' && !me.currentMoveId && dist < 115 && me.y > 18) {
      const r = this.rand();
      if (r < 0.4) return this.finalizeFrame(5, { MK: true }); // cross-up jMK
      if (r < 0.75) return this.finalizeFrame(5, { HP: true });
      return this.finalizeFrame(5, { HK: true });
    }

    // Gate all ground offense on actionable ground state!
    if (!isActionableGround(me.state)) {
      return this.finalizeFrame(5, {});
    }

    // 5. ANTI-AIR: Opponent jumping in -> 2HP or real 623 DP motion
    if (snap.oppY > 36 && dist < 140 && this.actionCooldown === 0) {
      if (this.rand() < profile.antiAirChance) {
        this.actionCooldown = this.pickCooldown(profile);
        if (this.rand() < 0.55) {
          return this.finalizeFrame(this.toAbsDir(2, me.facing), { HP: true }); // 2HP Anti-Air
        }
        const useEX = me.meter >= 1000 && this.rand() < profile.exUseChance;
        this.queueDp(useEX);
        const first = this.motionQueue.shift()!;
        return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
      }
    }

    // 6. CHARACTER-SPECIFIC TACTICAL MOVES (via real 236 / 214 motions)
    if (this.actionCooldown === 0) {

      const oppHasCounterStance =
        Boolean(packRegistry.getFighterAiPolicy(opp.characterId)?.hasCounterStance);
      if (oppHasCounterStance && snap.oppState === 'COUNTER_STANCE') {
        if (this.difficulty === 'hard' && dist <= 78 && !snap.oppWakeupProtected) {
          this.actionCooldown = this.pickCooldown(profile) + 8;
          return this.finalizeFrame(5, { HP: true, HK: true }); // Throw punishes fake cry
        }
        if (this.difficulty !== 'easy') {
          return this.finalizeFrame(5, {}); // Pause strike so we don't hit M12 armor/parry
        }
      }

      // Generic aiPolicy fallback for non-builtin fighters registered via packRegistry
      const policy = packRegistry.getFighterAiPolicy(me.characterId);
      if (policy) {
        const minR = policy.preferredMinRange ?? 85;
        const maxR = policy.preferredMaxRange ?? 195;
        if (policy.aaMove && snap.oppY > 36 && dist <= 135 && this.rand() < profile.antiAirChance) {
          this.actionCooldown = this.pickCooldown(profile) + 8;
          this.queueDp(me.meter >= 1000 && this.difficulty !== 'easy' && this.rand() < profile.exUseChance);
          const first = this.motionQueue.shift()!;
          return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
        }
        if (
          policy.cmdThrowMove &&
          dist <= 78 &&
          !snap.oppWakeupProtected &&
          this.throwCooldownTicks === 0 &&
          (snap.oppState === 'GUARD_STAND' || snap.oppState === 'GUARD_CROUCH'
            ? this.rand() < 0.42
            : // Grapplers also walk up and grab, rarely on easy
              policy.archetype === 'grappler' && isActionableGround(snap.oppState) && this.rand() < profile.throwChance * 3)
        ) {
          this.actionCooldown = this.pickCooldown(profile) + 10;
          this.throwCooldownTicks = 80;
          return this.finalizeFrame(5, { HP: true, HK: true });
        }
        if (policy.projMove && dist > maxR && !oppAttacking && this.rand() < 0.38) {
          this.actionCooldown = this.pickCooldown(profile) + 10;
          this.queueQcf(me.meter >= 1000 && this.difficulty !== 'easy' && this.rand() < profile.exUseChance);
          const first = this.motionQueue.shift()!;
          return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
        }
        if (policy.midRangeMoves && policy.midRangeMoves.length > 0 && dist >= minR && dist <= maxR && !oppAttacking && this.rand() < 0.34) {
          this.actionCooldown = this.pickCooldown(profile) + 8;
          const pick = policy.midRangeMoves[Math.floor(this.rand() * policy.midRangeMoves.length)];
          if (pick === 'M13') {
            this.queueQcfKick(me.meter >= 1000 && this.difficulty !== 'easy' && this.rand() < profile.exUseChance * 0.5);
          } else {
            this.queueQcbKickStrength(this.rand() < 0.5 ? 'MK' : 'HK');
          }
          const first = this.motionQueue.shift()!;
          return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
        }
      }
    }

    // 7. OFFENSE & ZONING
    if (this.actionCooldown === 0) {
      // Super punish on whiff / guard crush
      if (
        me.meter >= 2000 &&
        dist < 165 &&
        (snap.oppState === 'THROW_WHIFF' || snap.oppState === 'GUARD_CRUSH') &&
        this.rand() < profile.superUseChance
      ) {
        this.actionCooldown = this.pickCooldown(profile) + 16;
        this.queueSuper();
        const first = this.motionQueue.shift()!;
        return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
      }

      // Close range mixup
      if (dist <= ideal + 14) {
        this.actionCooldown = this.pickCooldown(profile);
        this.didBlockCancelThisString = false;
        const roll = this.rand();

        if (!snap.oppWakeupProtected && this.throwCooldownTicks === 0 && roll < profile.throwChance) {
          this.throwCooldownTicks = 90;
          if (dist <= 70) {
            return this.finalizeFrame(5, {}, true); // M5 Throw
          }
        }

        if (roll < 0.34) {
          return this.finalizeFrame(5, { LP: true }); // 5LP
        }
        if (roll < 0.56) {
          return this.finalizeFrame(this.toAbsDir(2, me.facing), { LK: true }); // 2LK Low
        }
        if (roll < 0.68 && (snap.oppState === 'CROUCH' || snap.oppState === 'GUARD_CROUCH')) {
          const mkSpec = packRegistry.getFighterSpec(me.characterId)?.moves['6MK'];
          if (mkSpec && !mkSpec.disabled && mkSpec.level === 'M') {
            return this.finalizeFrame(this.toAbsDir(6, me.facing), { MK: true }); // Overhead mixup
          }
        }
        if (roll < 0.78) {
          return this.finalizeFrame(5, { MP: true }); // 5MP
        }
        if (roll < 0.88) {
          return this.finalizeFrame(this.toAbsDir(2, me.facing), { HK: true }); // 2HK Sweep
        }
        return this.finalizeFrame(5, { HP: true }); // 5HP (overhead)
      }

      // Mid-range footsies / poke / rush
      if (dist <= 200) {
        this.actionCooldown = this.pickCooldown(profile);
        this.didBlockCancelThisString = false;
        const roll = this.rand();
        if (roll < 0.35) {
          return this.finalizeFrame(5, { MK: true }); // 5MK poke
        }
        if (roll < 0.65) {
          return this.finalizeFrame(this.toAbsDir(2, me.facing), { MK: true }); // 2MK low poke
        }
        if (roll < 0.82) {
          return this.finalizeFrame(5, { HK: true });
        }
        if (this.difficulty !== 'easy' && this.rand() < 0.35) {
          return this.finalizeFrame(this.toAbsDir(9, me.facing), {}); // diagonal jump-in
        }
      }

      // Far range zoning or dash-in
      if (dist > 200) {
        this.actionCooldown = this.pickCooldown(profile) + 8;
        if (this.rand() < 0.48) {
          {
            this.queueQcf(false);
          }
          const first = this.motionQueue.shift()!;
          return this.finalizeFrame(this.toAbsDir(first.relDir, me.facing), first.held ?? {});
        }
        this.dashQueue = [6, 5, 6];
        return this.finalizeFrame(5, {});
      }
    }

    // 8. FOOTSIES MOVEMENT
    if (this.moveDecisionTicks <= 0) {
      this.moveDecisionTicks = 10 + Math.floor(this.rand() * 14);
      if (dist > ideal + 20) {
        this.moveDirChoice = 1;
      } else if (dist < ideal - 24) {
        this.moveDirChoice = this.rand() < 0.6 ? -1 : 0;
      } else {
        const r = this.rand();
        this.moveDirChoice = r < 0.45 ? 1 : r < 0.75 ? 0 : -1;
      }
    } else {
      this.moveDecisionTicks--;
    }

    const moveRel: Dir = this.moveDirChoice === 1 ? 6 : this.moveDirChoice === -1 ? 4 : 5;
    return this.finalizeFrame(this.toAbsDir(moveRel, me.facing), {});
  }

  private pickCooldown(p: DifficultyProfile): number {
    return p.attackCooldownMin + Math.floor(this.rand() * (p.attackCooldownMax - p.attackCooldownMin + 1));
  }

  private moveIdToInput(
    moveId: MoveId,
    facing: 1 | -1
  ): { absDir: Dir; held: Partial<Record<Btn, boolean>> } | null {
    const prefix = moveId[0];
    const btn = moveId.slice(1) as Btn;
    if (btn !== 'LP' && btn !== 'MP' && btn !== 'HP' && btn !== 'LK' && btn !== 'MK' && btn !== 'HK') {
      return null;
    }
    if (prefix === '5') return { absDir: 5, held: { [btn]: true } };
    if (prefix === '2') return { absDir: this.toAbsDir(2, facing), held: { [btn]: true } };
    if (prefix === '6') return { absDir: this.toAbsDir(6, facing), held: { [btn]: true } };
    if (prefix === '4') return { absDir: this.toAbsDir(4, facing), held: { [btn]: true } };
    return null;
  }
}
