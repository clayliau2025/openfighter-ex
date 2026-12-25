import { createEmptyRawInput } from '../fight/motionParser';
import type { Btn, Dir, RawInputFrame } from '../fight/types';

const STORAGE_KEY = 'openfighter_controls_v1';

export type ControlDevice = 'keyboard' | 'gamepad0' | 'gamepad1' | 'touch' | 'cpu';

export interface FightKeyBindings {
  left: string;
  right: string;
  up: string;
  down: string;
  lp: string;
  mp: string;
  hp: string;
  lk: string;
  mk: string;
  hk: string;
  throwMacro: string;
  assistMacro: string;
  rollMacro?: string;
  maxBurstMacro?: string;
}

export interface FightControlSettings {
  p1Keys: FightKeyBindings;
  p2Keys: FightKeyBindings;
  p1Device: ControlDevice;
  p2Device: ControlDevice;
  comboAssist: boolean;
  showTouchControls: 'auto' | 'always' | 'off';
  touchLayout: 'modern' | 'classic';
  rumbleEnabled: boolean;
}

export const DEFAULT_P1_KEYS: FightKeyBindings = {
  left: 'KeyA',
  right: 'KeyD',
  up: 'KeyW',
  down: 'KeyS',
  lp: 'KeyF',
  mp: 'KeyG',
  hp: 'KeyH',
  lk: 'KeyV',
  mk: 'KeyB',
  hk: 'KeyN',
  throwMacro: 'KeyR',
  assistMacro: 'KeyT',
  rollMacro: 'ShiftLeft',
  maxBurstMacro: 'KeyE',
};

export const DEFAULT_P2_KEYS: FightKeyBindings = {
  left: 'ArrowLeft',
  right: 'ArrowRight',
  up: 'ArrowUp',
  down: 'ArrowDown',
  lp: 'KeyU',
  mp: 'KeyI',
  hp: 'KeyO',
  lk: 'KeyJ',
  mk: 'KeyK',
  hk: 'KeyL',
  throwMacro: 'KeyP',
  assistMacro: 'BracketLeft',
  rollMacro: 'ShiftRight',
  maxBurstMacro: 'BracketRight',
};

const P2_NUMPAD_ALIASES: Partial<Record<keyof FightKeyBindings, string>> = {
  lp: 'Numpad4',
  mp: 'Numpad5',
  hp: 'Numpad6',
  lk: 'Numpad1',
  mk: 'Numpad2',
  hk: 'Numpad3',
  throwMacro: 'Numpad7',
  assistMacro: 'Numpad8',
  rollMacro: 'Numpad0',
};

export function createDefaultControlSettings(): FightControlSettings {
  return {
    p1Keys: { ...DEFAULT_P1_KEYS },
    p2Keys: { ...DEFAULT_P2_KEYS },
    p1Device: 'keyboard',
    p2Device: 'keyboard',
    comboAssist: false,
    showTouchControls: 'auto',
    touchLayout: 'modern',
    rumbleEnabled: true,
  };
}

export function loadControlSettings(): FightControlSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultControlSettings();
    const parsed = JSON.parse(raw) as Partial<FightControlSettings>;
    const def = createDefaultControlSettings();
    return {
      ...def,
      ...parsed,
      p1Keys: { ...def.p1Keys, ...(parsed.p1Keys ?? {}) },
      p2Keys: { ...def.p2Keys, ...(parsed.p2Keys ?? {}) },
    };
  } catch {
    return createDefaultControlSettings();
  }
}

export function saveControlSettings(cfg: FightControlSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

export function quantizeDir(x: number, y: number): Dir {
  // x: +1 right, -1 left; y: +1 up, -1 down
  // Lower diagonal horizontal threshold to 0.26 when |y| > 0.35 so Up+Fwd / Up+Back snap cleanly
  const horizThresh = Math.abs(y) > 0.35 ? 0.26 : 0.35;
  const hx = x > horizThresh ? 1 : x < -horizThresh ? -1 : 0;
  const hy = y > 0.35 ? 1 : y < -0.35 ? -1 : 0;
  if (hy > 0) {
    return hx < 0 ? 7 : hx > 0 ? 9 : 8;
  }
  if (hy < 0) {
    return hx < 0 ? 1 : hx > 0 ? 3 : 2;
  }
  return hx < 0 ? 4 : hx > 0 ? 6 : 5;
}

/**
 * Touch floating-stick 8-way gate with an anti-accidental-jump cone:
 * narrows the upward jump wedge to ±35° around straight up (90°) so pulling back/forward to block feels rock-solid.
 */
export function quantizeTouchDir(x: number, y: number): Dir {
  const mag = Math.hypot(x, y);
  if (mag < 0.24) return 5;
  // Angle in degrees where 0 = right, 90 = up, 180 = left, -90 = down
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  if (deg >= 72 && deg <= 108) return 8; // tight straight up
  if (deg > 55 && deg < 72) return 9; // up-right (cone edge ±35° from 90°)
  if (deg > 108 && deg < 125) return 7; // up-left (cone edge ±35° from 90°)
  if (deg >= -28 && deg <= 55) return 6; // generous right / stand-guard forward
  if (deg >= 125 || deg <= -152) return 4; // generous left / stand-guard back
  if (deg > -152 && deg <= -115) return 1; // down-left (crouch-guard)
  if (deg >= -65 && deg < -28) return 3; // down-right
  return 2; // straight down
}

function mirrorRelDir(relDir: Dir, facing: 1 | -1): Dir {
  if (facing === 1) return relDir;
  if (relDir === 1) return 3;
  if (relDir === 3) return 1;
  if (relDir === 4) return 6;
  if (relDir === 6) return 4;
  if (relDir === 7) return 9;
  if (relDir === 9) return 7;
  return relDir;
}

/**
 * Reads directional input from a Gamepad supporting:
 * - Standard D-pad buttons [12..15]
 * - Left analog stick axes [0..1]
 * - Non-standard macOS HID POV hat axis [9] fallback
 */
export function readGamepadDir(gp: Gamepad, stickDeadzone = 0.24): Dir {
  const isBtnActive = (b?: GamepadButton) => Boolean(b && (b.pressed || b.value > 0.5));
  let dLeft = isBtnActive(gp.buttons[14]) ? -1 : 0;
  let dRight = isBtnActive(gp.buttons[15]) ? 1 : 0;
  let dUp = isBtnActive(gp.buttons[12]) ? 1 : 0;
  let dDown = isBtnActive(gp.buttons[13]) ? -1 : 0;

  if (gp.mapping !== 'standard' && dLeft === 0 && dRight === 0 && dUp === 0 && dDown === 0 && gp.axes.length > 9) {
    const pov = gp.axes[9];
    if (typeof pov === 'number' && pov >= -1.05 && pov <= 1.05) {
      // Standard HID hat: -1=N, -0.71=NE, -0.43=E, -0.14=SE, 0.14=S, 0.43=SW, 0.71=W, 1.0=NW
      if (pov <= -0.85 || pov >= 0.85) dUp = 1;
      if (pov >= -0.85 && pov <= -0.02) dRight = 1;
      if (pov >= -0.28 && pov <= 0.58) dDown = -1;
      if (pov >= 0.28 && pov <= 1.05) dLeft = -1;
    }
  }

  const ax0 = Math.abs(gp.axes[0] ?? 0) > stickDeadzone ? gp.axes[0] : 0;
  const ax1 = Math.abs(gp.axes[1] ?? 0) > stickDeadzone ? -(gp.axes[1] ?? 0) : 0;
  const gx = Math.abs(ax0) > Math.abs(dLeft + dRight) ? ax0 : dLeft + dRight;
  const gy = Math.abs(ax1) > Math.abs(dUp + dDown) ? ax1 : dUp + dDown;
  return quantizeDir(gx, gy);
}

interface SlotRawHeld {
  absDir: Dir;
  btns: Record<Btn, boolean>;
  macroThrow: boolean;
  macroAssist: boolean;
  macroRoll: boolean;
  maxBurst: boolean;
  pause: boolean;
}

interface SlotLatch {
  pressed: Record<Btn, boolean>;
  released: Record<Btn, boolean>;
  macroThrow: boolean;
  macroAssist: boolean;
  macroRoll: boolean;
  maxBurst: boolean;
  pause: boolean;
}

function emptyHeld(): SlotRawHeld {
  return {
    absDir: 5,
    btns: { LP: false, MP: false, HP: false, LK: false, MK: false, HK: false },
    macroThrow: false,
    macroAssist: false,
    macroRoll: false,
    maxBurst: false,
    pause: false,
  };
}

function emptyLatch(): SlotLatch {
  return {
    pressed: { LP: false, MP: false, HP: false, LK: false, MK: false, HK: false },
    released: { LP: false, MP: false, HP: false, LK: false, MK: false, HK: false },
    macroThrow: false,
    macroAssist: false,
    macroRoll: false,
    maxBurst: false,
    pause: false,
  };
}

const BTNS: Btn[] = ['LP', 'MP', 'HP', 'LK', 'MK', 'HK'];

export class InputManager {
  public settings: FightControlSettings;
  private keysDown = new Set<string>();
  private prevHeld: [SlotRawHeld, SlotRawHeld] = [emptyHeld(), emptyHeld()];
  private latched: [SlotLatch, SlotLatch] = [emptyLatch(), emptyLatch()];

  // Touch state for P1 mobile (classic 6-button + Throw + Assist)
  public touchDir: Dir = 5;
  public touchButtons: {
    LP: boolean;
    MP: boolean;
    HP: boolean;
    LK: boolean;
    MK: boolean;
    HK: boolean;
    macroThrow: boolean;
    macroAssist: boolean;
    macroRoll: boolean;
    maxBurst: boolean;
  } = {
    LP: false,
    MP: false,
    HP: false,
    LK: false,
    MK: false,
    HK: false,
    macroThrow: false,
    macroAssist: false,
    macroRoll: false,
    maxBurst: false,
  };

  public connectedGamepads: Gamepad[] = [];
  public lastInputSource: 'keyboard' | 'gamepad' | 'touch' | null = null;
  public onInputSourceChange?: () => void;
  public onGamepadNotice?: (msg: string) => void;
  public onGamepadChange?: () => void;
  public onUserActivation?: () => void;
  private prevGpCount = 0;
  private lastRumbleAt: [number, number] = [0, 0];
  private touchMacroQueue: Array<{ absDir: Dir; btn?: Btn }> = [];

  public setInputSource(src: 'keyboard' | 'gamepad' | 'touch'): void {
    if (this.lastInputSource === src) return;
    this.lastInputSource = src;
    this.onInputSourceChange?.();
  }

  public notifyTouchInput(): void {
    this.setInputSource('touch');
  }

  public triggerTouchHaptic(durationMs = 20): void {
    if (!this.settings.rumbleEnabled || this.lastInputSource !== 'touch') return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(Math.max(8, Math.min(80, Math.round(durationMs))));
      } catch {
        // ignore unsupported vibration errors
      }
    }
  }

  /**
   * Queues a concise relative-direction motion sequence (e.g. [2, 3, 6] + 'MP')
   * for Modern 4+1 one-button Special / Super / Flick-Dash touch inputs.
   */
  public queueTouchMotion(relDirs: readonly Dir[], btn?: Btn, facing: 1 | -1 = 1): void {
    this.touchMacroQueue.length = 0;
    for (let i = 0; i < relDirs.length; i++) {
      const absDir = mirrorRelDir(relDirs[i], facing);
      const isLast = i === relDirs.length - 1;
      this.touchMacroQueue.push(isLast && btn ? { absDir, btn } : { absDir });
    }
  }

  constructor() {
    this.settings = loadControlSettings();
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('gamepadconnected', this.handleGamepadConnected);
    window.addEventListener('gamepaddisconnected', this.handleGamepadDisconnected);
    this.refreshGamepads();
    this.autoAssignDevices(this.settings.p2Device !== 'cpu');
  }

  public getActiveKeys(): string[] {
    return Array.from(this.keysDown);
  }

  private handleBlur = (): void => {
    this.keysDown.clear();
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    this.onUserActivation?.();
    this.setInputSource('keyboard');
    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Slash', 'Quote'].includes(
        e.code
      )
    ) {
      e.preventDefault();
    }
    this.keysDown.add(e.code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    this.keysDown.delete(e.code);
  };

  private handleGamepadConnected = (e: GamepadEvent): void => {
    this.refreshGamepads();
    const gpName = e.gamepad.id.slice(0, 32);
    if (this.connectedGamepads.length >= 2) {
      this.onGamepadNotice?.(`雙手把已連線：1P = 手把 #1，2P = 手把 #2 (${gpName})`);
    } else {
      this.onGamepadNotice?.(`手把已連線（預設 1P 操作）：${gpName} (Slot #${e.gamepad.index + 1})`);
    }
  };

  private handleGamepadDisconnected = (e: GamepadEvent): void => {
    this.refreshGamepads();
    this.onGamepadNotice?.(`手把已斷線 (Slot #${e.gamepad.index + 1})，遊戲自動暫停`);
  };

  public autoAssignDevices(isTwoPlayerMode = false): void {
    const count = this.connectedGamepads.length;
    let changed = false;

    if (count >= 1) {
      if (this.settings.p1Device === 'keyboard') {
        this.settings.p1Device = 'gamepad0';
        changed = true;
      }
    } else if (this.settings.p1Device.startsWith('gamepad')) {
      this.settings.p1Device = 'keyboard';
      changed = true;
    }

    if (isTwoPlayerMode) {
      if (count >= 2 && this.settings.p2Device !== 'gamepad1') {
        this.settings.p2Device = 'gamepad1';
        changed = true;
      } else if (count < 2 && (this.settings.p2Device === 'cpu' || this.settings.p2Device === 'gamepad1')) {
        this.settings.p2Device = 'keyboard';
        changed = true;
      }
    } else if (count < 2 && this.settings.p2Device === 'gamepad1') {
      this.settings.p2Device = 'cpu';
      changed = true;
    }

    if (changed) {
      saveControlSettings(this.settings);
    }
  }

  public refreshGamepads(): Gamepad[] {
    const pads = navigator.getGamepads
      ? Array.from(navigator.getGamepads()).filter((g): g is Gamepad => Boolean(g))
      : [];
    const prev = this.prevGpCount;
    // Update state BEFORE invoking callbacks so re-entrant callers never trigger infinite recursion
    this.prevGpCount = pads.length;
    this.connectedGamepads = pads;

    if (pads.length > prev) {
      this.autoAssignDevices(this.settings.p2Device !== 'cpu');
      this.onGamepadChange?.();
    } else if (prev > 0 && pads.length < prev) {
      this.autoAssignDevices(this.settings.p2Device !== 'cpu');
      this.latched[0].pause = true;
      this.onGamepadChange?.();
    }
    return pads;
  }

  public hasActiveGamepadInput(): boolean {
    for (const gp of this.connectedGamepads) {
      if (gp.buttons.some((b) => b.pressed)) return true;
      if (gp.axes.some((a) => Math.abs(a) > 0.35)) return true;
    }
    return false;
  }

  public triggerRumble(slot: 0 | 1, intensity: number, durationMs: number): void {
    if (!this.settings.rumbleEnabled) return;
    const now = performance.now();
    if (now - this.lastRumbleAt[slot] < 60) return;
    this.lastRumbleAt[slot] = now;
    const device = slot === 0 ? this.settings.p1Device : this.settings.p2Device;
    if (!device.startsWith('gamepad')) return;
    const gpIdx = Number(device.replace('gamepad', ''));
    const gp = this.connectedGamepads[gpIdx];
    if (!gp) return;
    try {
      const actuator = (
        gp as Gamepad & {
          vibrationActuator?: {
            playEffect?: (type: string, params: Record<string, number>) => Promise<void>;
          };
        }
      ).vibrationActuator;
      if (actuator?.playEffect) {
        actuator
          .playEffect('dual-rumble', {
            startDelay: 0,
            duration: durationMs,
            weakMagnitude: Math.min(1, Math.max(0, intensity)),
            strongMagnitude: Math.min(1, Math.max(0, intensity * 0.9)),
          })
          .catch(() => {});
      }
    } catch {
      // ignore HID driver errors
    }
  }

  public triggerAnyGamepadRumble(intensity: number, durationMs: number): boolean {
    this.refreshGamepads();
    let triggered = false;
    for (const gp of this.connectedGamepads) {
      const actuator = (
        gp as Gamepad & {
          vibrationActuator?: {
            playEffect?: (type: string, params: Record<string, number>) => Promise<void>;
          };
        }
      ).vibrationActuator;
      if (actuator?.playEffect) {
        triggered = true;
        actuator
          .playEffect('dual-rumble', {
            startDelay: 0,
            duration: durationMs,
            weakMagnitude: Math.min(1, intensity),
            strongMagnitude: Math.min(1, intensity * 0.9),
          })
          .catch(() => {});
      }
    }
    if (!triggered && this.lastInputSource === 'touch') {
      this.triggerTouchHaptic(Math.min(45, Math.max(12, Math.round(durationMs * 0.35))));
    }
    return triggered;
  }

  public sampleAndLatch(): void {
    this.refreshGamepads();
    for (let slot = 0; slot < 2; slot++) {
      const s = slot as 0 | 1;
      const cur = this.readSlotHeld(s);
      const prev = this.prevHeld[s];
      const latch = this.latched[s];

      for (const b of BTNS) {
        if (cur.btns[b] && !prev.btns[b]) latch.pressed[b] = true;
        if (!cur.btns[b] && prev.btns[b]) latch.released[b] = true;
      }
      if (cur.macroThrow && !prev.macroThrow) latch.macroThrow = true;
      if (cur.macroAssist && !prev.macroAssist) latch.macroAssist = true;
      if (cur.macroRoll && !prev.macroRoll) latch.macroRoll = true;
      if (cur.maxBurst && !prev.maxBurst) latch.maxBurst = true;
      if (cur.pause && !prev.pause) latch.pause = true;

      this.prevHeld[s] = cur;
    }
  }

  public consumeSlot(slot: 0 | 1): { raw: RawInputFrame; pausePressed: boolean } {
    const cur = this.prevHeld[slot];
    const latch = this.latched[slot];
    const raw = createEmptyRawInput();
    raw.absDir = cur.absDir;

    for (const b of BTNS) {
      raw.held[b] = cur.btns[b];
      raw.pressed[b] = latch.pressed[b];
      raw.released[b] = latch.released[b];
      latch.pressed[b] = false;
      latch.released[b] = false;
    }

    raw.macroThrow = latch.macroThrow;
    raw.macroAssist = latch.macroAssist;
    raw.macroRoll = latch.macroRoll;
    raw.maxBurst = latch.maxBurst;
    const pausePressed = latch.pause;

    latch.macroThrow = false;
    latch.macroAssist = false;
    latch.macroRoll = false;
    latch.maxBurst = false;
    latch.pause = false;

    if (slot === 0 && this.touchMacroQueue.length > 0) {
      const step = this.touchMacroQueue.shift()!;
      raw.absDir = step.absDir;
      if (step.btn) {
        raw.pressed[step.btn] = true;
        raw.held[step.btn] = true;
      }
    }

    return { raw, pausePressed };
  }

  private hasBinding(keys: FightKeyBindings, action: keyof FightKeyBindings, isP2: boolean): boolean {
    const code = keys[action];
    if (code && this.keysDown.has(code)) return true;
    if (isP2 && code === DEFAULT_P2_KEYS[action]) {
      const alias = P2_NUMPAD_ALIASES[action];
      if (alias && this.keysDown.has(alias)) return true;
    }
    return false;
  }

  private readSlotHeld(slot: 0 | 1): SlotRawHeld {
    const out = emptyHeld();
    const device = slot === 0 ? this.settings.p1Device : this.settings.p2Device;
    if (device === 'cpu') return out;

    let kx = 0;
    let ky = 0;

    if (
      device === 'keyboard' ||
      (slot === 0 && (device === 'touch' || device === 'gamepad0'))
    ) {
      const keys = slot === 0 ? this.settings.p1Keys : this.settings.p2Keys;
      const isP2 = slot === 1;
      if (this.hasBinding(keys, 'left', isP2)) kx -= 1;
      if (this.hasBinding(keys, 'right', isP2)) kx += 1;
      if (this.hasBinding(keys, 'up', isP2)) ky += 1;
      if (this.hasBinding(keys, 'down', isP2)) ky -= 1;

      out.btns.LP = this.hasBinding(keys, 'lp', isP2);
      out.btns.MP = this.hasBinding(keys, 'mp', isP2);
      out.btns.HP = this.hasBinding(keys, 'hp', isP2);
      out.btns.LK = this.hasBinding(keys, 'lk', isP2);
      out.btns.MK = this.hasBinding(keys, 'mk', isP2);
      out.btns.HK = this.hasBinding(keys, 'hk', isP2);
      out.macroThrow = this.hasBinding(keys, 'throwMacro', isP2);
      out.macroAssist = this.hasBinding(keys, 'assistMacro', isP2);
      out.macroRoll = isP2
        ? this.keysDown.has(keys.rollMacro ?? 'ShiftRight') || this.keysDown.has('Numpad0')
        : this.keysDown.has(keys.rollMacro ?? 'ShiftLeft');
      out.maxBurst = isP2
        ? this.keysDown.has(keys.maxBurstMacro ?? 'BracketRight')
        : this.keysDown.has(keys.maxBurstMacro ?? 'KeyE');
    }

    if (slot === 0 && this.keysDown.has('Escape')) {
      out.pause = true;
    }

    out.absDir = quantizeDir(kx, ky);

    // Touch merge for P1
    if (slot === 0) {
      if (this.touchDir !== 5) out.absDir = this.touchDir;
      if (this.touchButtons.LP) out.btns.LP = true;
      if (this.touchButtons.MP) out.btns.MP = true;
      if (this.touchButtons.HP) out.btns.HP = true;
      if (this.touchButtons.LK) out.btns.LK = true;
      if (this.touchButtons.MK) out.btns.MK = true;
      if (this.touchButtons.HK) out.btns.HK = true;
      if (this.touchButtons.macroThrow) out.macroThrow = true;
      if (this.touchButtons.macroAssist) out.macroAssist = true;
      if (this.touchButtons.macroRoll) out.macroRoll = true;
      if (this.touchButtons.maxBurst) out.maxBurst = true;
    }

    // Classic 6-Button Xbox Gamepad API merge:
    // X(2)=LP, Y(3)=MP, RB(5)=HP, A(0)=LK, B(1)=MK, RT(7)=HK,
    // LB(4)=Throw, LT(6)=Assist, LS/L3(10)=Roll, RS/R3(11)=MAX Burst, Menu(9)=Pause
    if (device.startsWith('gamepad')) {
      const idx = Number(device.replace('gamepad', ''));
      const gp = this.connectedGamepads[idx];
      if (gp) {
        const gDir = readGamepadDir(gp, 0.22);
        if (gDir !== 5) {
          out.absDir = gDir;
          this.setInputSource('gamepad');
        }
        if (
          gp.buttons[0]?.pressed ||
          gp.buttons[1]?.pressed ||
          gp.buttons[2]?.pressed ||
          gp.buttons[3]?.pressed ||
          gp.buttons[4]?.pressed ||
          gp.buttons[5]?.pressed ||
          gp.buttons[6]?.pressed ||
          gp.buttons[7]?.pressed ||
          (gp.buttons[6]?.value ?? 0) > 0.22 ||
          (gp.buttons[7]?.value ?? 0) > 0.22 ||
          gp.buttons[9]?.pressed ||
          gp.buttons[10]?.pressed ||
          gp.buttons[11]?.pressed
        ) {
          this.setInputSource('gamepad');
        }

        if (gp.buttons[2]?.pressed) out.btns.LP = true;
        if (gp.buttons[3]?.pressed) out.btns.MP = true;
        if (gp.buttons[5]?.pressed) out.btns.HP = true;
        if (gp.buttons[0]?.pressed) out.btns.LK = true;
        if (gp.buttons[1]?.pressed) out.btns.MK = true;
        if (gp.buttons[7]?.pressed || (gp.buttons[7]?.value ?? 0) > 0.22) {
          out.btns.HK = true;
        }
        const ltDown = Boolean(gp.buttons[6]?.pressed || (gp.buttons[6]?.value ?? 0) > 0.22);
        const lbDown = Boolean(gp.buttons[4]?.pressed);
        if (ltDown) out.macroAssist = true;
        if (lbDown) out.macroThrow = true;
        if (gp.buttons[10]?.pressed) out.macroRoll = true;
        if (gp.buttons[11]?.pressed) out.maxBurst = true;
        if (gp.buttons[9]?.pressed) out.pause = true;
      }
    }

    return out;
  }
}

export function formatKeyCode(code: string): string {
  if (!code) return '未設';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num' + code.slice(6);
  const map: Record<string, string> = {
    ArrowLeft: '←',
    ArrowRight: '→',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ShiftLeft: '左Shift',
    ShiftRight: '右Shift',
    Comma: ',',
    Period: '.',
    Slash: '/',
    Semicolon: ';',
    Quote: "'",
    BracketLeft: '[',
    BracketRight: ']',
    Space: '空白鍵',
  };
  return map[code] ?? code;
}
