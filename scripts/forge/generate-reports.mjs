import fs from 'node:fs';
import path from 'node:path';
import { createForgeServer, runtimeUrlToFile } from './lib/packs.mjs';

const ROOT = process.cwd();
const REPORTS_DIR = path.join(ROOT, 'reports');

function parseArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && idx + 1 < process.argv.length) return process.argv[idx + 1];
  return null;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function safeJsonForScript(obj) {
  return JSON.stringify(obj).replaceAll('</script>', '<\\/script>').replaceAll('<!--', '<\\!--');
}

function readPngHeader(absPath) {
  try {
    if (!fs.existsSync(absPath)) return { exists: false };
    const buf = fs.readFileSync(absPath);
    const bytes = buf.length;
    if (buf.length < 26 || buf.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') {
      return { exists: true, isPng: false, bytes };
    }
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    const colorType = buf[25];
    const colorLabel =
      colorType === 6 ? 'RGBA' : colorType === 2 ? 'RGB' : colorType === 3 ? 'INDEXED' : `CT${colorType}`;
    return { exists: true, isPng: true, width, height, colorType, colorLabel, bytes };
  } catch {
    return { exists: false };
  }
}

/** Path from the project root: built-in art lives in public/, pack art next to its manifest in packs/. */
function toRootRel(url) {
  const file = runtimeUrlToFile(url);
  return file ? path.relative(ROOT, file).split(path.sep).join('/') : '';
}

function formatBytes(n) {
  if (!n) return '0 B';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
}

function formatCommandForMove(moveId, spec) {
  const map = {
    '6LP': '→ + LP', '6MP': '→ + MP', '6HP': '→ + HP',
    '4LP': '← + LP', '4MP': '← + MP', '4HP': '← + HP',
    '6LK': '→ + LK', '6MK': '→ + MK', '6HK': '→ + HK',
    '4LK': '← + LK', '4MK': '← + MK', '4HK': '← + HK',
    M5: 'LP + LK（近距離）',
    M6: '↓ ↘ → + P',
    M7: '→ ↓ ↘ + P',
    M8: '↓ ↙ ← + K',
    M9: '↓ ↙ ← + P',
    M10: '↓ ↘ → ↓ ↘ → + P / K',
    M11: 'HP + HK（近距離指令投）',
    M12: 'MP + MK（當身反擊）',
    M13: '↓ ↘ → + K',
    M14P: '[← 蓄力] → + P',
    M14K: '[← 蓄力] → + K',
  };
  if (map[moveId]) return map[moveId];
  if (moveId.startsWith('2')) return `↓ + ${moveId.slice(1)}`;
  if (moveId.startsWith('j')) return `空中 + ${moveId.slice(1)}`;
  if (moveId.startsWith('5')) return moveId.slice(1);
  return spec?.input || moveId;
}

const SHARED_CSS = `
  :root {
    --bg: #070d1b;
    --card: #0f172a;
    --card-2: #111d35;
    --border: rgba(148, 163, 184, 0.25);
    --text: #f8fafc;
    --muted: #94a3b8;
    --gold: #facc15;
    --cyan: #38bdf8;
    --green: #4ade80;
    --red: #f87171;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "Noto Sans TC", "PingFang TC", "Microsoft JhengHei", sans-serif;
    background: radial-gradient(circle at top, #152544 0%, var(--bg) 52%);
    color: var(--text);
    line-height: 1.5;
    padding: 20px;
  }
  a { color: var(--cyan); text-decoration: none; }
  a:hover { text-decoration: underline; }
  .wrap { max-width: 1280px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
  .topbar {
    display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px;
    padding: 12px 16px; border-radius: 12px; background: rgba(15,23,42,0.92); border: 1px solid var(--border);
  }
  .badge {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 2px 9px; border-radius: 999px; font-size: 11px; font-weight: 800;
    background: rgba(56,189,248,0.14); border: 1px solid rgba(56,189,248,0.45); color: #bae6fd;
  }
  .badge.ok { background: rgba(74,222,128,0.14); border-color: rgba(74,222,128,0.5); color: #bbf7d0; }
  .badge.warn { background: rgba(250,204,21,0.14); border-color: rgba(250,204,21,0.5); color: #fef08a; }
  .badge.err { background: rgba(248,113,113,0.16); border-color: rgba(248,113,113,0.55); color: #fecaca; }
  .card {
    background: rgba(15,23,42,0.92); border: 1px solid var(--border); border-radius: 12px; padding: 16px;
  }
  h1, h2, h3 { margin: 0 0 10px; }
  h2 { font-size: 17px; color: var(--gold); border-left: 4px solid var(--accent, var(--gold)); padding-left: 10px; }
  .grid-2 { display: grid; grid-template-columns: 1.05fr 1fr; gap: 16px; }
  .grid-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
  .move-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(360px, 1fr)); gap: 12px; }
  .hero-box { display: grid; grid-template-columns: 280px 1fr; gap: 16px; align-items: start; }
  .portrait-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .portrait-frame {
    background: #020617; border: 1px solid var(--accent, var(--border)); border-radius: 10px; overflow: hidden; text-align: center;
  }
  .portrait-frame img { width: 100%; display: block; aspect-ratio: 1/1; object-fit: cover; object-position: center 15%; }
  .portrait-frame.alt img { filter: hue-rotate(135deg) saturate(1.12); }
  .portrait-cap { font-size: 11px; padding: 4px; color: var(--muted); font-weight: 700; }
  .swatches { display: flex; gap: 8px; flex-wrap: wrap; margin: 8px 0; }
  .swatch { display: inline-flex; align-items: center; gap: 6px; padding: 3px 8px; border-radius: 6px; background: #020617; border: 1px solid var(--border); font-size: 11px; font-family: monospace; }
  .swatch i { width: 14px; height: 14px; border-radius: 3px; display: inline-block; }
  .kv-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  .kv { padding: 6px 10px; border-radius: 8px; background: #0b1224; border: 1px solid rgba(148,163,184,0.18); font-size: 12px; }
  .kv strong { color: var(--gold); margin-left: 4px; }
  .toolbar {
    display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 12px;
    border-radius: 8px; background: #0b1224; border: 1px solid var(--border); margin-bottom: 12px; font-size: 12px;
  }
  .btn {
    cursor: pointer; padding: 5px 11px; border-radius: 6px; border: 1px solid var(--cyan);
    background: rgba(14,116,144,0.35); color: #f8fafc; font-weight: 800; font-size: 12px;
  }
  .btn.active { background: var(--gold); color: #0f172a; border-color: var(--gold); }
  .sheet-card { background: #0b1224; border: 1px solid var(--border); border-radius: 10px; padding: 12px; margin-bottom: 12px; }
  .sheet-head { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; font-size: 12px; }
  .sheet-stage { overflow-x: auto; background: #0f172a; border-radius: 8px; padding: 8px; border: 1px solid rgba(148,163,184,0.2); }
  .sheet-stage canvas { display: block; image-rendering: pixelated; max-width: 100%; height: auto; }
  .move-card {
    display: grid; grid-template-columns: 152px 1fr; gap: 12px;
    padding: 10px; border-radius: 10px; background: #0b1224; border: 1px solid var(--border);
  }
  .move-card.is-dud { border-color: rgba(248,113,113,0.75); background: rgba(127,29,29,0.2); }
  .move-card canvas { width: 152px; height: 152px; background: #0f172a; border-radius: 8px; border: 1px solid rgba(148,163,184,0.25); image-rendering: pixelated; display: block; }
  .cmd-pill {
    display: inline-block; padding: 2px 7px; border-radius: 5px; background: #1e293b; border: 1px solid rgba(250,204,21,0.45);
    color: var(--gold); font-family: ui-monospace, monospace; font-size: 11px; font-weight: 800;
  }
  .move-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; margin: 6px 0; font-size: 11px; }
  .move-stats span { background: #020617; padding: 2px 6px; border-radius: 4px; color: var(--muted); }
  .move-stats b { color: #f8fafc; }
  .note { font-size: 11px; color: #cbd5e1; margin: 4px 0 0; }
  .audio-box { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
  .audio-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 12px; }
  .audio-row audio { height: 32px; max-width: 280px; }
  .roster-card {
    display: flex; flex-direction: column; background: #0b1224; border: 1px solid var(--border);
    border-radius: 10px; overflow: hidden; transition: border-color 0.15s;
  }
  .roster-card:hover { border-color: var(--gold); text-decoration: none; }
  .roster-card img { width: 100%; aspect-ratio: 1/1; object-fit: cover; object-position: center 15%; display: block; }
  .roster-card.stage img { aspect-ratio: 16/9; object-position: center; }
  .roster-card-body { padding: 8px 10px; }
  .stage-preview-wrap { position: relative; background: #020617; border-radius: 10px; overflow: hidden; border: 1px solid var(--border); }
  .stage-preview-wrap canvas { width: 100%; height: auto; display: block; }
  @media (max-width: 820px) {
    .grid-2, .hero-box { grid-template-columns: 1fr; }
    .move-grid { grid-template-columns: 1fr; }
    .move-card { grid-template-columns: 1fr; }
    .move-card canvas { width: 100%; height: auto; aspect-ratio: 1/1; }
  }
`;

function buildRadarSvg(axes) {
  const cx = 140;
  const cy = 128;
  const rMax = 88;
  const n = axes.length;
  const pt = (i, frac) => {
    const a = -Math.PI / 2 + (Math.PI * 2 * i) / n;
    return [cx + Math.cos(a) * rMax * frac, cy + Math.sin(a) * rMax * frac];
  };
  const rings = [0.25, 0.5, 0.75, 1.0].map((f) => {
    const d = axes.map((_, i) => pt(i, f).map((v) => v.toFixed(1)).join(',')).join(' ');
    return `<polygon points="${d}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="1"/>`;
  }).join('');
  const spokes = axes.map((_, i) => {
    const [x, y] = pt(i, 1);
    return `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="rgba(148,163,184,0.2)" stroke-width="1"/>`;
  }).join('');
  const poly = axes.map((ax, i) => pt(i, Math.max(0.1, Math.min(1, ax.value))).map((v) => v.toFixed(1)).join(',')).join(' ');
  const labels = axes.map((ax, i) => {
    const [x, y] = pt(i, 1.24);
    return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="#e2e8f0" font-size="11" font-weight="700">${escapeHtml(ax.label)} ${Math.round(ax.value * 100)}</text>`;
  }).join('');
  return `<svg viewBox="0 0 280 256" width="280" height="256" xmlns="http://www.w3.org/2000/svg">${rings}${spokes}<polygon points="${poly}" fill="rgba(56,189,248,0.28)" stroke="#38bdf8" stroke-width="2"/>${labels}</svg>`;
}

function generateFighterReport(cid, data) {
  const {
    packRegistry,
  } = data;

  const spec = packRegistry.getFighterSpec(cid);
  const meta = packRegistry.getFighterUiMeta(cid);
  const quotes = packRegistry.getWinQuotes(cid) || {};
  const visuals = packRegistry.getFighterVisuals(cid);
  const frameMap = visuals?.frameMap || {};
  const relPrefix = '../../../';

  // Referenced sprite sheets
  const sheetById = new Map((visuals?.sheets ?? []).map((s) => [s.id, s]));
  const usedSheetIds = new Set();
  for (const seq of Object.values(frameMap)) {
    for (const cell of seq) usedSheetIds.add(cell.sheetId);
  }
  const spriteSheets = Array.from(usedSheetIds)
    .map((id) => sheetById.get(id))
    .filter(Boolean)
    .map((s) => {
      const rel = toRootRel(s.url);
      const header = readPngHeader(path.join(ROOT, rel));
      return {
        id: s.id,
        cols: s.cols,
        rows: s.rows,
        src: relPrefix + rel,
        standRefCells: s.standRefCell !== undefined ? [s.standRefCell] : [],
        header,
        kind: 'sprite',
      };
    });

  // Owned VFX sheets & cut-ins
  const vfxSheets = (visuals?.vfxSheets ?? []).map((v) => {
    const rel = toRootRel(v.url);
    const header = readPngHeader(path.join(ROOT, rel));
    return { id: v.id, cols: v.cols, rows: v.rows, src: relPrefix + rel, header, kind: 'vfx', outSize: v.outSize };
  });

  // Voice files
  const audio = packRegistry.getFighterAudio(cid);
  const nameVoiceRel = toRootRel(audio?.voiceUrl);
  const superVoiceRel = toRootRel(audio?.superVoiceUrl);
  const hasNameVoice = nameVoiceRel !== '' && fs.existsSync(path.join(ROOT, nameVoiceRel));
  const hasSuperVoice = superVoiceRel !== '' && fs.existsSync(path.join(ROOT, superVoiceRel));

  // Hero portrait
  const heroRel = toRootRel(visuals?.heroArtUrl ?? visuals?.portraitUrl);
  const heroExists = heroRel !== '' && fs.existsSync(path.join(ROOT, heroRel));

  // Radar values (normalized 0..1)
  const moveVals = Object.values(spec.moves);
  const maxReach = Math.max(...moveVals.map((m) => m.reach || 0));
  const avgSpecialDmg = (() => {
    const arr = moveVals.filter((m) => ['M6', 'M7', 'M8', 'M9', 'M13'].includes(m.id) && !m.disabled).map((m) => m.damage || 0);
    return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 80;
  })();
  const maxGuard = Math.max(...moveVals.filter((m) => !m.disabled && m.id !== 'M10').map((m) => m.guardDamage || 0));
  const radar = [
    { label: 'HP 體力', value: Math.min(1, spec.hp / 1200) },
    { label: '速度', value: Math.min(1, (spec.mobility?.walkFwd || 2.2) / 3.0) },
    { label: '火力', value: Math.min(1, avgSpecialDmg / 140) },
    { label: '射程', value: Math.min(1, maxReach / 260) },
    { label: '破防', value: Math.min(1, maxGuard / 140) },
    { label: '集氣', value: Math.min(1, (spec.meterMult || 1.0) / 1.2) },
  ];

  // Categorized moves
  const sheetUrlById = Object.fromEntries(spriteSheets.map((s) => [s.id, { src: s.src, cols: s.cols, rows: s.rows }]));
  const resolveFrames = (key) => {
    const fallbacks = [key, key.startsWith('M') ? 'SPECIAL' : null, 'ATTACK', '5HP', 'IDLE'].filter(Boolean);
    for (const k of fallbacks) {
      const seq = frameMap[k];
      if (seq && seq.length > 0) {
        return seq.filter((c) => sheetUrlById[c.sheetId]).map((c) => ({
          ...sheetUrlById[c.sheetId],
          index: c.index,
        }));
      }
    }
    return [];
  };

  const groups = [
    { title: '特殊技（Command Normals）', ids: ['6LP', '6MP', '6HP', '4LP', '4MP', '4HP', '6LK', '6MK', '6HK', '4LK', '4MK', '4HK'] },
    { title: '摔技與當身（Throws & Counter）', ids: ['M5', 'M11', 'M12'] },
    { title: '必殺技與蓄力技（Specials & Charge）', ids: ['M6', 'M7', 'M8', 'M9', 'M13', 'M14P', 'M14K'] },
    { title: '超必殺技（SUPER）', ids: ['M10'] },
    { title: '基礎拳腳（18 Normals）', ids: ['5LP', '5MP', '5HP', '5LK', '5MK', '5HK', '2LP', '2MP', '2HP', '2LK', '2MK', '2HK', 'jLP', 'jMP', 'jHP', 'jLK', 'jMK', 'jHK'] },
  ];

  const moveAnimPayloads = [];
  const sectionsHtml = groups.map((g) => {
    const cards = g.ids
      .filter((id) => spec.moves[id] && !spec.moves[id].disabled)
      .map((id) => {
        const mv = spec.moves[id];
        const canvasId = `mv-cv-${id}`;
        const frames = resolveFrames(id);
        const isLikelyDud =
          mv.kind === 'P' && mv.damage > 0 && !packRegistry.getMoveDsl(cid, id)?.projectileDsl;
        moveAnimPayloads.push({
          canvasId,
          frames,
          hitbox: mv.hitboxOverride || { x: 20, y: 30, w: Math.min(120, mv.reach || 64), h: 48 },
          hurtbox: spec.hurtbox,
          startup: mv.startup || 8,
          active: mv.active || 6,
          recovery: mv.recovery || 14,
        });
        return `
          <div class="move-card ${isLikelyDud ? 'is-dud' : ''}">
            <canvas id="${canvasId}" width="152" height="152"></canvas>
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                <strong style="font-size:13px;">${escapeHtml(id)} · ${escapeHtml(mv.name)}</strong>
                <span class="badge ${mv.level === 'M' ? 'warn' : mv.kind === 'S' ? 'err' : ''}">${escapeHtml(mv.kind)} / ${escapeHtml(mv.level)}</span>
              </div>
              <div style="margin:4px 0;"><span class="cmd-pill">${escapeHtml(formatCommandForMove(id, mv))}</span>${isLikelyDud ? ' <span class="badge err">⚠️ 疑似 0 傷害廢招 (kind=P)</span>' : ''}</div>
              <div class="move-stats">
                <span>發生 <b>${mv.startup}f</b></span>
                <span>持續 <b>${mv.active}f</b></span>
                <span>硬直 <b>${mv.recovery}f</b></span>
                <span>傷害 <b>${mv.damage}</b>${mv.maxDamage ? `/${mv.maxDamage}` : ''}</span>
                <span>破防 <b>${mv.guardDamage}</b></span>
                <span>距離 <b>${mv.reach ?? '-'}px</b></span>
                <span>防禦差 <b>${mv.blockAdv ?? '-'}</b></span>
                <span>擊中 <b>${escapeHtml(mv.onHit ?? 'stand')}</b></span>
                <span>集氣 <b>${mv.meterGain ?? 0}</b></span>
              </div>
              ${mv.note ? `<p class="note">${escapeHtml(mv.note)}</p>` : ''}
            </div>
          </div>`;
      })
      .join('');
    if (!cards) return '';
    return `<div class="card"><h2>${escapeHtml(g.title)}</h2><div class="move-grid">${cards}</div></div>`;
  }).join('\n');

  const tcHtml = (spec.targetCombos || []).length > 0
    ? `<div class="card"><h2>連段路線（Target Combos）</h2><div class="kv-row">${spec.targetCombos.map((tc) => {
        const lastStep = tc.steps && tc.steps.length ? tc.steps[tc.steps.length - 1] : null;
        const seqLabel = (tc.sequence || []).join(' → ');
        return `
        <div class="kv">
          <div style="font-weight:800;color:#fef08a;">${escapeHtml(tc.name)}</div>
          <div style="margin:4px 0;"><span class="cmd-pill">${escapeHtml(seqLabel)}</span></div>
          <div style="font-size:11px;color:#94a3b8;">終段防禦差：${escapeHtml(lastStep?.finalBlockAdv ?? '-')} ｜ 擊中：${escapeHtml(lastStep?.onFinalHit ?? 'stand')}</div>
        </div>`;
      }).join('')}</div></div>`
    : '';

  const allQaSheets = [...spriteSheets, ...vfxSheets];
  const qaPayload = allQaSheets.map((s) => ({
    canvasId: `qa-cv-${s.id}`,
    src: s.src,
    cols: s.cols,
    rows: s.rows,
    kind: s.kind,
    standRefCells: s.standRefCells || [],
  }));

  const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(meta.zhName)} (${escapeHtml(meta.enName)}) — OpenFighter EX 角色報告</title>
<style>:root { --accent: ${escapeHtml(meta.color)}; } ${SHARED_CSS}</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <div>
      <a href="../../index.html">← 返回全陣容總覽報告</a>
      <span style="margin:0 8px;color:#475569;">|</span>
      <strong>${escapeHtml(meta.code)} · ${escapeHtml(meta.zhName)}（${escapeHtml(meta.enName)}）</strong>
      <span class="badge">${escapeHtml(meta.role)}</span>
    </div>
    <span class="badge ok">離線視覺報告 · 雙擊可開</span>
  </div>

  <div class="card hero-box">
    <div>
      <div class="portrait-pair">
        <div class="portrait-frame">
          ${heroExists ? `<img src="${relPrefix}${heroRel}" alt="${escapeHtml(meta.zhName)} 1P" />` : `<div style="aspect-ratio:1/1;display:grid;place-items:center;color:#64748b;">無立繪</div>`}
          <div class="portrait-cap">1P 原色</div>
        </div>
        <div class="portrait-frame alt">
          ${heroExists ? `<img src="${relPrefix}${heroRel}" alt="${escapeHtml(meta.zhName)} 2P" />` : `<div style="aspect-ratio:1/1;display:grid;place-items:center;color:#64748b;">無立繪</div>`}
          <div class="portrait-cap">2P 異色預覽</div>
        </div>
      </div>
      <div class="swatches">
        <span class="swatch"><i style="background:${escapeHtml(meta.color)}"></i>${escapeHtml(meta.color)}</span>
        <span class="swatch">標準身高 ${visuals?.targetHeight ?? 172}px</span>
      </div>
    </div>

    <div>
      <h1 style="font-size:28px;color:var(--accent);">${escapeHtml(meta.zhName)} <small style="color:#94a3b8;font-size:16px;">${escapeHtml(meta.enName)}</small></h1>
      <div class="grid-2" style="align-items:center;">
        <div>
          <div class="kv-row">
            <div class="kv">HP<strong>${spec.hp}</strong></div>
            <div class="kv">防禦值<strong>${spec.guardMax}</strong></div>
            <div class="kv">前走<strong>${spec.mobility?.walkFwd ?? '-'}</strong></div>
            <div class="kv">後退<strong>${spec.mobility?.walkBack ?? '-'}</strong></div>
            <div class="kv">集氣倍率<strong>${spec.meterMult ?? 1}×</strong></div>
          </div>
          <div class="kv-row" style="margin-top:10px;">
            ${meta.highlights.map((h) => `<span class="badge warn">★ ${escapeHtml(h)}</span>`).join('')}
          </div>
          <div style="margin-top:10px;font-size:12px;color:#cbd5e1;">
            <strong>勝利台詞：</strong>${escapeHtml(quotes.default || '（未設定）')}
          </div>
          <div class="audio-box">
            <div class="audio-row">
              <span>🔊 角色唱名：</span>
              ${hasNameVoice ? `<audio controls src="${relPrefix}${nameVoiceRel}"></audio>` : '<span class="badge warn">尚無音檔</span>'}
            </div>
            <div class="audio-row">
              <span>🔥 大絕語音：</span>
              ${hasSuperVoice ? `<audio controls src="${relPrefix}${superVoiceRel}"></audio>` : '<span class="badge warn">尚無音檔</span>'}
            </div>
          </div>
        </div>
        <div style="display:grid;place-items:center;">${buildRadarSvg(radar)}</div>
      </div>
    </div>
  </div>

  ${tcHtml}

  <div class="card">
    <h2>全招式互動動態圖鑑（免開遊戲即時預覽）</h2>
    <div class="toolbar">
      <button class="btn active" id="btn-play" type="button">⏸ 暫停</button>
      <button class="btn active" data-speed="1" type="button">1.0×</button>
      <button class="btn" data-speed="0.5" type="button">0.5×</button>
      <button class="btn" data-speed="0.25" type="button">0.25×</button>
      <label><input type="checkbox" id="chk-boxes" checked /> 顯示判定框（紅 Hitbox / 綠 Hurtbox）</label>
    </div>
    ${sectionsHtml}
  </div>

  <div class="card">
    <h2>精靈圖集與 VFX 深色底品管（QA Sheet Inspector）</h2>
    <div class="toolbar">
      <label><input type="checkbox" id="chk-grid" checked /> 顯示格線與格號</label>
      <label><input type="checkbox" id="chk-inset" checked /> 顯示 10px 安全裁切框（紅）</label>
      <label><input type="checkbox" id="chk-base" checked /> 顯示 y=230 腳底基準線（綠）</label>
    </div>
    ${allQaSheets.map((s) => `
      <div class="sheet-card">
        <div class="sheet-head">
          <strong>${s.kind === 'vfx' ? '✨ VFX' : '🧍 Sprite'} · ${escapeHtml(s.id)}（${s.cols}×${s.rows}）</strong>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${s.header.exists && s.header.isPng
              ? `<span class="badge ok">✅ ${s.header.width}×${s.header.height} ${s.header.colorLabel} (${formatBytes(s.header.bytes)})</span>`
              : `<span class="badge err">❌ 檔案異常</span>`}
          </div>
        </div>
        <div class="sheet-stage"><canvas id="qa-cv-${escapeHtml(s.id)}" width="1024" height="512"></canvas></div>
      </div>`).join('')}
  </div>
</div>
<script>
window.__REPORT_DATA__ = ${safeJsonForScript({ qaPayload, moveAnimPayloads })};
(function () {
  const { qaPayload, moveAnimPayloads } = window.__REPORT_DATA__;
  const imgCache = new Map();
  function loadImg(src) {
    if (imgCache.has(src)) return imgCache.get(src);
    const im = new Image();
    im.src = src;
    imgCache.set(src, im);
    return im;
  }

  function renderQaSheets() {
    const showGrid = document.getElementById('chk-grid').checked;
    const showInset = document.getElementById('chk-inset').checked;
    const showBase = document.getElementById('chk-base').checked;
    for (const s of qaPayload) {
      const cv = document.getElementById(s.canvasId);
      if (!cv) continue;
      const im = loadImg(s.src);
      const draw = () => {
        const w = im.naturalWidth || 1024;
        const h = im.naturalHeight || 512;
        cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, w, h);
        ctx.imageSmoothingEnabled = false;
        if (im.complete && im.naturalWidth > 0) ctx.drawImage(im, 0, 0);
        const cw = w / s.cols;
        const ch = h / s.rows;
        for (let r = 0; r < s.rows; r++) {
          for (let c = 0; c < s.cols; c++) {
            const x = c * cw, y = r * ch;
            if (showGrid) {
              ctx.strokeStyle = 'rgba(250,204,21,0.5)';
              ctx.lineWidth = 1;
              ctx.strokeRect(x + 0.5, y + 0.5, cw - 1, ch - 1);
              ctx.fillStyle = '#facc15';
              ctx.font = 'bold 14px monospace';
              ctx.fillText(String(r * s.cols + c), x + 6, y + 18);
            }
            if (showInset && s.kind === 'sprite') {
              const pad = Math.round(cw * (10 / 256));
              ctx.strokeStyle = 'rgba(248,113,113,0.75)';
              ctx.setLineDash([4, 3]);
              ctx.strokeRect(x + pad, y + pad, cw - pad * 2, ch - pad * 2);
              ctx.setLineDash([]);
            }
            if (showBase && s.kind === 'sprite') {
              const by = y + ch * (230 / 256);
              ctx.strokeStyle = 'rgba(74,222,128,0.85)';
              ctx.lineWidth = 1.5;
              ctx.beginPath(); ctx.moveTo(x, by); ctx.lineTo(x + cw, by); ctx.stroke();
            }
          }
        }
      };
      if (im.complete) draw();
      else im.addEventListener('load', draw);
    }
  }
  ['chk-grid', 'chk-inset', 'chk-base'].forEach((id) => document.getElementById(id).addEventListener('change', renderQaSheets));
  renderQaSheets();

  let playing = true;
  let speed = 1;
  let tick = 0;
  document.getElementById('btn-play').addEventListener('click', (e) => {
    playing = !playing;
    e.currentTarget.textContent = playing ? '⏸ 暫停' : '▶ 播放';
    e.currentTarget.classList.toggle('active', playing);
  });
  document.querySelectorAll('[data-speed]').forEach((b) => {
    b.addEventListener('click', () => {
      speed = Number(b.dataset.speed);
      document.querySelectorAll('[data-speed]').forEach((x) => x.classList.toggle('active', x === b));
    });
  });

  function drawMoveAnims() {
    const showBoxes = document.getElementById('chk-boxes').checked;
    if (playing) tick += 0.14 * speed;
    for (const m of moveAnimPayloads) {
      const cv = document.getElementById(m.canvasId);
      if (!cv) continue;
      const ctx = cv.getContext('2d');
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, cv.width, cv.height);
      // Floor line
      ctx.strokeStyle = 'rgba(56,189,248,0.35)';
      ctx.beginPath(); ctx.moveTo(0, 134); ctx.lineTo(152, 134); ctx.stroke();

      if (m.frames.length > 0) {
        const fi = Math.floor(tick) % m.frames.length;
        const f = m.frames[fi];
        const im = loadImg(f.src);
        if (im.complete && im.naturalWidth > 0) {
          const cw = im.naturalWidth / f.cols;
          const ch = im.naturalHeight / f.rows;
          const col = f.index % f.cols;
          const row = Math.floor(f.index / f.cols);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(im, col * cw, row * ch, cw, ch, 14, 10, 124, 124);
        }
      }
      if (showBoxes) {
        const scale = 0.58;
        const gx = 56, gy = 134;
        const hurt = m.hurtbox || { stand: 46, h: 86 };
        const hw = (hurt.stand || 46) * scale;
        const hh = (hurt.h || 86) * scale;
        ctx.fillStyle = 'rgba(74,222,128,0.16)';
        ctx.strokeStyle = '#4ade80';
        ctx.lineWidth = 1.2;
        ctx.fillRect(gx - hw / 2, gy - hh, hw, hh);
        ctx.strokeRect(gx - hw / 2, gy - hh, hw, hh);
        const hb = m.hitbox || { x: 20, y: 30, w: 64, h: 48 };
        ctx.fillStyle = 'rgba(248,113,113,0.22)';
        ctx.strokeStyle = '#f87171';
        ctx.fillRect(gx + hb.x * scale, gy - (hb.y + hb.h) * scale, Math.min(88, hb.w * scale), hb.h * scale);
        ctx.strokeRect(gx + hb.x * scale, gy - (hb.y + hb.h) * scale, Math.min(88, hb.w * scale), hb.h * scale);
      }
    }
    requestAnimationFrame(drawMoveAnims);
  }
  requestAnimationFrame(drawMoveAnims);
})();
</script>
</body>
</html>`;

  const outDir = path.join(REPORTS_DIR, 'fighters', cid);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');

  const md = [
    `# ${meta.code} ${meta.zhName}（${meta.enName}）角色設計報告`,
    '',
    `- **定位**：${meta.role}`,
    `- **HP / 防禦**：${spec.hp} / ${spec.guardMax}`,
    `- **走速（前/後）**：${spec.mobility?.walkFwd ?? '-'} / ${spec.mobility?.walkBack ?? '-'}`,
    `- **集氣倍率**：${spec.meterMult ?? 1}×`,
    `- **精靈圖集數**：${spriteSheets.length} ｜ **VFX 圖集數**：${vfxSheets.length}`,
    `- **語音**：唱名=${hasNameVoice ? '✅' : '—'} / 大絕=${hasSuperVoice ? '✅' : '—'}`,
    '',
    '> 雙擊同目錄的 `index.html` 即可免開遊戲檢視全部招式動畫、判定框與 QA 安全框！',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'README.md'), md, 'utf8');
  return { cid, name: meta.zhName, enName: meta.enName, role: meta.role, color: meta.color, hp: spec.hp, heroRel, spriteCount: spriteSheets.length, vfxCount: vfxSheets.length };
}

function generateStageReport(sid, data) {
  const { packRegistry } = data;
  const manifest = packRegistry.getStageManifest(sid);
  const src = manifest.source;
  const depth = {
    farParallax: 0.3, midParallax: 0.9, hazeColor: 'rgba(0, 0, 0, 0)',
    ...manifest?.depthSpec, foreParallax: manifest?.depthSpec?.fgParallax ?? 1.2,
  };
  const topFill = manifest?.topFill ?? '#0f172a';
  const info = packRegistry.getStageSelectInfo(sid);
  const thumbUrl = packRegistry.getStageThumbUrl(sid);
  const bgmRel = manifest?.bgmUrl ? toRootRel(manifest.bgmUrl) : '';
  const crop = [src.sx ?? 0, src.sy ?? 0, src.sw ?? 0, src.sh ?? 0];
  const groundRatio = (manifest?.visualConfig?.groundY ?? 0.86 * 360) / 360;
  const hasBgm = bgmRel && fs.existsSync(path.join(ROOT, bgmRel));
  const relPrefix = '../../../';
  const srcRel = toRootRel(src.url);
  const thumbRel = toRootRel(thumbUrl);
  const header = readPngHeader(path.join(ROOT, srcRel));

  const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(info.name)} — OpenFighter EX 場地報告</title>
<style>${SHARED_CSS}</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <div>
      <a href="../../index.html">← 返回全陣容總覽報告</a>
      <span style="margin:0 8px;color:#475569;">|</span>
      <strong>🏟️ ${escapeHtml(info.name)}</strong>
      <span class="badge">${escapeHtml(info.badge)}</span>
    </div>
    <span class="badge ok">${header.isPng ? `${header.width}×${header.height} ${header.colorLabel}` : 'Stage Ready'}</span>
  </div>

  <div class="card">
    <h2>16:9 場地全景與角色比例尺檢核（免開遊戲檢查椅子／門框／建築比例）</h2>
    <div class="toolbar">
      <label><input type="checkbox" id="chk-ground" checked /> 顯示地面接觸線 (groundY)</label>
      <label><input type="checkbox" id="chk-sil" checked /> 疊加角色比例尺剪影（175cm 成人 / 孩童）</label>
    </div>
    <div class="stage-preview-wrap">
      <canvas id="stage-cv" width="960" height="540"></canvas>
    </div>
    <p class="note" style="margin-top:8px;">${escapeHtml(info.desc)}</p>
  </div>

  <div class="grid-2">
    <div class="card">
      <h2>視差深度與光照參數</h2>
      <div class="kv-row">
        <div class="kv">farParallax<strong>${depth.farParallax}</strong></div>
        <div class="kv">midParallax<strong>${depth.midParallax}</strong></div>
        <div class="kv">foreParallax<strong>${depth.foreParallax}</strong></div>
        <div class="kv">頂部底色<strong>${escapeHtml(topFill)}</strong></div>
      </div>
      <div class="swatches" style="margin-top:10px;">
        <span class="swatch"><i style="background:${escapeHtml(topFill)}"></i>topFill</span>
        <span class="swatch"><i style="background:${escapeHtml(depth.hazeColor)}"></i>hazeColor</span>
      </div>
      <div class="audio-box">
        <div class="audio-row">
          <span>🎵 場地 BGM：</span>
          ${hasBgm ? `<audio controls src="${relPrefix}${bgmRel}"></audio>` : '<span class="badge warn">沿用預設配樂</span>'}
        </div>
      </div>
    </div>

    <div class="card">
      <h2>選場縮圖預覽</h2>
      <img src="${relPrefix}${thumbRel}" alt="${escapeHtml(info.name)}" style="width:100%;max-width:360px;border-radius:10px;border:1px solid var(--border);display:block;" />
    </div>
  </div>
</div>
<script>
(function () {
  const cv = document.getElementById('stage-cv');
  const ctx = cv.getContext('2d');
  const im = new Image();
  im.src = ${JSON.stringify(relPrefix + srcRel)};

  function drawSilhouette(x, groundY, hPx, label, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    const headR = hPx * 0.14;
    const torsoW = hPx * 0.36;
    const torsoH = hPx * 0.42;
    // Legs
    ctx.fillRect(x - torsoW * 0.42, groundY - hPx * 0.34, torsoW * 0.32, hPx * 0.34);
    ctx.fillRect(x + torsoW * 0.10, groundY - hPx * 0.34, torsoW * 0.32, hPx * 0.34);
    // Torso
    ctx.fillRect(x - torsoW / 2, groundY - hPx * 0.74, torsoW, torsoH);
    // Head
    ctx.beginPath(); ctx.arc(x, groundY - hPx + headR, headR, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    // Height bar
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(x - torsoW * 0.85, groundY - hPx); ctx.lineTo(x - torsoW * 0.85, groundY); ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x - 56, groundY - hPx - 24, 112, 18);
    ctx.fillStyle = '#facc15';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(label, x, groundY - hPx - 11);
    ctx.restore();
  }

  function render() {
    ctx.fillStyle = ${JSON.stringify(topFill)};
    ctx.fillRect(0, 0, cv.width, cv.height);
    if (im.complete && im.naturalWidth > 0) {
      const [sx, sy, sw, sh] = ${JSON.stringify(crop)};
      ctx.drawImage(im, sx, sy, sw || im.naturalWidth, sh || im.naturalHeight, 0, 0, cv.width, cv.height);
    }
    const groundY = Math.round(cv.height * ${groundRatio});
    if (document.getElementById('chk-ground').checked) {
      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath(); ctx.moveTo(0, groundY); ctx.lineTo(cv.width, groundY); ctx.stroke();
      ctx.setLineDash([]);
    }
    if (document.getElementById('chk-sil').checked) {
      drawSilhouette(320, groundY, 152, '成人角色 175cm', 'rgba(239,68,68,0.68)');
      drawSilhouette(640, groundY, 118, '孩童角色 135cm', 'rgba(56,189,248,0.68)');
    }
  }
  im.addEventListener('load', render);
  document.getElementById('chk-ground').addEventListener('change', render);
  document.getElementById('chk-sil').addEventListener('change', render);
  render();
})();
</script>
</body>
</html>`;

  const outDir = path.join(REPORTS_DIR, 'stages', sid);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');
  fs.writeFileSync(path.join(outDir, 'README.md'), `# ${info.name}（${sid}）場地報告\n\n- ${info.desc}\n- Parallax: far=${depth.farParallax}, mid=${depth.midParallax}, fore=${depth.foreParallax}\n`, 'utf8');
  return { sid, name: info.name, badge: info.badge, thumbRel };
}

function generateMasterIndex(fighterSummaries, stageSummaries, data) {
  const { packRegistry } = data;
  const assistIds = packRegistry.getAssistOrder();
  const maxHp = Math.max(...fighterSummaries.map((f) => f.hp));
  const bars = fighterSummaries.map((f, i) => {
    const x = 18 + i * 54;
    const h = Math.round((f.hp / maxHp) * 100);
    return `<rect x="${x}" y="${120 - h}" width="38" height="${h}" rx="4" fill="${f.color}" opacity="0.88"/><text x="${x + 19}" y="136" text-anchor="middle" fill="#cbd5e1" font-size="10">${escapeHtml(f.name)}</text><text x="${x + 19}" y="${114 - h}" text-anchor="middle" fill="#f8fafc" font-size="10" font-weight="700">${f.hp}</text>`;
  }).join('');

  const html = `<!DOCTYPE html>
<html lang="zh-Hant">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>OpenFighter EX — 全陣容設計與品質檢視報告</title>
<style>${SHARED_CSS}</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <div>
      <strong style="font-size:18px;color:var(--gold);">🥊 OpenFighter EX — 全陣容視覺檢視總覽</strong>
      <span class="badge ok">${fighterSummaries.length} 角色</span>
      <span class="badge">${stageSummaries.length} 場地</span>
      <span class="badge warn">${assistIds.length} 幫手</span>
    </div>
    <span style="font-size:12px;color:var(--muted);">產生時間：${escapeHtml(new Date().toLocaleString('zh-TW'))}</span>
  </div>

  <div class="card">
    <h2>全角色 HP 體力分佈總覽</h2>
    <div style="overflow-x:auto;"><svg viewBox="0 0 ${Math.max(400, fighterSummaries.length * 54 + 32)} 150" width="100%" height="150">${bars}</svg></div>
  </div>

  <div class="card">
    <h2>角色報告清單（點擊進入免開遊戲動態圖鑑）</h2>
    <div class="grid-cards">
      ${fighterSummaries.map((f) => `
        <a class="roster-card" href="./fighters/${escapeHtml(f.cid)}/index.html">
          <img src="../${escapeHtml(f.heroRel)}" alt="${escapeHtml(f.name)}" />
          <div class="roster-card-body">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <strong style="color:${escapeHtml(f.color)};">${escapeHtml(f.name)}</strong>
              <span class="badge">HP ${f.hp}</span>
            </div>
            <div style="font-size:11px;color:var(--muted);">${escapeHtml(f.enName)} · ${escapeHtml(f.role)}</div>
          </div>
        </a>`).join('')}
    </div>
  </div>

  <div class="card">
    <h2>場地報告清單（含比例尺剪影檢核）</h2>
    <div class="grid-cards">
      ${stageSummaries.map((s) => `
        <a class="roster-card stage" href="./stages/${escapeHtml(s.sid)}/index.html">
          <img src="../${escapeHtml(s.thumbRel)}" alt="${escapeHtml(s.name)}" />
          <div class="roster-card-body">
            <strong style="color:var(--text);">${escapeHtml(s.name)}</strong>
            <div style="font-size:11px;color:var(--muted);">${escapeHtml(s.badge)}</div>
          </div>
        </a>`).join('')}
    </div>
  </div>

  <div class="card">
    <h2>幫手系統清單（Partner / Assist）</h2>
    <div class="kv-row">
      ${assistIds.map((aid) => {
        const am = packRegistry.getAssistUiMeta(aid) || { zhName: aid, enName: aid };
        return `<div class="kv">🤝 <strong>${escapeHtml(am.shortName || am.enName || aid)}</strong> <span style="color:var(--muted);font-size:11px;">${escapeHtml(aid)}</span></div>`;
      }).join('')}
    </div>
  </div>
</div>
</body>
</html>`;

  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  fs.writeFileSync(path.join(REPORTS_DIR, 'index.html'), html, 'utf8');
}

async function main() {
  const onlyFighter = parseArg('--fighter');
  const onlyStage = parseArg('--stage');
  const doAll = process.argv.includes('--all') || (!onlyFighter && !onlyStage);

  const srv = await createForgeServer();

  try {
    const { packRegistry } = await srv.ssrLoadModule('/src/packs/registry.ts');
    const data = { packRegistry };

    for (const [kind, id, known] of [['角色', onlyFighter, packRegistry.getFighterOrder()], ['場地', onlyStage, packRegistry.getStageOrder()]]) {
      if (id && !known.includes(id)) {
        console.error(`❌ 找不到${kind} "${id}"。可用：${known.join(', ')}\n   若是新內容，請確認 game.config.json 的 activePacks 已啟用它的內容包。`);
        process.exitCode = 1;
        return;
      }
    }
    const fighterTargets = onlyFighter ? [onlyFighter] : doAll ? packRegistry.getFighterOrder() : [];
    const stageTargets = onlyStage ? [onlyStage] : doAll ? packRegistry.getStageOrder() : [];

    const fSums = [];
    for (const cid of fighterTargets) {
      fSums.push(generateFighterReport(cid, data));
    }
    const sSums = [];
    for (const sid of stageTargets) {
      sSums.push(generateStageReport(sid, data));
    }
    if (doAll) {
      generateMasterIndex(fSums, sSums, data);
    }

    console.log(`\n📊 OpenFighter EX Reports generated:`);
    if (doAll) console.log(`  - Master Dashboard: reports/index.html`);
    if (fSums.length) console.log(`  - Fighter Reports:  ${fSums.length} (e.g. reports/fighters/${fSums[0].cid}/index.html)`);
    if (sSums.length) console.log(`  - Stage Reports:    ${sSums.length} (e.g. reports/stages/${sSums[0].sid}/index.html)`);
    console.log('');
  } finally {
    await srv.close();
  }
}

main().catch((err) => {
  console.error('[report] ERROR:', err);
  process.exit(1);
});
