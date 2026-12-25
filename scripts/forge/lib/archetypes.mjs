/**
 * Neutral, balance-checked starting points for the 6 archetypes (blueprint section 3.3).
 * Everything written into a new fighter.json comes from here, so a scaffolded fighter is playable,
 * passes validate:all, and never inherits another character's names or gimmicks.
 */

const ARCH = {
  shoto: {
    label: '平衡型', color: ['#38bdf8', '#0b395c', '#06162b'],
    stats: { hp: 1000, guardMax: 800, meterMult: 1.04 },
    walk: [2.42, 1.92], dash: [20, 126], dmg: 1, shot: { vx: 6.4, dmg: 72, startup: 13 }, rush: 88, reach: 74,
    throws: ['seoi', '過肩摔', 'power', '跳躍重摔'],
  },
  rushdown: {
    label: '速攻型', color: ['#f472b6', '#4c133e', '#170826'],
    stats: { hp: 940, guardMax: 730, meterMult: 1.08 },
    walk: [2.7, 2.15], dash: [18, 133], dmg: 0.92, shot: { vx: 7.6, dmg: 58, startup: 13 }, rush: 82, reach: 70,
    throws: ['tomoe', '巴投', 'headspin', '頭轉直升機'],
  },
  zoner: {
    label: '牽制型', color: ['#22d3ee', '#0b4147', '#06181f'],
    stats: { hp: 1010, guardMax: 810, meterMult: 1.02 },
    walk: [2.2, 1.8], dash: [21, 118], dmg: 1, shot: { vx: 8.2, dmg: 78, startup: 14 }, rush: 80, reach: 80,
    throws: ['reap', '大外割', 'bubble', '魔法泡泡'],
  },
  grappler: {
    label: '投技型', color: ['#eab308', '#4a2c0a', '#1c1004'],
    stats: { hp: 1110, guardMax: 890, meterMult: 0.98 },
    walk: [1.95, 1.55], dash: [23, 116], dmg: 1.1, shot: { vx: 4.6, dmg: 70, startup: 16 }, rush: 96, reach: 76,
    throws: ['suplex', '後仰摔', 'airplane', '飛機旋轉摔'],
  },
  trickster: {
    label: '惡搞型', color: ['#e879f9', '#3b1354', '#140826'],
    stats: { hp: 980, guardMax: 760, meterMult: 1.06 },
    walk: [2.18, 1.8], dash: [20, 118], dmg: 0.96, shot: { vx: 5.2, dmg: 66, startup: 14 }, rush: 82, reach: 74,
    throws: ['hug', '熊抱摔', 'humanWheel', '人體風火輪'],
  },
  boss: {
    label: '頭目型', color: ['#facc15', '#5c1916', '#1c1012'],
    stats: { hp: 1280, guardMax: 1000, meterMult: 0.95 },
    walk: [2.1, 1.7], dash: [22, 120], dmg: 1.08, shot: { vx: 6.8, dmg: 80, startup: 15 }, rush: 98, reach: 82,
    throws: ['highHold', '單手高舉摔', 'dunk', '灌籃摔'],
  },
};

export const ARCHETYPE_IDS = Object.keys(ARCH);

function strike({ name, kind = 'R', startup, active, recovery, hits, gap = 5, reach, blockAdv, onHit, ...rest }) {
  const damage = hits.reduce((a, b) => a + b, 0);
  return {
    disabled: false, name, kind, level: 'H', startup, active, recovery,
    damage, maxDamage: damage, hits,
    hitTicks: hits.map((_, i) => startup + i * gap),
    nonFinalHitstun: hits.slice(1).map(() => 18),
    chip: Math.round(damage * 0.14), guardDamage: Math.round(damage * 0.95),
    reach, blockAdv, blockstun: 13, onHit, cancelWindow: [startup, startup + active], ...rest,
  };
}

/** `clip` names both the projectile kind and its animation clip in fighter.visuals.json. */
export function buildArchetypeManifest(archetype, id) {
  const a = ARCH[archetype];
  const clip = `${id}_shot`;
  const hitClip = `${id}_impact`;
  const d = (n) => Math.round(n * a.dmg);
  const { shot } = a;
  const variant = (speed, dmg, extra = {}) => ({
    vx: +(shot.vx * speed).toFixed(1), width: 28, height: 28, durability: 1, lifeTicks: 100, damage: dmg, ...extra,
  });
  const isGrappler = archetype === 'grappler';
  const [throwStyle, throwName, cmdStyle, cmdName] = a.throws;

  return {
    stats: {
      ...a.stats,
      mobility: { walkFwd: a.walk[0], walkBack: a.walk[1], dashFwd: { ticks: a.dash[0], dist: a.dash[1] } },
    },
    scaling: { dmgMult: 1, guardMult: 1, reachMult: 1 },
    moves: {
      M5: { name: throwName, throwBoxExtension: 38, throwStyle },
      M6: {
        disabled: false, name: '能量彈', kind: 'P', level: 'H', startup: shot.startup, active: 3, recovery: 26, damage: shot.dmg, reach: 70, blockAdv: -5,
        projectileDsl: {
          spawnTick: shot.startup, exSpawnTicks: [shot.startup], kind: clip, tags: ['pellet'], cap: 1, offsetX: 40, offsetY: 46,
          variants: {
            L: variant(0.8, shot.dmg - 10),
            M: variant(1, shot.dmg),
            H: variant(1.25, shot.dmg + 6),
            EX: variant(1.4, shot.dmg + 24, { width: 38, height: 38, durability: 2, onHit: 'knockdown', launch: { vx: 4, vy: 4.5 } }),
          },
        },
      },
      M7: strike({
        name: '升空拳', kind: 'DP', startup: 7, active: 7, recovery: 30, hits: [d(84)], reach: 66, blockAdv: -22, onHit: 'launch',
        invuln: { flags: ['strike'], ticks: [1, 6], exTicks: [1, 9], throwInvuln: true },
        onTickFx: [{ tick: 7, sfx: 'spin_whoosh' }],
      }),
      M8: strike({
        name: '突進連擊', startup: 12, active: 14, recovery: 18, hits: [d(a.rush / 2), d(a.rush / 2)], gap: 7, reach: 96, blockAdv: -8,
        onHit: 'knockdown', launch: { vx: 4.5, vy: 4 },
        onTickFx: [{ tick: 3, sfx: 'dash' }],
      }),
      M9: strike({
        name: '迴旋擊', startup: 14, active: 8, recovery: 18, hits: [d(70)], reach: 88, blockAdv: -6, onHit: 'launch',
        onTickFx: [{ tick: 5, vxSet: 3 }, { tick: 14, vxSet: 0, sfx: 'spin_whoosh' }],
      }),
      M10: strike({
        name: '奧義・全力連打', kind: 'S', startup: 8, active: 34, recovery: 34, hits: [38, 38, 42, 46, 54, 82], gap: 6, reach: 112, blockAdv: -18,
        onHit: 'hardKnockdown', launch: { vx: 5, vy: 6 },
        onTickFx: [
          { tick: 2, vxSet: 5 }, { tick: 12, vxSet: 1.2 }, { tick: 36, vxSet: 0 },
          { tick: 8, vfxClipId: hitClip, offsetX: 56, scale: 1 },
          { tick: 20, vfxClipId: hitClip, offsetX: 70, scale: 1.1, shake: 4 },
          { tick: 38, vfxClipId: hitClip, offsetX: 72, scale: 1.7, shake: 9 },
        ],
      }),
      M11: isGrappler
        ? { name: cmdName, damage: 112, maxDamage: 112, hits: [112], recovery: 30, throwBoxExtension: 42, throwStyle: cmdStyle }
        : { name: cmdName, damage: 98, maxDamage: 98, hits: [98], throwBoxExtension: 40, throwStyle: cmdStyle },
      M12: { name: '見切反擊' },
      M13: strike({
        name: '追擊踢', startup: 12, active: 8, recovery: 20, hits: [d(74)], reach: 98, blockAdv: -7, onHit: 'wallBounce',
        onTickFx: [{ tick: 4, vxSet: 3.4 }, { tick: 14, vxSet: 0 }],
      }),
      M14P: strike({
        name: '蓄力衝拳', startup: 11, active: 8, recovery: 20, hits: [d(78)], reach: 102, blockAdv: -7, onHit: 'knockdown',
        launch: { vx: 5, vy: 3.5 }, motionDisplacement: { startTick: 4, endTick: 16, dxPerTick: 4 },
      }),
      M14K: strike({
        name: '蓄力飛踢', startup: 13, active: 9, recovery: 20, hits: [d(80)], reach: 104, blockAdv: -8, onHit: 'launch',
        motionDisplacement: { startTick: 4, endTick: 18, dxPerTick: 4 },
      }),
    },
    superSpec: { mode: 'action' },
  };
}

export function archetypeLabel(archetype) {
  return ARCH[archetype].label;
}

export function archetypeTheme(archetype) {
  const [accent, bg1, bg2] = ARCH[archetype].color;
  return { accent, bg1, bg2, glow: `${accent}66` };
}

/** Cell order shared by the placeholder art, the QA docs, and prompts for final sprite sheets. */
export const STANDARD_SHEETS = {
  base: ['待機 A', '待機 B（呼吸）', '走路 A', '走路 B', '蹲下', '跳躍', '防禦', '受擊'],
  attacks: ['出拳蓄力', '出拳打擊', '踢腿蓄力', '踢腿打擊', '蹲下攻擊', '空中攻擊', '抓取', '倒地'],
  specials: ['發射蓄力', '發射釋放', '對空上勾', '突進', '迴旋', '超必殺蓄力', '超必殺打擊', '勝利姿勢'],
  vfx: ['飛道 1', '飛道 2', '飛道 3', '飛道 4', '爆擊 1', '爆擊 2', '爆擊 3', '爆擊 4'],
};

export function buildStandardVisuals(id, archetype) {
  const c = (sheetId, ...cells) => cells.map((index) => ({ sheetId, index }));
  const b = (...n) => c('base', ...n);
  const a = (...n) => c('attacks', ...n);
  const s = (...n) => c('specials', ...n);
  const sheet = (sheetId) => ({ id: sheetId, url: `./${sheetId}.png`, cols: 4, rows: 2, preKeyed: true, standRefCell: 0 });
  const sameScale = (sheetId) => ({ ...sheet(sheetId), scaleFrom: 'base' });
  return {
    id,
    targetHeight: 170,
    portraitUrl: './portrait.png',
    heroArtUrl: './portrait.png',
    theme: archetypeTheme(archetype),
    sheets: [sheet('base'), sameScale('attacks'), sameScale('specials'), sameScale('throws')],
    frameMap: {
      IDLE: b(0, 0, 1, 1), WALK_FWD: b(2, 0, 3, 0), WALK_BACK: b(3, 0, 2, 0),
      DASH_FWD: s(3), DASH_BACK: b(5), PREJUMP: b(4), AIRBORNE: b(5), LANDING: b(4), CROUCH: b(4),
      GUARD_STAND: b(6), GUARD_CROUCH: b(4), GUARD_CRUSH: b(7), HITSTUN: b(7), TECH: b(6),
      KNOCKDOWN: a(7), WAKEUP: [...a(7), ...b(4, 0)],
      INTRO_POSE: [...s(7), ...b(0)], WIN: s(7), COUNTER_STANCE: b(6), COUNTER_STRIKE: a(0, 1, 0),
      M1: a(0, 1, 0), M2: a(0, 1, 0), M3: a(2, 3, 2), M4: a(2, 3, 2), M5: a(6),
      '2LP': a(4), '2MP': a(4), '2HP': s(2), '2LK': a(4), '2MK': a(4), '2HK': a(4),
      JLP: a(5), JMP: a(5), JHP: a(5), JLK: a(5), JMK: a(5), JHK: a(5),
      M6: s(0, 1, 1), M7: [...s(0, 2), ...b(5)], M8: s(3), M9: [...s(0, 4), ...b(0)], M10: [...s(5, 6, 6), ...b(0)], M10_HITS: [...a(1, 3, 1), ...s(4, 2, 6)], M11: a(6), M12: b(6),
      M13: a(2, 3, 2), M14P: [...s(5, 1), ...b(0)], M14K: [...s(5), ...a(5), ...b(0)],
      THROW: c('throws', 0, 1, 2, 3), THROWN: c('throws', 4, 5, 6, 7),
    },
    vfxSheets: [{ id: 'vfx', url: './vfx.png', cols: 4, rows: 2 }],
    vfxClips: [
      { clipId: `${id}_shot`, sheetId: 'vfx', cells: [0, 1, 2, 3] },
      { clipId: `${id}_impact`, sheetId: 'vfx', cells: [4, 5, 6, 7] },
    ],
  };
}

export function buildAssistManifest(id, packId, name, enName) {
  const move = (slot, inputHint, m) => ({
    id: `${id}_${slot}`, slot, inputHint, guardLevel: 'H', strength: 'heavy', activeTicks: 10, recoveryTicks: 15,
    hitTicks: [1], hits: [m.damage], chip: 7, guardDamage: 70, hitstun: 18, blockstun: 13, pushbackHit: 14, pushbackBlock: 12,
    juggle: { add: 1, limit: 8 }, spawnOffsetX: -30, spawnOffsetY: 0, vxPerTick: 0, ...m,
  });
  return {
    packSchemaVersion: 1,
    id,
    packId,
    spec: {
      id, name, title: '原創夥伴', roleSummary: 'Strike / Anti-Air',
      crossoverTitle: '合體大進擊', crossoverBonusDamage: 60, cooldownTicks: 336, enterTicks: 6, exitTicks: 8,
      hurtbox: { w: 34, h: 50 },
      moves: [
        move(0, 'N/↓', { name: '衝撞', kind: 'melee', roleTag: 'Strike', startupTicks: 9, damage: 46, hitboxLocal: { x: 6, y: 14, w: 56, h: 40 }, onHit: 'stand', activeTicks: 14, spawnOffsetX: 6, vxPerTick: 7.5 }),
        move(1, '→', { name: '飛撲', kind: 'melee', roleTag: 'Mixup', startupTicks: 11, damage: 52, hitboxLocal: { x: 6, y: 18, w: 60, h: 44 }, onHit: 'launch', launch: { vx: 3.2, vy: 5.2 }, activeTicks: 12, spawnOffsetX: 8, vxPerTick: 7 }),
        move(2, '←', { name: '頂天跳', kind: 'antiair', roleTag: 'Anti-Air', startupTicks: 8, damage: 48, hitboxLocal: { x: -14, y: 30, w: 70, h: 108 }, spawnOffsetX: 30, onHit: 'launch', launch: { vx: 2, vy: 6.4 } }),
      ],
    },
    uiMeta: {
      enName, shortName: name.slice(0, 5), emblem: '★', color: '#a3e635', bg1: '#365314', bg2: '#0f1a08',
      tierLabel: 'PARTNER', roleBadge: 'Strike / Anti-Air', slotRoles: ['Strike', 'Mixup', 'Anti-Air'], portraitUrl: './portrait.png',
    },
    visuals: { sheetUrl: './sheet.png', portraitUrl: './portrait.png', targetHeight: 120 },
  };
}
