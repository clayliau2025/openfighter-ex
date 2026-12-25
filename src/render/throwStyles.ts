import type { ThrowCarry } from '../fight/types';

/**
 * Throw library. A pack picks one with `"throwStyle": "tomoe"` on M5 or M11 in fighter.json; docs/THROWS.md shows them all.
 * Every style works with the standard 8-cell throws.png. A style is a list of key poses; the slam is always at t = 1.
 * All distances are logical pixels from the attacker's feet, positive towards the side where the opponent lands.
 */

/**
 * Cell of the THROW frames (0 clamp, 1 crouch, 2 overhead, 3 slam), the attacker's own THROWN cells for lying on the back
 * ('lie') or standing on the head ('flip'), or any other picture.
 */
export type AttackerCell = 0 | 1 | 2 | 3 | 'lie' | 'flip' | readonly [state: string, frame: number, total: number];

export interface ThrowPose {
  t: number;
  att: AttackerCell;
  x?: number;
  y?: number;
  /** Lean of the attacker in radians, positive towards the landing side. */
  turn?: number;
  /** -1 = the attacker looks away from the landing side. */
  face?: 1 | -1;
  /** Cell of the opponent's THROWN frames: 0 held, 1 flat, 2 upside down, 3 landing. */
  vic: 0 | 1 | 2 | 3;
  /** 'start' and 'land' use the real distance, so the opponent never jumps when the throw begins or ends. */
  vx: number | 'start' | 'land';
  vy: number;
  vturn?: number;
  /** Cells are drawn with the head near the attacker; -1 puts the head on the far side. */
  vface?: 1 | -1;
  behind?: boolean;
  /** 'in' speeds up into this pose (a slam), 'even' keeps the pace (a spin), default slows down. */
  ease?: 'in' | 'even';
  /** The attacker faces (and vx is measured towards) the side where the opponent was grabbed. */
  toGrab?: boolean;
  bubble?: number;
}

export type ThrowFx = 'rope' | 'fireWheel';

/**
 * Key pose of a flow throw. The engine draws one smooth curve through all poses, so movement never stops in between.
 * Angles are degrees, clockwise when the opponent lands on the right, and may go past 360 to keep spinning.
 */
export interface FlowPose {
  t: number;
  att: AttackerCell;
  /** Attacker's feet; with `amid` it is the middle of the body instead. */
  x?: number;
  y?: number;
  amid?: number;
  /** Body direction: 0 upright, 90 lying with the head towards the landing side (the default for 'lie'), 180 on the head ('flip'). */
  turn?: number;
  face?: 1 | -1;
  /** Middle of the opponent's body and its height; no height = resting on the floor. */
  vx: number | 'start' | 'land';
  vy?: number;
  /** Direction of the opponent's body. Ends at 90 (head away) or -90 / 270 (head near the attacker). */
  rot: number;
  /** Turn around the upright axis, like a spinning top. */
  yaw?: number;
  /** THROWN cell; by default the one that fits `rot`. */
  vic?: 0 | 1 | 2 | 3;
  /** Fixed picture direction for a rolling opponent. */
  vdir?: 1 | -1;
  behind?: boolean;
  /** Hits this pose at full speed. */
  ease?: 'in';
  fx?: ThrowFx;
}

export interface ThrowStyle {
  /** Name shown to pack authors. */
  label: string;
  /** Ticks from the grab to the slam; without it 24 for the standard and 28 for the command throw. */
  ticks?: number;
  carry?: ThrowCarry;
  poses?: readonly ThrowPose[];
  flow?: readonly FlowPose[];
  /** Picture of the attacker just after the slam. */
  after: AttackerCell;
  /** The attacker ends on top of the opponent and steps back from this offset. */
  afterX?: number;
  afterY?: number;
  /** Degrees. */
  afterTurn?: number;
  /** The attacker goes under the opponent, so a back throw needs no change of sides first. */
  under?: boolean;
  /** The opponent falls on their back, away from the attacker. */
  landsAway?: boolean;
}

/** The fighter's own projectile pose. */
const CAST: AttackerCell = ['M6', 1, 3];

const HOLD = (t: number, vx = 24): ThrowPose => ({ t, att: 0, x: 2, vic: 0, vx, vy: 2 });
const GRAB: ThrowPose = { t: 0, att: 0, vic: 0, vx: 'start', vy: 0 };
const SLAM: ThrowPose = { t: 1, att: 3, x: 8, vic: 3, vx: 'land', vy: 0, ease: 'in' };

/** One turn of the giant swing: front, near side, back, far side. */
const swingTurn = (t: number, dt: number, vy: number): ThrowPose[] => [
  { t, att: 3, vic: 1, vx: 42, vy, vface: -1, ease: 'even' },
  { t: t + dt, att: 3, face: -1, vic: 1, vx: -2, vy: vy - 6, vface: -1, ease: 'even' },
  { t: t + dt * 2, att: 3, face: -1, vic: 1, vx: -42, vy, vface: 1, ease: 'even' },
  { t: t + dt * 3, att: 3, vic: 1, vx: 2, vy: vy + 6, vface: 1, behind: true, ease: 'even' },
];

/** Two bodies head to feet, turning around a common middle that rolls along the floor. */
function wheelFlow(): FlowPose[] {
  const rolls = 4;
  const from = 0.24;
  const to = 0.86;
  const poses: FlowPose[] = [
    { t: 0, att: 0, vx: 'start', rot: 0 },
    { t: 0.08, att: 1, x: 4, vx: 'start', rot: -10 },
    { t: 0.16, att: 3, x: 0, amid: 40, vx: 24, vy: 48, rot: -100, vdir: -1 },
  ];
  const steps = rolls * 8;
  for (let i = 0; i <= steps; i++) {
    const roll = (i / steps) * rolls * 360;
    const a = (roll * Math.PI) / 180;
    // The attacker starts on the left with the head up, the opponent on the right with the head down
    const dx = Math.round(-130 * Math.cos(a)) / 10;
    const dy = Math.round(130 * Math.sin(a)) / 10;
    poses.push({
      t: from + (to - from) * (i / steps),
      att: 'lie', x: 12 + dx, amid: 37 + dy, turn: roll,
      vx: 12 - dx, vy: 37 - dy, rot: roll - 180, vic: 3, vdir: 1, fx: 'fireWheel',
    });
  }
  const turned = rolls * 360;
  poses.push(
    { t: 0.93, att: 2, x: 4, amid: 46, turn: turned, vx: 22, vy: 72, rot: turned - 120 },
    { t: 1, att: 3, x: 8, amid: 32, turn: turned, vx: 'land', rot: turned - 90, vic: 3, ease: 'in' },
  );
  return poses;
}

/** Tips over onto the head and turns there, half a turn per key pose. */
function headspinFlow(): FlowPose[] {
  const halfTurns = 6;
  return [
    { t: 0, att: 0, vx: 'start', rot: 0 },
    { t: 0.12, att: 1, x: 4, turn: 10, vx: 'start', rot: -4 },
    { t: 0.26, att: 1, x: 8, y: 4, turn: 70, vx: 30, vy: 46, rot: -20 },
    ...Array.from({ length: halfTurns + 1 }, (_, i): FlowPose => ({
      t: 0.4 + (0.36 * i) / halfTurns,
      att: 'flip', x: 2, face: i % 2 === 0 ? 1 : -1,
      vx: 4 - Math.min(4, i * 2), vy: 98 + Math.min(4, i), rot: -78 - i * 2, yaw: i * 180,
    })),
    { t: 0.87, att: 'flip', x: 2, turn: 188, vx: 22, vy: 104, rot: -170, yaw: 1080 },
    { t: 1, att: 'flip', turn: 184, vx: 'land', rot: -270, yaw: 1080, vic: 3, ease: 'in' },
  ];
}

const spin = (from: number, to: number, turns: number, pose: (u: number, side: 1 | -1) => Omit<ThrowPose, 't'>): ThrowPose[] =>
  Array.from({ length: turns * 2 + 1 }, (_, i) => {
    const u = i / (turns * 2);
    return { ease: 'even' as const, ...pose(u, i % 2 === 0 ? 1 : -1), t: from + (to - from) * u };
  });

export const THROW_STYLES = {
  /** Default standard throw: overhead lift. */
  lift: {
    label: '高舉摔',
    after: 3,
    poses: [
      GRAB, HOLD(0.2, 25),
      { t: 0.42, att: 1, x: 4, vic: 1, vx: 12, vy: 10 },
      { t: 0.62, att: 2, x: 4, vic: 1, vx: 0, vy: 64 },
      { t: 0.78, att: 2, x: 4, vic: 1, vx: -2, vy: 67 },
      SLAM,
    ],
  },
  /** Default command throw: jumping power slam. */
  power: {
    label: '跳躍重摔',
    after: 3,
    poses: [
      GRAB, HOLD(0.16),
      { t: 0.36, att: 1, x: 4, vic: 1, vx: 14, vy: 10 },
      { t: 0.6, att: 2, x: 6, y: 26, vic: 2, vx: 8, vy: 86 },
      { t: 0.8, att: 2, x: 8, y: 34, vic: 2, vx: 9, vy: 88 },
      { ...SLAM, x: 10 },
    ],
  },
  /** Slam dunk: a very high jump with the opponent as the ball. */
  dunk: {
    label: '灌籃摔',
    after: 3,
    poses: [
      GRAB, HOLD(0.14),
      { t: 0.28, att: 1, x: 2, vic: 1, vx: 12, vy: 10 },
      { t: 0.56, att: 2, x: 0, y: 72, vic: 1, vx: -14, vy: 58, vface: -1, vturn: -0.4 },
      { t: 0.74, att: 2, x: 6, y: 80, vic: 2, vx: 6, vy: 70 },
      { t: 0.86, att: 3, x: 10, y: 56, vic: 2, vx: 26, vy: 34, ease: 'in' },
      { ...SLAM, x: 10 },
    ],
  },
  /** 背負投 seoi-nage: duck through under the opponent and roll them over the back. */
  seoi: {
    label: '過肩摔（背負投）', ticks: 34, carry: { px: 52, from: 0.12, to: 0.5 },
    under: true,
    after: 3,
    flow: [
      { t: 0, att: 0, vx: 'start', rot: 0 },
      { t: 0.14, att: 0, x: 3, turn: 6, vx: 'start', vy: 41, rot: 10 },
      { t: 0.42, att: 1, x: 2, turn: 8, vx: -22, vy: 48, rot: 48 },
      { t: 0.6, att: 1, y: 2, turn: 14, vx: -4, vy: 66, rot: 95 },
      { t: 0.8, att: 3, turn: 12, vx: 26, vy: 56, rot: 185 },
      { t: 1, att: 3, turn: 8, vx: 'land', rot: 270, vic: 3, ease: 'in' },
    ],
  },
  /** 背負落 seoi-otoshi: stays low, the opponent rolls across the back like a wheel. */
  drop: {
    label: '背負落', ticks: 34, carry: { px: 52, from: 0.12, to: 0.5 },
    under: true,
    after: 1,
    flow: [
      { t: 0, att: 0, vx: 'start', rot: 0 },
      { t: 0.16, att: 0, turn: -5, vx: 'start', vy: 40, rot: 8 },
      { t: 0.44, att: 1, turn: -6, vx: -22, vy: 42, rot: 46 },
      { t: 0.62, att: 1, turn: 2, vx: -2, vy: 59, rot: 96 },
      { t: 0.8, att: 1, turn: 14, vx: 25, vy: 46, rot: 178 },
      { t: 1, att: 1, turn: 10, vx: 'land', rot: 270, vic: 3, ease: 'in' },
    ],
  },
  /** 巴投 tomoe-nage: slide under the opponent, catch them on both feet, kick them over the head. */
  tomoe: {
    label: '巴投', ticks: 38, carry: { px: 56, from: 0.1, to: 0.42 },
    under: true,
    after: 'lie',
    flow: [
      { t: 0, att: 0, vx: 'start', rot: 0 },
      { t: 0.12, att: 0, turn: 10, vx: 'start', rot: -3 },
      { t: 0.26, att: 1, turn: 38, vx: 4, vy: 41, rot: 14 },
      { t: 0.42, att: 'lie', vx: -15, vy: 50, rot: 48 },
      { t: 0.58, att: 'lie', turn: 88, vx: -11, vy: 57, rot: 74 },
      { t: 0.68, att: 'lie', turn: 94, vx: -8, vy: 54, rot: 84 },
      { t: 0.84, att: 'lie', turn: 86, vx: 16, vy: 104, rot: 180 },
      { t: 1, att: 'lie', vx: 'land', rot: 270, vic: 3, ease: 'in' },
    ],
  },
  /** 大外割 o-soto-gari: chest to chest, leans in with the back leg off the floor and lays the opponent down in one motion. */
  reap: {
    label: '大外割', ticks: 32,
    after: 0,
    afterX: 14,
    afterTurn: 34,
    landsAway: true,
    flow: [
      { t: 0, att: 0, vx: 'start', rot: 0 },
      { t: 0.2, att: 0, x: 12, turn: -4, vx: 34, rot: 4 },
      { t: 0.38, att: 0, x: 18, turn: -8, vx: 37, rot: 12 },
      { t: 0.56, att: 0, x: 17, turn: 10, vx: 42, vy: 39, rot: 30 },
      { t: 0.78, att: 0, x: 15, turn: 26, vx: 47, vy: 32, rot: 62 },
      { t: 1, att: 0, x: 14, turn: 34, vx: 'land', rot: 90, vic: 3, ease: 'in' },
    ],
  },
  /** 肩車 kata-guruma as an airplane spin. */
  airplane: {
    label: '飛機旋轉摔', ticks: 40,
    after: 3,
    flow: [
      { t: 0, att: 0, vx: 'start', rot: 0 },
      { t: 0.12, att: 0, x: 4, vx: 26, rot: -6 },
      { t: 0.24, att: 1, x: 8, vx: 16, vy: 42, rot: -48 },
      { t: 0.36, att: 2, x: 4, vx: 3, vy: 84, rot: -78 },
      { t: 0.5, att: 2, x: 2, vx: 0, vy: 87, rot: -86, yaw: 260 },
      { t: 0.78, att: 2, x: 2, vx: 0, vy: 87, rot: -90, yaw: 1080 },
      { t: 0.86, att: 2, x: 4, vx: 8, vy: 84, rot: -90, yaw: 1080 },
      { t: 1, att: 3, x: 8, vx: 'land', rot: -90, yaw: 1080, vic: 3, ease: 'in' },
    ],
  },
  /** Bear hug, slam, a look around, then sit down on them. */
  splash: {
    label: '抱摔加坐壓', ticks: 46,
    after: 1,
    afterX: 36,
    afterY: 14,
    flow: [
      { t: 0, att: 0, vx: 'start', rot: 0 },
      { t: 0.1, att: 0, x: 4, vx: 24, rot: 0 },
      { t: 0.2, att: 0, x: 3, turn: -5, vx: 21, vy: 50, rot: -10 },
      { t: 0.32, att: 2, x: 4, vx: 10, vy: 82, rot: -72 },
      { t: 0.44, att: 3, x: 8, vx: 'land', rot: -90, vic: 3, ease: 'in' },
      { t: 0.56, att: 1, x: 10, vx: 'land', rot: -90, vic: 3 },
      { t: 0.66, att: 2, x: 20, y: 44, vx: 'land', rot: -90, vic: 3 },
      { t: 0.78, att: 2, x: 30, y: 66, vx: 'land', rot: -90, vic: 3 },
      { t: 1, att: 1, x: 36, y: 14, vx: 'land', rot: -90, vic: 3, ease: 'in' },
    ],
  },
  /** Both grab each other's ankles and roll across the stage as one burning wheel. */
  humanWheel: { label: '人體風火輪', ticks: 60, carry: { px: 130, from: 0.2, to: 0.86, always: true }, after: 3, flow: wheelFlow() },
  /** Lasso: tied up, spun like a top on the rope, then whipped overhead. */
  lasso: {
    label: '繩索甩摔', ticks: 44,
    after: 3,
    landsAway: true,
    flow: [
      { t: 0, att: 0, vx: 'start', rot: 0 },
      { t: 0.12, att: 0, x: -4, vx: 44, rot: 6, fx: 'rope' },
      { t: 0.26, att: 0, x: -8, turn: -4, vx: 58, vy: 42, rot: 4, yaw: 180, fx: 'rope' },
      { t: 0.44, att: 0, x: -8, turn: -8, vx: 62, vy: 46, rot: 0, yaw: 900, fx: 'rope' },
      { t: 0.54, att: 1, x: -4, turn: -8, vx: 54, vy: 40, rot: -8, yaw: 1080, fx: 'rope' },
      { t: 0.68, att: 2, x: 0, turn: -8, vx: 22, vy: 108, rot: -90, yaw: 1080, fx: 'rope' },
      { t: 0.8, att: 2, x: 0, turn: -4, vx: -14, vy: 112, rot: -170, yaw: 1080, fx: 'rope' },
      { t: 0.9, att: 2, x: 4, turn: 8, vx: 22, vy: 98, rot: -225, yaw: 1080, fx: 'rope' },
      { t: 1, att: 3, x: 6, vx: 'land', rot: -270, yaw: 1080, vic: 3, ease: 'in' },
    ],
  },
  /** 大腰 o-goshi: a wide wheel around the hip. */
  hip: {
    label: '大腰',
    after: 3,
    poses: [
      GRAB, HOLD(0.18, 16),
      { t: 0.38, att: 0, toGrab: true, face: -1, vic: 0, vx: 14, vy: 14, vturn: 0.5 },
      { t: 0.56, att: 3, face: -1, vic: 1, vx: -14, vy: 30, vface: -1, vturn: -0.3 },
      { t: 0.74, att: 3, vic: 2, vx: 4, vy: 40 },
      { t: 0.86, att: 3, vic: 1, vx: 26, vy: 30, vturn: 0.6 },
      SLAM,
    ],
  },
  /** 掬投 sukui-nage: duck under, scoop up high and dump. */
  scoop: {
    label: '掬投',
    after: 3,
    landsAway: true,
    poses: [
      GRAB,
      { t: 0.2, att: 1, x: 10, vic: 0, vx: 'start', vy: 0 },
      { t: 0.42, att: 1, x: 20, vic: 1, vx: 24, vy: 30, vface: -1, vturn: -0.3 },
      { t: 0.62, att: 2, x: 16, y: 14, vic: 1, vx: 20, vy: 72, vface: -1 },
      { t: 0.78, att: 2, x: 14, y: 20, vic: 1, vx: 22, vy: 74, vface: -1, vturn: 0.2 },
      { ...SLAM, vface: -1, x: 12 },
    ],
  },
  /** Giant swing by the ankles. */
  swing: {
    label: '抓腳大迴旋',
    after: 3,
    poses: [
      GRAB, HOLD(0.12), ...swingTurn(0.26, 0.085, 16), ...swingTurn(0.6, 0.07, 26),
      { t: 0.88, att: 3, vic: 1, vx: 40, vy: 34, vface: -1, ease: 'even' },
      SLAM,
    ],
  },
  /** Rises like a drill with the opponent upside down. */
  spiral: {
    label: '螺旋升空墜',
    after: 1,
    poses: [
      GRAB, HOLD(0.12, 18),
      { t: 0.24, att: 1, vic: 2, vx: 14, vy: 14 },
      ...spin(0.3, 0.88, 4, (u, side) => {
        const h = Math.round(74 * Math.sin(Math.min(1, u * 1.25) * Math.PI * 0.5)) - (u > 0.9 ? 14 : 0);
        return { att: 0, face: side, y: h, vic: 2, vx: 14 * side, vy: 8, vface: side };
      }),
      { ...SLAM, att: 1, x: 0 },
    ],
  },
  /** Big hug: squeezed and shaken, then dropped. */
  hug: {
    label: '熊抱摔',
    after: 3,
    poses: [
      GRAB, HOLD(0.16, 14),
      ...spin(0.26, 0.68, 3, (_, side) => ({ att: 0, x: 2, y: side > 0 ? 0 : 5, turn: 0.1 * side, vic: 0, vx: 15, vy: side > 0 ? 14 : 20, vturn: 0.14 * side })),
      { t: 0.8, att: 2, x: 2, vic: 1, vx: 4, vy: 62 },
      SLAM,
    ],
  },
  /** Slammed left and right. */
  flail: {
    label: '左右甩地',
    after: 3,
    poses: [
      GRAB, HOLD(0.1),
      { t: 0.22, att: 2, vic: 1, vx: 4, vy: 60 },
      { t: 0.36, att: 3, vic: 3, vx: 38, vy: 0, ease: 'in' },
      { t: 0.5, att: 2, face: -1, vic: 2, vx: 0, vy: 62 },
      { t: 0.64, att: 3, face: -1, vic: 3, vx: -38, vy: 0, vface: -1, ease: 'in' },
      { t: 0.82, att: 2, vic: 2, vx: 0, vy: 64 },
      SLAM,
    ],
  },
  /** Held up high by the collar, then dropped. */
  highHold: {
    label: '單手高舉摔',
    after: 3,
    landsAway: true,
    poses: [
      GRAB, HOLD(0.16, 20),
      { t: 0.36, att: 2, vic: 0, vx: 16, vy: 42, vturn: 0.1 },
      ...spin(0.44, 0.76, 2, (_, side) => ({ att: 2, vic: 0, vx: 16 + side, vy: 46, vturn: 0.08 * side })),
      { t: 0.84, att: 2, y: 10, vic: 0, vx: 18, vy: 50, vturn: 0.3 },
      { ...SLAM, vface: -1, x: 12 },
    ],
  },
  /** Toss up and volley like a football. */
  volley: {
    label: '拋起凌空踢',
    after: ['5HK', 2, 6],
    landsAway: true,
    poses: [
      GRAB, HOLD(0.18),
      { t: 0.34, att: 1, vic: 1, vx: 22, vy: 14, vface: -1 },
      { t: 0.56, att: 2, vic: 2, vx: 30, vy: 84 },
      { t: 0.8, att: 1, x: -4, vic: 2, vx: 34, vy: 34, ease: 'in' },
      { t: 0.88, att: ['5HK', 2, 6], x: 2, vic: 1, vx: 38, vy: 34, vface: -1, vturn: -0.3 },
      { ...SLAM, att: ['5HK', 2, 6], vface: -1, x: 2 },
    ],
  },
  /** Magic: caught in a bubble, floated up, popped. Never touched by hand. */
  bubble: {
    label: '魔法泡泡',
    after: CAST,
    poses: [
      GRAB,
      { t: 0.18, att: CAST, vic: 0, vx: 42, vy: 4, bubble: 0.5 },
      { t: 0.36, att: CAST, vic: 0, vx: 46, vy: 26, vturn: -0.3, bubble: 1 },
      { t: 0.62, att: CAST, vic: 1, vx: 46, vy: 62, vturn: 0.3, bubble: 1 },
      { t: 0.8, att: 2, vic: 2, vx: 44, vy: 66, bubble: 1 },
      { ...SLAM, x: 0 },
    ],
  },
  /** Bigger bubble that tumbles overhead before it is pulled down. */
  bubbleHigh: {
    label: '高空大泡泡',
    after: CAST,
    poses: [
      GRAB,
      { t: 0.14, att: CAST, vic: 0, vx: 42, vy: 6, bubble: 0.6 },
      { t: 0.3, att: CAST, vic: 1, vx: 40, vy: 50, bubble: 1 },
      { t: 0.46, att: 2, vic: 2, vx: 10, vy: 88, bubble: 1.05 },
      { t: 0.62, att: 2, vic: 1, vx: -12, vy: 92, vface: -1, bubble: 1.05 },
      { t: 0.8, att: 2, y: 6, vic: 2, vx: 24, vy: 100, vface: -1, bubble: 1.1 },
      { ...SLAM, att: CAST, x: 0 },
    ],
  },
  /** Headspin: the opponent whirls on the feet of the thrower, who stands on the head. */
  headspin: {
    label: '頭轉直升機', ticks: 46,
    after: 'flip',
    landsAway: true,
    flow: headspinFlow(),
  },
  /** 雙手割 morote-gari: hugs a leg, the opponent hops around and topples. */
  legHug: {
    label: '抱腿摔（雙手割）', ticks: 40,
    after: 1,
    afterX: 10,
    landsAway: true,
    flow: [
      { t: 0, att: 0, vx: 'start', rot: 0 },
      { t: 0.14, att: 1, x: 8, turn: 8, vx: 'start', rot: 0 },
      { t: 0.26, att: 3, x: 18, vx: 40, rot: -7 },
      { t: 0.4, att: 3, x: 16, turn: -4, vx: 42, vy: 44, rot: 9 },
      { t: 0.52, att: 3, x: 19, turn: 3, vx: 40, rot: -9 },
      { t: 0.64, att: 3, x: 16, turn: -5, vx: 43, vy: 43, rot: 14 },
      { t: 0.8, att: 3, x: 13, turn: -9, vx: 48, vy: 33, rot: 52 },
      { t: 1, att: 3, x: 10, turn: -6, vx: 'land', rot: 90, vic: 3, ease: 'in' },
    ],
  },
  /** 裏投 ura-nage: turns the back, lifts and falls backwards with the opponent. */
  suplex: {
    label: '後仰摔', ticks: 34,
    after: 'lie',
    poses: [
      GRAB, HOLD(0.16, 16),
      { t: 0.34, att: 1, face: -1, vic: 0, vx: -16, vy: 4, vface: -1, behind: true },
      { t: 0.54, att: 2, face: -1, vic: 1, vx: -10, vy: 44, vface: -1 },
      { t: 0.72, att: 2, face: -1, turn: 0.45, vic: 2, vx: 8, vy: 60 },
      { t: 0.86, att: 'lie', vic: 2, vx: 30, vy: 34, vturn: 0.5, ease: 'in' },
      { ...SLAM, att: 'lie', x: 0 },
    ],
  },
} satisfies Record<string, ThrowStyle>;

export type ThrowStyleId = keyof typeof THROW_STYLES;

export const isThrowStyle = (id: string | undefined): id is ThrowStyleId => id !== undefined && Object.hasOwn(THROW_STYLES, id);

/** Without a (known) style a fighter keeps the plain lift and the jumping slam. */
export function getThrowStyle(id: string | undefined, move: 'M5' | 'M11'): ThrowStyle {
  return THROW_STYLES[isThrowStyle(id) ? id : move === 'M11' ? 'power' : 'lift'];
}

/** Effect sheets a style draws with. */
export function throwFxOf(style: ThrowStyle): Array<ThrowFx | 'bubble'> {
  const used = new Set<ThrowFx | 'bubble'>();
  for (const p of style.flow ?? []) if (p.fx) used.add(p.fx);
  if (style.poses?.some((p) => p.bubble)) used.add('bubble');
  return [...used];
}
