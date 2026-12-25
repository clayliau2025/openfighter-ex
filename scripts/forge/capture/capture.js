/**
 * Runs inside headless Chrome (see ../capture-trailer.mjs). Plays an AI-vs-AI round with the real engine,
 * then hands back frames one simulation tick at a time, so the video never drops frames on a slow computer.
 */
import { FightAI } from '/src/fight/ai.ts';
import { FightSimulator } from '/src/fight/simulation.ts';
import { SIM_HZ } from '/src/fight/types.ts';
import { packRegistry } from '/src/packs/registry.ts';
import { FightRenderer2D } from '/src/render/FightRenderer2D.ts';
import { assistSpriteAtlas } from '/src/render/AssistSpriteAtlas.ts';
import { spriteAtlas } from '/src/render/SpriteAtlas.ts';
import { stageRenderer2D } from '/src/render/StageRenderer2D.ts';
import { vfxAtlas } from '/src/render/VfxAtlas.ts';

const GOLD = '#facc15';
const FONT = '"PingFang TC", "Noto Sans CJK TC", "Microsoft JhengHei", sans-serif';
let cap = null;

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

function makeMatch(rules, seed) {
  const sim = new FightSimulator(rules, seed);
  const ais = [new FightAI(0, 'hard', seed ^ 0x51f), new FightAI(1, 'normal', seed ^ 0xa3b)];
  return { sim, step: () => sim.step([ais[0].decide(sim.world), ais[1].decide(sim.world)]) };
}

/** Plays many seeds without drawing and keeps the most exciting round won by player 1. */
function pickHighlight(rules, seconds) {
  const span = seconds * SIM_HZ;
  let best = null;
  for (let seed = 1; seed <= 40; seed++) {
    const { sim, step } = makeMatch(rules, seed);
    const marks = [];
    let lastHp = sim.world.fighters.map((f) => f.hp);
    let wasSuper = false;
    let end = 0;
    for (let t = 1; t <= 75 * SIM_HZ; t++) {
      step();
      const w = sim.world;
      const hp = w.fighters.map((f) => f.hp);
      const dealt = lastHp[1] - hp[1];
      if (dealt > 0) marks.push([t, dealt]);
      if (lastHp[0] - hp[0] > 0) marks.push([t, (lastHp[0] - hp[0]) * 0.4]);
      lastHp = hp;
      if (w.superFlash.active && !wasSuper) marks.push([t, 220]);
      wasSuper = w.superFlash.active;
      if (w.roundPhase === 'KO_SLOWMO' && !end) {
        end = t;
        break;
      }
    }
    if (!end || lastHp[1] > 0) continue;
    const from = Math.max(1, end + 2 * SIM_HZ - span);
    const score = marks.reduce((sum, [t, v]) => sum + (t >= from ? v : 0), 0);
    if (!best || score > best.score) best = { seed, from, score };
  }
  return best ?? { seed: 1, from: 3 * SIM_HZ, score: 0 };
}

function loadImage(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => resolve(null);
    im.src = new URL(url, `${location.origin}/`).href;
  });
}

function side(id) {
  const meta = packRegistry.getFighterUiMeta(id);
  const visuals = packRegistry.getFighterVisuals(id);
  return {
    id,
    name: meta?.zhName ?? id,
    enName: meta?.enName ?? id.toUpperCase(),
    color: packRegistry.getFighterTheme(id)?.accent ?? '#38bdf8',
    art: visuals?.heroArtUrl ?? visuals?.portraitUrl,
  };
}

window.captureStart = async ({ p1, p2, p1Assist, p2Assist, stage, seconds, title, tagline }) => {
  const rules = {
    mode: '1p_cpu', roundsToWin: 1, roundSeconds: 99, infiniteTime: true, cpuDifficulty: 'hard',
    p1Char: p1, p2Char: p2, p1Assist, p2Assist, stageId: stage,
    comebackMeterAid: true, startingSuperBars: 2, startingMaxPct: 50,
  };
  const highlight = pickHighlight(rules, seconds);

  await spriteAtlas.load();
  await Promise.all([
    spriteAtlas.ensureFightersLoaded([p1, p2]),
    vfxAtlas.ensureFightersLoaded([p1, p2]),
    stageRenderer2D.ensureStageLoaded(stage),
    ...[p1Assist, p2Assist].filter(Boolean).map((a) => assistSpriteAtlas.ensureAssistLoaded(a)),
  ]);

  const left = (x) => Math.max(0, Math.min(320, x - 320));
  const renderer = new FightRenderer2D({
    spriteAtlas: {
      getFrameCanvas: (...a) => spriteAtlas.getFrameCanvas(...a),
      getFlashFrameCanvas: (...a) => spriteAtlas.getFlashCanvas(...a),
      getSuperPortrait: (...a) => spriteAtlas.getPortraitCanvas(...a),
      getSuperFlashBanner: (id) => spriteAtlas.getSuperFlashBannerCanvas(id),
    },
    stageRenderer: {
      renderBackground: (ctx, id, x, y) => stageRenderer2D.renderBackground(ctx, id, left(x), y),
      renderFloor: (ctx, id, x, y) => stageRenderer2D.renderFloor(ctx, id, left(x), y),
    },
  });

  const { sim, step } = makeMatch(rules, highlight.seed);
  renderer.reset();
  renderer.snapCamera(sim.world.fighters[0].x, sim.world.fighters[1].x);
  for (let t = 1; t < highlight.from; t++) {
    step();
    renderer.stepFightWorldPresentation(sim.world);
  }

  const sides = [side(p1), side(p2)];
  const arts = await Promise.all(sides.map((s) => loadImage(s.art)));
  cap = {
    sim, step, renderer, sides, arts, title, tagline,
    total: seconds * SIM_HZ, frame: 0,
    game: makeCanvas(1280, 720), fx: makeCanvas(1280, 720), wide: makeCanvas(1280, 720), tall: makeCanvas(720, 1280),
    ghostHp: sim.world.fighters.map((f) => f.hp / f.maxHp),
  };
  return { ...highlight, total: cap.total, hz: SIM_HZ, sides };
};

function label(ctx, text, x, y, size, color, align = 'center', maxWidth = undefined) {
  ctx.font = `900 ${size}px ${FONT}`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(4, size * 0.16);
  ctx.strokeStyle = 'rgba(8, 12, 24, 0.92)';
  ctx.strokeText(text, x, y, maxWidth);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y, maxWidth);
}

function drawBars(ctx, x, y, w, h, gap) {
  cap.sim.world.fighters.forEach((f, i) => {
    const pct = Math.max(0, f.hp / f.maxHp);
    cap.ghostHp[i] = Math.max(pct, cap.ghostHp[i] - 0.006);
    const bw = (w - gap) / 2;
    const bx = i === 0 ? x : x + bw + gap;
    const bar = (value, color) => {
      const len = bw * value;
      ctx.fillStyle = color;
      ctx.fillRect(i === 0 ? bx + bw - len : bx, y, len, h);
    };
    ctx.fillStyle = 'rgba(8, 12, 24, 0.85)';
    ctx.fillRect(bx - 4, y - 4, bw + 8, h + 8);
    bar(cap.ghostHp[i], '#ef4444');
    bar(pct, pct > 0.3 ? GOLD : '#fb923c');
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx - 4, y - 4, bw + 8, h + 8);
    label(ctx, cap.sides[i].name, i === 0 ? bx : bx + bw, y + h + 24, 26, cap.sides[i].color, i === 0 ? 'left' : 'right', bw);
  });
}

function drawArt(ctx, i, x, y, size) {
  const im = cap.arts[i];
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, size, size);
  ctx.clip();
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(x, y, size, size);
  if (im) {
    const k = Math.max(size / im.width, size / im.height);
    if (i === 1) {
      ctx.translate(2 * x + size, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(im, x + (size - im.width * k) / 2, y, im.width * k, im.height * k);
  }
  ctx.restore();
  ctx.strokeStyle = cap.sides[i].color;
  ctx.lineWidth = 6;
  ctx.strokeRect(x, y, size, size);
}

function drawCard(ctx, w, h, alpha, ending) {
  if (alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.fillStyle = ending ? 'rgba(8, 12, 24, 0.82)' : '#0b1020';
  ctx.fillRect(0, 0, w, h);
  const tall = h > w;
  if (!ending) {
    const size = tall ? 300 : 360;
    drawArt(ctx, 0, w / 2 - size - 30, h / 2 - size / 2, size);
    drawArt(ctx, 1, w / 2 + 30, h / 2 - size / 2, size);
    label(ctx, cap.sides[0].name, w / 2 - size / 2 - 30, h / 2 + size / 2 + 46, 44, cap.sides[0].color, 'center', size);
    label(ctx, cap.sides[1].name, w / 2 + size / 2 + 30, h / 2 + size / 2 + 46, 44, cap.sides[1].color, 'center', size);
    label(ctx, 'VS', w / 2, h / 2, tall ? 96 : 110, GOLD);
    label(ctx, cap.title, w / 2, tall ? 260 : 86, tall ? 52 : 58, '#f8fafc', 'center', w - 60);
  } else {
    label(ctx, cap.title, w / 2, h / 2 - 40, tall ? 60 : 78, GOLD, 'center', w - 60);
    label(ctx, cap.tagline, w / 2, h / 2 + 50, tall ? 34 : 36, '#f8fafc', 'center', w - 60);
  }
  ctx.restore();
}

/** Advances one simulation tick per frame; returns JPEG data for both aspect ratios. */
window.captureFrames = (count) => {
  const out = [];
  const [gameCv, gctx] = cap.game;
  const [fxCv, fctx] = cap.fx;
  const [wideCv, wctx] = cap.wide;
  const [tallCv, tctx] = cap.tall;
  const HZ = SIM_HZ;
  for (let n = 0; n < count && cap.frame < cap.total; n++, cap.frame++) {
    cap.step();
    const { world } = cap.sim;
    cap.renderer.stepFightWorldPresentation(world);
    gctx.setTransform(2, 0, 0, 2, 0, 0);
    fctx.setTransform(2, 0, 0, 2, 0, 0);
    fctx.clearRect(0, 0, 640, 360);
    cap.renderer.renderFightWorld(gctx, world, false, fctx, 1);

    const opening = 1.6 - cap.frame / HZ;
    const closing = (cap.frame - (cap.total - 1.7 * HZ)) / (0.4 * HZ);

    wctx.drawImage(gameCv, 0, 0);
    wctx.drawImage(fxCv, 0, 0);
    drawBars(wctx, 40, 30, 1200, 26, 90);
    drawCard(wctx, 1280, 720, opening * 3, false);
    drawCard(wctx, 1280, 720, closing, true);

    // Vertical cut: follow the midpoint between the fighters and keep both in view.
    const cropW = 900;
    const cam = cap.renderer.getCameraPosition().cameraX;
    const mid = ((world.fighters[0].x + world.fighters[1].x) / 2 - cam + 320) * 2;
    const sx = Math.max(0, Math.min(1280 - cropW, mid - cropW / 2));
    const grad = tctx.createLinearGradient(0, 0, 0, 1280);
    grad.addColorStop(0, '#1e1b4b');
    grad.addColorStop(1, '#0b1020');
    tctx.fillStyle = grad;
    tctx.fillRect(0, 0, 720, 1280);
    label(tctx, cap.title, 360, 90, 50, GOLD, 'center', 660);
    drawArt(tctx, 0, 40, 160, 190);
    drawArt(tctx, 1, 490, 160, 190);
    label(tctx, 'VS', 360, 255, 76, '#f8fafc');
    drawBars(tctx, 34, 386, 652, 24, 40);
    tctx.drawImage(gameCv, sx, 0, cropW, 720, 0, 480, 720, 576);
    tctx.drawImage(fxCv, sx, 0, cropW, 720, 0, 480, 720, 576);
    tctx.fillStyle = GOLD;
    tctx.fillRect(0, 474, 720, 6);
    tctx.fillRect(0, 1056, 720, 6);
    label(tctx, cap.tagline, 360, 1160, 36, '#f8fafc', 'center', 660);
    drawCard(tctx, 720, 1280, opening * 3, false);
    drawCard(tctx, 720, 1280, closing, true);

    out.push([wideCv.toDataURL('image/jpeg', 0.92).slice(23), tallCv.toDataURL('image/jpeg', 0.9).slice(23)]);
  }
  return out;
};
window.captureReady = true;
