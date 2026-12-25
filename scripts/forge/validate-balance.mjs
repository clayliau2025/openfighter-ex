import fs from 'node:fs';
import path from 'node:path';
import { PACKS_DIR, createForgeServer, listContent, readGameConfig, readJson } from './lib/packs.mjs';

const STRICT = process.argv.includes('--strict');

/** Blueprint section 3.3. Ranges are [min, max]. */
const ARCHETYPE_BUDGETS = {
  shoto: { hp: [980, 1020], guardMax: [780, 820], walkFwd: [2.35, 2.5], walkBack: [1.85, 2], dashTicks: [19, 20], dashDist: [124, 128], meterMult: [1.02, 1.05], dmgMult: [0.95, 1] },
  rushdown: { hp: [900, 960], guardMax: [710, 750], walkFwd: [2.6, 2.85], walkBack: [2.1, 2.25], dashTicks: [17, 18], dashDist: [130, 136], meterMult: [1.06, 1.12], dmgMult: [0.85, 0.92] },
  zoner: { hp: [990, 1030], guardMax: [780, 850], walkFwd: [2.05, 2.3], walkBack: [1.72, 1.9], dashTicks: [20, 21], dashDist: [116, 122], meterMult: [1, 1.04], dmgMult: [0.98, 1.03] },
  grappler: { hp: [1070, 1150], guardMax: [860, 920], walkFwd: [1.8, 2.05], walkBack: [1.45, 1.65], dashTicks: [22, 24], dashDist: [114, 118], meterMult: [0.96, 1], dmgMult: [1.08, 1.12] },
  trickster: { hp: [960, 1000], guardMax: [740, 780], walkFwd: [2.1, 2.25], walkBack: [0, 1.85], dashTicks: [19, 22], dashDist: [116, 120], meterMult: [1.05, 1.08], dmgMult: [0.94, 0.98] },
  boss: { hp: [1200, 1400], guardMax: [900, 1200], walkFwd: [1.95, 2.25], walkBack: [1.55, 1.8], dashTicks: [21, 23], dashDist: [116, 124], meterMult: [0.93, 0.97], dmgMult: [1.05, 1.12] },
};

const SPECIALS = ['M6', 'M7', 'M8', 'M9', 'M13', 'M14P', 'M14K'];
const COMMAND_MOVES = ['6LP', '6MP', '6HP', '4LP', '4MP', '4HP', '6LK', '6MK', '6HK', '4LK', '4MK', '4HK', ...SPECIALS];

function checkRange(val, [min, max]) {
  return val >= min && val <= max;
}

/** Hard guardrails for a declarative fighter, read from the compiled spec (what the game really uses). */
function checkPackFighter(id, archetype, manifest, spec, overridden, errors, warnings) {
  const tag = `[pack:${id}]`;
  const budget = ARCHETYPE_BUDGETS[archetype];
  if (!budget) return void errors.push(`${tag} unknown archetype ${archetype}`);
  const mob = spec.mobility;
  const values = {
    hp: spec.hp, guardMax: spec.guardMax, meterMult: spec.meterMult,
    walkFwd: mob.walkFwd, walkBack: mob.walkBack, dashTicks: mob.dashFwd?.ticks, dashDist: mob.dashFwd?.dist,
  };
  for (const [key, val] of Object.entries(values)) {
    if (val === undefined || checkRange(val, budget[key])) continue;
    const msg = `${tag} ${archetype} ${key}=${val}，建議範圍 ${budget[key].join('..')}`;
    // Health and speed decide matches; dash and meter are feel, so they only advise.
    (['hp', 'guardMax', 'walkFwd', 'walkBack'].includes(key) ? errors : warnings).push(msg);
  }
  if (mob.walkBack > 0.86 * mob.walkFwd) errors.push(`${tag} walkBack=${mob.walkBack} 不可超過 walkFwd 的 86%`);

  const dmgMult = manifest.scaling?.dmgMult ?? 1;
  const mid = ([lo, hi]) => (lo + hi) / 2;
  const target = mid(budget.hp) * mid(budget.dmgMult);
  const power = spec.hp * dmgMult;
  if (dmgMult !== 1 && Math.abs(power - target) > target * 0.08) {
    errors.push(`${tag} HP×dmgMult=${Math.round(power)} 偏離原型預算 ${Math.round(target)} 超過 8%`);
  }

  if (spec.hurtbox.h < 68) errors.push(`${tag} hurtbox.h=${spec.hurtbox.h}（至少 68）`);
  if (!checkRange(spec.hurtbox.push, [32, 46])) errors.push(`${tag} hurtbox.push=${spec.hurtbox.push}（32..46）`);
  const m5 = spec.moves.M5;
  if (m5?.throwBoxExtension != null && !checkRange(m5.throwBoxExtension, [36, 42])) {
    errors.push(`${tag} M5.throwBoxExtension=${m5.throwBoxExtension}（36..42）`);
  }

  for (const mid2 of COMMAND_MOVES) {
    const mv = spec.moves[mid2];
    if (!mv || mv.disabled) continue;
    const written = manifest.moves?.[mid2] !== undefined || overridden?.[mid2] !== undefined;
    const report = written ? errors : warnings;
    if (SPECIALS.includes(mid2) && (mv.damage >= 85 || mv.reach >= 120) && (mv.blockAdv > -5 || mv.startup < 11) && mv.kind !== 'DP') {
      report.push(`${tag} ${mid2} 傷害 ${mv.damage}／距離 ${mv.reach} 屬於重招，需 blockAdv<=-5 且 startup>=11（目前 ${mv.blockAdv}／${mv.startup}）`);
    }
    if (mv.kind === 'DP' && mv.blockAdv > -20) report.push(`${tag} ${mid2} 對空無敵技被防住需 blockAdv<=-20（目前 ${mv.blockAdv}）`);
    if (mv.level === 'M' && (mv.startup < 16 || mv.blockAdv > -4)) {
      report.push(`${tag} ${mid2} 中段技需 startup>=16 且 blockAdv<=-4（目前 ${mv.startup}／${mv.blockAdv}）`);
    }
  }
  if (archetype === 'grappler') {
    const m11 = spec.moves.M11;
    if (m11 && !m11.disabled && (!checkRange(m11.throwBoxExtension, [40, 44]) || !checkRange(m11.damage, [108, 114]) || m11.recovery < 28)) {
      errors.push(`${tag} 投技型 M11 需 ext 40..44、傷害 108..114、recovery>=28（目前 ${m11.throwBoxExtension}／${m11.damage}／${m11.recovery}）`);
    }
  }
  const m10 = spec.moves.M10;
  if (m10) {
    const lv2 = m10.hits.reduce((a, b) => a + b, 0);
    if (!checkRange(lv2, [220, 300])) errors.push(`${tag} M10 Lv2 原始傷害 ${lv2}（220..300）`);
    if ((m10.maxDamage ?? lv2) > 340) errors.push(`${tag} M10 最大原始傷害 ${m10.maxDamage}（上限 340，未計 Lv3 倍率）`);
    if (m10.juggle?.limit !== 12) errors.push(`${tag} M10.juggle.limit=${m10.juggle?.limit}（必須是 12）`);
  }
}

async function main() {
  console.log('\n⚖️  OpenFighter EX — Archetype & Combat Invariant Balance Validator\n');
  const warnings = [];
  const errors = [];

  const srv = await createForgeServer();

  try {
    const { packRegistry } = await srv.ssrLoadModule('/src/packs/registry.ts');
    const charIds = packRegistry.getFighterOrder();
    const { checkHitFeel } = await srv.ssrLoadModule('/src/features/hit-feel/hitFeel.ts');
    for (const cid of charIds) {
      const spec = packRegistry.getFighterSpec(cid);
      if (spec.hurtbox.h < 68) {
        warnings.push(`[${cid}] hurtbox.h=${spec.hurtbox.h} < 68`);
      }
      if (!checkRange(spec.hurtbox.push, [32, 46])) {
        warnings.push(`[${cid}] hurtbox.push=${spec.hurtbox.push} outside [32, 46]`);
      }
      for (const [mid, mv] of Object.entries(spec.moves)) {
        const feels = [mv?.feel, ...Object.values(mv?.variants ?? {}).map((v) => v.feel)].filter((f) => f !== undefined);
        for (const p of feels.flatMap(checkHitFeel)) errors.push(`[${cid}] ${mid}：${p}`);
      }
      const m5 = spec.moves.M5;
      if (m5 && m5.throwBoxExtension !== null && !checkRange(m5.throwBoxExtension, [36, 42])) {
        warnings.push(`[${cid}] M5.throwBoxExtension=${m5.throwBoxExtension} outside [36, 42]`);
      }
      const m10 = spec.moves.M10;
      if (m10) {
        if (m10.flash !== 22) errors.push(`[${cid}] M10.flash=${m10.flash} (must be 22)`);
        if (m10.juggle && m10.juggle.limit !== 12) {
          warnings.push(`[${cid}] M10.juggle.limit=${m10.juggle.limit} (recommended 12)`);
        }
      }
    }
    console.log(`  ✅ Checked ${charIds.length} fighter spec(s) for core invariants`);

    const assistIds = packRegistry.getAssistOrder();
    for (const aid of assistIds) {
      const a = packRegistry.getAssistSpec(aid);
      if (!checkRange(a.cooldownTicks, [288, 432])) {
        warnings.push(`[assist:${aid}] cooldownTicks=${a.cooldownTicks} outside [288, 432] (6-9s)`);
      }
      for (const mv of a.moves ?? []) {
        if (mv.damage > 75) {
          errors.push(`[assist:${aid}:${mv.id}] damage=${mv.damage} > 75 cap`);
        }
      }
    }
    console.log(`  ✅ Checked ${assistIds.length} assist spec(s) for cooldown & damage caps`);

    const active = new Set(readGameConfig().activePacks ?? []);
    const { applyMoveOverrides, readMoveOverrides } = await srv.ssrLoadModule('/src/features/move-overrides/moveOverrides.ts');
    const overridden = new Map();
    for (const packId of active) {
      const file = path.join(PACKS_DIR, packId, 'move-overrides.json');
      if (!fs.existsSync(file)) continue;
      const { fighters, problems } = readMoveOverrides(readJson(file));
      for (const [id, moves] of fighters) {
        const spec = packRegistry.getFighterSpec(id);
        if (!spec) problems.push(`找不到角色 "${id}"`);
        else problems.push(...applyMoveOverrides(spec, moves).problems);
        overridden.set(id, { ...overridden.get(id), ...moves });
      }
      for (const p of problems) errors.push(`[packs/${packId}/move-overrides.json] ${p}`);
      console.log(`  ✅ Checked move overrides for ${fighters.size} fighter(s) in ${packId}`);
    }
    const packFighters = listContent('fighter').filter((c) => active.has(c.packId) && fs.existsSync(c.manifestPath));
    for (const c of packFighters) {
      const entry = packRegistry.getFighter(c.id);
      if (!entry) {
        errors.push(`[pack:${c.id}] 內容包已啟用，但角色沒有成功載入`);
        continue;
      }
      const manifest = readJson(c.manifestPath);
      checkPackFighter(c.id, manifest.archetype, manifest, entry.spec, overridden.get(c.id), errors, warnings);
    }
    if (packFighters.length > 0) console.log(`  ✅ Checked ${packFighters.length} pack fighter(s) against archetype guardrails`);
  } finally {
    await srv.close();
  }

  for (const w of warnings) console.log(`  ⚠️  ${w}`);
  for (const e of errors) console.log(`  ❌ ${e}`);

  console.log('');
  if (errors.length > 0 || (STRICT && warnings.length > 0)) {
    console.log(`❌ Balance validation failed (${errors.length} error(s), ${warnings.length} warning(s))\n`);
    process.exit(1);
  }
  console.log(`✅ Balance validation passed (${warnings.length} advisory warning(s))!\n`);
}

main().catch((err) => {
  console.error('[validate:balance] ERROR:', err);
  process.exit(1);
});
