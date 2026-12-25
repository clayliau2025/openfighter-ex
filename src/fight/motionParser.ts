import {
  EX_MAX_MODE_COST,
  EX_METER_COST,
  INPUT_BUFFER_TICKS,
  JUMP_BUFFER_TICKS,
  MAX_SUPER_METER_COST,
  MOTION_WINDOW_SINGLE,
  MOTION_WINDOW_SUPER,
  SUPER_LV1_METER_COST,
  SUPER_METER_COST,
} from './types';
import type {
  Btn,
  CharacterId,
  Dir,
  MoveId,
  ParsedCommand,
  RawInputFrame,
} from './types';

export function createEmptyRawInput(): RawInputFrame {
  return {
    absDir: 5,
    held: { LP: false, MP: false, HP: false, LK: false, MK: false, HK: false },
    pressed: { LP: false, MP: false, HP: false, LK: false, MK: false, HK: false },
    released: { LP: false, MP: false, HP: false, LK: false, MK: false, HK: false },
    macroThrow: false,
    macroAssist: false,
    macroRoll: false,
  };
}

interface RingEntry {
  frame: RawInputFrame;
  localTick: number;
  facing: 1 | -1;
}

interface DirChangePoint {
  absDir: Dir;
  localTick: number;
}

interface BufferedCommand {
  command: ParsedCommand;
  expireLocalTick: number;
  consumed: boolean;
}

const RING_SIZE = 64;
const SIMULTANEOUS_WINDOW = 2;
const DOUBLE_TAP_WINDOW = 12;
const BUTTON_EARLY_LENIENCY = 2;
export const CHARGE_REQUIRED_TICKS = 22;
export const CHARGE_GRACE_TICKS = 10;
const CHARGE_MAX_TICKS = 60;

export function toRelativeDir(absDir: Dir, facing: 1 | -1): Dir {
  if (facing === 1) return absDir;
  switch (absDir) {
    case 1: return 3;
    case 3: return 1;
    case 4: return 6;
    case 6: return 4;
    case 7: return 9;
    case 9: return 7;
    default: return absDir;
  }
}

export function isBackDir(relDir: Dir): boolean {
  return relDir === 4 || relDir === 1 || relDir === 7;
}

export function isDownDir(dir: Dir): boolean {
  return dir === 1 || dir === 2 || dir === 3;
}

export function isUpDir(dir: Dir): boolean {
  return dir === 7 || dir === 8 || dir === 9;
}

export class InputRingBuffer {
  private buffer: Array<RingEntry | null> = new Array(RING_SIZE).fill(null);
  private head = 0;
  private count = 0;

  public clear(): void {
    this.buffer.fill(null);
    this.head = 0;
    this.count = 0;
  }

  public push(frame: RawInputFrame, localTick: number, facing: 1 | -1): void {
    this.buffer[this.head] = {
      frame: {
        absDir: frame.absDir,
        held: { ...frame.held },
        pressed: { ...frame.pressed },
        released: { ...frame.released },
        macroThrow: frame.macroThrow,
        macroAssist: frame.macroAssist,
      },
      localTick,
      facing,
    };
    this.head = (this.head + 1) % RING_SIZE;
    if (this.count < RING_SIZE) this.count++;
  }

  public getLatest(): RingEntry | null {
    if (this.count === 0) return null;
    const idx = (this.head - 1 + RING_SIZE) % RING_SIZE;
    return this.buffer[idx];
  }

  /** Iterates newest-to-oldest up to n entries */
  public getRecent(n: number): RingEntry[] {
    const out: RingEntry[] = [];
    const limit = Math.min(n, this.count);
    for (let i = 0; i < limit; i++) {
      const idx = (this.head - 1 - i + RING_SIZE) % RING_SIZE;
      const entry = this.buffer[idx];
      if (entry) out.push(entry);
    }
    return out;
  }

  /** Returns true if button `btn` was newly pressed within the last `withinTicks` entries */
  public wasPressedRecently(btn: Btn, currentLocalTick: number, withinTicks = SIMULTANEOUS_WINDOW): boolean {
    const entries = this.getRecent(withinTicks + 1);
    for (const e of entries) {
      if (currentLocalTick - e.localTick <= withinTicks && e.frame.pressed[btn]) {
        return true;
      }
    }
    return false;
  }
}

export class MotionParser {
  public readonly ring = new InputRingBuffer();
  private buffered: BufferedCommand[] = [];
  private jumpBufferExpireTick = -1;
  private jumpBufferDir: -1 | 0 | 1 = 0;
  private dashBufferCmd: 'fwd' | 'back' | null = null;
  private dashBufferExpireTick = -1;

  private lastFacing: 1 | -1 = 1;
  private prevFacing: 1 | -1 = 1;
  private facingChangedLocalTick = -999;

  private comboAssist = false;
  private recentButtonEarly: { btn: Btn; localTick: number } | null = null;
  private characterId: CharacterId | null = null;
  private supportedMoves: ReadonlySet<MoveId> | null = null;
  private chargeBackTicks = 0;
  private chargeReadyExpireTick = -1;

  public setCharacterId(charId: CharacterId): void {
    this.characterId = charId;
  }

  public setSupportedMoves(moves: ReadonlySet<MoveId> | null): void {
    this.supportedMoves = moves;
  }

  public getChargeBackTicks(): number {
    return this.chargeBackTicks;
  }

  public getChargeReadyRatio(localTick: number): number {
    if (localTick <= this.chargeReadyExpireTick || this.chargeBackTicks >= CHARGE_REQUIRED_TICKS) {
      return 1;
    }
    return Math.max(0, Math.min(0.99, this.chargeBackTicks / CHARGE_REQUIRED_TICKS));
  }

  private supportsMove(moveId: MoveId): boolean {
    if (this.supportedMoves) return this.supportedMoves.has(moveId);
    if (moveId === '6HK') return this.characterId === null;
    if (moveId === '6MP') return this.characterId === null;
    if (moveId === '6MK') return (this.characterId === null);
    if (moveId === '6HP') {
      return (
        (((((((this.characterId === null)))))))
      );
    }
    return true;
  }

  public setComboAssist(enabled: boolean): void {
    this.comboAssist = enabled;
  }

  public reset(): void {
    this.ring.clear();
    this.buffered = [];
    this.jumpBufferExpireTick = -1;
    this.jumpBufferDir = 0;
    this.dashBufferCmd = null;
    this.dashBufferExpireTick = -1;
    this.lastFacing = 1;
    this.prevFacing = 1;
    this.facingChangedLocalTick = -999;
    this.recentButtonEarly = null;
    this.chargeBackTicks = 0;
    this.chargeReadyExpireTick = -1;
  }

  /**
   * Samples input on every real tick (even during Hitstop or Super Flash!).
   * Expiration is evaluated strictly against `localTick` so inputs never get eaten during freeze.
   */
  public recordFrame(
    frame: RawInputFrame,
    localTick: number,
    facing: 1 | -1,
    meter: number,
    isGrounded: boolean,
    allowBackCmdNormal = true,
    inMaxMode = false
  ): void {
    if (facing !== this.lastFacing) {
      this.prevFacing = this.lastFacing;
      this.lastFacing = facing;
      this.facingChangedLocalTick = localTick;
    }

    this.ring.push(frame, localTick, facing);

    // Smooth diagonal jump buffer (6 ticks): continuously upgrades jumpBufferDir while Up is held
    const relDir = toRelativeDir(frame.absDir, facing);
    const chargeRelDir =
      localTick - this.facingChangedLocalTick <= 6 && !isBackDir(relDir) && isBackDir(toRelativeDir(frame.absDir, this.prevFacing))
        ? toRelativeDir(frame.absDir, this.prevFacing)
        : relDir;
    if (isBackDir(chargeRelDir)) {
      this.chargeBackTicks = Math.min(CHARGE_MAX_TICKS, this.chargeBackTicks + 1);
      if (this.chargeBackTicks >= CHARGE_REQUIRED_TICKS) {
        this.chargeReadyExpireTick = localTick + CHARGE_GRACE_TICKS;
      }
    } else if (localTick > this.chargeReadyExpireTick) {
      this.chargeBackTicks = 0;
    }
    const prevEntry = this.ring.getRecent(2)[1];
    const prevAbsDir = prevEntry ? prevEntry.frame.absDir : 5;
    if (isUpDir(frame.absDir)) {
      if (!isUpDir(prevAbsDir)) {
        this.jumpBufferExpireTick = localTick + JUMP_BUFFER_TICKS;
        this.jumpBufferDir = relDir === 9 ? 1 : relDir === 7 ? -1 : 0;
      } else if (localTick <= this.jumpBufferExpireTick) {
        if (relDir === 9) this.jumpBufferDir = 1;
        else if (relDir === 7) this.jumpBufferDir = -1;
      }
    }

    // Track double-tap dash (6 -> 5 -> 6 or 4 -> 5 -> 4)
    const dash = this.detectDash(localTick, facing);
    if (dash) {
      this.dashBufferCmd = dash;
      this.dashBufferExpireTick = localTick + 6;
    }

    // Prune expired command buffers
    this.buffered = this.buffered.filter((b) => !b.consumed && b.expireLocalTick >= localTick);

    if (this.recentButtonEarly && localTick - this.recentButtonEarly.localTick > BUTTON_EARLY_LENIENCY) {
      this.recentButtonEarly = null;
    }

    const pressedBtns: Btn[] = (['LP', 'MP', 'HP', 'LK', 'MK', 'HK'] as Btn[]).filter(
      (b) => frame.pressed[b]
    );
    const anyAttackPressed = pressedBtns.length > 0 || frame.macroThrow;

    if (anyAttackPressed) {
      if (pressedBtns.length > 0) {
        this.recentButtonEarly = { btn: pressedBtns[pressedBtns.length - 1], localTick };
      }
      const cmd = this.evaluateCommand(frame, localTick, facing, meter, isGrounded, allowBackCmdNormal, inMaxMode);
      if (cmd) {
        const bufLen = this.comboAssist ? 12 : INPUT_BUFFER_TICKS;
        this.buffered.push({
          command: cmd,
          expireLocalTick: localTick + bufLen,
          consumed: false,
        });
      }
      return;
    }

    // 2-tick button-early leniency: if P/K was pressed 1-2 ticks before final direction completed
    if (isGrounded && this.recentButtonEarly && frame.absDir !== prevAbsDir) {
      const earlyBtn = this.recentButtonEarly.btn;
      const synthetic = createEmptyRawInput();
      synthetic.absDir = frame.absDir;
      synthetic.held = { ...frame.held, [earlyBtn]: true };
      synthetic.pressed[earlyBtn] = true;
      const lateMotionCmd = this.evaluateSpecialOrSuperOnly(synthetic, localTick, facing, meter);
      if (lateMotionCmd) {
        this.recentButtonEarly = null;
        const bufLen = this.comboAssist ? 12 : INPUT_BUFFER_TICKS;
        this.buffered.push({
          command: lateMotionCmd,
          expireLocalTick: localTick + bufLen,
          consumed: false,
        });
      }
    }
  }

  public consumeJump(localTick: number): { dir: -1 | 0 | 1 } | null {
    if (localTick <= this.jumpBufferExpireTick) {
      this.jumpBufferExpireTick = -1;
      return { dir: this.jumpBufferDir };
    }
    return null;
  }

  public consumeDash(localTick: number): 'fwd' | 'back' | null {
    if (this.dashBufferCmd && localTick <= this.dashBufferExpireTick) {
      const out = this.dashBufferCmd;
      this.dashBufferCmd = null;
      this.dashBufferExpireTick = -1;
      return out;
    }
    return null;
  }

  /** Returns the highest-priority valid buffered command at `localTick` without consuming */
  public peekBestCommand(localTick: number): ParsedCommand | null {
    let best: BufferedCommand | null = null;
    for (const item of this.buffered) {
      if (item.consumed || item.expireLocalTick < localTick) continue;
      if (!best || item.command.priority > best.command.priority) {
        best = item;
      }
    }
    return best ? best.command : null;
  }

  /** Consumes a specific buffered command (e.g., after legality/cancel validation) */
  public markCommandConsumed(cmd: ParsedCommand): void {
    for (const item of this.buffered) {
      if (item.command === cmd) {
        item.consumed = true;
      }
    }
    if (cmd.moveId === 'M14P' || cmd.moveId === 'M14K') {
      this.chargeBackTicks = 0;
      this.chargeReadyExpireTick = -1;
    }
  }

  /** Consumes all currently buffered attack commands (after starting an action) */
  public consumeBestCommand(localTick: number): ParsedCommand | null {
    let best: BufferedCommand | null = null;
    for (const item of this.buffered) {
      if (item.consumed || item.expireLocalTick < localTick) continue;
      if (!best || item.command.priority > best.command.priority) {
        best = item;
      }
    }
    if (best) {
      best.consumed = true;
      if (best.command.moveId === 'M14P' || best.command.moveId === 'M14K') {
        this.chargeBackTicks = 0;
        this.chargeReadyExpireTick = -1;
      }
      return best.command;
    }
    return null;
  }

  private hadPureDownRecently(withinTicks: number, currentLocalTick: number, facing: 1 | -1): boolean {
    const entries = this.ring.getRecent(withinTicks + 3);
    for (const e of entries) {
      if (currentLocalTick - e.localTick > withinTicks) break;
      if (toRelativeDir(e.frame.absDir, facing) === 2) {
        return true;
      }
    }
    return false;
  }

  private detectDash(localTick: number, facing: 1 | -1): 'fwd' | 'back' | null {
    const entries = this.ring.getRecent(DOUBLE_TAP_WINDOW + 2);
    if (entries.length < 3) return null;
    const latestRel = toRelativeDir(entries[0].frame.absDir, facing);
    const prevRel = toRelativeDir(entries[1].frame.absDir, facing);
    if (latestRel === prevRel) return null;
    if (latestRel !== 6 && latestRel !== 4) return null;

    let sawNeutral = false;
    for (let i = 1; i < entries.length; i++) {
      if (localTick - entries[i].localTick > DOUBLE_TAP_WINDOW) break;
      const r = toRelativeDir(entries[i].frame.absDir, facing);
      if (!sawNeutral) {
        if (r === 5) sawNeutral = true;
        else if (r !== latestRel) return null;
      } else if (r === latestRel) {
        return latestRel === 6 ? 'fwd' : 'back';
      } else if (r !== 5) {
        return null;
      }
    }
    return null;
  }

  private buildDirChanges(windowTicks: number, currentLocalTick: number): DirChangePoint[] {
    const recent = this.ring.getRecent(windowTicks + INPUT_BUFFER_TICKS + 4);
    const chrono = [...recent].reverse();
    const changes: DirChangePoint[] = [];
    for (const e of chrono) {
      if (currentLocalTick - e.localTick > windowTicks + INPUT_BUFFER_TICKS) continue;
      if (changes.length === 0 || changes[changes.length - 1].absDir !== e.frame.absDir) {
        changes.push({ absDir: e.frame.absDir, localTick: e.localTick });
      }
    }
    return changes;
  }

  private matchesSequence(
    changes: DirChangePoint[],
    targetRelSeq: Dir[],
    windowTicks: number,
    currentLocalTick: number,
    facing: 1 | -1
  ): { matched: boolean; startIdx: number; endIdx: number; span: number } {
    if (changes.length < targetRelSeq.length) {
      return { matched: false, startIdx: -1, endIdx: -1, span: 999 };
    }
    let targetIdx = targetRelSeq.length - 1;
    let endTick = -1;
    let endIdx = -1;

    for (let i = changes.length - 1; i >= 0; i--) {
      const rel = toRelativeDir(changes[i].absDir, facing);
      if (rel === targetRelSeq[targetIdx]) {
        if (targetIdx === targetRelSeq.length - 1) {
          if (currentLocalTick - changes[i].localTick > INPUT_BUFFER_TICKS) {
            return { matched: false, startIdx: -1, endIdx: -1, span: 999 };
          }
          endTick = changes[i].localTick;
          endIdx = i;
        }
        targetIdx--;
        if (targetIdx < 0) {
          const startTick = changes[i].localTick;
          const span = endTick - startTick;
          return { matched: span <= windowTicks, startIdx: i, endIdx, span };
        }
      }
    }
    return { matched: false, startIdx: -1, endIdx: -1, span: 999 };
  }

  private checkMotionWithCrossup(
    changes: DirChangePoint[],
    seqs: Dir[][],
    windowTicks: number,
    currentLocalTick: number,
    facing: 1 | -1
  ): boolean {
    for (const seq of seqs) {
      if (this.matchesSequence(changes, seq, windowTicks, currentLocalTick, facing).matched) {
        return true;
      }
    }
    if (currentLocalTick - this.facingChangedLocalTick <= 6) {
      for (const seq of seqs) {
        if (this.matchesSequence(changes, seq, windowTicks, currentLocalTick, this.prevFacing).matched) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Checks 623 DP with anti-walk-steal guard:
   * - `[6,2,3]`, `[3,2,3]`, `[6,3,2,3]` always match within window.
   * - `[6,2,3,6]` ONLY matches if total span <= 10 ticks AND not preceded by `4` (HCF `41236` forces M6!).
   */
  private checkDpMotion(
    changes: DirChangePoint[],
    currentLocalTick: number,
    facing: 1 | -1
  ): boolean {
    const checkWithFacing = (f: 1 | -1): boolean => {
      // If HCF [4,1,2,3,6] completed recently, force QCF fireball rather than DP
      const hcf = this.matchesSequence(changes, [4, 1, 2, 3, 6], MOTION_WINDOW_SINGLE, currentLocalTick, f);
      if (hcf.matched) return false;

      // Anti-walk-steal guard (#79 Track A #4):
      // If the latest non-neutral direction sequence already ends with a full [..., 2, 3, 6] QCF
      // whose final 6 is within the last 6 ticks, only accept DP if a preceding 6->2->3->6
      // occurred rapidly (prev 6->2 <= 5 ticks and total span <= 10 ticks, not preceded by 4).
      const nonNeutral = changes.filter((c) => toRelativeDir(c.absDir, f) !== 5);
      const nnLen = nonNeutral.length;
      if (
        nnLen >= 3 &&
        toRelativeDir(nonNeutral[nnLen - 3].absDir, f) === 2 &&
        toRelativeDir(nonNeutral[nnLen - 2].absDir, f) === 3 &&
        toRelativeDir(nonNeutral[nnLen - 1].absDir, f) === 6 &&
        currentLocalTick - nonNeutral[nnLen - 1].localTick <= 6
      ) {
        const sloppyDp = this.matchesSequence(changes, [6, 2, 3, 6], 10, currentLocalTick, f);
        if (!sloppyDp.matched) return false;

        let tickOf2 = -1;
        for (let idx = sloppyDp.startIdx + 1; idx <= sloppyDp.endIdx; idx++) {
          if (toRelativeDir(changes[idx].absDir, f) === 2) {
            tickOf2 = changes[idx].localTick;
            break;
          }
        }
        const prevCh = sloppyDp.startIdx > 0 ? changes[sloppyDp.startIdx - 1] : null;
        if (
          tickOf2 < 0 ||
          tickOf2 - changes[sloppyDp.startIdx].localTick > 5 ||
          (prevCh && toRelativeDir(prevCh.absDir, f) === 4)
        ) {
          return false;
        }
        return true;
      }

      const strictSeqs: Dir[][] = [
        [6, 2, 3],
        [3, 2, 3],
        [6, 3, 2, 3],
      ];
      for (const seq of strictSeqs) {
        if (this.matchesSequence(changes, seq, MOTION_WINDOW_SINGLE, currentLocalTick, f).matched) {
          return true;
        }
      }

      const sloppyDp = this.matchesSequence(changes, [6, 2, 3, 6], 10, currentLocalTick, f);
      if (sloppyDp.matched) {
        // Ensure not preceded closely by Back (4)
        const prevCh = sloppyDp.startIdx > 0 ? changes[sloppyDp.startIdx - 1] : null;
        if (!prevCh || toRelativeDir(prevCh.absDir, f) !== 4) {
          return true;
        }
      }
      return false;
    };

    if (checkWithFacing(facing)) return true;
    if (currentLocalTick - this.facingChangedLocalTick <= 6 && checkWithFacing(this.prevFacing)) {
      return true;
    }
    return false;
  }

  private evaluateSpecialOrSuperOnly(
    frame: RawInputFrame,
    localTick: number,
    facing: 1 | -1,
    meter: number,
    exCost = EX_METER_COST
  ): ParsedCommand | null {
    const pPressed = frame.pressed.LP || frame.pressed.MP || frame.pressed.HP;
    const kPressed = frame.pressed.LK || frame.pressed.MK || frame.pressed.HK;
    if (!pPressed && !kPressed) return null;

    const lpRecent = frame.held.LP || this.ring.wasPressedRecently('LP', localTick);
    const mpRecent = frame.held.MP || this.ring.wasPressedRecently('MP', localTick);
    const hpRecent = frame.held.HP || this.ring.wasPressedRecently('HP', localTick);
    const lkRecent = frame.held.LK || this.ring.wasPressedRecently('LK', localTick);
    const mkRecent = frame.held.MK || this.ring.wasPressedRecently('MK', localTick);
    const hkRecent = frame.held.HK || this.ring.wasPressedRecently('HK', localTick);

    const punchCount = (lpRecent ? 1 : 0) + (mpRecent ? 1 : 0) + (hpRecent ? 1 : 0);
    const kickCount = (lkRecent ? 1 : 0) + (mkRecent ? 1 : 0) + (hkRecent ? 1 : 0);
    const dualPunch = pPressed && punchCount >= 2;
    const dualKick = kPressed && kickCount >= 2;
    const heavyOrDual = frame.pressed.HP || frame.pressed.HK || dualPunch || dualKick;

    const changes26 = this.buildDirChanges(MOTION_WINDOW_SUPER, localTick);
    const changes18 = this.buildDirChanges(MOTION_WINDOW_SINGLE, localTick);

    // 1. SUPER ART: 236236 or 214214 + P/K (requires diagonals 3/1 to avoid crouch-walk misfires)
    const hasSuperMotion =
      this.checkMotionWithCrossup(
        changes26,
        [
          [2, 3, 6, 2, 3, 6],
          [2, 1, 4, 2, 1, 4],
        ],
        MOTION_WINDOW_SUPER,
        localTick,
        facing
      );
    if (hasSuperMotion && meter >= SUPER_LV1_METER_COST) {
      const wantsLv3 = heavyOrDual;
      const wantsLv2 = !wantsLv3 && (frame.pressed.MP || frame.pressed.MK);
      const superLevel: 1 | 2 | 3 =
        wantsLv3 && meter >= MAX_SUPER_METER_COST
          ? 3
          : (wantsLv3 || wantsLv2) && meter >= SUPER_METER_COST
            ? 2
            : 1;
      return {
        moveId: 'M10',
        inputMethod: 'motion',
        isEX: false,
        superLevel,
        isThrow: false,
        throwDirection: facing,
        crouchVariant: false,
        priority: 100,
        localTick,
      };
    }

    // 2. 623 DP (Priority 70 / EX 90)
    if (pPressed && this.checkDpMotion(changes18, localTick, facing)) {
      const wantEX = dualPunch && meter >= exCost;
      return {
        moveId: 'M7',
        inputMethod: 'motion',
        isEX: wantEX,
        superLevel: 0,
        isThrow: false,
        throwDirection: facing,
        crouchVariant: false,
        priority: wantEX ? 90 : 70,
        localTick,
      };
    }

    // 2b. [4]6+P / [4]6+K Charge Specials (Priority 65 / EX 90; requires 22t charge + 10t grace + no pure down '2' in last 8t)
    const relDir = toRelativeDir(frame.absDir, facing);
    const isFwdSide = relDir === 6 || relDir === 3 || relDir === 9;
    if (
      isFwdSide &&
      localTick <= this.chargeReadyExpireTick &&
      !this.hadPureDownRecently(8, localTick, facing)
    ) {
      if (pPressed && this.supportsMove('M14P')) {
        const wantEX = dualPunch && meter >= exCost;
        const strengthButton: 'L' | 'M' | 'H' = frame.pressed.HP ? 'H' : frame.pressed.MP ? 'M' : 'L';
        return {
          moveId: 'M14P',
          inputMethod: 'motion',
          isEX: wantEX,
          superLevel: 0,
          isThrow: false,
          throwDirection: facing,
          crouchVariant: false,
          strengthButton,
          priority: wantEX ? 90 : 65,
          localTick,
        };
      }
      if (kPressed && this.supportsMove('M14K')) {
        const wantEX = dualKick && meter >= exCost;
        const strengthButton: 'L' | 'M' | 'H' = frame.pressed.HK ? 'H' : frame.pressed.MK ? 'M' : 'L';
        return {
          moveId: 'M14K',
          inputMethod: 'motion',
          isEX: wantEX,
          superLevel: 0,
          isThrow: false,
          throwDirection: facing,
          crouchVariant: false,
          strengthButton,
          priority: wantEX ? 90 : 65,
          localTick,
        };
      }
    }

    // 3. 236 / 41236 QCF (Priority 60 / EX 90; require diagonal 3 to prevent 1->2->5->6 walk misfire)
    const hasQcf = this.checkMotionWithCrossup(
      changes18,
      [
        [4, 1, 2, 3, 6],
        [2, 3, 6],
      ],
      MOTION_WINDOW_SINGLE,
      localTick,
      facing
    );
    if (pPressed && hasQcf) {
      const wantEX = dualPunch && meter >= exCost;
      const strengthButton: 'L' | 'M' | 'H' = frame.pressed.HP ? 'H' : frame.pressed.MP ? 'M' : 'L';
      return {
        moveId: 'M6',
        inputMethod: 'motion',
        isEX: wantEX,
        superLevel: 0,
        isThrow: false,
        throwDirection: facing,
        crouchVariant: false,
        strengthButton,
        priority: wantEX ? 90 : 60,
        localTick,
      };
    }
    if (
      kPressed &&
      hasQcf &&
      ((((((((((((((this.characterId === null))))))))))))))
    ) {
      const wantEX = dualKick && meter >= exCost;
      const strengthButton: 'L' | 'M' | 'H' = frame.pressed.HK ? 'H' : frame.pressed.MK ? 'M' : 'L';
      return {
        moveId: 'M13',
        inputMethod: 'motion',
        isEX: wantEX,
        superLevel: 0,
        isThrow: false,
        throwDirection: facing,
        crouchVariant: false,
        strengthButton,
        priority: wantEX ? 90 : 60,
        localTick,
      };
    }

    // 4. 214 QCB (Priority 60 / EX 90; require diagonal 1) -> K = M8, P = M9
    const hasQcb = this.checkMotionWithCrossup(
      changes18,
      [
        [2, 1, 4],
      ],
      MOTION_WINDOW_SINGLE,
      localTick,
      facing
    );
    if (hasQcb) {
      if (kPressed) {
        const wantEX = dualKick && meter >= exCost;
        const strengthButton: 'L' | 'M' | 'H' = frame.pressed.HK ? 'H' : frame.pressed.MK ? 'M' : 'L';
        return {
          moveId: 'M8',
          inputMethod: 'motion',
          isEX: wantEX,
          superLevel: 0,
          isThrow: false,
          throwDirection: facing,
          crouchVariant: false,
          strengthButton,
          priority: wantEX ? 90 : 60,
          localTick,
        };
      }
      if (pPressed) {
        const wantEX = dualPunch && meter >= exCost;
        const strengthButton: 'L' | 'M' | 'H' = frame.pressed.HP ? 'H' : frame.pressed.MP ? 'M' : 'L';
        return {
          moveId: 'M9',
          inputMethod: 'motion',
          isEX: wantEX,
          superLevel: 0,
          isThrow: false,
          throwDirection: facing,
          crouchVariant: false,
          strengthButton,
          priority: wantEX ? 90 : 60,
          localTick,
        };
      }
    }

    return null;
  }

  private evaluateCommand(
    frame: RawInputFrame,
    localTick: number,
    facing: 1 | -1,
    meter: number,
    isGrounded: boolean,
    allowBackCmdNormal = true,
    inMaxMode = false
  ): ParsedCommand | null {
    const exCost = inMaxMode ? EX_MAX_MODE_COST : EX_METER_COST;
    const relDir = toRelativeDir(frame.absDir, facing);
    const isCrouching = isGrounded && isDownDir(frame.absDir);

    // 1. Simple Simultaneous Punch+Kick Throws & Counter (grounded, 2f newly-pressed leniency — takes precedence over single QCF/QCB)
    const lpRecent = this.ring.wasPressedRecently('LP', localTick);
    const lkRecent = this.ring.wasPressedRecently('LK', localTick);
    const mpRecent = this.ring.wasPressedRecently('MP', localTick);
    const mkRecent = this.ring.wasPressedRecently('MK', localTick);
    const hpRecent = this.ring.wasPressedRecently('HP', localTick);
    const hkRecent = this.ring.wasPressedRecently('HK', localTick);

    if (
      isGrounded &&
      ((frame.pressed.HP && hkRecent) || (frame.pressed.HK && hpRecent))
    ) {
      return {
        moveId: 'M11',
        inputMethod: 'normal',
        isEX: false,
        superLevel: 0,
        isThrow: true,
        throwDirection: facing,
        crouchVariant: false,
        priority: 85,
        localTick,
      };
    }

    if (
      isGrounded &&
      ((frame.pressed.MP && mkRecent) || (frame.pressed.MK && mpRecent))
    ) {
      return {
        moveId: 'M12',
        inputMethod: 'normal',
        isEX: false,
        superLevel: 0,
        isThrow: false,
        throwDirection: facing,
        crouchVariant: false,
        priority: 82,
        localTick,
      };
    }

    const throwCombo =
      frame.macroThrow ||
      (frame.pressed.LP && lkRecent) ||
      (frame.pressed.LK && lpRecent);

    if (isGrounded && throwCombo) {
      const throwDir: 1 | -1 = isBackDir(relDir) ? (facing === 1 ? -1 : 1) : facing;
      return {
        moveId: 'M5',
        inputMethod: frame.macroThrow ? 'macro' : 'normal',
        isEX: false,
        superLevel: 0,
        isThrow: true,
        throwDirection: throwDir,
        crouchVariant: false,
        priority: 80,
        localTick,
      };
    }

    // 2. Classic Motions (Super / DP / QCF / QCB) on ground
    if (isGrounded) {
      const specialCmd = this.evaluateSpecialOrSuperOnly(frame, localTick, facing, meter, exCost);
      if (specialCmd) return specialCmd;
    }

    // 3. Air Normals (jLP/jMP/jHP/jLK/jMK/jHK)
    if (!isGrounded) {
      let airMove: MoveId | null = null;
      let priority = 10;
      if (frame.pressed.HP) { airMove = 'jHP'; priority = 20; }
      else if (frame.pressed.HK) { airMove = 'jHK'; priority = 20; }
      else if (frame.pressed.MP) { airMove = 'jMP'; priority = 15; }
      else if (frame.pressed.MK) { airMove = 'jMK'; priority = 15; }
      else if (frame.pressed.LP) { airMove = 'jLP'; priority = 10; }
      else if (frame.pressed.LK) { airMove = 'jLK'; priority = 10; }
      if (!airMove) return null;
      return {
        moveId: airMove,
        inputMethod: 'normal',
        isEX: false,
        superLevel: 0,
        isThrow: false,
        throwDirection: facing,
        crouchVariant: false,
        priority,
        localTick,
      };
    }

    // 4. Ground Normals (6-Button Standing vs Crouching + 6+P/K & 4+P/K Command Normals)
    let normalMove: MoveId | null = null;
    let priority = 10;
    if (!isCrouching && relDir === 6) {
      if (frame.pressed.HP && this.supportsMove('6HP')) { normalMove = '6HP'; priority = 25; }
      else if (frame.pressed.HK && this.supportsMove('6HK')) { normalMove = '6HK'; priority = 25; }
      else if (frame.pressed.MP && this.supportsMove('6MP')) { normalMove = '6MP'; priority = 25; }
      else if (frame.pressed.MK && this.supportsMove('6MK')) { normalMove = '6MK'; priority = 25; }
      else if (frame.pressed.LP && this.supportsMove('6LP')) { normalMove = '6LP'; priority = 25; }
      else if (frame.pressed.LK && this.supportsMove('6LK')) { normalMove = '6LK'; priority = 25; }
    } else if (!isCrouching && relDir === 4 && allowBackCmdNormal) {
      if (frame.pressed.HP && this.supportsMove('4HP')) { normalMove = '4HP'; priority = 25; }
      else if (frame.pressed.HK && this.supportsMove('4HK')) { normalMove = '4HK'; priority = 25; }
      else if (frame.pressed.MP && this.supportsMove('4MP')) { normalMove = '4MP'; priority = 25; }
      else if (frame.pressed.MK && this.supportsMove('4MK')) { normalMove = '4MK'; priority = 25; }
      else if (frame.pressed.LP && this.supportsMove('4LP')) { normalMove = '4LP'; priority = 25; }
      else if (frame.pressed.LK && this.supportsMove('4LK')) { normalMove = '4LK'; priority = 25; }
    }

    if (normalMove) {
      // Matched command normal above
    } else if (frame.pressed.HP) {
      normalMove = isCrouching ? '2HP' : '5HP';
      priority = 20;
    } else if (frame.pressed.HK) {
      normalMove = isCrouching ? '2HK' : '5HK';
      priority = 20;
    } else if (frame.pressed.MP) {
      normalMove = isCrouching ? '2MP' : '5MP';
      priority = 15;
    } else if (frame.pressed.MK) {
      normalMove = isCrouching ? '2MK' : '5MK';
      priority = 15;
    } else if (frame.pressed.LP) {
      normalMove = isCrouching ? '2LP' : '5LP';
      priority = 10;
    } else if (frame.pressed.LK) {
      normalMove = isCrouching ? '2LK' : '5LK';
      priority = 10;
    }

    if (!normalMove) return null;
    return {
      moveId: normalMove,
      inputMethod: 'normal',
      isEX: false,
      superLevel: 0,
      isThrow: false,
      throwDirection: facing,
      crouchVariant: isCrouching,
      priority,
      localTick,
    };
  }
}
