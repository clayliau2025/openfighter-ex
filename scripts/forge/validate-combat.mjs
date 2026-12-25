import { createForgeServer } from './lib/packs.mjs';

const FX = 256;

function parseArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return null;
}

function makeInput(createEmptyRawInput, absDir, pressed = {}, held = {}, macros = {}) {
  const f = createEmptyRawInput();
  f.absDir = absDir;
  for (const [k, v] of Object.entries(pressed)) {
    if (v) f.pressed[k] = true;
  }
  for (const [k, v] of Object.entries(held)) {
    if (v) f.held[k] = true;
  }
  f.macroThrow = Boolean(macros.macroThrow);
  f.macroAssist = Boolean(macros.macroAssist);
  f.macroRoll = Boolean(macros.macroRoll);
  f.maxBurst = Boolean(macros.maxBurst);
  return f;
}

function advancePastIntro(sim) {
  let g = 0;
  while (sim.world.roundPhase === 'INTRO' && g < 240) {
    sim.stepWithEmptyInputs();
    g++;
  }
}

function setSpacing(sim, p1X, p2X) {
  const p1 = sim.world.fighters[0];
  const p2 = sim.world.fighters[1];
  p1.x = p1X;
  p1.xFx = p1X * FX;
  p2.x = p2X;
  p2.xFx = p2X * FX;
  p1.facing = p1X <= p2X ? 1 : -1;
  p2.facing = -p1.facing;
  p1.y = 0;
  p1.yFx = 0;
  p2.y = 0;
  p2.yFx = 0;
}

function feedMotion(sim, createEmptyRawInput, dirs, btnObj, holdCharge = 0) {
  const empty = createEmptyRawInput();
  if (holdCharge > 0) {
    for (let i = 0; i < holdCharge; i++) {
      sim.step([makeInput(createEmptyRawInput, 4), empty]);
    }
  }
  for (let i = 0; i < dirs.length; i++) {
    const isLast = i === dirs.length - 1;
    sim.step([
      makeInput(createEmptyRawInput, dirs[i], isLast ? btnObj : {}, isLast ? btnObj : {}),
      empty,
    ]);
  }
}

/** Opponent, partner and stage for the sparring matches; filled in from the active packs. */
const spar = { fighters: [], assist: '', stage: '' };

function makeRules(cid, mode = '2p_local') {
  return {
    mode,
    roundsToWin: 2,
    roundSeconds: 99,
    infiniteTime: true,
    cpuDifficulty: 'normal',
    p1Char: cid,
    p2Char: spar.fighters.find((id) => id !== cid) ?? cid,
    p1Assist: spar.assist,
    p2Assist: spar.assist,
    stageId: spar.stage,
    comebackMeterAid: true,
    startingSuperBars: 0,
    startingMaxPct: 0,
  };
}

const SPECIAL_INPUTS = [
  { id: 'M6', dirs: [2, 3, 6], btn: { HP: true }, charge: 0 },
  { id: 'M7', dirs: [6, 2, 3], btn: { HP: true }, charge: 0 },
  { id: 'M8', dirs: [2, 1, 4], btn: { HK: true }, charge: 0 },
  { id: 'M9', dirs: [2, 1, 4], btn: { HP: true }, charge: 0 },
  { id: 'M11', dirs: [5], btn: { HP: true, HK: true }, charge: 0, dist: 44 },
  { id: 'M13', dirs: [2, 3, 6], btn: { HK: true }, charge: 0 },
  { id: 'M14P', dirs: [6], btn: { HP: true }, charge: 38 },
  { id: 'M14K', dirs: [6], btn: { HK: true }, charge: 38 },
];

async function main() {
  const onlyFighter = parseArg('--fighter');
  const srv = await createForgeServer();

  try {
    const { FightSimulator } = await srv.ssrLoadModule('/src/fight/simulation.ts');
    const { packRegistry } = await srv.ssrLoadModule('/src/packs/registry.ts');
    const { createEmptyRawInput } = await srv.ssrLoadModule('/src/fight/motionParser.ts');
    const { FightAI } = await srv.ssrLoadModule('/src/fight/ai.ts');

    spar.fighters = packRegistry.getFighterOrder();
    spar.assist = packRegistry.getAssistOrder()[0] ?? '';
    spar.stage = packRegistry.getStageOrder()[0] ?? '';

    const targets = onlyFighter ? [onlyFighter] : packRegistry.getFighterOrder();
    for (const cid of targets) {
      if (!packRegistry.hasFighter(cid)) {
        console.error(`[validate:combat] Unknown fighter: ${cid} (是否已在 game.config.json 的 activePacks 啟用內容包？)`);
        process.exit(1);
      }
    }

    console.log(`\n⚔️  OpenFighter EX — Full-Move Combat Smoke Validator (${targets.length} fighter(s))\n`);
    const failures = [];
    const warnings = [];

    for (const cid of targets) {
      const spec = packRegistry.getFighterSpec(cid);
      const charIssues = [];

      // 1. Normals & Throw (5LP, 5HP, 2HK, M5)
      for (const norm of [
        { name: '5LP', dir: 5, btn: { LP: true }, dist: 46 },
        { name: '5HP', dir: 5, btn: { HP: true }, dist: 56 },
        { name: '2HK', dir: 2, btn: { HK: true }, dist: 56 },
      ]) {
        const sim = new FightSimulator(makeRules(cid), 1001);
        advancePastIntro(sim);
        setSpacing(sim, 400, 400 + norm.dist);
        const startHp = sim.world.fighters[1].hp;
        sim.step([makeInput(createEmptyRawInput, norm.dir, norm.btn, norm.btn), createEmptyRawInput()]);
        for (let t = 0; t < 45; t++) sim.stepWithEmptyInputs();
        if (sim.world.fighters[1].hp >= startHp) {
          charIssues.push(`Normal ${norm.name} dealt 0 damage at ${norm.dist}px`);
        }
      }
      {
        const sim = new FightSimulator(makeRules(cid), 1002);
        advancePastIntro(sim);
        setSpacing(sim, 400, 442);
        const startHp = sim.world.fighters[1].hp;
        sim.step([makeInput(createEmptyRawInput, 5, {}, {}, { macroThrow: true }), createEmptyRawInput()]);
        for (let t = 0; t < 55; t++) sim.stepWithEmptyInputs();
        if (sim.world.fighters[1].hp >= startHp) {
          charIssues.push('Throw M5 dealt 0 damage at 42px');
        }
      }

      // 2. Non-disabled Specials (M6, M7, M8, M9, M11, M13, M14P, M14K)
      let specialsOk = 0;
      let specialsTotal = 0;
      for (const sp of SPECIAL_INPUTS) {
        const mv = spec.moves[sp.id];
        if (!mv || mv.disabled) continue;
        specialsTotal++;

        let worked = false;
        let sawMove = false;
        const distances = sp.dist ? [sp.dist] : [56, 140];
        for (const dist of distances) {
          const sim = new FightSimulator(makeRules(cid), 2000 + specialsTotal);
          advancePastIntro(sim);
          const p1Start = sp.charge > 0 ? 480 : 380;
          setSpacing(sim, p1Start, p1Start + dist);
          const p1 = sim.world.fighters[0];
          const p2 = sim.world.fighters[1];
          const startHp = p2.hp;
          const startMeter = p1.meter;

          feedMotion(sim, createEmptyRawInput, sp.dirs, sp.btn, sp.charge);
          // Re-align after charge back-walk
          if (sp.charge > 0) setSpacing(sim, p1.x, p1.x + dist);

          let spawnedProj = false;
          let emittedVfx = false;
          for (let t = 0; t < 80; t++) {
            sim.stepWithEmptyInputs();
            if (p1.currentMoveId === sp.id) sawMove = true;
            if (sim.world.projectiles.length > 0) spawnedProj = true;
            if (sim.world.vfxEvents.length > 0) emittedVfx = true;
            if (p2.hp < startHp) break;
          }
          const gainedMeter = p1.meter > startMeter;
          const hasEffect = p2.hp < startHp || spawnedProj || emittedVfx || gainedMeter;
          if (mv.damage > 0 && mv.kind !== 'C') {
            if (p2.hp < startHp || spawnedProj) {
              worked = true;
              break;
            }
          } else if (hasEffect || sawMove) {
            worked = true;
            break;
          }
        }
        if (worked) {
          specialsOk++;
        } else {
          const msg = `Special ${sp.id} (${mv.name}, kind=${mv.kind}, dmg=${mv.damage}) produced no hit/projectile (triggered=${sawMove})`;
          if (mv.damage > 0 && mv.kind !== 'C') charIssues.push(msg);
          else warnings.push(`[${cid}] ${msg}`);
        }
      }

      // 3. M10 Super close hit (> 100 dmg) & far whiff check (560px)
      let m10CloseDmg = 0;
      let m10FarDmg = 0;
      {
        const simHit = new FightSimulator(makeRules(cid), 3001);
        advancePastIntro(simHit);
        setSpacing(simHit, 360, 428);
        simHit.world.fighters[0].meter = 3000;
        const startHp = simHit.world.fighters[1].hp;
        feedMotion(simHit, createEmptyRawInput, [2, 3, 6, 2, 3, 6], { HP: true });
        for (let t = 0; t < 440; t++) {
          simHit.stepWithEmptyInputs();
          if (simHit.world.roundPhase === 'ROUND_END' || simHit.world.roundPhase === 'MATCH_END') break;
        }
        m10CloseDmg = startHp - simHit.world.fighters[1].hp;
        if (m10CloseDmg <= 100) {
          charIssues.push(`M10 close hit dealt only ${m10CloseDmg} dmg (expected > 100)`);
        }
      }
      {
        const simWhiff = new FightSimulator(makeRules(cid), 3002);
        advancePastIntro(simWhiff);
        setSpacing(simWhiff, 100, 860);
        simWhiff.world.fighters[0].meter = 3000;
        const startHp = simWhiff.world.fighters[1].hp;
        feedMotion(simWhiff, createEmptyRawInput, [2, 3, 6, 2, 3, 6], { HP: true });
        for (let t = 0; t < 240; t++) {
          simWhiff.stepWithEmptyInputs();
        }
        m10FarDmg = startHp - simWhiff.world.fighters[1].hp;
        if (m10FarDmg > 0) {
          charIssues.push(`M10 hits from full-screen range (${m10FarDmg} dmg at 560px, must be 0)`);
        }
      }

      // 4. 600-tick AI-vs-AI stability fuzz
      let stable = true;
      {
        const simFuzz = new FightSimulator(makeRules(cid, '1p_cpu'), 4001);
        const ai1 = new FightAI(0, 'normal', 1111);
        const ai2 = new FightAI(1, 'normal', 2222);
        advancePastIntro(simFuzz);
        for (let t = 0; t < 600; t++) {
          simFuzz.step([ai1.decide(simFuzz.world), ai2.decide(simFuzz.world)]);
          for (const f of simFuzz.world.fighters) {
            if (Number.isNaN(f.x) || Number.isNaN(f.y) || f.x < 0 || f.x > 960 || f.y < 0) {
              stable = false;
              charIssues.push(`AI fuzz OOB/NaN at tick ${t}: (${f.x}, ${f.y})`);
              break;
            }
          }
          if (!stable) break;
        }
      }

      const status = charIssues.length === 0 ? '✅' : '❌';
      console.log(
        `  ${status} ${cid.padEnd(11)} specials=${specialsOk}/${specialsTotal}  M10_close=${String(m10CloseDmg).padStart(3)}  M10_560px=${String(m10FarDmg).padStart(3)}  fuzz=${stable ? 'OK' : 'FAIL'}`
      );
      if (charIssues.length > 0) {
        failures.push({ cid, issues: charIssues });
      }
    }

    if (warnings.length > 0) {
      console.log('\n⚠️  Warnings:');
      for (const w of warnings) console.log(`  - ${w}`);
    }

    if (failures.length > 0) {
      console.log('\n❌ Combat Validation Failed:');
      for (const f of failures) {
        for (const iss of f.issues) console.log(`  - [${f.cid}] ${iss}`);
      }
      process.exit(1);
    }

    console.log(`\n✅ All ${targets.length} fighter(s) passed full-move combat validation!\n`);
  } finally {
    await srv.close();
  }
}

main().catch((err) => {
  console.error('[validate:combat] ERROR:', err);
  process.exit(1);
});
