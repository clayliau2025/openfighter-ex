import { AudioEngine } from '../audio/AudioEngine';
import {
  GAME_CONFIG,
  getActivePerformancePreset,
  setPerformancePresetOverride,
  type PerformancePreset,
} from '../config/gameConfig';
import { packRegistry, type AssistUiMeta, type FighterUiMeta } from '../packs/registry';
import {
  createDefaultControlSettings,
  formatKeyCode,
  InputManager,
  quantizeDir,
  quantizeTouchDir,
  readGamepadDir,
  saveControlSettings,
  type ControlDevice,
  type FightKeyBindings,
} from '../engine/input';
import { getAssistSpec } from '../fight/assistData';
import { getCinematicSuperScript } from '../fight/frameData';
import {
  SIM_HZ,
  type AssistId,
  type AssistMoveDef,
  type AssistSlotState,
  type Btn,
  type CharacterId,
  type CpuDifficulty,
  type Dir,
  type FightRules,
  type FightWorld,
  type GameMode,
  type MoveId,
  type StageId,
  type TargetComboRoute,
  type TrainingConfig,
} from '../fight/types';
import { spriteAtlas } from '../render/SpriteAtlas';
import { stageRenderer2D } from '../render/StageRenderer2D';
import { vfxAtlas } from '../render/VfxAtlas';

export type ScreenName =
  | 'title'
  | 'char_select'
  | 'assist_select'
  | 'stage_select'
  | 'vs_splash'
  | 'settings'
  | 'battle'
  | 'result';

export interface AppSelection {
  mode: GameMode;
  cpuDifficulty: CpuDifficulty;
  roundsToWin: 1 | 2 | 3;
  roundSeconds?: 60 | 99;
  infiniteTime: boolean;
  comebackMeterAid: boolean;
  startingSuperBars?: 0 | 1 | 2 | 3 | 'infinite';
  startingMaxPct?: 0 | 50 | 100;
  p1Char: CharacterId;
  p2Char: CharacterId;
  p1Assist: AssistId;
  p2Assist: AssistId;
  assistControlMode?: 'directional' | 'random';
  stageId: StageId;
  isBoss?: boolean;
}

const MATCH_RULES_STORAGE_KEY = 'openfighter_match_rules_v1';

export interface MatchRulesPrefs {
  roundsToWin?: 1 | 2 | 3;
  roundSeconds?: 60 | 99;
  infiniteTime?: boolean;
  cpuDifficulty?: CpuDifficulty;
  startingSuperBars?: 0 | 1 | 2 | 3 | 'infinite';
  startingMaxPct?: 0 | 50 | 100;
  comebackMeterAid?: boolean;
}

export function loadMatchRulesPrefs(): MatchRulesPrefs {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(MATCH_RULES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: MatchRulesPrefs = {};
    if (parsed.roundsToWin === 1 || parsed.roundsToWin === 2 || parsed.roundsToWin === 3) {
      out.roundsToWin = parsed.roundsToWin;
    }
    if (parsed.roundSeconds === 60 || parsed.roundSeconds === 99) {
      out.roundSeconds = parsed.roundSeconds;
    }
    if (typeof parsed.infiniteTime === 'boolean') {
      out.infiniteTime = parsed.infiniteTime;
    }
    if (parsed.cpuDifficulty === 'easy' || parsed.cpuDifficulty === 'normal' || parsed.cpuDifficulty === 'hard') {
      out.cpuDifficulty = parsed.cpuDifficulty;
    }
    if (
      parsed.startingSuperBars === 0 ||
      parsed.startingSuperBars === 1 ||
      parsed.startingSuperBars === 2 ||
      parsed.startingSuperBars === 3 ||
      parsed.startingSuperBars === 'infinite'
    ) {
      out.startingSuperBars = parsed.startingSuperBars;
    }
    if (parsed.startingMaxPct === 0 || parsed.startingMaxPct === 50 || parsed.startingMaxPct === 100) {
      out.startingMaxPct = parsed.startingMaxPct;
    }
    if (typeof parsed.comebackMeterAid === 'boolean') {
      out.comebackMeterAid = parsed.comebackMeterAid;
    }
    return out;
  } catch {
    return {};
  }
}

export function saveMatchRulesPrefs(sel: AppSelection): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const payload: MatchRulesPrefs = {
      roundsToWin: sel.roundsToWin,
      roundSeconds: sel.roundSeconds ?? 99,
      infiniteTime: sel.infiniteTime,
      cpuDifficulty: sel.cpuDifficulty,
      startingSuperBars: sel.startingSuperBars ?? 0,
      startingMaxPct: sel.startingMaxPct ?? 0,
      comebackMeterAid: sel.comebackMeterAid,
    };
    localStorage.setItem(MATCH_RULES_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage quota / private mode errors
  }
}

export interface MatchStats {
  damageDealt: [number, number];
  maxCombo: [number, number];
}

const DIR_ARROWS: Record<Dir, string> = {
  1: '↙',
  2: '↓',
  3: '↘',
  4: '←',
  5: '•',
  6: '→',
  7: '↖',
  8: '↑',
  9: '↗',
};

/** Every id reaching the UI comes from the registry; the fallback only covers an id left over from old settings. */
function charMeta(id: CharacterId): FighterUiMeta {
  return packRegistry.getFighterUiMeta(id) ?? {
    code: '??', enName: id, zhName: id, themeClass: '', role: '', hpBar: 1, spdBar: 1, atkBar: 1, techBar: 1,
    color: '#94a3b8', highlights: [], skills: [],
  };
}

function assistMeta(id: AssistId): AssistUiMeta {
  return packRegistry.getAssistUiMeta(id) ?? {
    enName: id, shortName: id, emblem: '★', color: '#94a3b8', bg1: '#334155', bg2: '#0f172a',
    tierLabel: 'PARTNER', roleBadge: '', slotRoles: ['', '', ''], portraitUrl: '',
  };
}

function partnerTag(id: AssistId): string {
  return id ? `+${assistMeta(id).shortName}` : '';
}

const KEY_LABELS: Array<{ key: keyof FightKeyBindings; label: string }> = [
  { key: 'up', label: '上 (跳)' },
  { key: 'down', label: '下 (蹲)' },
  { key: 'left', label: '左' },
  { key: 'right', label: '右' },
  { key: 'lp', label: 'LP 輕拳' },
  { key: 'mp', label: 'MP 中拳' },
  { key: 'hp', label: 'HP 重拳' },
  { key: 'lk', label: 'LK 輕腳' },
  { key: 'mk', label: 'MK 中腳' },
  { key: 'hk', label: 'HK 重腳' },
  { key: 'throwMacro', label: '投技 (LP+LK)' },
  { key: 'assistMacro', label: '幫手 (ASSIST)' },
  { key: 'rollMacro', label: '翻滾閃避 (LS)' },
  { key: 'maxBurstMacro', label: 'MAX 爆氣 (RS)' },
];

const BLANK_IMAGE = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

const NO_CONTENT_HINT = '尚未有角色或場地，請執行 npm run forge:new-fighter 與 npm run forge:new-stage';

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

/** "My Game EX" is drawn as "My Game" plus the EX badge; other titles are drawn whole. */
function splitTitle(title: string): { main: string; hasEx: boolean } {
  const m = /^(.+?)\s+EX$/i.exec(title.trim());
  return m ? { main: m[1], hasEx: true } : { main: title.trim(), hasEx: false };
}

export class FightingUI {
  private uiLayer = document.getElementById('ui-layer')!;
  private battleHud = document.getElementById('battle-hud')!;
  private touchControls = document.getElementById('touch-controls')!;
  private modal = document.getElementById('game-modal') as HTMLDialogElement;
  private modalContent = document.getElementById('modal-content')!;
  private toastBar = document.getElementById('toast-bar')!;

  private p1PortraitCanvas = document.getElementById('hud-p1-portrait') as HTMLCanvasElement;
  private p2PortraitCanvas = document.getElementById('hud-p2-portrait') as HTMLCanvasElement;
  private p1HpFill = document.getElementById('hud-p1-hp-fill')!;
  private p1HpTrail = document.getElementById('hud-p1-hp-trail')!;
  private p2HpFill = document.getElementById('hud-p2-hp-fill')!;
  private p2HpTrail = document.getElementById('hud-p2-hp-trail')!;
  private p1GuardFill = document.getElementById('hud-p1-guard')!;
  private p2GuardFill = document.getElementById('hud-p2-guard')!;
  private p1NameEl = document.getElementById('hud-p1-name')!;
  private p2NameEl = document.getElementById('hud-p2-name')!;
  private p2SlotTagEl = document.getElementById('hud-p2-slot-tag')!;
  private p1RoundsEl = document.getElementById('hud-p1-rounds')!;
  private p2RoundsEl = document.getElementById('hud-p2-rounds')!;
  private timerEl = document.getElementById('hud-timer')!;
  private stageNameEl = document.getElementById('hud-stage-name')!;

  private p1ComboEl = document.getElementById('hud-p1-combo')!;
  private p1ComboNum = document.getElementById('hud-p1-combo-num')!;
  private p1ComboScale = document.getElementById('hud-p1-combo-scale')!;
  private p2ComboEl = document.getElementById('hud-p2-combo')!;
  private p2ComboNum = document.getElementById('hud-p2-combo-num')!;
  private p2ComboScale = document.getElementById('hud-p2-combo-scale')!;

  private roundBannerEl = document.getElementById('hud-round-banner')!;
  private trainingBarEl = document.getElementById('hud-training-bar')!;
  private inputHistoryEl = document.getElementById('hud-input-history')!;
  private p1HpOuter = this.p1HpFill.parentElement!;
  private p2HpOuter = this.p2HpFill.parentElement!;

  private p1MeterCluster = document.getElementById('hud-p1-meter')!;
  private p1MaxFill = document.getElementById('hud-p1-max-fill')!;
  private p1MaxHint = document.getElementById('hud-p1-max-hint')!;
  private p1SuperFill = document.getElementById('hud-p1-super-fill')!;
  private p1StocksEl = document.getElementById('hud-p1-stocks')!;

  private p2MeterCluster = document.getElementById('hud-p2-meter')!;
  private p2MaxFill = document.getElementById('hud-p2-max-fill')!;
  private p2MaxHint = document.getElementById('hud-p2-max-hint')!;
  private p2SuperFill = document.getElementById('hud-p2-super-fill')!;
  private p2StocksEl = document.getElementById('hud-p2-stocks')!;
  private lastMaxHintKey: [string, string] = ['', ''];

  private btnAudioUnlock = document.getElementById('btn-audio-unlock')!;
  private btnHitboxToggle = document.getElementById('btn-hitbox-toggle')!;
  private btnFullscreen = document.getElementById('btn-fullscreen');
  private btnMute = document.getElementById('btn-mute')!;
  private btnPause = document.getElementById('btn-pause')!;

  private p1AssistCluster = document.getElementById('hud-p1-assist')!;
  private p1AssistAvatar = document.getElementById('hud-p1-assist-avatar') as HTMLCanvasElement;
  private p1AssistKeyEl = document.getElementById('hud-p1-assist-key')!;
  private p1AssistNameEl = document.getElementById('hud-p1-assist-name')!;
  private p1AssistStatusEl = document.getElementById('hud-p1-assist-status')!;
  private p1AssistCdEl = document.getElementById('hud-p1-assist-cd')!;
  private p1AssistCalloutEl = document.getElementById('hud-p1-assist-callout')!;
  private touchAssistBtns = document.querySelectorAll<HTMLButtonElement>('#touch-controls [data-btn="macroAssist"]');
  private touchMaxBtns = document.querySelectorAll<HTMLButtonElement>('#touch-controls [data-btn="maxBurst"]');
  private touchSuperBtn = document.querySelector<HTMLButtonElement>('#touch-controls [data-modern="SUPER"]');
  private lastP1Facing: 1 | -1 = 1;
  private lastP1Meter = 0;
  private lastP1CrossoverOpen = false;
  private lastTouchSuperKey = '';
  private lastTouchMaxKey = '';

  private p2AssistCluster = document.getElementById('hud-p2-assist')!;
  private p2AssistAvatar = document.getElementById('hud-p2-assist-avatar') as HTMLCanvasElement;
  private p2AssistKeyEl = document.getElementById('hud-p2-assist-key')!;
  private p2AssistNameEl = document.getElementById('hud-p2-assist-name')!;
  private p2AssistStatusEl = document.getElementById('hud-p2-assist-status')!;
  private p2AssistCdEl = document.getElementById('hud-p2-assist-cd')!;
  private p2AssistCalloutEl = document.getElementById('hud-p2-assist-callout')!;

  private selectingSlot: 0 | 1 = 0;
  private charReady: [boolean, boolean] = [false, false];
  private assistSelectingSlot: 0 | 1 = 0;
  private assistReady: [boolean, boolean] = [false, false];
  private assistPortraitCache = new Map<
    AssistId,
    { status: 'loading' | 'ok' | 'missing'; img: HTMLImageElement; waiters: Array<() => void> }
  >();
  private lastAssistHudKey: [string, string] = ['', ''];
  private prevAssistPhase: [string, string] = ['STANDBY', 'STANDBY'];
  private assistCalloutState: [
    { text: string; ticksLeft: number; lastTriggerKey: string },
    { text: string; ticksLeft: number; lastTriggerKey: string },
  ] = [
    { text: '', ticksLeft: 0, lastTriggerKey: '' },
    { text: '', ticksLeft: 0, lastTriggerKey: '' },
  ];
  private titleCursorIdx = 0;
  private resultCursorIdx = 0;
  private modalCursorIdx = 0;
  private modalMode: 'pause' | 'movelist' | 'match_rules' | 'generic' = 'generic';
  private matchRulesSel: AppSelection | null = null;
  private modalSuppressClosePause = false;
  private movePreviewRafId = 0;
  private movePreviewCharId: CharacterId = '';
  private movePreviewList: MoveId[] = [];
  private movePreviewMoveIdx = 0;
  private movePreviewCursorIdx = 0;
  private movePreviewTcRoute: TargetComboRoute | null = null;
  private movePreviewFromPause = false;
  private movePreviewAltColor = false;
  private movePreviewSlowMo = false;
  private movePreviewElapsedMs = 0;
  private movePreviewLastTs = 0;
  private movePreviewProgress = 0;
  private settingsCursorIdx = 0;
  private gpPrevBtns = new Map<number, boolean[]>();
  private gpPrevDir = new Map<number, Dir>();
  private gpHoldTicks = new Map<number, number>();
  private toastTimer = 0;
  private testRaf = 0;
  private rebindTarget: { slot: 0 | 1; key: keyof FightKeyBindings } | null = null;
  private currentScreen: ScreenName = 'title';
  private showHitboxes = false;
  private lastSelection: AppSelection | null = null;
  private hpTrailState: [
    { targetPct: number; holdTicks: number; displayPct: number },
    { targetPct: number; holdTicks: number; displayPct: number },
  ] = [
    { targetPct: 100, holdTicks: 0, displayPct: 100 },
    { targetPct: 100, holdTicks: 0, displayPct: 100 },
  ];
  private prevComboCount: [number, number] = [0, 0];
  private lastBannerText = '';
  private lastRoundWinsKey = '';
  private lastTimerText = '';
  private lastLowTime = false;
  private lastHpShakeAt: [number, number] = [0, 0];
  private vsSplashTimer = 0;
  private vsFireRaf = 0;
  private csBgRaf = 0;
  private titleBgRaf = 0;
  private winAnimTimer = 0;
  private lastInputHistoryKey = '';
  private lastTrainingConfigKey = '';

  constructor(
    private input: InputManager,
    private audio: AudioEngine,
    private callbacks: {
      onStartMatch: () => void;
      onExitToMenu: () => void;
      onTogglePause: (pause: boolean) => void;
      onScreenChange: (screen: ScreenName) => void;
      onToggleDebugBoxes: (enabled: boolean) => void;
      onComboAssistChange: (enabled: boolean) => void;
      onTrainingConfigChange?: (partial: Partial<TrainingConfig>) => void;
      onTrainingReset?: () => void;
    }
  ) {
    packRegistry.injectThemeCss();
    this.btnMute.addEventListener('click', () => {
      this.audio.unlock();
      const muted = this.audio.toggleMute();
      this.btnMute.textContent = muted ? '🔇' : '🔊';
      this.btnAudioUnlock.classList.add('hidden');
    });

    this.btnAudioUnlock.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      this.btnAudioUnlock.classList.add('hidden');
    });

    this.btnHitboxToggle.addEventListener('click', () => {
      this.showHitboxes = !this.showHitboxes;
      this.btnHitboxToggle.textContent = this.showHitboxes ? '📦 框:開' : '📦 框';
      this.callbacks.onToggleDebugBoxes(this.showHitboxes);
    });

    this.btnPause.addEventListener('click', () => {
      this.audio.unlock();
      this.callbacks.onTogglePause(true);
    });

    this.p1MaxFill.parentElement?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.audio.unlock();
      this.input.touchButtons.maxBurst = true;
      window.setTimeout(() => {
        this.input.touchButtons.maxBurst = false;
      }, 90);
    });

    this.modal.addEventListener('cancel', (e) => {
      e.preventDefault();
      this.handleModalBackAction();
    });

    this.modal.addEventListener('close', () => {
      this.stopMovePreviewLoop();
      this.modal.returnValue = '';
      this.modal.classList.remove('modal-pause', 'modal-movelist', 'modal-match-rules');
      const suppress = this.modalSuppressClosePause;
      this.modalSuppressClosePause = false;
      this.modalMode = 'generic';
      if (!suppress && this.currentScreen === 'battle') {
        this.callbacks.onTogglePause(false);
      }
    });

    this.bindTouchControls();
    this.btnFullscreen?.addEventListener('click', () => this.toggleFullscreen());
    window.addEventListener('keydown', this.handleRebindKeyDown);
    window.addEventListener('keydown', this.handleModalKeyDown, true);
    window.addEventListener('keydown', this.handleMenuKeyDown);
  }

  private handleMenuKeyDown = (e: KeyboardEvent): void => {
    if (this.modal.open || this.rebindTarget !== null || !this.lastSelection) return;
    if (
      this.currentScreen !== 'title' &&
      this.currentScreen !== 'char_select' &&
      this.currentScreen !== 'assist_select' &&
      this.currentScreen !== 'stage_select' &&
      this.currentScreen !== 'vs_splash' &&
      this.currentScreen !== 'result' &&
      this.currentScreen !== 'settings'
    ) {
      return;
    }

    const sel = this.lastSelection;
    if (this.currentScreen === 'vs_splash') {
      if (e.code === 'Enter' || e.code === 'Space' || e.code === 'Escape') {
        e.preventDefault();
        this.uiLayer.querySelector<HTMLElement>('.vs-splash-screen')?.click();
      }
      return;
    }

    if (this.currentScreen === 'settings') {
      if (e.code === 'Escape') {
        e.preventDefault();
        this.audio.playSfx('ui_cancel');
        this.renderTitle(sel);
      }
      return;
    }

    let dx = 0;
    let dy = 0;
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') dx = -1;
    else if (e.code === 'ArrowRight' || e.code === 'KeyD') dx = 1;
    else if (e.code === 'ArrowUp' || e.code === 'KeyW') dy = -1;
    else if (e.code === 'ArrowDown' || e.code === 'KeyS') dy = 1;

    if (this.currentScreen === 'result') {
      const resBtns = Array.from(
        this.uiLayer.querySelectorAll<HTMLButtonElement>('#res-boss-challenge, #res-rematch, #res-stage, #res-char, #res-title')
      );
      if ((dx !== 0 || dy !== 0) && resBtns.length > 0) {
        e.preventDefault();
        const step = dx !== 0 ? dx : dy;
        this.resultCursorIdx = (this.resultCursorIdx + resBtns.length + step) % resBtns.length;
        this.audio.playSfx('ui_move');
        resBtns.forEach((b, i) => b.classList.toggle('gp-focus', i === this.resultCursorIdx));
        return;
      }
      if ((e.code === 'Enter' || e.code === 'Space') && resBtns.length > 0) {
        e.preventDefault();
        resBtns[Math.min(this.resultCursorIdx, resBtns.length - 1)]?.click();
        return;
      }
      if (e.code === 'Escape') {
        e.preventDefault();
        this.audio.playSfx('ui_cancel');
        this.renderCharSelect(sel);
      }
      return;
    }

    if (this.currentScreen === 'title') {
      const items = Array.from(this.uiLayer.querySelectorAll<HTMLButtonElement>('.ui-vmenu-item'));
      if (items.length === 0) return;
      if (dy !== 0) {
        e.preventDefault();
        this.audio.unlock();
        this.titleCursorIdx = (this.titleCursorIdx + items.length + dy) % items.length;
        this.audio.playSfx('ui_move');
        items.forEach((btn, i) => btn.classList.toggle('active', i === this.titleCursorIdx));
        return;
      }
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        items[this.titleCursorIdx]?.click();
      }
      return;
    }

    if (this.currentScreen === 'char_select') {
      if (e.code === 'KeyO') {
        e.preventDefault();
        this.audio.unlock();
        this.audio.playSfx('ui_confirm');
        this.openMatchRulesModal(sel);
        return;
      }
      if (e.code === 'Tab') {
        e.preventDefault();
        this.selectingSlot = this.selectingSlot === 0 ? 1 : 0;
        this.audio.playSfx('ui_move');
        this.renderCharSelect(sel);
        return;
      }

      if (sel.mode === '2p_local') {
        const p1Dx = e.code === 'KeyA' ? -1 : e.code === 'KeyD' ? 1 : 0;
        const p1Dy = e.code === 'KeyW' ? -1 : e.code === 'KeyS' ? 1 : 0;
        const p2Dx = e.code === 'ArrowLeft' ? -1 : e.code === 'ArrowRight' ? 1 : 0;
        const p2Dy = e.code === 'ArrowUp' ? -1 : e.code === 'ArrowDown' ? 1 : 0;

        if ((p1Dx !== 0 || p1Dy !== 0) && !this.charReady[0]) {
          e.preventDefault();
          this.audio.unlock();
          sel.p1Char = this.stepCharGrid(sel.p1Char, p1Dx, p1Dy);
          this.selectingSlot = 0;
          this.audio.playSfx('ui_move');
          this.renderCharSelect(sel);
          return;
        }
        if ((p2Dx !== 0 || p2Dy !== 0) && !this.charReady[1]) {
          e.preventDefault();
          this.audio.unlock();
          sel.p2Char = this.stepCharGrid(sel.p2Char, p2Dx, p2Dy);
          this.selectingSlot = 1;
          this.audio.playSfx('ui_move');
          this.renderCharSelect(sel);
          return;
        }

        const p1Confirm = e.code === 'KeyF' || e.code === 'KeyU' || e.code === 'Space';
        const p2Confirm = e.code === 'Numpad1' || e.code === 'Comma' || e.code === 'Slash';
        if (p1Confirm && !this.charReady[0]) {
          e.preventDefault();
          this.audio.unlock();
          this.audio.playSfx('ui_confirm');
          this.charReady[0] = true;
          this.selectingSlot = this.charReady[1] ? 0 : 1;
          if (this.charReady[0] && this.charReady[1]) {
            this.renderAssistSelect(sel);
          } else {
            this.renderCharSelect(sel);
          }
          return;
        }
        if (p2Confirm && !this.charReady[1]) {
          e.preventDefault();
          this.audio.unlock();
          this.audio.playSfx('ui_confirm');
          this.charReady[1] = true;
          if (this.charReady[0] && this.charReady[1]) {
            this.renderAssistSelect(sel);
          } else {
            this.renderCharSelect(sel);
          }
          return;
        }
        if (e.code === 'Enter') {
          e.preventDefault();
          this.audio.unlock();
          this.audio.playSfx('ui_confirm');
          if (!this.charReady[0]) {
            this.charReady[0] = true;
            this.selectingSlot = 1;
            if (this.charReady[1]) this.renderAssistSelect(sel);
            else this.renderCharSelect(sel);
          } else if (!this.charReady[1]) {
            this.charReady[1] = true;
            this.renderAssistSelect(sel);
          } else {
            this.renderAssistSelect(sel);
          }
          return;
        }
        if (e.code === 'Escape') {
          e.preventDefault();
          this.audio.playSfx('ui_cancel');
          if (this.charReady[0] || this.charReady[1]) {
            this.charReady = [false, false];
            this.selectingSlot = 0;
            this.renderCharSelect(sel);
          } else {
            this.renderTitle(sel);
          }
          return;
        }
        return;
      }

      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        this.audio.unlock();
        this.audio.playSfx('ui_confirm');
        if (this.selectingSlot === 0) {
          this.selectingSlot = 1;
          this.renderCharSelect(sel);
        } else {
          this.renderAssistSelect(sel);
        }
        return;
      }
      if (e.code === 'Escape') {
        e.preventDefault();
        this.audio.playSfx('ui_cancel');
        this.renderTitle(sel);
        return;
      }
      if (dx !== 0 || dy !== 0) {
        e.preventDefault();
        this.audio.unlock();
        const curr = this.selectingSlot === 0 ? sel.p1Char : sel.p2Char;
        const nextChar = this.stepCharGrid(curr, dx, dy);
        if (this.selectingSlot === 0) sel.p1Char = nextChar;
        else sel.p2Char = nextChar;
        this.syncBossSelection(sel);
        this.audio.playSfx('ui_move');
        this.renderCharSelect(sel);
      }
      return;
    }

    if (this.currentScreen === 'assist_select') {
      if (e.code === 'Tab') {
        e.preventDefault();
        this.assistSelectingSlot = this.assistSelectingSlot === 0 ? 1 : 0;
        this.audio.playSfx('ui_move');
        this.renderAssistSelect(sel);
        return;
      }

      if (sel.mode === '2p_local') {
        const p1Dx = e.code === 'KeyA' ? -1 : e.code === 'KeyD' ? 1 : 0;
        const p1Dy = e.code === 'KeyW' ? -1 : e.code === 'KeyS' ? 1 : 0;
        const p2Dx = e.code === 'ArrowLeft' ? -1 : e.code === 'ArrowRight' ? 1 : 0;
        const p2Dy = e.code === 'ArrowUp' ? -1 : e.code === 'ArrowDown' ? 1 : 0;

        if ((p1Dx !== 0 || p1Dy !== 0) && !this.assistReady[0]) {
          e.preventDefault();
          this.audio.unlock();
          sel.p1Assist = this.stepAssistGrid(sel.p1Assist, p1Dx, p1Dy);
          this.assistSelectingSlot = 0;
          this.audio.playSfx('ui_move');
          this.renderAssistSelect(sel);
          return;
        }
        if ((p2Dx !== 0 || p2Dy !== 0) && !this.assistReady[1]) {
          e.preventDefault();
          this.audio.unlock();
          sel.p2Assist = this.stepAssistGrid(sel.p2Assist, p2Dx, p2Dy);
          this.assistSelectingSlot = 1;
          this.audio.playSfx('ui_move');
          this.renderAssistSelect(sel);
          return;
        }

        const p1Confirm = e.code === 'KeyF' || e.code === 'KeyU' || e.code === 'Space';
        const p2Confirm = e.code === 'Numpad1' || e.code === 'Comma' || e.code === 'Slash';
        if (p1Confirm && !this.assistReady[0]) {
          e.preventDefault();
          this.audio.unlock();
          this.audio.playSfx('ui_confirm');
          this.assistReady[0] = true;
          this.assistSelectingSlot = this.assistReady[1] ? 0 : 1;
          if (this.assistReady[0] && this.assistReady[1]) {
            this.renderStageSelect(sel);
          } else {
            this.renderAssistSelect(sel);
          }
          return;
        }
        if (p2Confirm && !this.assistReady[1]) {
          e.preventDefault();
          this.audio.unlock();
          this.audio.playSfx('ui_confirm');
          this.assistReady[1] = true;
          if (this.assistReady[0] && this.assistReady[1]) {
            this.renderStageSelect(sel);
          } else {
            this.renderAssistSelect(sel);
          }
          return;
        }
        if (e.code === 'Enter') {
          e.preventDefault();
          this.audio.unlock();
          this.audio.playSfx('ui_confirm');
          if (!this.assistReady[0]) {
            this.assistReady[0] = true;
            this.assistSelectingSlot = 1;
            if (this.assistReady[1]) this.renderStageSelect(sel);
            else this.renderAssistSelect(sel);
          } else if (!this.assistReady[1]) {
            this.assistReady[1] = true;
            this.renderStageSelect(sel);
          } else {
            this.renderStageSelect(sel);
          }
          return;
        }
        if (e.code === 'Escape') {
          e.preventDefault();
          this.audio.playSfx('ui_cancel');
          if (this.assistReady[0] || this.assistReady[1]) {
            this.assistReady = [false, false];
            this.assistSelectingSlot = 0;
            this.renderAssistSelect(sel);
          } else {
            this.renderCharSelect(sel);
          }
          return;
        }
        return;
      }

      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        this.audio.unlock();
        this.audio.playSfx('ui_confirm');
        if (this.assistSelectingSlot === 0) {
          this.assistReady[0] = true;
          this.assistSelectingSlot = 1;
          this.renderAssistSelect(sel);
        } else {
          this.assistReady[1] = true;
          this.renderStageSelect(sel);
        }
        return;
      }
      if (e.code === 'Escape') {
        e.preventDefault();
        this.audio.playSfx('ui_cancel');
        this.renderCharSelect(sel);
        return;
      }
      if (dx !== 0 || dy !== 0) {
        e.preventDefault();
        this.audio.unlock();
        const curr = this.assistSelectingSlot === 0 ? sel.p1Assist : sel.p2Assist;
        const nextAssist = this.stepAssistGrid(curr, dx, dy);
        if (this.assistSelectingSlot === 0) sel.p1Assist = nextAssist;
        else sel.p2Assist = nextAssist;
        this.audio.playSfx('ui_move');
        this.renderAssistSelect(sel);
      }
      return;
    }

    if (this.currentScreen === 'stage_select') {
      if (e.code === 'Enter' || e.code === 'Space') {
        e.preventDefault();
        this.audio.unlock();
        this.audio.playSfx('ui_confirm');
        this.renderVsSplash(sel);
        return;
      }
      if (e.code === 'Escape') {
        e.preventDefault();
        this.audio.playSfx('ui_cancel');
        this.renderAssistSelect(sel);
        return;
      }
      if (dx !== 0 || dy !== 0) {
        e.preventDefault();
        this.audio.unlock();
        sel.stageId = this.stepStageGrid(sel.stageId, dx, dy);
        this.audio.playSfx('ui_move');
        this.renderStageSelect(sel);
      }
    }
  };

  /** Re-renders menu screens when controllers connect or disconnect */
  public refreshCurrentScreen(): void {
    if (!this.lastSelection) return;
    if (this.currentScreen === 'title') this.renderTitle(this.lastSelection);
    else if (this.currentScreen === 'char_select') this.renderCharSelect(this.lastSelection);
    else if (this.currentScreen === 'assist_select') this.renderAssistSelect(this.lastSelection);
    else if (this.currentScreen === 'stage_select') this.renderStageSelect(this.lastSelection);
    else if (this.currentScreen === 'settings') this.renderSettings(this.lastSelection);
  }

  /**
   * Polls connected Xbox/Standard gamepads on every animation frame while in menus,
   * result screen, or pause modal so controllers can drive the full UI directly.
   */
  public pollMenuGamepad(): void {
    const pads = this.input.connectedGamepads;
    if (pads.length === 0) return;

    for (let gpIdx = 0; gpIdx < pads.length; gpIdx++) {
      const gp = pads[gpIdx];
      if (!gp) continue;

      const prevBtns = this.gpPrevBtns.get(gpIdx) ?? [];
      const curBtns = gp.buttons.map((b) => Boolean(b?.pressed || (b?.value ?? 0) > 0.5));
      const justPressed = (idx: number) => Boolean(curBtns[idx]) && !prevBtns[idx];
      this.gpPrevBtns.set(gpIdx, curBtns);

      const dir = readGamepadDir(gp, 0.38);

      const prevDir = this.gpPrevDir.get(gpIdx) ?? 5;
      let hold = this.gpHoldTicks.get(gpIdx) ?? 0;
      if (dir !== 5 && dir === prevDir) hold++;
      else hold = 0;
      this.gpPrevDir.set(gpIdx, dir);
      this.gpHoldTicks.set(gpIdx, hold);

      const dirTrigger = dir !== 5 && (dir !== prevDir || (hold >= 18 && (hold - 18) % 8 === 0));
      let dx = 0;
      let dy = 0;
      if (dirTrigger) {
        if (dir === 4 || dir === 1 || dir === 7) dx = -1;
        else if (dir === 6 || dir === 3 || dir === 9) dx = 1;
        if (dir === 8 || dir === 7 || dir === 9) dy = -1;
        else if (dir === 2 || dir === 1 || dir === 3) dy = 1;
      }

      const pressA = justPressed(0);
      const pressB = justPressed(1) || justPressed(8);
      const pressX = justPressed(2);
      const pressY = justPressed(3);
      const pressLB = justPressed(4);
      const pressRB = justPressed(5);
      const pressStart = justPressed(9);

      if (
        !dirTrigger &&
        !pressA &&
        !pressB &&
        !pressX &&
        !pressY &&
        !pressLB &&
        !pressRB &&
        !pressStart
      ) {
        continue;
      }

      this.audio.unlock();

      // 1. Active Modal (Pause / Move List / Generic Art Gallery)
      if (this.modal.open) {
        if (this.modalMode === 'pause') {
          this.handlePauseModalNav({ dy, dx, pressA, pressB, pressStart });
          return;
        }
        if (this.modalMode === 'match_rules') {
          this.handleMatchRulesModalNav({ dy, dx, pressA, pressB: pressB || pressY, pressStart });
          return;
        }
        if (this.modalMode === 'movelist') {
          this.handleMoveListModalNav({ dy, pressA, pressB, pressX, pressY, pressLB, pressRB, pressStart });
          return;
        }
        const modalBtns = Array.from(this.modalContent.querySelectorAll<HTMLButtonElement>('button'));
        if (modalBtns.length > 0 && (dy !== 0 || dx !== 0)) {
          const step = dy !== 0 ? dy : dx;
          this.modalCursorIdx = (this.modalCursorIdx + modalBtns.length + step) % modalBtns.length;
          this.audio.playSfx('ui_move');
          modalBtns.forEach((b, i) => b.classList.toggle('gp-focus', i === this.modalCursorIdx));
          modalBtns[this.modalCursorIdx]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (pressA && modalBtns.length > 0) {
          this.audio.playSfx('ui_confirm');
          const target = modalBtns[Math.min(this.modalCursorIdx, modalBtns.length - 1)];
          target?.click();
          return;
        }
        if (pressB || pressStart) {
          this.handleModalBackAction();
          return;
        }
        continue;
      }

      const sel = this.lastSelection;
      if (!sel) continue;

      // 2. Title Screen
      if (this.currentScreen === 'title') {
        const items = Array.from(this.uiLayer.querySelectorAll<HTMLButtonElement>('.ui-vmenu-item'));
        if (dy !== 0 && items.length > 0) {
          this.titleCursorIdx = (this.titleCursorIdx + items.length + dy) % items.length;
          this.audio.playSfx('ui_move');
          items.forEach((b, i) => b.classList.toggle('active', i === this.titleCursorIdx));
          return;
        }
        if (pressA || pressStart) {
          items[this.titleCursorIdx]?.click();
          return;
        }
        continue;
      }

      // 3. Character Select (supports independent 2-gamepad confirmation lock in 2P mode!)
      if (this.currentScreen === 'char_select') {
        const dualPadsIn2P = sel.mode === '2p_local' && pads.length >= 2;
        if (dx !== 0 || dy !== 0) {
          const slotToMove: 0 | 1 = dualPadsIn2P ? (gpIdx === 1 ? 1 : 0) : this.selectingSlot;
          if (sel.mode === '2p_local' && this.charReady[slotToMove]) {
            return;
          }
          const curr = slotToMove === 0 ? sel.p1Char : sel.p2Char;
          const nextChar = this.stepCharGrid(curr, dx, dy);
          if (slotToMove === 0) sel.p1Char = nextChar;
          else sel.p2Char = nextChar;
          this.syncBossSelection(sel);
          this.audio.playSfx('ui_move');
          this.renderCharSelect(sel);
          return;
        }
        if (pressY) {
          this.audio.playSfx('ui_confirm');
          this.openMatchRulesModal(sel);
          return;
        }
        if (!dualPadsIn2P && (pressX || pressLB || pressRB)) {
          this.selectingSlot = this.selectingSlot === 0 ? 1 : 0;
          this.audio.playSfx('ui_move');
          this.renderCharSelect(sel);
          return;
        }
        if (pressStart) {
          this.audio.playSfx('ui_confirm');
          if (sel.mode === '2p_local') {
            const slot: 0 | 1 = dualPadsIn2P ? (gpIdx === 1 ? 1 : 0) : this.selectingSlot;
            this.charReady[slot] = true;
            if (this.charReady[0] && this.charReady[1]) {
              this.renderAssistSelect(sel);
            } else {
              if (!dualPadsIn2P) this.selectingSlot = this.charReady[0] ? 1 : 0;
              this.renderCharSelect(sel);
            }
          } else {
            this.renderAssistSelect(sel);
          }
          return;
        }
        if (pressA) {
          this.audio.playSfx('ui_confirm');
          if (sel.mode === '2p_local') {
            const slot: 0 | 1 = dualPadsIn2P ? (gpIdx === 1 ? 1 : 0) : this.selectingSlot;
            this.charReady[slot] = true;
            if (this.charReady[0] && this.charReady[1]) {
              this.renderAssistSelect(sel);
            } else {
              if (!dualPadsIn2P) this.selectingSlot = this.charReady[0] ? 1 : 0;
              this.renderCharSelect(sel);
            }
          } else if (this.selectingSlot === 0) {
            this.selectingSlot = 1;
            this.renderCharSelect(sel);
          } else {
            this.renderAssistSelect(sel);
          }
          return;
        }
        if (pressB) {
          this.audio.playSfx('ui_cancel');
          if (sel.mode === '2p_local') {
            const slot: 0 | 1 = dualPadsIn2P ? (gpIdx === 1 ? 1 : 0) : this.selectingSlot;
            if (this.charReady[slot]) {
              this.charReady[slot] = false;
              this.renderCharSelect(sel);
              return;
            }
            if (!dualPadsIn2P && (this.charReady[0] || this.charReady[1])) {
              this.charReady = [false, false];
              this.selectingSlot = 0;
              this.renderCharSelect(sel);
              return;
            }
          }
          this.renderTitle(sel);
          return;
        }
        continue;
      }

      // 3.5. Assist Select (Step 2/3, supports independent 2-gamepad confirmation lock in 2P mode!)
      if (this.currentScreen === 'assist_select') {
        const dualPadsIn2P = sel.mode === '2p_local' && pads.length >= 2;
        if (dx !== 0 || dy !== 0) {
          const slotToMove: 0 | 1 = dualPadsIn2P ? (gpIdx === 1 ? 1 : 0) : this.assistSelectingSlot;
          if (sel.mode === '2p_local' && this.assistReady[slotToMove]) {
            return;
          }
          const curr = slotToMove === 0 ? sel.p1Assist : sel.p2Assist;
          const nextAssist = this.stepAssistGrid(curr, dx, dy);
          if (slotToMove === 0) sel.p1Assist = nextAssist;
          else sel.p2Assist = nextAssist;
          this.audio.playSfx('ui_move');
          this.renderAssistSelect(sel);
          return;
        }
        if (pressY) {
          this.audio.playSfx('ui_confirm');
          this.openMatchRulesModal(sel);
          return;
        }
        if (!dualPadsIn2P && (pressX || pressLB || pressRB)) {
          this.assistSelectingSlot = this.assistSelectingSlot === 0 ? 1 : 0;
          this.audio.playSfx('ui_move');
          this.renderAssistSelect(sel);
          return;
        }
        if (pressStart) {
          this.audio.playSfx('ui_confirm');
          if (sel.mode === '2p_local') {
            const slot: 0 | 1 = dualPadsIn2P ? (gpIdx === 1 ? 1 : 0) : this.assistSelectingSlot;
            this.assistReady[slot] = true;
            if (this.assistReady[0] && this.assistReady[1]) {
              this.renderStageSelect(sel);
            } else {
              if (!dualPadsIn2P) this.assistSelectingSlot = this.assistReady[0] ? 1 : 0;
              this.renderAssistSelect(sel);
            }
          } else {
            this.assistReady = [true, true];
            this.renderStageSelect(sel);
          }
          return;
        }
        if (pressA) {
          this.audio.playSfx('ui_confirm');
          if (sel.mode === '2p_local') {
            const slot: 0 | 1 = dualPadsIn2P ? (gpIdx === 1 ? 1 : 0) : this.assistSelectingSlot;
            this.assistReady[slot] = true;
            if (this.assistReady[0] && this.assistReady[1]) {
              this.renderStageSelect(sel);
            } else {
              if (!dualPadsIn2P) this.assistSelectingSlot = this.assistReady[0] ? 1 : 0;
              this.renderAssistSelect(sel);
            }
          } else if (this.assistSelectingSlot === 0) {
            this.assistReady[0] = true;
            this.assistSelectingSlot = 1;
            this.renderAssistSelect(sel);
          } else {
            this.assistReady[1] = true;
            this.renderStageSelect(sel);
          }
          return;
        }
        if (pressB) {
          this.audio.playSfx('ui_cancel');
          if (sel.mode === '2p_local') {
            const slot: 0 | 1 = dualPadsIn2P ? (gpIdx === 1 ? 1 : 0) : this.assistSelectingSlot;
            if (this.assistReady[slot]) {
              this.assistReady[slot] = false;
              this.renderAssistSelect(sel);
              return;
            }
            if (!dualPadsIn2P && (this.assistReady[0] || this.assistReady[1])) {
              this.assistReady = [false, false];
              this.assistSelectingSlot = 0;
              this.renderAssistSelect(sel);
              return;
            }
          }
          this.renderCharSelect(sel);
          return;
        }
        continue;
      }

      // 4. Stage Select
      if (this.currentScreen === 'stage_select') {
        if (dx !== 0 || dy !== 0) {
          sel.stageId = this.stepStageGrid(sel.stageId, dx, dy);
          this.audio.playSfx('ui_move');
          this.renderStageSelect(sel);
          return;
        }
        if (pressA || pressStart) {
          this.audio.playSfx('ui_confirm');
          this.renderVsSplash(sel);
          return;
        }
        if (pressB) {
          this.audio.playSfx('ui_cancel');
          this.renderAssistSelect(sel);
          return;
        }
        continue;
      }

      if (this.currentScreen === 'vs_splash') {
        if (pressA || pressStart || pressB) {
          this.uiLayer.querySelector<HTMLElement>('.vs-splash-screen')?.click();
          return;
        }
        continue;
      }

      // 5. Result Screen
      if (this.currentScreen === 'result') {
        const resBtns = Array.from(
          this.uiLayer.querySelectorAll<HTMLButtonElement>('#res-boss-challenge, #res-rematch, #res-stage, #res-char, #res-title')
        );
        if ((dx !== 0 || dy !== 0) && resBtns.length > 0) {
          const step = dx !== 0 ? dx : dy;
          this.resultCursorIdx = (this.resultCursorIdx + resBtns.length + step) % resBtns.length;
          this.audio.playSfx('ui_move');
          resBtns.forEach((b, i) => b.classList.toggle('gp-focus', i === this.resultCursorIdx));
          return;
        }
        if ((pressA || pressStart) && resBtns.length > 0) {
          resBtns[Math.min(this.resultCursorIdx, resBtns.length - 1)]?.click();
          return;
        }
        if (pressB) {
          this.audio.playSfx('ui_cancel');
          this.renderCharSelect(sel);
          return;
        }
        continue;
      }

      // 6. Settings Screen
      if (this.currentScreen === 'settings') {
        const setBtns = Array.from(this.uiLayer.querySelectorAll<HTMLButtonElement>('button'));
        if (setBtns.length > 0 && (dy !== 0 || dx !== 0)) {
          const step = dy !== 0 ? dy : dx;
          this.settingsCursorIdx = (this.settingsCursorIdx + setBtns.length + step) % setBtns.length;
          this.audio.playSfx('ui_move');
          setBtns.forEach((b, i) => b.classList.toggle('gp-focus', i === this.settingsCursorIdx));
          setBtns[this.settingsCursorIdx]?.scrollIntoView({ block: 'nearest' });
          return;
        }
        if (pressA && setBtns.length > 0) {
          this.audio.playSfx('ui_confirm');
          setBtns[Math.min(this.settingsCursorIdx, setBtns.length - 1)]?.click();
          return;
        }
        if (pressB || pressStart) {
          this.audio.playSfx('ui_cancel');
          this.renderTitle(sel);
          return;
        }
        continue;
      }
    }
  }

  public showToast(msg: string): void {
    this.toastBar.textContent = msg;
    this.toastBar.classList.remove('hidden');
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastBar.classList.add('hidden');
    }, 3200);
  }

  public setAudioUnlockHintVisible(visible: boolean): void {
    this.btnAudioUnlock.classList.toggle('hidden', !visible);
  }

  private stopMovePreviewLoop(): void {
    if (this.movePreviewRafId) {
      cancelAnimationFrame(this.movePreviewRafId);
      this.movePreviewRafId = 0;
    }
  }

  private handleModalBackAction(): void {
    this.audio.playSfx('ui_cancel');
    if (this.modalMode === 'match_rules') {
      this.closeMatchRulesModal();
      return;
    }
    if (this.modalMode === 'movelist' && this.movePreviewFromPause) {
      this.openPauseModal();
      return;
    }
    this.closeModalIfOpen();
  }

  private handleModalKeyDown = (e: KeyboardEvent): void => {
    if (!this.modal.open || this.rebindTarget !== null) return;

    const code = e.code;
    if (this.modalMode === 'pause') {
      if (code === 'ArrowUp' || code === 'KeyW') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handlePauseModalNav({ dy: -1, dx: 0, pressA: false, pressB: false, pressStart: false });
        return;
      }
      if (code === 'ArrowDown' || code === 'KeyS') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handlePauseModalNav({ dy: 1, dx: 0, pressA: false, pressB: false, pressStart: false });
        return;
      }
      if (code === 'ArrowLeft' || code === 'KeyA') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handlePauseModalNav({ dy: 0, dx: -1, pressA: false, pressB: false, pressStart: false });
        return;
      }
      if (code === 'ArrowRight' || code === 'KeyD') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handlePauseModalNav({ dy: 0, dx: 1, pressA: false, pressB: false, pressStart: false });
        return;
      }
      if (code === 'Enter' || code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handlePauseModalNav({ dy: 0, dx: 0, pressA: true, pressB: false, pressStart: false });
        return;
      }
      if (code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.handlePauseModalNav({ dy: 0, dx: 0, pressA: false, pressB: true, pressStart: false });
      }
      return;
    }

    if (this.modalMode === 'match_rules') {
      if (code === 'ArrowUp' || code === 'KeyW') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMatchRulesModalNav({ dy: -1, dx: 0, pressA: false, pressB: false, pressStart: false });
        return;
      }
      if (code === 'ArrowDown' || code === 'KeyS') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMatchRulesModalNav({ dy: 1, dx: 0, pressA: false, pressB: false, pressStart: false });
        return;
      }
      if (code === 'ArrowLeft' || code === 'KeyA') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMatchRulesModalNav({ dy: 0, dx: -1, pressA: false, pressB: false, pressStart: false });
        return;
      }
      if (code === 'ArrowRight' || code === 'KeyD') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMatchRulesModalNav({ dy: 0, dx: 1, pressA: false, pressB: false, pressStart: false });
        return;
      }
      if (code === 'Enter' || code === 'Space') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMatchRulesModalNav({ dy: 0, dx: 0, pressA: true, pressB: false, pressStart: false });
        return;
      }
      if (code === 'Escape' || code === 'KeyO') {
        e.preventDefault();
        e.stopPropagation();
        this.handleMatchRulesModalNav({ dy: 0, dx: 0, pressA: false, pressB: true, pressStart: false });
      }
      return;
    }

    if (this.modalMode === 'movelist') {
      if (code === 'ArrowUp' || code === 'KeyW') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMoveListModalNav({ dy: -1, pressA: false, pressB: false, pressX: false, pressY: false, pressLB: false, pressRB: false, pressStart: false });
        return;
      }
      if (code === 'ArrowDown' || code === 'KeyS') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMoveListModalNav({ dy: 1, pressA: false, pressB: false, pressX: false, pressY: false, pressLB: false, pressRB: false, pressStart: false });
        return;
      }
      if (code === 'KeyQ' || code === 'BracketLeft' || code === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMoveListModalNav({ dy: 0, pressA: false, pressB: false, pressX: false, pressY: false, pressLB: true, pressRB: false, pressStart: false });
        return;
      }
      if (code === 'KeyE' || code === 'BracketRight' || code === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMoveListModalNav({ dy: 0, pressA: false, pressB: false, pressX: false, pressY: false, pressLB: false, pressRB: true, pressStart: false });
        return;
      }
      if (code === 'Enter' || code === 'Space' || code === 'KeyR') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMoveListModalNav({ dy: 0, pressA: true, pressB: false, pressX: false, pressY: false, pressLB: false, pressRB: false, pressStart: false });
        return;
      }
      if (code === 'KeyX') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMoveListModalNav({ dy: 0, pressA: false, pressB: false, pressX: true, pressY: false, pressLB: false, pressRB: false, pressStart: false });
        return;
      }
      if (code === 'KeyY' || code === 'KeyP') {
        e.preventDefault();
        e.stopPropagation();
        this.audio.unlock();
        this.handleMoveListModalNav({ dy: 0, pressA: false, pressB: false, pressX: false, pressY: true, pressLB: false, pressRB: false, pressStart: false });
        return;
      }
      if (code === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.handleMoveListModalNav({ dy: 0, pressA: false, pressB: true, pressX: false, pressY: false, pressLB: false, pressRB: false, pressStart: false });
      }
      return;
    }

    if (code === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.handleModalBackAction();
    }
  };

  /** Release Xbox Edge hardware video decoders & canvas GPU backing stores before replacing DOM. */
  private releaseUiLayerMedia(container: HTMLElement): void {
    const videos = container.querySelectorAll('video');
    for (let i = 0; i < videos.length; i++) {
      const v = videos[i];
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch {
        // ignore
      }
    }
    const canvases = container.querySelectorAll('canvas');
    for (let i = 0; i < canvases.length; i++) {
      const c = canvases[i];
      if (c.width !== 0 || c.height !== 0) {
        c.width = 0;
        c.height = 0;
      }
    }
  }

  public showLoadingScreen(
    message = '正在載入角色與場地素材…',
    progressPct = 0,
    opts?: { subtitle?: string; onEnterNow?: () => void; onRetry?: () => void }
  ): void {
    this.stopTests();
    this.releaseUiLayerMedia(this.uiLayer);
    this.uiLayer.classList.remove('hidden');
    this.battleHud.classList.add('hidden');
    this.touchControls.classList.add('hidden');
    const clamped = Math.max(0, Math.min(100, Math.round(progressPct)));
    this.uiLayer.innerHTML = `
      <div class="ui-screen arcade-arena-bg loading-screen-root">
        <div class="loading-card">
          <div class="loading-brand">${escapeHtml(GAME_CONFIG.title)}</div>
          <div class="loading-title">LOADING... <span id="loading-pct">${clamped}%</span></div>
          <div class="loading-bar-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${clamped}">
            <div class="loading-bar-fill" id="loading-bar-fill" style="width:${clamped}%"></div>
          </div>
          <div class="loading-msg" id="loading-msg">${message}</div>
          ${opts?.subtitle ? `<div class="loading-sub" id="loading-sub">${opts.subtitle}</div>` : '<div class="loading-sub" id="loading-sub">首次載入將檢查最新遊戲素材，請稍候…</div>'}
          <div class="loading-actions hidden" id="loading-actions">
            <button id="loading-btn-enter" class="btn btn-primary btn-sm" type="button">直接進入選單</button>
            <button id="loading-btn-retry" class="btn btn-sm" type="button">重新整理</button>
          </div>
        </div>
      </div>
    `;
    const enterBtn = this.uiLayer.querySelector<HTMLButtonElement>('#loading-btn-enter');
    const retryBtn = this.uiLayer.querySelector<HTMLButtonElement>('#loading-btn-retry');
    if (enterBtn && opts?.onEnterNow) enterBtn.addEventListener('click', opts.onEnterNow);
    if (retryBtn) {
      retryBtn.addEventListener('click', () => {
        if (opts?.onRetry) opts.onRetry();
        else window.location.reload();
      });
    }
  }

  public updateLoadingProgress(message: string, progressPct: number): void {
    const clamped = Math.max(0, Math.min(100, Math.round(progressPct)));
    const fill = this.uiLayer.querySelector<HTMLElement>('#loading-bar-fill');
    const pctEl = this.uiLayer.querySelector<HTMLElement>('#loading-pct');
    const msgEl = this.uiLayer.querySelector<HTMLElement>('#loading-msg');
    const track = this.uiLayer.querySelector<HTMLElement>('.loading-bar-track');
    if (fill) fill.style.width = `${clamped}%`;
    if (pctEl) pctEl.textContent = `${clamped}%`;
    if (msgEl) msgEl.textContent = message;
    if (track) track.setAttribute('aria-valuenow', String(clamped));
  }

  public revealLoadingActions(subMessage?: string): void {
    const actions = this.uiLayer.querySelector<HTMLElement>('#loading-actions');
    const subEl = this.uiLayer.querySelector<HTMLElement>('#loading-sub');
    if (actions) actions.classList.remove('hidden');
    if (subEl && subMessage) subEl.textContent = subMessage;
  }

  public refreshBattlePortraits(world: FightWorld): void {
    const [p1, p2] = world.fighters;
    const c1 = (this.p1PortraitCanvas =
      (document.getElementById('hud-p1-portrait') as HTMLCanvasElement) ?? this.p1PortraitCanvas);
    const c2 = (this.p2PortraitCanvas =
      (document.getElementById('hud-p2-portrait') as HTMLCanvasElement) ?? this.p2PortraitCanvas);
    this.drawPortraitToCanvas(c1, p1.characterId, p1.useAltColor, false);
    this.drawPortraitToCanvas(c2, p2.characterId, p2.useAltColor, false);
  }

  public closeModalIfOpen(): void {
    this.stopMovePreviewLoop();
    this.releaseUiLayerMedia(this.modalContent);
    if (this.modal.open) {
      this.modal.close();
    }
    this.modal.classList.remove('modal-pause', 'modal-movelist', 'modal-match-rules');
  }

  private stageThumbCache = new Map<string, HTMLImageElement>();
  private readonly heroThumbCache = new Map<string, HTMLImageElement>();

  private drawPortraitToCanvas(
    canvas: HTMLCanvasElement | null,
    charId: CharacterId,
    useAltColor: boolean,
    preferCard = false
  ): void {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const rawSrc =
      preferCard && !useAltColor
        ? spriteAtlas.getCardPortraitCanvas(charId) ?? spriteAtlas.getPortraitCanvas(charId, false)
        : spriteAtlas.getPortraitCanvas(charId, useAltColor) ?? spriteAtlas.getCardPortraitCanvas(charId);
    const src = rawSrc && rawSrc.width > 0 && rawSrc.height > 0 ? rawSrc : null;

    if (src) {
      ctx.drawImage(src, 0, 0, src.width, src.height, 0, 0, canvas.width, canvas.height);
      return;
    }

    const meta = charMeta(charId);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = Math.max(2, canvas.width * 0.04);
    ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
    ctx.fillStyle = meta.color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${Math.round(canvas.height * 0.34)}px sans-serif`;
    ctx.fillText(meta.zhName.slice(0, 2), canvas.width / 2, canvas.height / 2);

    // Fast fallback: load the hero art on its own, with retry, so portraits never stay blank
    const heroUrl = packRegistry.getFighterVisuals(charId)?.heroArtUrl;
    if (!heroUrl) return;
    const drawHeroCover = (img: HTMLImageElement) => {
      if (!canvas.isConnected || img.naturalWidth <= 0 || img.naturalHeight <= 0) return;
      const atlasCandidate =
        preferCard && !useAltColor
          ? spriteAtlas.getCardPortraitCanvas(charId) ?? spriteAtlas.getPortraitCanvas(charId, false)
          : spriteAtlas.getPortraitCanvas(charId, useAltColor) ?? spriteAtlas.getCardPortraitCanvas(charId);
      const atlasNow =
        atlasCandidate && atlasCandidate.width > 0 && atlasCandidate.height > 0 ? atlasCandidate : null;
      const c2 = canvas.getContext('2d');
      if (!c2) return;
      c2.clearRect(0, 0, canvas.width, canvas.height);
      if (atlasNow) {
        c2.imageSmoothingEnabled = false;
        c2.drawImage(atlasNow, 0, 0, atlasNow.width, atlasNow.height, 0, 0, canvas.width, canvas.height);
        return;
      }
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const sx = Math.max(0, Math.floor((img.naturalWidth - side) * 0.5));
      const sy = Math.max(0, Math.floor((img.naturalHeight - side) * 0.08));
      c2.imageSmoothingEnabled = true;
      c2.drawImage(img, sx, sy, side, side, 0, 0, canvas.width, canvas.height);
    };

    const cached = this.heroThumbCache.get(heroUrl);
    if (cached && cached.complete && cached.naturalWidth > 0) {
      drawHeroCover(cached);
      return;
    }

    const loadHeroWithRetry = (attempt: number) => {
      const img = new Image();
      img.decoding = 'async';
      img.addEventListener(
        'load',
        () => {
          this.heroThumbCache.set(heroUrl, img);
          drawHeroCover(img);
        },
        { once: true }
      );
      img.addEventListener(
        'error',
        () => {
          if (attempt < 2 && canvas.isConnected) {
            window.setTimeout(() => loadHeroWithRetry(attempt + 1), 600 * (attempt + 1));
          }
        },
        { once: true }
      );
      img.src = attempt === 0 ? heroUrl : `${heroUrl}?retry=${attempt}`;
      if (attempt === 0) this.heroThumbCache.set(heroUrl, img);
    };
    if (cached && !cached.complete) {
      cached.addEventListener('load', () => drawHeroCover(cached), { once: true });
      return;
    }
    loadHeroWithRetry(0);
  }

  private getHeroArtUrl(charId: CharacterId): string {
    return packRegistry.getFighterVisuals(charId)?.heroArtUrl ?? BLANK_IMAGE;
  }

  /** Saved or configured ids can name content that is not installed; fall back to what the packs really provide. */
  private repairSelection(sel: AppSelection): void {
    const fighters = packRegistry.getFighterOrder();
    const stages = packRegistry.getStageOrder();
    const assists = packRegistry.getAssistOrder();
    if (!fighters.includes(sel.p1Char)) sel.p1Char = fighters[0] ?? '';
    if (!fighters.includes(sel.p2Char)) sel.p2Char = fighters[1] ?? fighters[0] ?? '';
    if (!stages.includes(sel.stageId)) sel.stageId = stages[0] ?? '';
    if (!assists.includes(sel.p1Assist)) sel.p1Assist = assists[0] ?? '';
    if (!assists.includes(sel.p2Assist)) sel.p2Assist = assists[1] ?? assists[0] ?? '';
  }

  private hasPlayableContent(): boolean {
    return packRegistry.getFighterOrder().length > 0 && packRegistry.getStageOrder().length > 0;
  }

  private syncBossSelection(sel: AppSelection): void {
    if (sel.mode !== '1p_cpu' || sel.p2Char !== packRegistry.getBossFighterId()) {
      sel.isBoss = false;
    }
  }

  private getCharName(charId: CharacterId): string {
    return (
      packRegistry.getFighterSpec(charId)?.name ??
      packRegistry.getFighterUiMeta(charId)?.zhName ??
      charId
    );
  }

  private stepCharGrid(current: CharacterId, dx: number, dy: number): CharacterId {
    const order = packRegistry.getFighterOrder();
    const idx = Math.max(0, order.indexOf(current));
    if (dy !== 0) {
      const cols = 5;
      const rows = Math.ceil(order.length / cols);
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const nextRow = (row + dy + rows) % rows;
      const target = Math.min(order.length - 1, nextRow * cols + col);
      return order[target];
    }
    if (dx !== 0) {
      return order[(idx + dx + order.length) % order.length];
    }
    return current;
  }

  private getStageName(stageId: StageId): string {
    return (
      packRegistry.getStageSelectInfo(stageId)?.name ??
      stageId
    );
  }

  private stepStageGrid(current: StageId, dx: number, dy: number): StageId {
    const order = packRegistry.getStageOrder();
    const idx = Math.max(0, order.indexOf(current));
    if (dx !== 0) {
      return order[(idx + order.length + dx) % order.length];
    }
    if (dy !== 0) {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const rows = Math.max(1, Math.ceil(order.length / 4));
      const nextRow = (row + rows + dy) % rows;
      const targetIdx = Math.min(order.length - 1, nextRow * 4 + col);
      return order[targetIdx];
    }
    return current;
  }

  private stepAssistGrid(current: AssistId, dx: number, dy: number): AssistId {
    const order = packRegistry.getAssistOrder();
    const idx = Math.max(0, order.indexOf(current));
    if (dx !== 0) {
      return order[(idx + order.length + dx) % order.length];
    }
    if (dy !== 0) {
      const cols = 4;
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const rows = Math.max(1, Math.ceil(order.length / cols));
      const nextRow = (row + rows + dy) % rows;
      const targetIdx = Math.min(order.length - 1, nextRow * cols + col);
      return order[targetIdx];
    }
    return current;
  }

  private drawAssistBadgeFallback(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    assistId: AssistId,
    isMirror: boolean
  ): void {
    const meta = assistMeta(assistId);
    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, meta.bg1);
    grad.addColorStop(1, meta.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle radial spotlight
    const rad = ctx.createRadialGradient(w * 0.5, h * 0.42, 2, w * 0.5, h * 0.42, w * 0.58);
    rad.addColorStop(0, `${meta.color}55`);
    rad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);

    // Diagonal speed sheen
    ctx.save();
    ctx.strokeStyle = `${meta.color}38`;
    ctx.lineWidth = Math.max(1.5, w * 0.04);
    ctx.beginPath();
    ctx.moveTo(w * 0.12, h);
    ctx.lineTo(w * 0.55, 0);
    ctx.moveTo(w * 0.45, h);
    ctx.lineTo(w * 0.88, 0);
    ctx.stroke();
    ctx.restore();

    // Crisp inner border
    ctx.strokeStyle = isMirror ? '#38bdf8' : meta.color;
    ctx.lineWidth = Math.max(2, Math.round(w * 0.045));
    ctx.strokeRect(1.5, 1.5, w - 3, h - 3);

    // Emblem glyph
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const showLabel = w >= 64;
    const emblemSize = Math.round(h * (showLabel ? 0.42 : 0.56));
    ctx.font = `900 ${emblemSize}px "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(meta.emblem, w / 2, showLabel ? h * 0.4 : h * 0.52);

    if (showLabel) {
      ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
      ctx.fillRect(4, h * 0.72, w - 8, h * 0.22);
      ctx.fillStyle = meta.color;
      ctx.font = `900 ${Math.max(10, Math.round(h * 0.14))}px sans-serif`;
      ctx.fillText(meta.shortName, w / 2, h * 0.835);
    }
  }

  private drawAssistPortraitToCanvas(
    canvas: HTMLCanvasElement | null,
    assistId: AssistId,
    isMirror = false
  ): void {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const paint = (img: HTMLImageElement | null) => {
      if (!canvas.isConnected) return;
      const c2 = canvas.getContext('2d');
      if (!c2) return;
      c2.clearRect(0, 0, canvas.width, canvas.height);
      if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
        c2.save();
        c2.imageSmoothingEnabled = false;
        if (isMirror) {
          c2.filter = 'hue-rotate(155deg) saturate(1.15)';
        }
        c2.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, 0, 0, canvas.width, canvas.height);
        c2.restore();
      } else {
        this.drawAssistBadgeFallback(c2, canvas.width, canvas.height, assistId, isMirror);
      }
    };

    const cached = this.assistPortraitCache.get(assistId);
    if (cached) {
      if (cached.status === 'ok') {
        paint(cached.img);
      } else if (cached.status === 'missing') {
        paint(null);
      } else {
        paint(null);
        cached.waiters.push(() => paint(cached.status === 'ok' ? cached.img : null));
      }
      return;
    }

    // Draw high-craft badge immediately so UI is instant with zero flicker
    paint(null);
    const img = new Image();
    const entry: { status: 'loading' | 'ok' | 'missing'; img: HTMLImageElement; waiters: Array<() => void> } = {
      status: 'loading',
      img,
      waiters: [() => paint(entry.status === 'ok' ? img : null)],
    };
    this.assistPortraitCache.set(assistId, entry);
    img.addEventListener(
      'load',
      () => {
        entry.status = 'ok';
        for (const fn of entry.waiters) fn();
        entry.waiters.length = 0;
      },
      { once: true }
    );
    img.addEventListener(
      'error',
      () => {
        entry.status = 'missing';
        entry.waiters.length = 0;
      },
      { once: true }
    );
    img.src = assistMeta(assistId).portraitUrl;
  }

  private renderAssistMoveCardHtml(
    move: AssistMoveDef,
    idx: number,
    assistId: AssistId,
    isDirectional: boolean
  ): string {
    const kindMap: Record<AssistMoveDef['kind'], { label: string; cls: string }> = {
      melee: { label: '近戰', cls: 'k-melee' },
      projectile: { label: '飛道', cls: 'k-proj' },
      antiair: { label: '對空', cls: 'k-aa' },
      buff: { label: '回復', cls: 'k-buff' },
    };
    const kind = kindMap[move.kind];
    const dirHints: readonly ['N/↓', '→', '←'] = ['N/↓', '→', '←'];
    const slotKey = isDirectional ? (move.inputHint ?? dirHints[idx] ?? String(idx + 1)) : String(idx + 1);
    const roleTag = move.roleTag ?? assistMeta(assistId).slotRoles[idx] ?? kind.label;
    const guardBadge =
      move.kind === 'buff'
        ? `<span class="as-attr-chip buff">+${move.healHp ?? 45}HP</span>`
        : `<span class="as-attr-chip g-${move.guardLevel.toLowerCase()}">${
            move.guardLevel === 'M' ? '中段 M' : move.guardLevel === 'L' ? '下段 L' : '上段 H'
          }</span>`;
    const extras: string[] = [];
    if (move.armorHits && move.armorHits > 0) extras.push('<span class="as-attr-chip armor">霸體</span>');
    if (move.lowProfile) extras.push('<span class="as-attr-chip low">低姿</span>');
    if (move.onHit === 'wallBounce') extras.push('<span class="as-attr-chip spec">彈牆</span>');
    else if (move.onHit === 'groundBounce') extras.push('<span class="as-attr-chip spec">彈地</span>');
    else if (move.onHit === 'launch') extras.push('<span class="as-attr-chip spec">浮空</span>');

    return `
      <div class="as-move-row">
        <span class="as-move-idx ${isDirectional ? 'is-dir' : ''}">${slotKey}</span>
        <span class="as-move-name">${move.name}</span>
        <span class="as-move-tags">
          <span class="as-kind-chip ${kind.cls}">${roleTag}</span>
          ${guardBadge}
          ${extras.join('')}
        </span>
      </div>
    `;
  }

  private drawStageThumbCanvas(canvas: HTMLCanvasElement | null, stageId: StageId): void {
    if (!canvas) return;
    const url = packRegistry.getStageThumbUrl(stageId) ?? '';
    const renderImg = (img: HTMLImageElement) => {
      if (!canvas.isConnected) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, img.width, img.height, 0, 0, canvas.width, canvas.height);
    };

    const cached = this.stageThumbCache.get(url);
    if (cached) {
      if (cached.complete && cached.naturalWidth > 0) {
        renderImg(cached);
      } else {
        cached.addEventListener('load', () => renderImg(cached), { once: true });
      }
      return;
    }

    const img = new Image();
    this.stageThumbCache.set(url, img);
    img.addEventListener('load', () => renderImg(img), { once: true });
    img.src = url;
  }

  public renderTitle(sel: AppSelection): void {
    this.repairSelection(sel);
    this.stopTests();
    this.lastSelection = sel;
    this.currentScreen = 'title';
    this.callbacks.onScreenChange('title');
    this.audio.playBgm('title');
    this.battleHud.classList.add('hidden');
    this.touchControls.classList.add('hidden');
    this.uiLayer.classList.remove('hidden');

    const gpCount = this.input.connectedGamepads.length;
    const logo = splitTitle(GAME_CONFIG.title);
    this.releaseUiLayerMedia(this.uiLayer);
    this.uiLayer.innerHTML = `
      <div class="ui-screen sf-title-screen">
        <canvas id="title-bg-canvas" class="sf-title-bg-canvas" width="1280" height="720" aria-hidden="true"></canvas>
        <div class="sf-title-topbar">
          <span class="pill-badge arcade-mode-pill">ARCADE EX · 2.5D PIXEL FIGHTER</span>
          <div class="arcade-side-bar right">
            <span class="pill-badge" style="border-color:#38bdf8;">
              <span class="gp-dot ${gpCount > 0 ? 'connected' : ''}"></span>
              ${gpCount > 0 ? `手把 ×${gpCount}` : 'KB / XBOX / TOUCH'}
            </span>
            <button id="title-fullscreen-btn" class="btn btn-sm" type="button" title="切換全螢幕">⛶ 全螢幕</button>
            <button id="title-mute-btn" class="btn btn-sm" type="button">
              ${this.audio.settings.muted ? '🔇' : '🔊'}
            </button>
          </div>
        </div>

        <div class="sf-title-center">
          <div class="uf-logo-emblem">
            <div class="uf-logo-burst" aria-hidden="true"></div>
            <div class="uf-logo-kicker">${escapeHtml(GAME_CONFIG.subtitle)}</div>
            <div class="uf-logo-row">
              <h1 class="uf-main-logo" data-text="${escapeHtml(logo.main)}">${escapeHtml(logo.main)}</h1>
              ${logo.hasEx ? '<span class="uf-ex-badge">EX</span>' : ''}
            </div>
          </div>

          <nav class="ui-vertical-menu" aria-label="主選單">
            <button class="ui-vmenu-item ${this.titleCursorIdx === 0 ? 'active' : ''}" data-title-idx="0" data-mode="1p_cpu" type="button">
              <span class="vmenu-cursor">▶</span>
              <span class="vmenu-en">1P ARCADE</span>
              <span class="vmenu-zh">單人街機對決 CPU</span>
            </button>
            <button class="ui-vmenu-item ${this.titleCursorIdx === 1 ? 'active' : ''}" data-title-idx="1" data-mode="2p_local" type="button">
              <span class="vmenu-cursor">▶</span>
              <span class="vmenu-en">2P VERSUS</span>
              <span class="vmenu-zh">雙人同機對戰</span>
            </button>
            <button class="ui-vmenu-item ${this.titleCursorIdx === 2 ? 'active' : ''}" data-title-idx="2" data-mode="training" type="button">
              <span class="vmenu-cursor">▶</span>
              <span class="vmenu-en">TRAINING</span>
              <span class="vmenu-zh">招式練習與判定框</span>
            </button>
            <button class="ui-vmenu-item ${this.titleCursorIdx === 3 ? 'active' : ''}" data-title-idx="3" id="btn-open-settings" type="button">
              <span class="vmenu-cursor">▶</span>
              <span class="vmenu-en">OPTIONS</span>
              <span class="vmenu-zh">按鍵 / 手把與 6+6 測試</span>
            </button>
            <button class="ui-vmenu-item ${this.titleCursorIdx === 4 ? 'active' : ''}" data-title-idx="4" id="btn-open-movelist" type="button">
              <span class="vmenu-cursor">▶</span>
              <span class="vmenu-en">COMMAND LIST</span>
              <span class="vmenu-zh">全角色招式出招表</span>
            </button>
          </nav>
        </div>

        <div class="sf-title-footer">
          ${this.hasPlayableContent() ? '' : `<span class="title-empty-hint">${NO_CONTENT_HINT}</span>`}
          <span class="sf-insert-coin">CREDIT 99 &nbsp;·&nbsp; ↑↓ 選擇 / ENTER 確認</span>
          ${GAME_CONFIG.studio ? `<span class="title-studio">${escapeHtml(GAME_CONFIG.studio)}</span>` : ''}
        </div>
      </div>
    `;

    this.uiLayer.querySelectorAll<HTMLButtonElement>('.ui-vmenu-item').forEach((btn, idx) => {
      btn.addEventListener('mouseenter', () => {
        this.titleCursorIdx = idx;
        this.uiLayer.querySelectorAll<HTMLButtonElement>('.ui-vmenu-item').forEach((b, i) => {
          b.classList.toggle('active', i === idx);
        });
      });
    });

    this.uiLayer.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        if (!this.hasPlayableContent()) {
          this.audio.playSfx('ui_cancel');
          this.showToast(NO_CONTENT_HINT);
          return;
        }
        this.audio.playSfx('ui_confirm');
        const mode = btn.dataset.mode as GameMode;
        sel.mode = mode;
        this.syncBossSelection(sel);
        this.input.refreshGamepads();
        if (mode === '2p_local') {
          this.input.autoAssignDevices(true);
        } else {
          this.input.autoAssignDevices(false);
          this.input.settings.p2Device = 'cpu';
          saveControlSettings(this.input.settings);
        }
        this.renderCharSelect(sel);
      });
    });

    this.uiLayer.querySelector('#btn-open-settings')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      this.renderSettings(sel);
    });

    this.uiLayer.querySelector('#btn-open-movelist')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      this.openMoveListModal(false);
    });

    this.uiLayer.querySelector('#title-fullscreen-btn')?.addEventListener('click', () => {
      this.audio.unlock();
      this.toggleFullscreen();
    });
    this.uiLayer.querySelector('#title-mute-btn')?.addEventListener('click', (e) => {
      this.audio.unlock();
      const muted = this.audio.toggleMute();
      (e.currentTarget as HTMLButtonElement).textContent = muted ? '🔇' : '🔊';
      this.btnMute.textContent = muted ? '🔇' : '🔊';
    });

    this.startTitleBgAnimation();
  }

  private startTitleBgAnimation(): void {
    const canvas = this.uiLayer.querySelector('#title-bg-canvas') as HTMLCanvasElement | null;
    const ctx = canvas?.getContext('2d') ?? null;
    if (!canvas || !ctx) return;

    // Pre-bake vertical fighter Ki/energy aura pillars (zero per-frame gradient allocation)
    const makeAuraPillar = (core: string, mid: string, outer: string) => {
      const c = document.createElement('canvas');
      c.width = 260;
      c.height = 360;
      const gctx = c.getContext('2d');
      if (gctx) {
        gctx.save();
        gctx.translate(130, 340);
        gctx.scale(1, 2.35);
        const g = gctx.createRadialGradient(0, -52, 8, 0, -52, 118);
        g.addColorStop(0, core);
        g.addColorStop(0.38, mid);
        g.addColorStop(0.75, outer);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        gctx.fillStyle = g;
        gctx.fillRect(-130, -220, 260, 240);
        gctx.restore();
      }
      return c;
    };

    const cyanAura = makeAuraPillar(
      'rgba(224, 242, 254, 0.72)',
      'rgba(56, 189, 248, 0.44)',
      'rgba(37, 99, 235, 0.14)',
    );
    const flameAura = makeAuraPillar(
      'rgba(254, 240, 138, 0.75)',
      'rgba(249, 115, 22, 0.48)',
      'rgba(220, 38, 38, 0.16)',
    );

    // Pre-bake roaring bottom fire bed gradient (drawn once)
    const fireBed = document.createElement('canvas');
    fireBed.width = 1280;
    fireBed.height = 240;
    const fctx = fireBed.getContext('2d');
    if (fctx) {
      const fg = fctx.createLinearGradient(0, 0, 0, 240);
      fg.addColorStop(0, 'rgba(234, 88, 12, 0)');
      fg.addColorStop(0.45, 'rgba(220, 38, 38, 0.28)');
      fg.addColorStop(0.78, 'rgba(249, 115, 22, 0.56)');
      fg.addColorStop(1, 'rgba(254, 215, 102, 0.78)');
      fctx.fillStyle = fg;
      fctx.fillRect(0, 0, 1280, 240);
    }

    // Pre-bake dark vignette overlay once (zero per-frame gradient allocation)
    const vignette = document.createElement('canvas');
    vignette.width = 1280;
    vignette.height = 720;
    const vctx = vignette.getContext('2d');
    if (vctx) {
      const rg = vctx.createRadialGradient(640, 330, 120, 640, 360, 740);
      rg.addColorStop(0, 'rgba(5, 9, 22, 0.34)');
      rg.addColorStop(0.55, 'rgba(5, 9, 22, 0.55)');
      rg.addColorStop(1, 'rgba(3, 6, 16, 0.86)');
      vctx.fillStyle = rg;
      vctx.fillRect(0, 0, 1280, 720);

      const lg = vctx.createLinearGradient(0, 0, 0, 720);
      lg.addColorStop(0, 'rgba(4, 7, 18, 0.65)');
      lg.addColorStop(0.24, 'rgba(4, 7, 18, 0.14)');
      lg.addColorStop(0.76, 'rgba(4, 7, 18, 0.22)');
      lg.addColorStop(1, 'rgba(3, 6, 15, 0.78)');
      vctx.fillStyle = lg;
      vctx.fillRect(0, 0, 1280, 720);
    }

    // Showcase scenes come from whatever the active packs provide
    const roster = packRegistry.getFighterOrder();
    const stages = packRegistry.getStageOrder();
    const SCENES = Array.from({ length: Math.max(1, Math.min(6, Math.max(stages.length, Math.ceil(roster.length / 2)))) }, (_, i) => ({
      stageId: stages[i % Math.max(1, stages.length)] as StageId | undefined,
      left: roster[(i * 2) % Math.max(1, roster.length)] as CharacterId | undefined,
      right: roster[(i * 2 + 1) % Math.max(1, roster.length)] as CharacterId | undefined,
      leftPose: i % 2 === 0 ? 'M7' : 'M9',
      rightPose: i % 2 === 0 ? 'M8' : 'M7',
    }));

    // Fixed 84-particle zero-GC sharp fire spark + horizontal energy streak pool
    const S_COUNT = 56;
    const sx = new Float32Array(S_COUNT);
    const sy = new Float32Array(S_COUNT);
    const svx = new Float32Array(S_COUNT);
    const svy = new Float32Array(S_COUNT);
    const slen = new Float32Array(S_COUNT);
    const skind = new Uint8Array(S_COUNT);
    for (let i = 0; i < S_COUNT; i++) {
      sx[i] = (i * 173) % 1280;
      sy[i] = 440 + ((i * 71) % 290);
      svx[i] = ((i % 7) - 3) * 1.15;
      svy[i] = -(4.2 + (i % 5) * 1.6);
      slen[i] = 12 + (i % 4) * 7;
      skind[i] = i % 3;
    }

    const K_COUNT = 24;
    const kx = new Float32Array(K_COUNT);
    const ky = new Float32Array(K_COUNT);
    const kvx = new Float32Array(K_COUNT);
    const klen = new Float32Array(K_COUNT);
    const kdir = new Int8Array(K_COUNT);
    for (let i = 0; i < K_COUNT; i++) {
      kdir[i] = i % 2 === 0 ? 1 : -1;
      kx[i] = (i * 199) % 1280;
      ky[i] = 75 + ((i * 53) % 540);
      kvx[i] = kdir[i] * (11 + (i % 5) * 3.5);
      klen[i] = 46 + (i % 4) * 28;
    }

    const SCENE_LEN = 360;
    let tick = 0;

    // Deterministic jagged lightning segment builder (zero array allocation)
    const drawLightningBolt = (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      seed: number,
      outerColor: string,
      coreWidth: number,
      jitter: number,
    ) => {
      const segs = 7;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      for (let s = 1; s < segs; s++) {
        const t = s / segs;
        const hash = Math.sin(seed * 12.9898 + s * 78.233) * 43758.5453;
        const n = hash - Math.floor(hash) - 0.5;
        const ox = x0 + (x1 - x0) * t + n * jitter;
        const oy = y0 + (y1 - y0) * t + (Math.cos(seed * 7.1 + s * 4.3) - 0.5) * jitter * 0.45;
        ctx.lineTo(ox, oy);
      }
      ctx.lineTo(x1, y1);

      ctx.strokeStyle = outerColor;
      ctx.lineWidth = coreWidth * 3.6;
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = coreWidth;
      ctx.stroke();
    };

    const renderFrame = () => {
      if (this.currentScreen !== 'title' || !canvas.isConnected) return;
      tick++;

      const sceneIdx = Math.floor(tick / SCENE_LEN) % SCENES.length;
      const localT = tick % SCENE_LEN;
      const scene = SCENES[sceneIdx];
      const camX = Math.round(160 + Math.sin((localT / SCENE_LEN) * Math.PI * 2 - Math.PI / 2) * 140);

      // 1. Live 2.5D Pixel Stage Background (rendered cleanly at 2x HD without any HUD)
      ctx.save();
      ctx.setTransform(2, 0, 0, 2, 0, 0);
      ctx.imageSmoothingEnabled = false;
      if (scene.stageId) {
        stageRenderer2D.renderBackground(ctx, scene.stageId, camX, 0);
        stageRenderer2D.renderFloor(ctx, scene.stageId, camX, 0);
      } else {
        ctx.fillStyle = '#0b1020';
        ctx.fillRect(0, 0, 640, 360);
      }
      ctx.restore();

      // 2. Center Cinematic Vignette & Base Contrast
      ctx.drawImage(vignette, 0, 0);

      // 3. Roaring Bottom Fire Floor + Layered Flame Tongues (behind fighters)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = 0.85;
      ctx.drawImage(fireBed, 0, 480);

      // Animated rising jagged flame plumes along the bottom floor
      const flameLayers = 2;
      for (let layer = 0; layer < flameLayers; layer++) {
        ctx.fillStyle = layer === 0 ? 'rgba(239, 68, 68, 0.24)' : 'rgba(251, 146, 60, 0.28)';
        ctx.beginPath();
        ctx.moveTo(0, 720);
        const step = 40;
        const speed = layer === 0 ? 0.14 : 0.21;
        const baseHeight = layer === 0 ? 115 : 68;
        for (let x = 0; x <= 1280; x += step) {
          const wave =
            Math.sin(x * 0.018 + tick * speed + layer * 2.1) * 26 +
            Math.cos(x * 0.041 - tick * (speed * 1.4)) * 18;
          const peak = 720 - baseHeight - Math.abs(wave);
          ctx.lineTo(x, peak);
        }
        ctx.lineTo(1280, 720);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();

      // 4. Animated Left & Right Fighters with Surging Ki / Flame Energy Auras
      const isActionBurst = localT > 105 && localT < 250;
      const leftState = isActionBurst ? scene.leftPose : 'IDLE';
      const rightState = isActionBurst ? scene.rightPose : 'IDLE';
      const frameStep = Math.floor(tick / 6);
      const slideIn = Math.min(1, localT / 22);
      const slideEase = 1 - (1 - slideIn) * (1 - slideIn);
      const bobL = Math.round(Math.sin(tick * 0.11) * 4);
      const bobR = Math.round(Math.cos(tick * 0.11) * 4);

      const leftSprite = scene.left ? spriteAtlas.getFrameCanvas(scene.left, leftState, frameStep % 8, 8, false) : null;
      const rightSprite = scene.right ? spriteAtlas.getFrameCanvas(scene.right, rightState, frameStep % 8, 8, false) : null;

      const drawHeroFlank = (
        sprite: HTMLCanvasElement | null,
        baseX: number,
        baseY: number,
        facing: 1 | -1,
        auraImg: HTMLCanvasElement,
        wispColor: string,
        phase: number,
      ) => {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const flare = isActionBurst ? 1.08 + Math.sin(tick * 0.45 + phase) * 0.08 : 0.92 + Math.sin(tick * 0.25 + phase) * 0.05;
        ctx.globalAlpha = isActionBurst ? 0.9 : 0.68;
        ctx.drawImage(
          auraImg,
          baseX - 130 * flare,
          baseY - 340 * flare + 24,
          260 * flare,
          360 * flare,
        );

        // Rising sharp flame/Ki aura spikes around character silhouette
        ctx.fillStyle = wispColor;
        for (let k = 0; k < 5; k++) {
          const offset = (k - 2) * 34;
          const rise = ((tick * 4.5 + k * 42 + phase * 30) % 140) / 140;
          const wx = baseX + offset + Math.sin(tick * 0.2 + k) * 10;
          const wy = baseY - 25 - rise * 210;
          const h = 42 * (1 - rise * 0.55);
          ctx.beginPath();
          ctx.moveTo(wx, wy - h);
          ctx.lineTo(wx + 9, wy);
          ctx.lineTo(wx, wy + 14);
          ctx.lineTo(wx - 9, wy);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();

        if (!sprite) return;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.translate(baseX, baseY);
        ctx.scale(facing * 1.48, 1.48);
        ctx.drawImage(sprite, -120, -218, 240, 240);
        ctx.restore();
      };

      const leftX = Math.round(205 - (1 - slideEase) * 140 + (isActionBurst ? 20 : 0));
      const rightX = Math.round(1075 + (1 - slideEase) * 140 - (isActionBurst ? 20 : 0));
      drawHeroFlank(leftSprite, leftX, 628 + bobL, 1, cyanAura, 'rgba(56, 189, 248, 0.34)', 0);
      drawHeroFlank(rightSprite, rightX, 628 + bobR, -1, flameAura, 'rgba(251, 146, 60, 0.36)', 1.7);

      // 5. High-Speed Arcade Energy Streaks + Sharp Fire Sparks (Zero Bokeh Balls)
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';

      // Horizontal blazing energy streaks
      for (let i = 0; i < K_COUNT; i++) {
        kx[i] += kvx[i];
        if (kdir[i] > 0 && kx[i] - klen[i] > 1280) {
          kx[i] = -20;
          ky[i] = 60 + ((i * 83 + tick * 7) % 590);
        } else if (kdir[i] < 0 && kx[i] + klen[i] < 0) {
          kx[i] = 1300;
          ky[i] = 60 + ((i * 83 + tick * 7) % 590);
        }
        const x1 = kx[i];
        const x2 = kx[i] - klen[i] * kdir[i];
        ctx.strokeStyle =
          i % 3 === 0
            ? 'rgba(56, 189, 248, 0.48)'
            : i % 3 === 1
              ? 'rgba(250, 204, 21, 0.46)'
              : 'rgba(249, 115, 22, 0.44)';
        ctx.lineWidth = i % 2 === 0 ? 2.2 : 1.3;
        ctx.beginPath();
        ctx.moveTo(x1, ky[i]);
        ctx.lineTo(x2, ky[i]);
        ctx.stroke();
      }

      // Sharp rising fire embers & sparks
      for (let i = 0; i < S_COUNT; i++) {
        const vxNow = svx[i] + Math.sin(tick * 0.09 + i) * 0.85;
        sx[i] += vxNow;
        sy[i] += svy[i];
        if (sy[i] < -30) {
          sy[i] = 735;
          sx[i] = (i * 211 + tick * 23) % 1280;
        }
        if (sx[i] < -20) sx[i] += 1300;
        else if (sx[i] > 1300) sx[i] -= 1300;

        const tailScale = slen[i] / 6;
        ctx.strokeStyle =
          skind[i] === 0
            ? 'rgba(254, 240, 138, 0.88)'
            : skind[i] === 1
              ? 'rgba(249, 115, 22, 0.82)'
              : 'rgba(239, 68, 68, 0.78)';
        ctx.lineWidth = skind[i] === 0 ? 2.4 : 1.8;
        ctx.beginPath();
        ctx.moveTo(sx[i], sy[i]);
        ctx.lineTo(sx[i] - vxNow * tailScale, sy[i] - svy[i] * tailScale);
        ctx.stroke();
      }

      // 6. Crackling Lightning Bolts & Energy Shockwaves
      const boltPhase = tick % 90;
      if (boltPhase < 12 || (boltPhase >= 44 && boltPhase < 53)) {
        const seed = Math.floor(tick / 3);
        const boltAlpha = boltPhase < 12 ? 1 - boltPhase / 12 : 1 - (boltPhase - 44) / 9;
        ctx.globalAlpha = Math.max(0.25, boltAlpha);

        // Sky-to-flank electric lightning arcs
        drawLightningBolt(
          260 + ((seed * 37) % 140),
          0,
          leftX + 18,
          445,
          seed + 1,
          'rgba(56, 189, 248, 0.75)',
          2.1,
          46,
        );
        drawLightningBolt(
          1020 - ((seed * 41) % 140),
          0,
          rightX - 18,
          445,
          seed + 9,
          'rgba(250, 204, 21, 0.78)',
          2.1,
          46,
        );
        // Horizontal clash arc between aura zones
        if (boltPhase < 7) {
          drawLightningBolt(
            320,
            235,
            960,
            235,
            seed + 17,
            'rgba(249, 115, 22, 0.72)',
            1.8,
            38,
          );
        }
      }

      // Periodic shockwave burst behind title emblem
      const clashCycle = localT % 120;
      if (clashCycle < 16) {
        const p = clashCycle / 16;
        const alpha = (1 - p) * 0.62;
        ctx.globalAlpha = 1;
        ctx.strokeStyle = `rgba(251, 191, 36, ${alpha.toFixed(2)})`;
        ctx.lineWidth = 3.2 * (1 - p * 0.55);
        ctx.beginPath();
        ctx.arc(640, 200, 60 + p * 360, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

      // 7. Smooth dark crossfade between showcase scenes
      let fadeAlpha = 0;
      if (localT < 14) fadeAlpha = 1 - localT / 14;
      else if (localT > SCENE_LEN - 16) fadeAlpha = (localT - (SCENE_LEN - 16)) / 16;
      if (fadeAlpha > 0.01) {
        ctx.fillStyle = `rgba(4, 7, 18, ${(fadeAlpha * 0.82).toFixed(2)})`;
        ctx.fillRect(0, 0, 1280, 720);
      }

      this.titleBgRaf = requestAnimationFrame(renderFrame);
    };

    this.titleBgRaf = requestAnimationFrame(renderFrame);
  }

  private renderStatBarsHtml(charId: CharacterId, slotClass: 'p1' | 'p2'): string {
    const m = charMeta(charId);
    const realHp = packRegistry.getFighterSpec(charId)?.hp;
    const row = (label: string, val: number, readout: string) => {
      const pips = Array.from({ length: 6 }, (_, i) =>
        `<span class="stat-pip ${i < val ? `on ${slotClass}` : ''}"></span>`
      ).join('');
      return `<div class="stat-row"><span class="stat-label">${label}</span><div class="stat-pips">${pips}</div><span class="stat-val ${slotClass}">${readout}</span></div>`;
    };
    const hpText = typeof realHp === 'number' ? String(realHp) : `${m.hpBar}/6`;
    return `${row('HP', m.hpBar, hpText)}${row('SPD', m.spdBar, `${m.spdBar}/6`)}${row('ATK', m.atkBar, `${m.atkBar}/6`)}${row('TECH', m.techBar, `${m.techBar}/6`)}`;
  }

  private startCharSelectBgCanvas(): void {
    const canvas = this.uiLayer.querySelector('#cs-bg-canvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const PARTICLE_COUNT = 38;
    const px = new Float32Array(PARTICLE_COUNT);
    const py = new Float32Array(PARTICLE_COUNT);
    const pvy = new Float32Array(PARTICLE_COUNT);
    const pvx = new Float32Array(PARTICLE_COUNT);
    const psize = new Float32Array(PARTICLE_COUNT);
    const pkind = new Uint8Array(PARTICLE_COUNT);

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      px[i] = Math.random() * W;
      py[i] = Math.random() * H;
      pvy[i] = 0.45 + Math.random() * 1.45;
      pvx[i] = (Math.random() - 0.5) * 0.4;
      psize[i] = 1.5 + Math.random() * 3.0;
      pkind[i] = i % 3;
    }

    const leftGlow = ctx.createRadialGradient(W * 0.16, H * 0.62, 10, W * 0.16, H * 0.62, W * 0.48);
    leftGlow.addColorStop(0, 'rgba(239, 68, 68, 0.36)');
    leftGlow.addColorStop(0.5, 'rgba(249, 115, 22, 0.12)');
    leftGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');

    const rightGlow = ctx.createRadialGradient(W * 0.84, H * 0.62, 10, W * 0.84, H * 0.62, W * 0.48);
    rightGlow.addColorStop(0, 'rgba(56, 189, 248, 0.36)');
    rightGlow.addColorStop(0.5, 'rgba(99, 102, 241, 0.14)');
    rightGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');

    const centerGlow = ctx.createRadialGradient(W * 0.5, H * 0.58, 6, W * 0.5, H * 0.58, W * 0.24);
    centerGlow.addColorStop(0, 'rgba(250, 204, 21, 0.28)');
    centerGlow.addColorStop(0.55, 'rgba(236, 72, 153, 0.10)');
    centerGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');

    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#040814');
    bgGrad.addColorStop(0.48, '#0b1633');
    bgGrad.addColorStop(1, '#050814');

    let tick = 0;
    const render = () => {
      if (this.currentScreen !== 'char_select') {
        this.csBgRaf = 0;
        return;
      }
      tick++;

      // Base sky & breathing P1/P2 energy nebulae
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, W, H);

      const pulse = 0.78 + Math.sin(tick * 0.032) * 0.22;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = pulse;
      ctx.fillStyle = leftGlow;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 0.8 + Math.cos(tick * 0.028) * 0.2;
      ctx.fillStyle = rightGlow;
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 0.65 + Math.sin(tick * 0.055) * 0.35;
      ctx.fillStyle = centerGlow;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();

      // Subtle diagonal arcade speed beams drifting outward
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let b = 0; b < 6; b++) {
        const phase = ((tick * 1.4 + b * 170) % (W + 320)) - 160;
        const isLeft = b % 2 === 0;
        ctx.strokeStyle = isLeft ? 'rgba(248, 113, 113, 0.08)' : 'rgba(56, 189, 248, 0.08)';
        ctx.lineWidth = 2 + (b % 3) * 1.5;
        ctx.beginPath();
        ctx.moveTo(phase, 0);
        ctx.lineTo(phase - 130, H);
        ctx.stroke();
      }
      ctx.restore();

      // Scrolling 3D perspective neon cyber-grid floor
      const horizonY = H * 0.56;
      ctx.save();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
      ctx.lineWidth = 1;
      const scroll = (tick * 0.016) % 1;
      for (let r = 0; r < 10; r++) {
        const t = (r + scroll) / 10;
        const y = horizonY + t * t * (H - horizonY);
        ctx.globalAlpha = Math.min(0.6, t * 0.85);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      for (let c = -9; c <= 9; c++) {
        const topX = W * 0.5 + c * 22;
        const botX = W * 0.5 + c * 110;
        ctx.globalAlpha = c === 0 ? 0.38 : 0.14;
        ctx.strokeStyle = c < 0 ? 'rgba(248, 113, 113, 0.45)' : c > 0 ? 'rgba(56, 189, 248, 0.45)' : 'rgba(250, 204, 21, 0.55)';
        ctx.beginPath();
        ctx.moveTo(topX, horizonY);
        ctx.lineTo(botX, H);
        ctx.stroke();
      }
      ctx.restore();

      // Center VS energy clash vertical pulse line
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const seamAlpha = 0.28 + Math.sin(tick * 0.09) * 0.14;
      ctx.strokeStyle = `rgba(250, 204, 21, ${seamAlpha.toFixed(2)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(W * 0.5, horizonY - 190);
      ctx.lineTo(W * 0.5 + Math.sin(tick * 0.19) * 3, H);
      ctx.stroke();

      // Occasional lightning flick along center seam
      if (tick % 47 < 3) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        let lx = W * 0.5;
        ctx.moveTo(lx, 60);
        for (let sy = 100; sy < H; sy += 42) {
          lx = W * 0.5 + (Math.random() - 0.5) * 26;
          ctx.lineTo(lx, sy);
        }
        ctx.stroke();
      }
      ctx.restore();

      // Rising ember / energy particles
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        py[i] -= pvy[i];
        px[i] += pvx[i] + Math.sin(tick * 0.04 + i) * 0.18;
        if (py[i] < -8 || px[i] < -10 || px[i] > W + 10) {
          px[i] = Math.random() * W;
          py[i] = H + Math.random() * 14;
        }
        const alpha = Math.min(0.85, (py[i] / H) * 0.9 + 0.12);
        const s = psize[i];
        const kind = pkind[i];
        ctx.fillStyle =
          kind === 0
            ? `rgba(250, 204, 21, ${alpha.toFixed(2)})`
            : px[i] < W * 0.5
              ? `rgba(249, 115, 22, ${alpha.toFixed(2)})`
              : `rgba(56, 189, 248, ${alpha.toFixed(2)})`;
        ctx.fillRect(px[i], py[i], s, s);
      }
      ctx.restore();

      this.csBgRaf = requestAnimationFrame(render);
    };
    this.csBgRaf = requestAnimationFrame(render);
  }

  public renderCharSelect(sel: AppSelection): void {
    this.stopTests();
    if (this.currentScreen !== 'char_select') {
      this.charReady = [false, false];
      this.selectingSlot = 0;
    }
    this.syncBossSelection(sel);
    this.lastSelection = sel;
    this.currentScreen = 'char_select';
    this.callbacks.onScreenChange('char_select');
    this.audio.playBgm('menu');
    this.battleHud.classList.add('hidden');
    this.touchControls.classList.add('hidden');
    this.uiLayer.classList.remove('hidden');

    const gpCount = this.input.connectedGamepads.length;
    const modeLabel =
      sel.mode === '1p_cpu' ? 'ARCADE MODE' : sel.mode === '2p_local' ? 'VERSUS 2P' : 'TRAINING MODE';
    const isMirror = sel.p1Char === sel.p2Char;
    const bossId = packRegistry.getBossFighterId();
    const fighterOrder = packRegistry.getFighterOrder();
    const isBossActive = sel.mode === '1p_cpu' && sel.p2Char === bossId && Boolean(sel.isBoss);
    const p1Name = this.getCharName(sel.p1Char);
    const p2Name = this.getCharName(sel.p2Char);
    const p1Meta = charMeta(sel.p1Char);
    const p2Meta = charMeta(sel.p2Char);
    const stageName = this.getStageName(sel.stageId);

    this.releaseUiLayerMedia(this.uiLayer);
    this.uiLayer.innerHTML = `
      <div class="ui-screen arena-select-screen">
        <div class="cs-bg-vignette" aria-hidden="true"></div>
        <canvas id="cs-bg-canvas" class="cs-bg-canvas" width="960" height="540" aria-hidden="true"></canvas>
        <!-- Top Header -->
        <div class="arena-header">
          <div class="arcade-side-bar left">
            <button id="cs-back" class="btn btn-sm" type="button">← 返回</button>
            <button id="cs-rules" class="btn btn-sm btn-gold cs-rules-btn" type="button" title="手把按 Y / 鍵盤按 O 開啟對戰規則選單">⚙ 規則 [Y]</button>
            <span class="pill-badge arcade-mode-pill">${modeLabel}</span>
            <button id="cs-rounds" class="btn btn-sm" type="button">
              ${sel.roundsToWin === 1 ? '1戰決勝' : sel.roundsToWin === 2 ? 'BEST OF 3' : 'BEST OF 5'}
            </button>
            ${
              sel.mode === '1p_cpu'
                ? `<button id="cs-diff" class="btn btn-sm" type="button">CPU: ${
                    sel.cpuDifficulty === 'easy' ? '簡單' : sel.cpuDifficulty === 'normal' ? '普通' : '困難'
                  }</button>`
                : ''
            }
            <button id="cs-time" class="btn btn-sm" type="button">${sel.infiniteTime ? '⏱ ∞' : `⏱ ${sel.roundSeconds ?? 99}s`}</button>
            ${
              (sel.startingSuperBars ?? 0) !== 0 || (sel.startingMaxPct ?? 0) !== 0
                ? `<button id="cs-meter-badge" class="btn btn-sm cs-meter-badge" type="button" title="點擊調整開場氣量">⚡${
                    sel.startingSuperBars === 'infinite'
                      ? '無限氣'
                      : (sel.startingSuperBars ?? 0) > 0
                        ? `${sel.startingSuperBars}格`
                        : ''
                  }${
                    (sel.startingMaxPct ?? 0) > 0
                      ? `${(sel.startingSuperBars ?? 0) !== 0 ? '·' : ''}MAX ${sel.startingMaxPct}%`
                      : ''
                  }</button>`
                : ''
            }
          </div>

          <div class="arena-title-neon">PLAYER SELECT</div>

          <div class="arcade-side-bar right">
            ${
              sel.mode === '1p_cpu' && bossId
                ? `<button id="cs-boss-challenge" class="btn btn-sm btn-boss-challenge ${isBossActive ? 'active' : ''}" type="button" title="鎖定最終反派頭目${this.getCharName(bossId)}">👹 挑戰最終頭目：${this.getCharName(bossId)}</button>`
                : ''
            }
            <button id="cs-pick-p1" class="btn btn-sm ${this.selectingSlot === 0 ? 'btn-red' : ''}" type="button">🔴 選 1P</button>
            <button id="cs-pick-p2" class="btn btn-sm ${this.selectingSlot === 1 ? 'btn-primary' : ''}" type="button">🔵 選 ${sel.mode === '2p_local' ? '2P' : 'CPU'}</button>
            <span class="pill-badge" style="border-color:#475569;">
              <span class="gp-dot ${gpCount > 0 ? 'connected' : ''}"></span>
              ${
                sel.mode === '2p_local' && gpCount >= 2
                  ? 'GP1+GP2'
                  : gpCount > 0
                    ? `GP#${gpCount}`
                    : 'KB'
              }
            </span>
          </div>
        </div>

        <!-- Upper Roster Grid -->
        <div class="arena-roster-strip">
          ${fighterOrder.map((cid) => {
            const isP1 = sel.p1Char === cid;
            const isP2 = sel.p2Char === cid;
            const isBossChar = cid === bossId;
            const meta = charMeta(cid);
            const cls = isP1 && isP2 ? 'sel-both' : isP1 ? 'sel-p1' : isP2 ? 'sel-p2' : '';
            return `
              <button class="arena-face-cell ${meta.themeClass} ${cls} ${isBossChar ? 'is-boss-cell' : ''}" data-char="${cid}" type="button">
                <div class="cs-cell-bg-glow" aria-hidden="true"></div>
                ${isBossChar ? '<span class="cs-boss-tag">BOSS</span>' : ''}
                ${isP1 ? '<span class="cs-cursor-tag p1">1P</span>' : ''}
                ${isP2 ? `<span class="cs-cursor-tag p2">${sel.mode === '2p_local' ? '2P' : 'CPU'}</span>` : ''}
                <canvas class="arena-face-canvas" data-cell-char="${cid}" width="160" height="160"></canvas>
                <div class="arena-face-label">
                  <span>${this.getCharName(cid)}</span>
                </div>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Lower Split Hero Showcases -->
        <div class="arena-hero-stage">
          <!-- 1P Left Hero -->
          <div class="arena-hero-panel p1 ${p1Meta.themeClass} ${sel.mode === '2p_local' && this.charReady[0] ? 'is-ready' : ''}">
            <img class="arena-hero-art p1-art" src="${this.getHeroArtUrl(sel.p1Char)}" alt="${p1Name}" decoding="async" />
            <div class="arena-hero-aura-sweep" aria-hidden="true"></div>
            <div class="arena-hero-vignette p1" aria-hidden="true"></div>
            <div class="arena-hero-bg-fx" aria-hidden="true"></div>
            <div class="arena-watermark" aria-hidden="true">${p1Meta.enName}</div>

            <div class="arena-hero-hud p1">
              <div class="arena-hero-meta-top">
                <span class="cs-slot-badge p1">1P</span>
                ${sel.mode === '2p_local' && this.charReady[0] ? '<span class="cs-ready-badge">✓ READY!</span>' : `<span class="cs-role-pill">${p1Meta.role}</span>`}
              </div>
              <div class="arena-big-name p1">
                <span class="big-en">${p1Meta.enName}</span>
                <span class="big-zh">${p1Name}</span>
              </div>
              <div class="arena-hero-stats-wrap">
                <div class="cs-stats">${this.renderStatBarsHtml(sel.p1Char, 'p1')}</div>
                <div class="cs-skill-icons">
                  ${p1Meta.skills
                    .map(
                      (s) =>
                        `<div class="cs-skill-badge" title="${s.name}"><span>${s.icon}</span><small>${s.name}</small></div>`
                    )
                    .join('')}
                </div>
              </div>
            </div>
          </div>

          <!-- Center VS & Next Step Hub -->
          <div class="arena-vs-hub">
            <div class="arena-vs-emblem">VS</div>
            <div class="arena-stage-badge">STAGE: ${stageName}</div>
            <button id="cs-next-stage" class="btn btn-gold arcade-fight-cta" type="button" ${sel.mode === '2p_local' && !(this.charReady[0] && this.charReady[1]) ? 'disabled' : ''}>
              ${sel.mode === '2p_local' && !(this.charReady[0] && this.charReady[1]) ? '等待雙方確認...' : '選擇幫手 ➡'}
            </button>
          </div>

          <!-- 2P / CPU Right Hero -->
          <div class="arena-hero-panel p2 ${p2Meta.themeClass} ${sel.mode === '2p_local' && this.charReady[1] ? 'is-ready' : ''}">
            <img class="arena-hero-art p2-art ${isMirror ? 'is-mirror' : ''}" src="${this.getHeroArtUrl(sel.p2Char)}" alt="${p2Name}" decoding="async" />
            <div class="arena-hero-aura-sweep" aria-hidden="true"></div>
            <div class="arena-hero-vignette p2" aria-hidden="true"></div>
            <div class="arena-hero-bg-fx" aria-hidden="true"></div>
            <div class="arena-watermark" aria-hidden="true">${p2Meta.enName}</div>

            <div class="arena-hero-hud p2">
              <div class="arena-hero-meta-top">
                ${
                  sel.mode === '2p_local' && this.charReady[1]
                    ? '<span class="cs-ready-badge">✓ READY!</span>'
                    : isBossActive
                      ? '<span class="cs-boss-pill">👹 FINAL BOSS</span>'
                      : `<span class="cs-role-pill">${isMirror ? '⚡ 異色版' : p2Meta.role}</span>`
                }
                <span class="cs-slot-badge p2">${isBossActive ? 'BOSS' : sel.mode === '2p_local' ? '2P' : 'CPU'}</span>
              </div>
              <div class="arena-big-name p2">
                <span class="big-en">${p2Meta.enName}</span>
                <span class="big-zh">${p2Name}</span>
              </div>
              <div class="arena-hero-stats-wrap">
                <div class="cs-stats">${this.renderStatBarsHtml(sel.p2Char, 'p2')}</div>
                <div class="cs-skill-icons">
                  ${p2Meta.skills
                    .map(
                      (s) =>
                        `<div class="cs-skill-badge" title="${s.name}"><span>${s.icon}</span><small>${s.name}</small></div>`
                    )
                    .join('')}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="arcade-bottom-chrome cs-bottom-bar">
          <div class="arcade-legend">
            <span class="leg-btn leg-a">A</span><span>選角</span>
            <span class="leg-btn leg-b">B</span><span>返回</span>
            <span class="leg-btn leg-x">X</span><span>切換 1P/2P (Tab)</span>
            <span class="leg-sep">|</span>
            <span>↑↓←→ 選角 · Enter 確認並前往選幫手</span>
          </div>
          <div style="font-size:clamp(9px,1.1cqw,11px);color:#93c5fd;font-weight:800;">
            STEP 1 / 3 · ${p1Name} VS ${p2Name}
          </div>
        </div>
      </div>
    `;

    // Paint crisp bust portraits onto roster cells (lower hero panels render bespoke HD key art)
    this.uiLayer.querySelectorAll<HTMLCanvasElement>('[data-cell-char]').forEach((c) => {
      const cid = c.dataset.cellChar as CharacterId;
      this.drawPortraitToCanvas(c, cid, false, true);
    });

    this.uiLayer.querySelector('#cs-back')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_cancel');
      this.renderTitle(sel);
    });

    this.uiLayer.querySelector('#cs-pick-p1')?.addEventListener('click', () => {
      this.selectingSlot = 0;
      this.charReady[0] = false;
      this.audio.playSfx('ui_move');
      this.renderCharSelect(sel);
    });
    this.uiLayer.querySelector('#cs-pick-p2')?.addEventListener('click', () => {
      this.selectingSlot = 1;
      this.charReady[1] = false;
      this.audio.playSfx('ui_move');
      this.renderCharSelect(sel);
    });

    this.uiLayer.querySelector('#cs-boss-challenge')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      sel.mode = '1p_cpu';
      sel.p2Char = packRegistry.getBossFighterId();
      sel.isBoss = true;
      this.selectingSlot = 0;
      this.renderCharSelect(sel);
    });

    this.uiLayer.querySelectorAll<HTMLButtonElement>('[data-char]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playSfx('ui_confirm');
        const cid = btn.dataset.char as CharacterId;
        if (this.selectingSlot === 0) {
          sel.p1Char = cid;
          if (sel.mode === '2p_local') {
            this.charReady[0] = true;
            if (!this.charReady[1]) this.selectingSlot = 1;
          } else {
            this.selectingSlot = 1;
          }
        } else {
          sel.p2Char = cid;
          if (sel.mode === '2p_local') {
            this.charReady[1] = true;
            if (!this.charReady[0]) this.selectingSlot = 0;
          }
        }
        this.syncBossSelection(sel);
        this.renderCharSelect(sel);
      });
    });

    this.uiLayer.querySelector('#cs-rules')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      this.openMatchRulesModal(sel);
    });

    this.uiLayer.querySelector('#cs-meter-badge')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      this.openMatchRulesModal(sel);
    });

    this.uiLayer.querySelector('#cs-rounds')?.addEventListener('click', () => {
      this.audio.playSfx('ui_move');
      sel.roundsToWin = sel.roundsToWin === 2 ? 3 : sel.roundsToWin === 3 ? 1 : 2;
      saveMatchRulesPrefs(sel);
      this.renderCharSelect(sel);
    });

    this.uiLayer.querySelector('#cs-diff')?.addEventListener('click', () => {
      this.audio.playSfx('ui_move');
      const order: CpuDifficulty[] = ['easy', 'normal', 'hard'];
      sel.cpuDifficulty = order[(order.indexOf(sel.cpuDifficulty) + 1) % order.length];
      saveMatchRulesPrefs(sel);
      this.renderCharSelect(sel);
    });

    this.uiLayer.querySelector('#cs-time')?.addEventListener('click', () => {
      this.audio.playSfx('ui_move');
      if (!sel.infiniteTime && (sel.roundSeconds ?? 99) === 99) {
        sel.roundSeconds = 60;
        sel.infiniteTime = false;
      } else if (!sel.infiniteTime && sel.roundSeconds === 60) {
        sel.roundSeconds = 99;
        sel.infiniteTime = true;
      } else {
        sel.roundSeconds = 99;
        sel.infiniteTime = false;
      }
      saveMatchRulesPrefs(sel);
      this.renderCharSelect(sel);
    });

    this.uiLayer.querySelector('#cs-next-stage')?.addEventListener('click', () => {
      if (sel.mode === '2p_local' && !(this.charReady[0] && this.charReady[1])) {
        this.audio.playSfx('ui_cancel');
        return;
      }
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      this.renderAssistSelect(sel);
    });

    this.startCharSelectBgCanvas();
  }

  public renderAssistSelect(sel: AppSelection): void {
    if (packRegistry.getAssistOrder().length === 0) {
      // Partners are optional: skip this step in whichever direction the player is going
      if (this.currentScreen === 'stage_select') this.renderCharSelect(sel);
      else this.renderStageSelect(sel);
      return;
    }
    this.stopTests();
    if (this.currentScreen !== 'assist_select') {
      this.assistReady = [false, false];
      this.assistSelectingSlot = 0;
    }
    this.lastSelection = sel;
    this.currentScreen = 'assist_select';
    this.callbacks.onScreenChange('assist_select');
    this.audio.playBgm('menu');
    this.battleHud.classList.add('hidden');
    this.touchControls.classList.add('hidden');
    this.uiLayer.classList.remove('hidden');

    const gpCount = this.input.connectedGamepads.length;
    const p1CharName = this.getCharName(sel.p1Char);
    const p2CharName = this.getCharName(sel.p2Char);
    const p1CharMeta = charMeta(sel.p1Char);
    const p2CharMeta = charMeta(sel.p2Char);
    const p1Spec = getAssistSpec(sel.p1Assist);
    const p2Spec = getAssistSpec(sel.p2Assist);
    const p1Meta = assistMeta(sel.p1Assist);
    const p2Meta = assistMeta(sel.p2Assist);
    const isMirrorAssist = sel.p1Assist === sel.p2Assist;
    const p1CdSec = (p1Spec.cooldownTicks / SIM_HZ).toFixed(1);
    const p2CdSec = (p2Spec.cooldownTicks / SIM_HZ).toFixed(1);
    const p2Tag = sel.mode === '2p_local' ? '2P' : 'CPU';
    const isDirectional = (sel.assistControlMode ?? 'directional') === 'directional';
    const p1RoleSummary = p1Spec.roleSummary ?? p1Meta.roleBadge;
    const p2RoleSummary = p2Spec.roleSummary ?? p2Meta.roleBadge;

    this.releaseUiLayerMedia(this.uiLayer);
    this.uiLayer.innerHTML = `
      <div class="ui-screen arena-select-screen assist-select-screen">
        <!-- Top Header -->
        <div class="arena-header">
          <div class="arcade-side-bar left">
            <button id="as-back" class="btn btn-sm" type="button">← 回選角</button>
            <span class="pill-badge arcade-mode-pill">STEP 2 / 3 · PARTNER</span>
            <button id="as-mode-toggle" class="btn btn-sm ${isDirectional ? 'btn-primary' : ''}" type="button" title="切換方向指定出招或派對隨機模式">
              ${isDirectional ? '🎯 方向指定' : '🎲 派對隨機'}
            </button>
          </div>

          <div class="arena-title-neon as-title-neon">ASSIST SELECT</div>

          <div class="arcade-side-bar right">
            ${
              sel.mode !== '2p_local'
                ? `<button id="as-rand-p2" class="btn btn-sm" type="button" title="隨機更換對手幫手">🎲 隨機${p2Tag}幫手</button>`
                : ''
            }
            <button id="as-pick-p1" class="btn btn-sm ${this.assistSelectingSlot === 0 ? 'btn-red' : ''}" type="button">🔴 選 1P 幫手</button>
            <button id="as-pick-p2" class="btn btn-sm ${this.assistSelectingSlot === 1 ? 'btn-primary' : ''}" type="button">🔵 選 ${p2Tag} 幫手</button>
            <span class="pill-badge" style="border-color:#475569;">
              <span class="gp-dot ${gpCount > 0 ? 'connected' : ''}"></span>
              ${
                sel.mode === '2p_local' && gpCount >= 2
                  ? 'GP1+GP2'
                  : gpCount > 0
                    ? `GP#${gpCount}`
                    : 'KB'
              }
            </span>
          </div>
        </div>

        <!-- Upper Assist Roster Strip -->
        <div class="assist-roster-strip">
          ${packRegistry.getAssistOrder().map((aid) => {
            const spec = getAssistSpec(aid);
            const meta = assistMeta(aid);
            const isP1 = sel.p1Assist === aid;
            const isP2 = sel.p2Assist === aid;
            const cls = isP1 && isP2 ? 'sel-both' : isP1 ? 'sel-p1' : isP2 ? 'sel-p2' : '';
            const cdSec = (spec.cooldownTicks / SIM_HZ).toFixed(0);
            return `
              <button class="assist-face-cell ${cls}" data-assist="${aid}" style="--assist-accent:${meta.color};--assist-bg1:${meta.bg1};--assist-bg2:${meta.bg2};" type="button">
                ${isP1 ? '<span class="cs-cursor-tag p1">1P</span>' : ''}
                ${isP2 ? `<span class="cs-cursor-tag p2">${p2Tag}</span>` : ''}
                <span class="assist-cd-pill">${cdSec}s</span>
                <canvas class="assist-face-canvas" data-assist-cell="${aid}" width="128" height="128"></canvas>
                <div class="assist-face-label">
                  <span>${meta.shortName}</span>
                </div>
                <div class="assist-face-role">${spec.roleSummary ?? meta.roleBadge}</div>
              </button>
            `;
          }).join('')}
        </div>

        <!-- Lower Dual-Partner Showcase (Main Character + Assist + 3 Random Moves) -->
        <div class="arena-hero-stage assist-hero-stage">
          <!-- 1P Dual Partner Panel -->
          <div class="arena-hero-panel p1 ${p1CharMeta.themeClass} assist-partner-panel ${sel.mode === '2p_local' && this.assistReady[0] ? 'is-ready' : ''}" style="--assist-accent:${p1Meta.color};">
            <img class="arena-hero-art p1-art assist-bg-hero" src="${this.getHeroArtUrl(sel.p1Char)}" alt="${p1CharName}" decoding="async" />
            <div class="arena-hero-vignette p1" aria-hidden="true"></div>
            <div class="arena-watermark" aria-hidden="true">${p1Meta.enName}</div>

            <div class="assist-panel-body p1">
              <div class="arena-hero-meta-top">
                <span class="cs-slot-badge p1">1P 搭檔</span>
                ${
                  sel.mode === '2p_local' && this.assistReady[0]
                    ? '<span class="cs-ready-badge">✓ READY!</span>'
                    : `<span class="as-cd-badge">CD ${p1CdSec}s · ${p1Meta.tierLabel}</span>`
                }
              </div>

              <div class="as-duo-header">
                <div class="as-duo-portrait p1">
                  <canvas id="as-p1-portrait" width="96" height="96"></canvas>
                </div>
                <div class="as-duo-titles">
                  <div class="as-duo-pair">主角色 <strong>${p1CharName}</strong> ＋ <span class="as-role-tag">${p1RoleSummary}</span></div>
                  <div class="as-duo-name">${p1Spec.name}</div>
                  <div class="as-duo-sub">${p1Spec.title}</div>
                </div>
              </div>

              <div class="as-moves-box">
                <div class="as-moves-caption">${
                  isDirectional
                    ? '🎯 方向指定（N/↓・→・← + T/LT）· 🛡️ 防禦中 →+幫手 (1氣) Guard Cancel'
                    : '🎲 派對隨機 3 選 1（不連抽 · 按 T/LT）· 🛡️ 防禦中 →+幫手 (1氣) Guard Cancel'
                }</div>
                ${p1Spec.moves.map((m, i) => this.renderAssistMoveCardHtml(m, i, sel.p1Assist, isDirectional)).join('')}
                <div class="as-move-row as-crossover-row">
                  <span class="as-move-idx">★</span>
                  <span class="as-move-name">合體大絕：${p1Spec.crossoverTitle}</span>
                  <span class="as-move-tags">
                    <span class="as-kind-chip k-crossover">CROSSOVER</span>
                    <span class="as-attr-chip armor">+${p1Spec.crossoverBonusDamage}</span>
                  </span>
                </div>
              </div>
            </div>
          </div>

          <!-- Center Partner Hub -->
          <div class="arena-vs-hub">
            <div class="arena-vs-emblem as-partner-emblem">PARTNER</div>
            <div class="arena-stage-badge">${p1Meta.shortName} &nbsp;⚡&nbsp; ${p2Meta.shortName}</div>
            <button id="as-next-stage" class="btn btn-gold arcade-fight-cta" type="button" ${sel.mode === '2p_local' && !(this.assistReady[0] && this.assistReady[1]) ? 'disabled' : ''}>
              ${sel.mode === '2p_local' && !(this.assistReady[0] && this.assistReady[1]) ? '等待雙方確認...' : '選擇場地 ➡'}
            </button>
          </div>

          <!-- 2P / CPU Dual Partner Panel -->
          <div class="arena-hero-panel p2 ${p2CharMeta.themeClass} assist-partner-panel ${sel.mode === '2p_local' && this.assistReady[1] ? 'is-ready' : ''}" style="--assist-accent:${p2Meta.color};">
            <img class="arena-hero-art p2-art assist-bg-hero" src="${this.getHeroArtUrl(sel.p2Char)}" alt="${p2CharName}" decoding="async" />
            <div class="arena-hero-vignette p2" aria-hidden="true"></div>
            <div class="arena-watermark" aria-hidden="true">${p2Meta.enName}</div>

            <div class="assist-panel-body p2">
              <div class="arena-hero-meta-top">
                ${
                  sel.mode === '2p_local' && this.assistReady[1]
                    ? '<span class="cs-ready-badge">✓ READY!</span>'
                    : `<span class="as-cd-badge">${isMirrorAssist ? '⚡ 鏡像搭檔 · ' : ''}CD ${p2CdSec}s</span>`
                }
                <span class="cs-slot-badge p2">${p2Tag} 搭檔</span>
              </div>

              <div class="as-duo-header p2">
                <div class="as-duo-titles p2">
                  <div class="as-duo-pair"><span class="as-role-tag">${p2RoleSummary}</span> ＋ 主角色 <strong>${p2CharName}</strong></div>
                  <div class="as-duo-name">${p2Spec.name}</div>
                  <div class="as-duo-sub">${p2Spec.title}</div>
                </div>
                <div class="as-duo-portrait p2">
                  <canvas id="as-p2-portrait" width="96" height="96"></canvas>
                </div>
              </div>

              <div class="as-moves-box">
                <div class="as-moves-caption">${
                  isDirectional
                    ? '🎯 方向指定（N/↓・→・← + [/Num8/LT）· 🛡️ 防禦中 →+幫手 (1氣)'
                    : '🎲 派對隨機 3 選 1（按 [/Num8/LT）· 🛡️ 防禦中 →+幫手 (1氣)'
                }</div>
                ${p2Spec.moves.map((m, i) => this.renderAssistMoveCardHtml(m, i, sel.p2Assist, isDirectional)).join('')}
                <div class="as-move-row as-crossover-row">
                  <span class="as-move-idx">★</span>
                  <span class="as-move-name">合體大絕：${p2Spec.crossoverTitle}</span>
                  <span class="as-move-tags">
                    <span class="as-kind-chip k-crossover">CROSSOVER</span>
                    <span class="as-attr-chip armor">+${p2Spec.crossoverBonusDamage}</span>
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="arcade-bottom-chrome cs-bottom-bar">
          <div class="arcade-legend">
            <span class="leg-btn leg-a">A</span><span>鎖定幫手</span>
            <span class="leg-btn leg-b">B</span><span>回選角</span>
            <span class="leg-btn leg-x">X</span><span>切換 1P/2P (Tab)</span>
            <span class="leg-sep">|</span>
            <span>呼叫幫手：P1 <strong>T</strong> · P2 <strong>[ / Num8</strong> · Xbox <strong>LT</strong>（大絕中按可觸發合體連攜！）</span>
          </div>
          <div style="font-size:clamp(9px,1.1cqw,11px);color:#fde047;font-weight:800;">
            STEP 2 / 3 · ${p1CharName}+${p1Meta.shortName} VS ${p2CharName}+${p2Meta.shortName}
          </div>
        </div>
      </div>
    `;

    // Paint assist portraits (with automatic graceful badge fallback if PNG not ready yet)
    this.uiLayer.querySelectorAll<HTMLCanvasElement>('[data-assist-cell]').forEach((c) => {
      const aid = c.dataset.assistCell as AssistId;
      this.drawAssistPortraitToCanvas(c, aid, false);
    });
    this.drawAssistPortraitToCanvas(
      this.uiLayer.querySelector<HTMLCanvasElement>('#as-p1-portrait'),
      sel.p1Assist,
      false
    );
    this.drawAssistPortraitToCanvas(
      this.uiLayer.querySelector<HTMLCanvasElement>('#as-p2-portrait'),
      sel.p2Assist,
      isMirrorAssist
    );

    this.uiLayer.querySelector('#as-back')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_cancel');
      this.renderCharSelect(sel);
    });

    this.uiLayer.querySelector('#as-mode-toggle')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      sel.assistControlMode = (sel.assistControlMode ?? 'directional') === 'directional' ? 'random' : 'directional';
      this.renderAssistSelect(sel);
    });

    this.uiLayer.querySelector('#as-pick-p1')?.addEventListener('click', () => {
      this.assistSelectingSlot = 0;
      this.assistReady[0] = false;
      this.audio.playSfx('ui_move');
      this.renderAssistSelect(sel);
    });
    this.uiLayer.querySelector('#as-pick-p2')?.addEventListener('click', () => {
      this.assistSelectingSlot = 1;
      this.assistReady[1] = false;
      this.audio.playSfx('ui_move');
      this.renderAssistSelect(sel);
    });
    this.uiLayer.querySelector('#as-rand-p2')?.addEventListener('click', () => {
      this.audio.unlock();
      const pool = packRegistry.getAssistOrder().filter((id) => id !== sel.p2Assist);
      sel.p2Assist = pool[Math.floor(Math.random() * pool.length)] ?? sel.p2Assist;
      this.audio.playSfx('ui_move');
      this.renderAssistSelect(sel);
    });

    this.uiLayer.querySelectorAll<HTMLButtonElement>('[data-assist]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playSfx('ui_confirm');
        const aid = btn.dataset.assist as AssistId;
        if (this.assistSelectingSlot === 0) {
          sel.p1Assist = aid;
          if (sel.mode === '2p_local') {
            this.assistReady[0] = true;
            if (!this.assistReady[1]) this.assistSelectingSlot = 1;
          } else {
            this.assistReady[0] = true;
            this.assistSelectingSlot = 1;
          }
        } else {
          sel.p2Assist = aid;
          if (sel.mode === '2p_local') {
            this.assistReady[1] = true;
            if (!this.assistReady[0]) this.assistSelectingSlot = 0;
          } else {
            this.assistReady[1] = true;
          }
        }
        if (sel.mode === '2p_local' && this.assistReady[0] && this.assistReady[1]) {
          this.renderStageSelect(sel);
        } else {
          this.renderAssistSelect(sel);
        }
      });
    });

    this.uiLayer.querySelector('#as-next-stage')?.addEventListener('click', () => {
      if (sel.mode === '2p_local' && !(this.assistReady[0] && this.assistReady[1])) {
        this.audio.playSfx('ui_cancel');
        return;
      }
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      this.renderStageSelect(sel);
    });
  }

  public renderStageSelect(sel: AppSelection): void {
    this.stopTests();
    this.lastSelection = sel;
    this.currentScreen = 'stage_select';
    this.callbacks.onScreenChange('stage_select');
    this.audio.playBgm('menu');
    this.battleHud.classList.add('hidden');
    this.touchControls.classList.add('hidden');
    this.uiLayer.classList.remove('hidden');

    const stageOrder = packRegistry.getStageOrder();
    const p1Name = this.getCharName(sel.p1Char);
    const p2Name = this.getCharName(sel.p2Char);
    const selectedStageName = this.getStageName(sel.stageId);
    const selectedThumb = packRegistry.getStageThumbUrl(sel.stageId) ?? '';
    const bgStyle = `background-image:url('${selectedThumb}');background-position:center;background-size:cover;`;

    this.releaseUiLayerMedia(this.uiLayer);
    this.uiLayer.innerHTML = `
      <div class="ui-screen stage-select-screen">
        <div class="stage-ambient-bg" style="${bgStyle}"></div>
        <div class="ui-arcade-header">
          <div class="arcade-side-bar left">
            <button id="ss-back" class="btn btn-sm" type="button">← 回選幫手</button>
            <span class="pill-badge arcade-mode-pill">STEP 3 / 3</span>
          </div>
          <div class="cs-title-plate">
            <div class="cs-title-en">STAGE SELECT</div>
            <div class="cs-title-zh">選擇對戰舞台 (${stageOrder.length} STAGES)</div>
          </div>
          <div class="arcade-side-bar right">
            <div class="pill-badge" style="border-color:#fde047;">
              🔴 ${p1Name}${partnerTag(sel.p1Assist)} &nbsp;VS&nbsp; 🔵 ${p2Name}${partnerTag(sel.p2Assist)}${sel.mode === '1p_cpu' ? ' (CPU)' : ''}
            </div>
          </div>
        </div>

        <div class="stage-select-grid">
          ${stageOrder.map((sid) => {
            const stageName = this.getStageName(sid);
            const info = packRegistry.getStageSelectInfo(sid);
            const thumbUrl = packRegistry.getStageThumbUrl(sid) ?? '';
            const isSelected = sel.stageId === sid;
            const thumbHtml = `<img class="stage-card-thumb" src="${thumbUrl}" alt="${stageName}" style="width:100%;height:100%;object-fit:cover;display:block;" />`;
            return `
              <button class="stage-card-2d ${isSelected ? 'selected' : ''}" data-stage-card="${sid}" type="button" style="padding:5px;">
                <div class="stage-card-thumb-wrap">
                  ${thumbHtml}
                  ${isSelected ? '<span class="stage-selected-badge">SELECTED</span>' : ''}
                </div>
                <div class="stage-card-meta" style="padding-top:4px;">
                  <div class="stage-card-title-row">
                    <span class="stage-card-name" style="font-size:12px;">${stageName}</span>
                    <span class="stage-card-eng" style="font-size:9px;">${info?.badge ?? ''}</span>
                  </div>
                  <div class="stage-card-desc" style="font-size:10px;line-height:1.25;">${info?.desc ?? ''}</div>
                </div>
              </button>
            `;
          }).join('')}
        </div>

        <div class="arcade-bottom-chrome cs-bottom-bar">
          <div class="arcade-legend">
            <span class="leg-btn leg-a">A</span><span>開戰</span>
            <span class="leg-btn leg-b">B</span><span>回選幫手</span>
            <span class="leg-sep">|</span>
            <span>已選舞台：<strong style="color:#fde047;">${selectedStageName}</strong>（↑↓←→ 切換 · 雙擊或 Enter 開戰）</span>
          </div>
          <button id="ss-fight-btn" class="btn btn-gold arcade-fight-cta" type="button">
            🔥 開戰 FIGHT! ⚔️
          </button>
        </div>
      </div>
    `;

    this.uiLayer.querySelectorAll<HTMLCanvasElement>('[data-stage-thumb]').forEach((c) => {
      const sid = c.dataset.stageThumb as StageId;
      this.drawStageThumbCanvas(c, sid);
    });

    this.uiLayer.querySelector('#ss-back')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_cancel');
      this.renderAssistSelect(sel);
    });

    this.uiLayer.querySelectorAll<HTMLButtonElement>('[data-stage-card]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.audio.unlock();
        this.audio.playSfx('ui_confirm');
        sel.stageId = btn.dataset.stageCard as StageId;
        this.renderStageSelect(sel);
      });
      btn.addEventListener('dblclick', () => {
        this.audio.unlock();
        this.audio.playSfx('ui_confirm');
        sel.stageId = btn.dataset.stageCard as StageId;
        this.renderVsSplash(sel);
      });
    });

    this.uiLayer.querySelector('#ss-fight-btn')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      this.renderVsSplash(sel);
    });
  }

  public renderVsSplash(sel: AppSelection): void {
    this.syncBossSelection(sel);
    this.stopTests();
    this.lastSelection = sel;
    this.currentScreen = 'vs_splash';
    this.callbacks.onScreenChange('vs_splash');
    this.battleHud.classList.add('hidden');
    this.touchControls.classList.add('hidden');
    this.uiLayer.classList.remove('hidden');

    const p1Name = this.getCharName(sel.p1Char);
    const p2Name = this.getCharName(sel.p2Char);
    const stageName = this.getStageName(sel.stageId);
    const stageInfo = packRegistry.getStageSelectInfo(sel.stageId);
    const useAlt2 = sel.p1Char === sel.p2Char;
    const isBossBattle = sel.mode === '1p_cpu' && sel.p2Char === packRegistry.getBossFighterId() && Boolean(sel.isBoss);

    const getVsTaunt = (cid: CharacterId): string =>
      packRegistry.getFighterVsTaunt(cid) ?? '';

    this.releaseUiLayerMedia(this.uiLayer);
    this.uiLayer.innerHTML = `
      <div class="ui-screen vs-splash-screen ${isBossBattle ? 'is-boss-vs' : ''}">
        <canvas id="vs-fire-canvas" class="vs-fire-canvas" width="960" height="540" aria-hidden="true"></canvas>
        <div class="vs-splash-top">
          <span class="pill-badge" style="border-color:#fde047;">${stageInfo?.badge ? `${stageInfo.badge} · ` : ''}${stageName}</span>
          ${isBossBattle ? '<span class="boss-banner-pill">👹 FINAL BOSS</span>' : ''}
        </div>
        <div class="vs-splash-main">
          <div class="vs-fighter-panel p1">
            <span class="vs-fighter-tag">1P CHALLENGER</span>
            <div class="vs-portrait-aura p1-aura">
              <canvas id="vs-p1-canvas" width="240" height="240"></canvas>
              ${sel.p1Assist ? `<div class="vs-assist-chip p1">
                <canvas id="vs-p1-assist-canvas" width="52" height="52"></canvas>
                <span>PARTNER<br/><strong>${assistMeta(sel.p1Assist).shortName}</strong></span>
              </div>` : ''}
            </div>
            <div class="vs-fighter-name">${p1Name}</div>
            <div class="vs-taunt-quote">${getVsTaunt(sel.p1Char)}</div>
          </div>
          <div class="vs-center-emblem">VS</div>
          <div class="vs-fighter-panel p2">
            <span class="vs-fighter-tag">${isBossBattle ? '👹 FINAL BOSS' : sel.mode === '1p_cpu' ? 'CPU RIVAL' : '2P RIVAL'}</span>
            <div class="vs-portrait-aura p2-aura">
              <canvas id="vs-p2-canvas" width="240" height="240"></canvas>
              ${sel.p2Assist ? `<div class="vs-assist-chip p2">
                <canvas id="vs-p2-assist-canvas" width="52" height="52"></canvas>
                <span>PARTNER<br/><strong>${assistMeta(sel.p2Assist).shortName}</strong></span>
              </div>` : ''}
            </div>
            <div class="vs-fighter-name">${p2Name}</div>
            <div class="vs-taunt-quote">${getVsTaunt(sel.p2Char)}</div>
          </div>
        </div>
        <div class="vs-splash-footer">
          <span>${sel.mode === 'training' ? 'TRAINING MODE' : `BEST OF ${sel.roundsToWin * 2 - 1}`}</span>
          <span>點擊畫面或按 ENTER / SPACE 立即開戰</span>
        </div>
      </div>
    `;

    this.audio.playVsAnnounce(sel.p1Char, sel.p2Char);

    const fireCanvas = this.uiLayer.querySelector('#vs-fire-canvas') as HTMLCanvasElement | null;
    const fCtx = fireCanvas?.getContext('2d') ?? null;
    const p1Canv = this.uiLayer.querySelector('#vs-p1-canvas') as HTMLCanvasElement | null;
    const p2Canv = this.uiLayer.querySelector('#vs-p2-canvas') as HTMLCanvasElement | null;
    this.drawAssistPortraitToCanvas(
      this.uiLayer.querySelector<HTMLCanvasElement>('#vs-p1-assist-canvas'),
      sel.p1Assist,
      false
    );
    this.drawAssistPortraitToCanvas(
      this.uiLayer.querySelector<HTMLCanvasElement>('#vs-p2-assist-canvas'),
      sel.p2Assist,
      sel.p1Assist === sel.p2Assist
    );

    const embers = Array.from({ length: 56 }, (_, i) => ({
      x: ((i * 73) % 960),
      y: 260 + ((i * 47) % 280),
      vx: ((i % 7) - 3) * 0.6,
      vy: -(2.2 + (i % 5) * 0.7),
      r: 3 + (i % 5) * 2.4,
      side: i < 28 ? 0 : 1,
    }));

    const makeEmberSprite = (c0: string, c1: string, c2: string) => {
      const c = document.createElement('canvas');
      c.width = 48;
      c.height = 48;
      const gctx = c.getContext('2d');
      if (gctx) {
        const grad = gctx.createRadialGradient(24, 24, 0, 24, 24, 24);
        grad.addColorStop(0, c0);
        grad.addColorStop(0.45, c1);
        grad.addColorStop(1, c2);
        gctx.fillStyle = grad;
        gctx.fillRect(0, 0, 48, 48);
      }
      return c;
    };
    const p1Ember = makeEmberSprite('rgba(254, 240, 138, 0.72)', 'rgba(239, 68, 68, 0.42)', 'rgba(239, 68, 68, 0)');
    const p2Ember = makeEmberSprite('rgba(224, 242, 254, 0.72)', 'rgba(59, 130, 246, 0.42)', 'rgba(59, 130, 246, 0)');

    let vsTick = 0;
    const renderVsFrame = () => {
      if (this.currentScreen !== 'vs_splash') return;
      vsTick++;

      if (fCtx && fireCanvas) {
        const w = fireCanvas.width;
        const h = fireCanvas.height;
        fCtx.clearRect(0, 0, w, h);

        // Dual side roaring flames behind P1 (Crimson/Gold) & P2 (Cobalt/Cyan) portraits
        fCtx.save();
        fCtx.globalCompositeOperation = 'lighter';
        for (const e of embers) {
          e.x += e.vx + Math.sin(vsTick * 0.09 + e.r) * 0.9;
          e.y += e.vy;
          if (e.y < 30) {
            e.y = h - 10;
            e.x = e.side === 0 ? 110 + ((vsTick * 29 + e.r * 17) % 250) : w - 110 - ((vsTick * 31 + e.r * 13) % 250);
          }
          const size = e.r * 9;
          fCtx.drawImage(e.side === 0 ? p1Ember : p2Ember, e.x - size / 2, e.y - size / 2, size, size);
        }

        // Center electric clash bolts
        if (vsTick % 3 === 0) {
          fCtx.strokeStyle = 'rgba(250, 204, 21, 0.8)';
          fCtx.lineWidth = 3;
          fCtx.beginPath();
          let bx = w / 2 + (Math.random() - 0.5) * 40;
          let by = h * 0.16;
          fCtx.moveTo(bx, by);
          for (let s = 0; s < 5; s++) {
            bx += (Math.random() - 0.5) * 58;
            by += h * 0.14;
            fCtx.lineTo(bx, by);
          }
          fCtx.stroke();
        }
        fCtx.restore();
      }

      // Animated fighter taunt poses (cycling INTRO_POSE sprites cleanly at ~5Hz)
      if (vsTick === 1 || vsTick % 12 === 0) {
        const poseIdx = Math.floor(vsTick / 12) % 4;
        const drawTaunt = (canv: HTMLCanvasElement | null, cid: CharacterId, alt: boolean, flip: boolean) => {
          if (!canv) return;
          const ctx = canv.getContext('2d');
          if (!ctx) return;
          const sprite =
            spriteAtlas.getFrameCanvas(cid, 'INTRO_POSE', poseIdx, 4, alt) ??
            spriteAtlas.getFullBodyPreviewCanvas(cid, alt) ??
            spriteAtlas.getPortraitCanvas(cid, alt);
          if (!sprite) return;
          ctx.clearRect(0, 0, canv.width, canv.height);
          ctx.save();
          ctx.imageSmoothingEnabled = false;
          if (flip) {
            ctx.translate(canv.width, 0);
            ctx.scale(-1, 1);
          }
          ctx.drawImage(sprite, 0, 0, sprite.width, sprite.height, 0, 0, canv.width, canv.height);
          ctx.restore();
        };
        drawTaunt(p1Canv, sel.p1Char, false, false);
        drawTaunt(p2Canv, sel.p2Char, useAlt2, true);
      }

      this.vsFireRaf = requestAnimationFrame(renderVsFrame);
    };
    this.vsFireRaf = requestAnimationFrame(renderVsFrame);

    let launched = false;
    const launchMatch = () => {
      if (launched || this.currentScreen !== 'vs_splash') return;
      launched = true;
      window.clearTimeout(this.vsSplashTimer);
      this.vsSplashTimer = 0;
      if (this.vsFireRaf) {
        cancelAnimationFrame(this.vsFireRaf);
        this.vsFireRaf = 0;
      }
      this.callbacks.onStartMatch();
    };

    this.uiLayer.querySelector('.vs-splash-screen')?.addEventListener('click', launchMatch);
    this.vsSplashTimer = window.setTimeout(launchMatch, 2400);
  }

  public renderSettings(sel: AppSelection): void {
    this.stopTests();
    this.lastSelection = sel;
    this.currentScreen = 'settings';
    this.callbacks.onScreenChange('settings');
    this.battleHud.classList.add('hidden');
    this.touchControls.classList.add('hidden');
    this.uiLayer.classList.remove('hidden');

    const cfg = this.input.settings;
    const renderKeyGrid = (slot: 0 | 1, keys: FightKeyBindings) =>
      KEY_LABELS.map(
        ({ key, label }) => `
        <div class="bind-row">
          <span>${label}</span>
          <button class="btn btn-sm" data-rebind="${slot}:${key}" type="button">
            ${
              this.rebindTarget?.slot === slot && this.rebindTarget.key === key
                ? '請按任意鍵...'
                : formatKeyCode(keys[key] ?? '')
            }
          </button>
        </div>`
      ).join('');

    const matrixKeys = [
      'KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyV', 'KeyB', 'KeyN', 'KeyR', 'KeyT', 'KeyE',
      'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
      'KeyU', 'ArrowI', 'KeyO', 'KeyJ', 'KeyK', 'KeyL', 'KeyP', 'BracketLeft', 'BracketRight',
      'Numpad4', 'Numpad5', 'Numpad6', 'Numpad1', 'Numpad2', 'Numpad3', 'Numpad7', 'Numpad8',
    ];

    this.releaseUiLayerMedia(this.uiLayer);
    this.uiLayer.innerHTML = `
      <div class="ui-screen">
        <div class="ui-header">
          <div style="display:flex;gap:8px;align-items:center;">
            <button id="set-back" class="btn btn-sm" type="button">← 返回標題</button>
            <span class="pill-badge">控制設定 · 6+6 防衝突與 Xbox 震動測試（幫手：P1 T / P2 [ Num8 / LT ｜ 翻滾：P1 左Shift / P2 右Shift Num0 / LS ｜ MAX 爆氣：P1 E / P2 ] / RS）</span>
          </div>
          <button id="set-reset" class="btn btn-sm btn-red" type="button">恢復預設鍵位</button>
        </div>

        <div class="settings-grid">
          <div class="panel-card">
            <h3>🔴 P1 裝置與鍵位（WASD + FGH / VBN / R投 / T幫手）</h3>
            <div class="bind-row">
              <span>輸入裝置</span>
              <select id="set-p1-dev" class="btn btn-sm">
                <option value="keyboard" ${cfg.p1Device === 'keyboard' ? 'selected' : ''}>鍵盤</option>
                <option value="gamepad0" ${cfg.p1Device === 'gamepad0' ? 'selected' : ''}>手把 #1</option>
                <option value="gamepad1" ${cfg.p1Device === 'gamepad1' ? 'selected' : ''}>手把 #2</option>
                <option value="touch" ${cfg.p1Device === 'touch' ? 'selected' : ''}>觸控</option>
              </select>
            </div>
            ${renderKeyGrid(0, cfg.p1Keys)}
          </div>

          <div class="panel-card">
            <h3>🔵 P2 裝置與鍵位（方向鍵 + UIO / JKL / P投 / [幫手・Num7/8）</h3>
            <div class="bind-row">
              <span>輸入裝置</span>
              <select id="set-p2-dev" class="btn btn-sm">
                <option value="keyboard" ${cfg.p2Device === 'keyboard' ? 'selected' : ''}>鍵盤</option>
                <option value="gamepad0" ${cfg.p2Device === 'gamepad0' ? 'selected' : ''}>手把 #1</option>
                <option value="gamepad1" ${cfg.p2Device === 'gamepad1' ? 'selected' : ''}>手把 #2</option>
                <option value="cpu" ${cfg.p2Device === 'cpu' ? 'selected' : ''}>CPU</option>
              </select>
            </div>
            ${renderKeyGrid(1, cfg.p2Keys)}
          </div>

          <div class="panel-card">
            <h3>🧪 雙人六鍵防衝突 (Ghosting) 與手把測試</h3>
            <div style="font-size:11px;color:#cbd5e1;">
              請同時壓住 P1 與 P2 多顆鍵，確認下方綠燈亮起無吞鍵（採用 <code>e.code</code> 隔離注音輸入法）：
            </div>
            <div id="live-key-matrix" style="display:flex;flex-wrap:wrap;gap:4px;">
              ${matrixKeys.map((c) => `<span class="key-chip" data-chip="${c}">${formatKeyCode(c)}</span>`).join('')}
            </div>
            <div id="live-key-count" style="font-size:11px;color:#38bdf8;">目前同時按下：0 鍵</div>

            <hr style="border-color:rgba(148,163,184,0.2);width:100%;" />
            <div id="live-gp-status" style="font-size:11px;color:#e2e8f0;">偵測手把中...</div>
            <button id="btn-test-rumble" class="btn btn-sm btn-gold" type="button">📳 測試 Xbox 手把震動</button>

            <label class="bind-row"><input id="chk-combo-assist" type="checkbox" ${cfg.comboAssist ? 'checked' : ''}/> 連段輔助（緩衝 8f → 12f）</label>
            <label class="bind-row"><input id="chk-rumble" type="checkbox" ${cfg.rumbleEnabled ? 'checked' : ''}/> 啟用命中手把震動</label>
            <label class="bind-row"><input id="chk-comeback" type="checkbox" ${sel.comebackMeterAid ? 'checked' : ''}/> 落敗方次回合 +500 氣槽補助</label>
            <div class="bind-row">
              <span>幫手出招模式</span>
              <select id="set-assist-mode" class="btn btn-sm">
                <option value="directional" ${(sel.assistControlMode ?? 'directional') === 'directional' ? 'selected' : ''}>方向指定</option>
                <option value="random" ${sel.assistControlMode === 'random' ? 'selected' : ''}>派對隨機</option>
              </select>
            </div>
            <div class="bind-row">
              <span>手機觸控面板</span>
              <select id="set-touch-mode" class="btn btn-sm">
                <option value="auto" ${cfg.showTouchControls === 'auto' ? 'selected' : ''}>自動偵測</option>
                <option value="always" ${cfg.showTouchControls === 'always' ? 'selected' : ''}>強制顯示</option>
                <option value="off" ${cfg.showTouchControls === 'off' ? 'selected' : ''}>關閉</option>
              </select>
            </div>
            <div class="bind-row">
              <span>觸控按鍵配置</span>
              <select id="set-touch-layout" class="btn btn-sm">
                <option value="modern" ${cfg.touchLayout !== 'classic' ? 'selected' : ''}>現代 4+1 鍵（推薦）</option>
                <option value="classic" ${cfg.touchLayout === 'classic' ? 'selected' : ''}>經典 6 鍵</option>
              </select>
            </div>
            <div class="bind-row">
              <span>VRAM 與圖集畫質</span>
              <select id="set-vram-preset" class="btn btn-sm">
                <option value="console_mobile" ${getActivePerformancePreset() === 'console_mobile' ? 'selected' : ''}>省記憶體 (112MB / 手機・Xbox)</option>
                <option value="desktop_hd" ${getActivePerformancePreset() === 'desktop_hd' ? 'selected' : ''}>桌面高畫質 (512MB)</option>
                <option value="unlimited" ${getActivePerformancePreset() === 'unlimited' ? 'selected' : ''}>無上限預載 (無限)</option>
              </select>
            </div>
          </div>
        </div>
      </div>
    `;

    this.uiLayer.querySelector('#set-back')?.addEventListener('click', () => {
      this.rebindTarget = null;
      this.audio.playSfx('ui_cancel');
      this.renderTitle(sel);
    });

    this.uiLayer.querySelector('#set-reset')?.addEventListener('click', () => {
      this.rebindTarget = null;
      this.input.settings = createDefaultControlSettings();
      saveControlSettings(this.input.settings);
      this.audio.playSfx('ui_confirm');
      this.renderSettings(sel);
    });

    this.uiLayer.querySelector('#set-p1-dev')?.addEventListener('change', (e) => {
      cfg.p1Device = (e.currentTarget as HTMLSelectElement).value as ControlDevice;
      saveControlSettings(cfg);
    });
    this.uiLayer.querySelector('#set-p2-dev')?.addEventListener('change', (e) => {
      cfg.p2Device = (e.currentTarget as HTMLSelectElement).value as ControlDevice;
      saveControlSettings(cfg);
    });
    this.uiLayer.querySelector('#set-assist-mode')?.addEventListener('change', (e) => {
      sel.assistControlMode = (e.currentTarget as HTMLSelectElement).value as 'directional' | 'random';
      this.audio.playSfx('ui_confirm');
    });
    this.uiLayer.querySelector('#set-touch-mode')?.addEventListener('change', (e) => {
      cfg.showTouchControls = (e.currentTarget as HTMLSelectElement).value as 'auto' | 'always' | 'off';
      saveControlSettings(cfg);
      this.updateTouchVisibility();
    });
    this.uiLayer.querySelector('#set-touch-layout')?.addEventListener('change', (e) => {
      cfg.touchLayout = (e.currentTarget as HTMLSelectElement).value as 'modern' | 'classic';
      saveControlSettings(cfg);
      this.updateTouchVisibility();
    });
    this.uiLayer.querySelector('#set-vram-preset')?.addEventListener('change', (e) => {
      const next = (e.currentTarget as HTMLSelectElement).value as PerformancePreset;
      setPerformancePresetOverride(next);
      this.audio.playSfx('ui_confirm');
      this.showToast('已切換 VRAM 預設，下次載入角色／場地生效');
    });

    this.uiLayer.querySelector('#chk-combo-assist')?.addEventListener('change', (e) => {
      cfg.comboAssist = (e.currentTarget as HTMLInputElement).checked;
      saveControlSettings(cfg);
      this.callbacks.onComboAssistChange(cfg.comboAssist);
    });
    this.uiLayer.querySelector('#chk-rumble')?.addEventListener('change', (e) => {
      cfg.rumbleEnabled = (e.currentTarget as HTMLInputElement).checked;
      saveControlSettings(cfg);
    });
    this.uiLayer.querySelector('#chk-comeback')?.addEventListener('change', (e) => {
      sel.comebackMeterAid = (e.currentTarget as HTMLInputElement).checked;
      saveMatchRulesPrefs(sel);
    });

    this.uiLayer.querySelectorAll<HTMLButtonElement>('[data-rebind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [slotStr, key] = btn.dataset.rebind!.split(':');
        this.rebindTarget = { slot: Number(slotStr) as 0 | 1, key: key as keyof FightKeyBindings };
        this.renderSettings(sel);
      });
    });

    this.uiLayer.querySelector('#btn-test-rumble')?.addEventListener('click', () => {
      const ok = this.input.triggerAnyGamepadRumble(0.85, 320);
      this.showToast(ok ? '📳 已發送雙馬達震動測試！' : '尚未偵測到支援震動的手把');
    });

    this.startLiveInputTester();
  }

  private startLiveInputTester(): void {
    const step = () => {
      if (this.currentScreen !== 'settings') return;
      const active = this.input.getActiveKeys();
      const activeSet = new Set(active);
      this.uiLayer.querySelectorAll<HTMLElement>('[data-chip]').forEach((el) => {
        el.classList.toggle('lit', activeSet.has(el.dataset.chip!));
      });
      const countEl = this.uiLayer.querySelector('#live-key-count');
      if (countEl) {
        countEl.textContent = `目前同時按下：${active.length} 鍵 (${active.map(formatKeyCode).join(' + ') || '無'})`;
      }

      const gpEl = this.uiLayer.querySelector('#live-gp-status');
      if (gpEl) {
        const pads = this.input.refreshGamepads();
        if (pads.length === 0) {
          gpEl.textContent = '手把狀態：未偵測到搖桿（請接上 USB/藍牙後按任意鍵喚醒）';
        } else {
          gpEl.innerHTML = pads
            .map((gp, idx) => {
              const dir = quantizeDir(gp.axes[0] ?? 0, -(gp.axes[1] ?? 0));
              const btns = gp.buttons
                .map((b, bi) => (b.pressed ? `#${bi}` : ''))
                .filter(Boolean)
                .join(' ');
              return `<div>手把#${idx + 1} (${gp.id.slice(0, 22)}) Dir:${dir} 按鈕:${btns || '無'}</div>`;
            })
            .join('');
        }
      }

      this.testRaf = requestAnimationFrame(step);
    };
    this.testRaf = requestAnimationFrame(step);
  }

  private stopTests(): void {
    if (this.testRaf) {
      cancelAnimationFrame(this.testRaf);
      this.testRaf = 0;
    }
    if (this.titleBgRaf) {
      cancelAnimationFrame(this.titleBgRaf);
      this.titleBgRaf = 0;
    }
    if (this.vsSplashTimer) {
      window.clearTimeout(this.vsSplashTimer);
      this.vsSplashTimer = 0;
    }
    if (this.vsFireRaf) {
      cancelAnimationFrame(this.vsFireRaf);
      this.vsFireRaf = 0;
    }
    if (this.csBgRaf) {
      cancelAnimationFrame(this.csBgRaf);
      this.csBgRaf = 0;
    }
    if (this.winAnimTimer) {
      window.clearInterval(this.winAnimTimer);
      this.winAnimTimer = 0;
    }
  }

  private handleRebindKeyDown = (e: KeyboardEvent): void => {
    if (!this.rebindTarget) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.code !== 'Escape') {
      const targetKeys =
        this.rebindTarget.slot === 0 ? this.input.settings.p1Keys : this.input.settings.p2Keys;
      targetKeys[this.rebindTarget.key] = e.code;
      saveControlSettings(this.input.settings);
      this.audio.playSfx('ui_confirm');
    }
    this.rebindTarget = null;
    if (this.lastSelection) {
      this.renderSettings(this.lastSelection);
    }
  };

  public enterBattleUI(world: FightWorld): void {
    this.stopTests();
    this.currentScreen = 'battle';
    this.callbacks.onScreenChange('battle');
    this.uiLayer.classList.add('hidden');
    this.releaseUiLayerMedia(this.uiLayer);
    this.uiLayer.innerHTML = '';
    this.battleHud.classList.remove('hidden');

    this.hpTrailState = [
      { targetPct: 100, holdTicks: 0, displayPct: 100 },
      { targetPct: 100, holdTicks: 0, displayPct: 100 },
    ];
    this.prevComboCount = [0, 0];
    this.lastBannerText = '';
    this.lastRoundWinsKey = '';
    this.lastTimerText = '';
    this.lastLowTime = false;
    this.lastHpShakeAt = [0, 0];
    this.lastInputHistoryKey = '';
    this.lastTrainingConfigKey = '';
    this.p1HpOuter.classList.remove('hp-shake');
    this.p2HpOuter.classList.remove('hp-shake');
    this.roundBannerEl.classList.remove('banner-pop');

    const [p1, p2] = world.fighters;
    const isBoss = Boolean(world.rules.isBoss);
    this.p1NameEl.textContent = this.getCharName(p1.characterId);
    this.p2NameEl.textContent = this.getCharName(p2.characterId);
    this.p2SlotTagEl.textContent = isBoss ? 'FINAL BOSS' : p2.isCpu ? 'CPU' : 'PLAYER 2';
    this.stageNameEl.textContent = this.getStageName(world.rules.stageId);

    const centerCol = this.stageNameEl.parentElement;
    if (centerCol) {
      let bossBadge = centerCol.querySelector('#hud-boss-pill') as HTMLElement | null;
      if (!bossBadge) {
        bossBadge = document.createElement('div');
        bossBadge.id = 'hud-boss-pill';
        bossBadge.className = 'hud-boss-pill hidden';
        bossBadge.textContent = 'FINAL BOSS';
        centerCol.appendChild(bossBadge);
      }
      bossBadge.classList.toggle('hidden', !isBoss);
    }

    this.refreshBattlePortraits(world);

    // Initialize Battle HUD Assist Clusters (drawn once per match, diff-cached per tick)
    this.lastAssistHudKey = ['', ''];
    this.prevAssistPhase = ['STANDBY', 'STANDBY'];
    this.assistCalloutState = [
      { text: '', ticksLeft: 0, lastTriggerKey: '' },
      { text: '', ticksLeft: 0, lastTriggerKey: '' },
    ];
    const [a1, a2] = world.assists;
    const isMirrorAssist = Boolean(a1.assistId && a1.assistId === a2.assistId);
    const setupAssistCluster = (
      slot: AssistSlotState,
      cluster: HTMLElement,
      avatar: HTMLCanvasElement,
      nameEl: HTMLElement,
      keyEl: HTMLElement,
      calloutEl: HTMLElement,
      keyText: string,
      mirror: boolean
    ) => {
      if (!slot.assistId) {
        cluster.classList.add('hidden');
        return;
      }
      cluster.classList.remove(
        'hidden',
        'is-ready',
        'is-locked',
        'is-active',
        'is-crossover-ready',
        'is-crossover-active',
        'is-guard-cancel',
        'just-ready'
      );
      const meta = assistMeta(slot.assistId);
      cluster.style.setProperty('--assist-accent', meta.color);
      nameEl.textContent = meta.shortName;
      keyEl.textContent = keyText;
      calloutEl.classList.add('hidden');
      calloutEl.classList.remove('is-crossover');
      calloutEl.textContent = '';
      this.drawAssistPortraitToCanvas(avatar, slot.assistId, mirror);
    };
    this.touchAssistBtns.forEach((b) => b.classList.remove('is-crossover-ready'));
    this.touchSuperBtn?.classList.remove('is-ready', 'is-crossover-ready');
    this.lastTouchSuperKey = '';
    const p1KeyHint = formatKeyCode(this.input.settings.p1Keys.assistMacro);
    const p2KeyHint = p2.isCpu ? 'CPU' : formatKeyCode(this.input.settings.p2Keys.assistMacro);
    setupAssistCluster(
      a1,
      this.p1AssistCluster,
      this.p1AssistAvatar,
      this.p1AssistNameEl,
      this.p1AssistKeyEl,
      this.p1AssistCalloutEl,
      p1KeyHint,
      false
    );
    setupAssistCluster(
      a2,
      this.p2AssistCluster,
      this.p2AssistAvatar,
      this.p2AssistNameEl,
      this.p2AssistKeyEl,
      this.p2AssistCalloutEl,
      p2KeyHint,
      isMirrorAssist
    );

    const isTraining = world.rules.mode === 'training';
    this.btnHitboxToggle.classList.toggle('hidden', !isTraining);
    this.trainingBarEl.classList.toggle('hidden', !isTraining);
    this.inputHistoryEl.classList.toggle('hidden', !isTraining);
    if (isTraining) {
      this.mountTrainingControls();
    } else {
      this.inputHistoryEl.innerHTML = '';
    }

    this.updateTouchVisibility();
    this.updateBattleHUD(world);
  }

  private mountTrainingControls(): void {
    this.trainingBarEl.innerHTML = `
      <span class="training-frame-text" id="tr-frame-text"></span>
      <span class="training-sar-strip" title="S(藍) / A(紅) / R(綠)">
        <span class="training-sar-s" id="tr-sar-s" style="width:0%"></span>
        <span class="training-sar-a" id="tr-sar-a" style="width:0%"></span>
        <span class="training-sar-r" id="tr-sar-r" style="width:0%"></span>
      </span>
      <span class="training-quick-btns">
        <button id="tr-btn-heal" class="training-qbtn" type="button">自動回血</button>
        <button id="tr-btn-meter" class="training-qbtn" type="button">滿氣</button>
        <button id="tr-btn-assist-cd" class="training-qbtn" type="button">無限幫手CD</button>
        <button id="tr-btn-reset" class="training-qbtn" type="button">重置位置</button>
      </span>
    `;
    this.trainingBarEl.querySelector('#tr-btn-heal')?.addEventListener('click', () => {
      const btn = this.trainingBarEl.querySelector('#tr-btn-heal');
      const next = !btn?.classList.contains('active');
      this.audio.playSfx('ui_confirm');
      this.callbacks.onTrainingConfigChange?.({ autoHeal: next });
    });
    this.trainingBarEl.querySelector('#tr-btn-meter')?.addEventListener('click', () => {
      const btn = this.trainingBarEl.querySelector('#tr-btn-meter');
      const next = !btn?.classList.contains('active');
      this.audio.playSfx('ui_confirm');
      this.callbacks.onTrainingConfigChange?.({ infiniteMeter: next });
    });
    this.trainingBarEl.querySelector('#tr-btn-assist-cd')?.addEventListener('click', () => {
      const btn = this.trainingBarEl.querySelector('#tr-btn-assist-cd');
      const next = !btn?.classList.contains('active');
      this.audio.playSfx('ui_confirm');
      this.callbacks.onTrainingConfigChange?.({ infiniteAssistCd: next });
    });
    this.trainingBarEl.querySelector('#tr-btn-reset')?.addEventListener('click', () => {
      this.audio.playSfx('ui_confirm');
      this.callbacks.onTrainingReset?.();
    });
  }

  public toggleFullscreen(): void {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    const isFs = Boolean(document.fullscreenElement || doc.webkitFullscreenElement);
    if (isFs) {
      const exit = document.exitFullscreen?.bind(document) ?? doc.webkitExitFullscreen?.bind(doc);
      if (exit) {
        Promise.resolve(exit()).catch(() => {});
      }
      return;
    }
    const req = root.requestFullscreen?.bind(root) ?? root.webkitRequestFullscreen?.bind(root);
    if (req) {
      Promise.resolve(req())
        .then(() => {
          const orient = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
          orient?.lock?.('landscape')?.catch(() => {});
        })
        .catch(() => {
          this.showToast('瀏覽器已封鎖全螢幕，請改用「加入主畫面」開啟！');
        });
      return;
    }
    // iOS Safari lacks Element.requestFullscreen on iPhone
    this.showToast('iPhone 請點 Safari 底部「分享 → 加入主畫面」，從桌面圖示開啟即可 100% 全螢幕！');
  }

  public updateTouchVisibility(): void {
    const mode = this.input.settings.showTouchControls;
    const isModern = this.input.settings.touchLayout !== 'classic';
    // Smart detection: in 'auto' mode show ONLY on genuine touch input (never on Xbox Edge / desktop gamepad!)
    const show =
      mode === 'always' ||
      (mode === 'auto' &&
        (this.input.lastInputSource === 'touch' || this.input.settings.p1Device === 'touch'));
    const visible = show && this.currentScreen === 'battle';
    this.touchControls.classList.toggle('hidden', !visible);
    this.touchControls.classList.toggle('mode-modern', isModern);
    this.touchControls.classList.toggle('mode-classic', !isModern);
    this.battleHud.classList.toggle('touch-active', visible);
  }

  private updateFighterHpHud(
    idx: 0 | 1,
    pct: number,
    fillEl: HTMLElement,
    trailEl: HTMLElement,
    outerEl: HTMLElement
  ): void {
    fillEl.style.width = `${pct.toFixed(1)}%`;
    fillEl.classList.toggle('danger', pct <= 25);

    const trail = this.hpTrailState[idx];
    if (pct < trail.targetPct - 0.15) {
      trail.holdTicks = 20;
      const now = performance.now();
      if (now - this.lastHpShakeAt[idx] >= 180) {
        this.lastHpShakeAt[idx] = now;
        outerEl.classList.remove('hp-shake');
        void outerEl.offsetWidth;
        outerEl.classList.add('hp-shake');
      }
    } else if (pct > trail.displayPct) {
      trail.displayPct = pct;
      trail.holdTicks = 0;
    }
    trail.targetPct = pct;

    if (trail.holdTicks > 0) {
      trail.holdTicks -= 1;
    } else if (trail.displayPct > pct) {
      trail.displayPct = Math.max(pct, trail.displayPct - Math.max(0.45, (trail.displayPct - pct) * 0.14));
    }
    trailEl.style.width = `${trail.displayPct.toFixed(1)}%`;
  }

  private updateFighterComboHud(
    idx: 0 | 1,
    count: number,
    displayTicks: number,
    scalePct: number,
    comboEl: HTMLElement,
    numEl: HTMLElement,
    scaleEl: HTMLElement
  ): void {
    const visible = count >= 2 && displayTicks > 0;
    comboEl.classList.toggle('hidden', !visible);
    if (!visible) {
      this.prevComboCount[idx] = 0;
      comboEl.classList.remove('combo-tier-gold', 'combo-tier-neon', 'combo-pop');
      return;
    }
    if (count !== this.prevComboCount[idx]) {
      this.prevComboCount[idx] = count;
      comboEl.classList.remove('combo-pop');
      void comboEl.offsetWidth;
      comboEl.classList.add('combo-pop');
    }
    comboEl.classList.toggle('combo-tier-gold', count >= 5 && count < 10);
    comboEl.classList.toggle('combo-tier-neon', count >= 10);
    numEl.textContent = String(count);
    scaleEl.textContent = `DMG ${scalePct}%`;
  }

  private renderInputHistoryHtml(entries: NonNullable<FightWorld['trainingInputHistory']>): string {
    const formatBtns = (btns: Btn[], macroThrow: boolean): string => {
      const chips: string[] = [];
      if (macroThrow) chips.push('<span class="input-hist-btn punch">THROW</span>');
      for (const b of btns) {
        const cls = b === 'LP' || b === 'MP' || b === 'HP' ? 'punch' : 'kick';
        chips.push(`<span class="input-hist-btn ${cls}">${b}</span>`);
      }
      return chips.join('');
    };
    return entries
      .slice(0, 12)
      .map(
        (e) =>
          `<div class="input-hist-row"><span class="input-hist-dir">${DIR_ARROWS[e.relDir]}</span>${formatBtns(
            e.btns,
            e.macroThrow
          )}<span class="input-hist-ticks">${e.holdTicks}f</span></div>`
      )
      .join('');
  }

  public updateBattleHUD(world: FightWorld): void {
    const [p1, p2] = world.fighters;

    const pct1 = Math.max(0, Math.min(100, (p1.hp / p1.maxHp) * 100));
    const pct2 = Math.max(0, Math.min(100, (p2.hp / p2.maxHp) * 100));
    this.updateFighterHpHud(0, pct1, this.p1HpFill, this.p1HpTrail, this.p1HpOuter);
    this.updateFighterHpHud(1, pct2, this.p2HpFill, this.p2HpTrail, this.p2HpOuter);

    const g1 = Math.max(0, Math.min(100, (p1.guard / p1.maxGuard) * 100));
    const g2 = Math.max(0, Math.min(100, (p2.guard / p2.maxGuard) * 100));
    this.p1GuardFill.style.width = `${g1.toFixed(1)}%`;
    this.p2GuardFill.style.width = `${g2.toFixed(1)}%`;
    this.p1GuardFill.classList.toggle('low', g1 < 25);
    this.p2GuardFill.classList.toggle('low', g2 < 25);

    // Round dots (only update DOM when round wins / total change)
    const total = world.rules.roundsToWin;
    const rwKey = `${total}:${world.roundWins[0]}:${world.roundWins[1]}`;
    if (rwKey !== this.lastRoundWinsKey) {
      this.lastRoundWinsKey = rwKey;
      this.p1RoundsEl.innerHTML = Array.from({ length: total }, (_, i) =>
        `<span class="round-dot ${i < world.roundWins[0] ? 'won' : ''}"></span>`
      ).join('');
      this.p2RoundsEl.innerHTML = Array.from({ length: total }, (_, i) =>
        `<span class="round-dot ${i < world.roundWins[1] ? 'won' : ''}"></span>`
      ).join('');
    }

    // Timer (48Hz simulation ticks -> seconds, only mutate DOM when displayed text changes)
    const remainingSec = Math.max(0, Math.ceil(world.roundTimerTicks / SIM_HZ));
    const nextTimerText = world.rules.infiniteTime ? '∞' : String(remainingSec).padStart(2, '0');
    const nextLowTime = !world.rules.infiniteTime && remainingSec <= 15 && world.roundPhase === 'FIGHT';
    if (nextTimerText !== this.lastTimerText) {
      this.lastTimerText = nextTimerText;
      this.timerEl.textContent = nextTimerText;
    }
    if (nextLowTime !== this.lastLowTime) {
      this.lastLowTime = nextLowTime;
      this.timerEl.classList.toggle('low-time', nextLowTime);
    }

    // Combo Counters (0=P1 attacking P2, 1=P2 attacking P1)
    const c1 = world.comboHud[0];
    this.updateFighterComboHud(0, c1.count, c1.displayTicks, c1.scalePct, this.p1ComboEl, this.p1ComboNum, this.p1ComboScale);
    const c2 = world.comboHud[1];
    this.updateFighterComboHud(1, c2.count, c2.displayTicks, c2.scalePct, this.p2ComboEl, this.p2ComboNum, this.p2ComboScale);

    // Decoupled MAX Burst (0..1000 independent!) & SUPER 3-bar (0..3000: LV1/LV2/LV3)
    const updateMeter = (
      slotIdx: 0 | 1,
      meter: number,
      maxGauge: number,
      maxModeTicks: number,
      maxFill: HTMLElement,
      maxHint: HTMLElement,
      superFill: HTMLElement,
      stocksEl: HTMLElement,
      cluster: HTMLElement
    ) => {
      const superPct = Math.max(0, Math.min(100, (meter / 3000) * 100));
      const maxPct = Math.max(0, Math.min(100, (maxGauge / 1000) * 100));
      maxFill.style.width = `${maxPct.toFixed(1)}%`;
      superFill.style.width = `${superPct.toFixed(1)}%`;
      stocksEl.textContent = String(Math.floor(meter / 1000));
      const maxActive = maxModeTicks > 0;
      const maxReady = !maxActive && maxGauge >= 1000;
      cluster.classList.toggle('max-active', maxActive);
      cluster.classList.toggle('max-ready', maxReady);
      const isGp = this.input.lastInputSource === 'gamepad';
      const hintText = maxActive
        ? `MAX ${(maxModeTicks / 48).toFixed(1)}s`
        : maxReady
          ? isGp
            ? 'READY [RS]'
            : slotIdx === 0
              ? 'READY [E]'
              : 'READY []]'
          : '';
      if (hintText !== this.lastMaxHintKey[slotIdx]) {
        this.lastMaxHintKey[slotIdx] = hintText;
        maxHint.textContent = hintText;
      }
    };
    updateMeter(0, p1.meter, p1.maxGauge ?? 0, p1.maxModeTicks ?? 0, this.p1MaxFill, this.p1MaxHint, this.p1SuperFill, this.p1StocksEl, this.p1MeterCluster);
    updateMeter(1, p2.meter, p2.maxGauge ?? 0, p2.maxModeTicks ?? 0, this.p2MaxFill, this.p2MaxHint, this.p2SuperFill, this.p2StocksEl, this.p2MeterCluster);
    if (this.touchMaxBtns.length > 0) {
      const mActive = (p1.maxModeTicks ?? 0) > 0;
      const mReady = !mActive && (p1.maxGauge ?? 0) >= 1000;
      const mk = `${mActive ? 2 : mReady ? 1 : 0}`;
      if (mk !== this.lastTouchMaxKey) {
        this.lastTouchMaxKey = mk;
        this.touchMaxBtns.forEach((b) => {
          b.classList.toggle('is-ready', mReady);
          b.classList.toggle('is-active', mActive);
          b.innerHTML = mActive ? 'MAX<span>爆氣中</span>' : mReady ? 'MAX<span>啟動!</span>' : 'MAX<span>爆氣</span>';
        });
      }
    }

    // Assist Clusters (diff-cached via lastAssistHudKey to avoid redundant per-frame DOM writes)
    this.updateAssistHud(
      0,
      world,
      this.p1AssistCluster,
      this.p1AssistStatusEl,
      this.p1AssistCdEl,
      this.p1AssistCalloutEl
    );
    this.updateAssistHud(
      1,
      world,
      this.p2AssistCluster,
      this.p2AssistStatusEl,
      this.p2AssistCdEl,
      this.p2AssistCalloutEl
    );

    // Round Banner (hide during KO_SLOWMO because FightRenderer2D draws canvas K.O.!! banner)
    let nextBannerText = '';
    if (world.roundPhase === 'INTRO') {
      nextBannerText = world.phaseTick < 35 ? `ROUND ${world.roundNumber}` : 'FIGHT!';
    } else if (world.roundPhase === 'ROUND_END') {
      nextBannerText =
        world.lastRoundWinner === 'draw'
          ? 'DRAW GAME'
          : `${this.getCharName(world.fighters[world.lastRoundWinner ?? 0].characterId)} WINS!`;
    }
    if (nextBannerText) {
      this.roundBannerEl.classList.remove('hidden');
      if (nextBannerText !== this.lastBannerText) {
        this.lastBannerText = nextBannerText;
        this.roundBannerEl.textContent = nextBannerText;
        this.roundBannerEl.classList.remove('banner-pop');
        void this.roundBannerEl.offsetWidth;
        this.roundBannerEl.classList.add('banner-pop');
      }
    } else {
      this.lastBannerText = '';
      this.roundBannerEl.classList.add('hidden');
    }

    // Training Mode Frame Meter Strip + Input History
    if (world.rules.mode === 'training') {
      const m = p1.currentMoveId ? (packRegistry.getFighterSpec(p1.characterId)?.moves[p1.currentMoveId] ?? null) : null;
      const frameTextEl = this.trainingBarEl.querySelector('#tr-frame-text');
      const sarS = this.trainingBarEl.querySelector<HTMLElement>('#tr-sar-s');
      const sarA = this.trainingBarEl.querySelector<HTMLElement>('#tr-sar-a');
      const sarR = this.trainingBarEl.querySelector<HTMLElement>('#tr-sar-r');
      if (frameTextEl && sarS && sarA && sarR) {
        if (m) {
          const totalFrames = Math.max(1, m.startup + m.active + m.recovery);
          frameTextEl.textContent = `${m.name} S:${m.startup} A:${m.active} R:${m.recovery} (${p1.moveTick}) Hit:${m.hitAdv ?? '-'} Blk:${m.blockAdv ?? '-'}`;
          sarS.style.width = `${((m.startup / totalFrames) * 100).toFixed(1)}%`;
          sarA.style.width = `${((m.active / totalFrames) * 100).toFixed(1)}%`;
          sarR.style.width = `${((m.recovery / totalFrames) * 100).toFixed(1)}%`;
        } else {
          const maxTxt = (p1.maxModeTicks ?? 0) > 0 ? `MAX爆發:${((p1.maxModeTicks ?? 0) / 48).toFixed(1)}s` : `MAX:${p1.maxGauge ?? 0}`;
          frameTextEl.textContent = `P1:${p1.state} ｜ P2 HP:${p2.hp} Guard:${p2.guard} ｜ 氣:${p1.meter} ${maxTxt}`;
          sarS.style.width = '0%';
          sarA.style.width = '0%';
          sarR.style.width = '0%';
        }
      }

      const cfgKey = `${Boolean(world.trainingConfig?.autoHeal)}_${Boolean(world.trainingConfig?.infiniteMeter)}_${Boolean(world.trainingConfig?.infiniteAssistCd)}`;
      if (cfgKey !== this.lastTrainingConfigKey) {
        this.lastTrainingConfigKey = cfgKey;
        this.trainingBarEl.querySelector('#tr-btn-heal')?.classList.toggle('active', Boolean(world.trainingConfig?.autoHeal));
        this.trainingBarEl.querySelector('#tr-btn-meter')?.classList.toggle('active', Boolean(world.trainingConfig?.infiniteMeter));
        this.trainingBarEl.querySelector('#tr-btn-assist-cd')?.classList.toggle('active', Boolean(world.trainingConfig?.infiniteAssistCd));
      }

      const history = world.trainingInputHistory ?? [];
      const hKey = history
        .slice(0, 6)
        .map((e) => `${e.seq}:${e.holdTicks}`)
        .join('|');
      if (hKey !== this.lastInputHistoryKey) {
        this.lastInputHistoryKey = hKey;
        this.inputHistoryEl.innerHTML = this.renderInputHistoryHtml(history);
      }
    }
  }

  private updateAssistHud(
    idx: 0 | 1,
    world: FightWorld,
    clusterEl: HTMLElement,
    statusEl: HTMLElement,
    cdFillEl: HTMLElement,
    calloutEl: HTMLElement
  ): void {
    const slot = world.assists[idx];
    if (!slot.assistId) return;

    const owner = world.fighters[idx];
    const spec = getAssistSpec(slot.assistId);
    const moveDef = spec.moves[slot.activeMoveIdx];
    const callout = this.assistCalloutState[idx];

    const isCrossoverWindow = Boolean(world.crossoverWindowOpen?.[idx]);
    const isCrossoverActive = Boolean(
      slot.isCrossoverFollowup ||
        owner.crossoverSuperActive ||
        (world.superCinematic.active &&
          world.superCinematic.casterId === idx &&
          world.superCinematic.crossoverActive)
    );

    // Trigger callout banner for Crossover Super, Guard Cancel Assist, or regular assist action
    const justBecameReady = this.prevAssistPhase[idx] === 'COOLDOWN' && slot.phase === 'STANDBY';
    this.prevAssistPhase[idx] = slot.phase;

    if (isCrossoverActive) {
      const xoKey = `${world.roundNumber}:XO:${slot.assistId}:${world.superCinematic.active ? 1 : 0}`;
      if (xoKey !== callout.lastTriggerKey) {
        callout.lastTriggerKey = xoKey;
        callout.text = `🔥 CROSSOVER · ${spec.crossoverTitle}`;
        callout.ticksLeft = 76;
      }
    } else if (slot.isGuardCancel && (slot.phase === 'ENTER' || slot.phase === 'STARTUP' || slot.phase === 'ACTIVE')) {
      const gcKey = `${world.roundNumber}:GC:${slot.assistId}:${slot.activeMoveIdx}`;
      if (gcKey !== callout.lastTriggerKey) {
        callout.lastTriggerKey = gcKey;
        callout.text = `🛡️ GUARD CANCEL · ${moveDef.name}`;
        callout.ticksLeft = 68;
      }
    } else if (slot.phase === 'ENTER' || slot.phase === 'STARTUP' || slot.phase === 'ACTIVE') {
      const triggerKey = `${world.roundNumber}:${slot.assistId}:${slot.activeMoveIdx}:${slot.lastMoveIdx}:${slot.phase === 'ENTER' ? 1 : 0}`;
      if (slot.phase === 'ENTER' && triggerKey !== callout.lastTriggerKey) {
        callout.lastTriggerKey = triggerKey;
        callout.text = `★ ${moveDef.name}`;
        callout.ticksLeft = 68;
      } else if (callout.ticksLeft <= 0 && slot.phase === 'STARTUP' && triggerKey !== callout.lastTriggerKey) {
        callout.lastTriggerKey = triggerKey;
        callout.text = `★ ${moveDef.name}`;
        callout.ticksLeft = 68;
      }
    } else if (slot.isInterrupted && slot.phase === 'EXIT') {
      const intKey = `${world.roundNumber}:INT:${slot.activeMoveIdx}`;
      if (intKey !== callout.lastTriggerKey) {
        callout.lastTriggerKey = intKey;
        callout.text = '💥 幫手被中斷！';
        callout.ticksLeft = 48;
      }
    }

    if (callout.ticksLeft > 0) {
      callout.ticksLeft--;
    }

    const ownerBlocked =
      world.roundPhase !== 'FIGHT' ||
      world.superFlash.active ||
      world.superCinematic.active ||
      owner.y > 1 ||
      owner.state === 'HITSTUN' ||
      owner.state === 'LAUNCHED' ||
      owner.state === 'GUARD_STUN' ||
      owner.state === 'GUARD_CRUSH' ||
      owner.state === 'KNOCKDOWN_FALL' ||
      owner.state === 'KNOCKDOWN_LIE' ||
      owner.state === 'WAKEUP' ||
      owner.state === 'KO_FALL';

    const canGuardCancel =
      world.roundPhase === 'FIGHT' &&
      !world.superFlash.active &&
      !world.superCinematic.active &&
      owner.state === 'GUARD_STUN' &&
      slot.phase === 'STANDBY' &&
      owner.meter >= 1000;

    const isReady = slot.phase === 'STANDBY' && !ownerBlocked && !isCrossoverWindow;
    const isActive =
      isCrossoverActive ||
      slot.phase === 'ENTER' ||
      slot.phase === 'STARTUP' ||
      slot.phase === 'ACTIVE' ||
      slot.phase === 'RECOVERY' ||
      slot.phase === 'EXIT';
    const isLocked =
      !isCrossoverWindow &&
      !isCrossoverActive &&
      !canGuardCancel &&
      (slot.phase === 'COOLDOWN' || (slot.phase === 'STANDBY' && ownerBlocked));

    let cdPct = 100;
    let statusText = 'READY';
    if (isCrossoverWindow) {
      cdPct = 100;
      statusText = '⚡ 合體!!';
    } else if (isCrossoverActive) {
      cdPct = 100;
      statusText = 'CROSSOVER';
    } else if (canGuardCancel) {
      cdPct = 100;
      statusText = '🛡️ →+A';
    } else if (slot.phase === 'COOLDOWN') {
      const maxCd = Math.max(1, slot.cooldownMax || spec.cooldownTicks);
      cdPct = Math.max(0, Math.min(100, Math.round(((maxCd - slot.cooldownRemaining) / maxCd) * 100)));
      statusText = `${Math.max(0.1, slot.cooldownRemaining / SIM_HZ).toFixed(1)}s`;
    } else if (isActive) {
      cdPct = 100;
      statusText = slot.isInterrupted ? 'BREAK!' : slot.isGuardCancel ? 'G-CANCEL' : 'ACTIVE';
    } else if (ownerBlocked) {
      cdPct = 100;
      statusText = 'LOCK';
    }

    let displayCallout = '';
    let isCrossoverCallout = false;
    if (isCrossoverWindow) {
      const keyLabel =
        idx === 0
          ? formatKeyCode(this.input.settings.p1Keys.assistMacro)
          : owner.isCpu
            ? 'ASSIST'
            : formatKeyCode(this.input.settings.p2Keys.assistMacro);
      displayCallout = `⚡ 按 ${keyLabel} / LT 合體大絕!`;
      isCrossoverCallout = true;
    } else if (callout.ticksLeft > 0 && callout.text.length > 0) {
      displayCallout = callout.text;
      isCrossoverCallout = isCrossoverActive || callout.text.startsWith('🔥');
    }

    if (idx === 0) {
      this.lastP1Facing = world.fighters[0].facing;
      this.lastP1Meter = world.fighters[0].meter;
      this.lastP1CrossoverOpen = isCrossoverWindow;
      if (this.touchSuperBtn) {
        const lvl = world.fighters[0].meter >= 3000 ? 3 : world.fighters[0].meter >= 2000 ? 2 : world.fighters[0].meter >= 1000 ? 1 : 0;
        const sk = `${lvl}|${isCrossoverWindow ? 1 : 0}`;
        if (sk !== this.lastTouchSuperKey) {
          this.lastTouchSuperKey = sk;
          this.touchSuperBtn.classList.toggle('is-ready', lvl > 0);
          this.touchSuperBtn.classList.toggle('is-crossover-ready', isCrossoverWindow);
          this.touchSuperBtn.innerHTML = isCrossoverWindow
            ? '⚡合體<span>CROSSOVER</span>'
            : lvl > 0
              ? `LV${lvl}<span>超必殺</span>`
              : 'SUPER<span>集氣中</span>';
        }
      }
    }

    const hudKey = `${slot.assistId}|${slot.phase}|${cdPct}|${statusText}|${isReady ? 1 : 0}|${isLocked ? 1 : 0}|${isActive ? 1 : 0}|${isCrossoverWindow ? 1 : 0}|${isCrossoverActive ? 1 : 0}|${canGuardCancel ? 1 : 0}|${justBecameReady ? 1 : 0}|${displayCallout}`;
    if (hudKey === this.lastAssistHudKey[idx]) return;
    this.lastAssistHudKey[idx] = hudKey;

    clusterEl.classList.toggle('is-ready', isReady);
    clusterEl.classList.toggle('is-locked', isLocked);
    clusterEl.classList.toggle('is-active', isActive);
    clusterEl.classList.toggle('is-crossover-ready', isCrossoverWindow);
    clusterEl.classList.toggle('is-crossover-active', isCrossoverActive);
    clusterEl.classList.toggle('is-guard-cancel', canGuardCancel || Boolean(slot.isGuardCancel && isActive));
    if (justBecameReady) {
      clusterEl.classList.remove('just-ready');
      void clusterEl.offsetWidth;
      clusterEl.classList.add('just-ready');
    }
    if (idx === 0) {
      this.touchAssistBtns.forEach((b) => b.classList.toggle('is-crossover-ready', isCrossoverWindow));
    }
    statusEl.textContent = statusText;
    cdFillEl.style.width = `${cdPct}%`;

    if (displayCallout) {
      if (calloutEl.textContent !== displayCallout) {
        calloutEl.textContent = displayCallout;
        calloutEl.classList.remove('pop');
        void calloutEl.offsetWidth;
        calloutEl.classList.add('pop');
      }
      calloutEl.classList.toggle('is-crossover', isCrossoverCallout);
      calloutEl.classList.remove('hidden');
    } else {
      calloutEl.classList.add('hidden');
      calloutEl.classList.remove('is-crossover');
    }
  }

  public renderResult(world: FightWorld, sel: AppSelection, stats: MatchStats): void {
    this.stopTests();
    this.lastSelection = sel;
    this.resultCursorIdx = 0;
    this.currentScreen = 'result';
    this.callbacks.onScreenChange('result');
    this.battleHud.classList.add('hidden');
    this.touchControls.classList.add('hidden');
    this.uiLayer.classList.remove('hidden');

    const winIdx: 0 | 1 = world.matchWinner ?? 0;
    const loseIdx: 0 | 1 = winIdx === 0 ? 1 : 0;
    const winner = world.fighters[winIdx];
    const loser = world.fighters[loseIdx];
    const winnerName = this.getCharName(winner.characterId);
    const winMeta = charMeta(winner.characterId);
    const winQuoteTable = packRegistry.getWinQuotes(winner.characterId);
    const winQuote =
      winQuoteTable?.[loser.characterId] ?? winQuoteTable?.default ?? '';

    const roundsLost = world.roundWins[loseIdx];
    const maxCombo = stats.maxCombo[winIdx];
    const rank: 'S' | 'A' | 'B' =
      roundsLost === 0 && (winner.hp >= winner.maxHp * 0.45 || maxCombo >= 5)
        ? 'S'
        : roundsLost <= 1
          ? 'A'
          : 'B';
    const rankLabel = rank === 'S' ? 'GRAND MASTER' : rank === 'A' ? 'EXCELLENT FIGHT' : 'HARD FOUGHT';

    const p1Name = this.getCharName(world.fighters[0].characterId);
    const p2Name = this.getCharName(world.fighters[1].characterId);
    const p2Label = world.fighters[1].isCpu ? 'CPU' : '2P';
    const maxDmg = Math.max(1, stats.damageDealt[0], stats.damageDealt[1]);
    const p1DmgPct = Math.round((stats.damageDealt[0] / maxDmg) * 100);
    const p2DmgPct = Math.round((stats.damageDealt[1] / maxDmg) * 100);
    const winnerHpPct = Math.max(0, Math.min(100, Math.round((winner.hp / Math.max(1, winner.maxHp)) * 100)));
    const canChallengeBoss =
      packRegistry.getBossFighterId() !== '' &&
      world.rules.mode === '1p_cpu' &&
      winIdx === 0 &&
      !(world.rules.isBoss && loser.characterId === packRegistry.getBossFighterId());

    this.releaseUiLayerMedia(this.uiLayer);
    this.uiLayer.innerHTML = `
      <div class="ui-screen arcade-arena-bg res-screen">
        <div class="ui-arcade-header">
          <div class="arcade-side-bar left">
            <span class="pill-badge arcade-mode-pill">MATCH RESULT · 結算頒獎</span>
          </div>
          <div class="cs-title-plate">
            <div class="cs-title-en">VICTORY!</div>
            <div class="cs-title-zh">${winnerName} 獲勝</div>
          </div>
          <div class="arcade-side-bar right">
            <span class="pill-badge" style="border-color:#fde047;">最終比數 ${world.roundWins[0]} : ${world.roundWins[1]}</span>
          </div>
        </div>

        <div class="res-layout-grid">
          <div class="res-champion-panel ${winIdx === 0 ? 'p1-card' : 'p2-card'} ${winMeta.themeClass}">
            <img class="res-hero-art ${winner.useAltColor ? 'is-mirror' : ''}" src="${this.getHeroArtUrl(winner.characterId)}" alt="${winnerName}" decoding="async" />
            <div class="arena-hero-aura-sweep" aria-hidden="true"></div>
            <div class="res-hero-vignette" aria-hidden="true"></div>
            <div class="arena-watermark" aria-hidden="true">${winMeta.enName}</div>

            <div class="res-champion-hud">
              <div class="cs-card-head">
                <span class="cs-slot-badge ${winIdx === 0 ? 'p1' : 'p2'}">${winIdx === 0 ? '1P' : p2Label}</span>
                <span class="cs-role-pill res-champ-badge">🏆 CHAMPION</span>
              </div>

              <div class="res-champion-bottom">
                <div class="arena-big-name p1" style="margin:0;">
                  <span class="big-en">${winMeta.enName}</span>
                  <span class="big-zh res-big-zh">${winnerName}</span>
                  <span class="res-role-sub">${winMeta.role}</span>
                </div>
                <div class="res-win-pip" title="勝利動作">
                  <canvas id="res-win-canvas" width="240" height="240"></canvas>
                </div>
              </div>
            </div>
          </div>

          <div class="res-stats-panel">
            <div class="res-rank-card">
              <span class="res-rank-badge ${rank === 'A' ? 'rank-a' : rank === 'B' ? 'rank-b' : ''}">${rank}</span>
              <div class="res-rank-meta">
                <div class="res-rank-title-row">
                  <h3>⚔️ 戰績總評 · ${rankLabel}</h3>
                  <span class="res-score-pill">SCORE ${world.roundWins[0]} : ${world.roundWins[1]}</span>
                </div>
                <div class="res-hp-row">
                  <span>勝者剩餘體力 ${winner.hp} / ${winner.maxHp} (${winnerHpPct}%)</span>
                  <span>最大連段 <strong>${maxCombo} Hits</strong></span>
                </div>
                <div class="res-hp-track">
                  <div class="res-hp-fill" style="width:${winnerHpPct}%"></div>
                </div>
              </div>
            </div>

            <div class="res-quote-box">
              <span class="res-quote-label">💬 勝利宣言</span>
              <p>${winQuote}</p>
            </div>

            <div class="res-compare-grid">
              <div class="res-player-stat-card p1 ${winIdx === 0 ? 'is-winner' : ''}">
                <div class="res-p-head">
                  <span class="cs-slot-badge p1">1P</span>
                  <strong>${p1Name}</strong>
                  ${winIdx === 0 ? '<span class="res-win-tag">WIN</span>' : ''}
                </div>
                <div class="res-p-metrics">
                  <div><span>造成總傷害</span><strong>${stats.damageDealt[0]}</strong></div>
                  <div><span>最高連段</span><strong>${stats.maxCombo[0]} Hits</strong></div>
                </div>
                <div class="res-dmg-track"><div class="res-dmg-bar p1" style="width:${p1DmgPct}%"></div></div>
              </div>

              <div class="res-player-stat-card p2 ${winIdx === 1 ? 'is-winner' : ''}">
                <div class="res-p-head">
                  <span class="cs-slot-badge p2">${p2Label}</span>
                  <strong>${p2Name}</strong>
                  ${winIdx === 1 ? '<span class="res-win-tag">WIN</span>' : ''}
                </div>
                <div class="res-p-metrics">
                  <div><span>造成總傷害</span><strong>${stats.damageDealt[1]}</strong></div>
                  <div><span>最高連段</span><strong>${stats.maxCombo[1]} Hits</strong></div>
                </div>
                <div class="res-dmg-track"><div class="res-dmg-bar p2" style="width:${p2DmgPct}%"></div></div>
              </div>
            </div>

            <div class="res-meta-strip">
              <span>🏟️ 對戰舞台：<strong>${this.getStageName(world.rules.stageId)}</strong></span>
              <span>🎮 對戰模式：<strong>${
                world.rules.isBoss
                  ? 'FINAL BOSS 挑戰戰'
                  : world.rules.mode === '2p_local'
                    ? '2P 同機對決'
                    : '1P 街機對戰 CPU'
              }</strong></span>
            </div>

            ${
              canChallengeBoss
                ? `<button id="res-boss-challenge" class="btn btn-boss-challenge res-boss-cta gp-focus" type="button">👹 挑戰最終頭目：${this.getCharName(packRegistry.getBossFighterId())}</button>`
                : ''
            }

            <div class="res-actions-grid">
              <button id="res-rematch" class="btn btn-gold ${canChallengeBoss ? '' : 'gp-focus'}" type="button">⚔️ 再戰一局</button>
              <button id="res-stage" class="btn btn-primary" type="button">🗺️ 更換場地</button>
              <button id="res-char" class="btn btn-primary" type="button">👥 更換角色</button>
              <button id="res-title" class="btn" type="button">🏠 回主選單</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const resCanvas = this.uiLayer.querySelector('#res-win-canvas') as HTMLCanvasElement | null;
    if (resCanvas) {
      let winFrame = 0;
      const drawWinPose = () => {
        if (!resCanvas.isConnected) return;
        const winSprite =
          spriteAtlas.getFrameCanvas(winner.characterId, 'WIN', winFrame, 2, winner.useAltColor) ??
          spriteAtlas.getFrameCanvas(winner.characterId, 'WIN', 0, 2, winner.useAltColor) ??
          spriteAtlas.getFullBodyPreviewCanvas(winner.characterId, winner.useAltColor) ??
          spriteAtlas.getCardPortraitCanvas(winner.characterId);
        const ctx = resCanvas.getContext('2d');
        if (ctx && winSprite) {
          ctx.imageSmoothingEnabled = false;
          ctx.clearRect(0, 0, 240, 240);
          ctx.drawImage(winSprite, 0, 0, winSprite.width, winSprite.height, 0, 0, 240, 240);
        }
      };
      drawWinPose();
      this.winAnimTimer = window.setInterval(() => {
        winFrame = (winFrame + 1) % 2;
        drawWinPose();
      }, 320);
    }

    this.uiLayer.querySelector('#res-boss-challenge')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      sel.mode = '1p_cpu';
      sel.p2Char = packRegistry.getBossFighterId();
      sel.isBoss = true;
      this.renderVsSplash(sel);
    });
    this.uiLayer.querySelector('#res-rematch')?.addEventListener('click', () => {
      this.audio.playSfx('ui_confirm');
      this.renderVsSplash(sel);
    });
    this.uiLayer.querySelector('#res-stage')?.addEventListener('click', () => {
      this.audio.playSfx('ui_confirm');
      this.renderStageSelect(sel);
    });
    this.uiLayer.querySelector('#res-char')?.addEventListener('click', () => {
      this.audio.playSfx('ui_confirm');
      this.renderCharSelect(sel);
    });
    this.uiLayer.querySelector('#res-title')?.addEventListener('click', () => {
      this.audio.playSfx('ui_cancel');
      this.callbacks.onExitToMenu();
    });
  }

  private getPauseNavItems(): HTMLElement[] {
    return Array.from(this.modalContent.querySelectorAll<HTMLElement>('[data-modal-nav]'));
  }

  private syncPauseFocus(items?: HTMLElement[]): void {
    const list = items ?? this.getPauseNavItems();
    if (list.length === 0) return;
    this.modalCursorIdx = ((this.modalCursorIdx % list.length) + list.length) % list.length;
    list.forEach((el, idx) => {
      const focused = idx === this.modalCursorIdx;
      el.classList.toggle('gp-focus', focused);
      el.setAttribute('aria-selected', focused ? 'true' : 'false');
    });
    const active = list[this.modalCursorIdx];
    if (document.activeElement instanceof HTMLElement && !active.contains(document.activeElement) && this.modal.contains(document.activeElement)) {
      document.activeElement.blur();
    }
    active.scrollIntoView({ block: 'nearest' });
  }

  private handlePauseModalNav(ev: {
    dy: number;
    dx: number;
    pressA: boolean;
    pressB: boolean;
    pressStart: boolean;
  }): void {
    const items = this.getPauseNavItems();
    if (ev.pressB || ev.pressStart) {
      this.audio.playSfx('ui_cancel');
      this.closeModalIfOpen();
      return;
    }
    if (items.length === 0) return;
    if (ev.dy !== 0) {
      this.modalCursorIdx = (this.modalCursorIdx + items.length + ev.dy) % items.length;
      this.audio.playSfx('ui_move');
      this.syncPauseFocus(items);
      return;
    }
    const active = items[Math.min(this.modalCursorIdx, items.length - 1)];
    if (!active) return;
    const navType = active.dataset.modalNav;

    if (ev.dx !== 0) {
      if (navType === 'range') {
        const input = active.querySelector<HTMLInputElement>('input[type="range"]');
        if (input) {
          const nextVal = Math.max(0, Math.min(100, Number(input.value) + ev.dx * 5));
          input.value = String(nextVal);
          input.dispatchEvent(new Event('input', { bubbles: true }));
          if (input.id === 'm-sfx') {
            this.audio.playSfx('hit_light');
          } else {
            this.audio.playSfx('ui_move');
          }
        }
        return;
      }
      if (navType === 'toggle') {
        const cb = active.querySelector<HTMLInputElement>('input[type="checkbox"]');
        if (cb) {
          cb.checked = !cb.checked;
          cb.dispatchEvent(new Event('change', { bubbles: true }));
          this.audio.playSfx('ui_confirm');
        }
        return;
      }
      return;
    }

    if (ev.pressA) {
      if (navType === 'toggle') {
        const cb = active.querySelector<HTMLInputElement>('input[type="checkbox"]');
        if (cb) {
          cb.checked = !cb.checked;
          cb.dispatchEvent(new Event('change', { bubbles: true }));
          this.audio.playSfx('ui_confirm');
        }
        return;
      }
      if (navType === 'range') {
        const input = active.querySelector<HTMLInputElement>('input[type="range"]');
        if (input?.id === 'm-sfx') {
          this.audio.playSfx('hit_medium');
        } else {
          this.audio.playSfx('ui_move');
        }
        active.classList.remove('gp-pulse');
        void active.offsetWidth;
        active.classList.add('gp-pulse');
        return;
      }
      this.audio.playSfx('ui_confirm');
      active.click();
    }
  }

  private getMatchRulesKeys(sel: AppSelection): Array<'rounds' | 'time' | 'diff' | 'boss' | 'superBars' | 'maxPct' | 'comeback' | 'close'> {
    const keys: Array<'rounds' | 'time' | 'diff' | 'boss' | 'superBars' | 'maxPct' | 'comeback' | 'close'> = [
      'rounds',
      'time',
    ];
    if (sel.mode === '1p_cpu') {
      keys.push('diff');
      if (packRegistry.getBossFighterId()) keys.push('boss');
    }
    keys.push('superBars', 'maxPct', 'comeback', 'close');
    return keys;
  }

  private adjustMatchRule(
    sel: AppSelection,
    key: 'rounds' | 'time' | 'diff' | 'boss' | 'superBars' | 'maxPct' | 'comeback',
    delta: number
  ): void {
    const step = delta < 0 ? -1 : 1;
    if (key === 'rounds') {
      const opts: Array<1 | 2 | 3> = [1, 2, 3];
      const idx = Math.max(0, opts.indexOf(sel.roundsToWin));
      sel.roundsToWin = opts[(idx + opts.length + step) % opts.length];
    } else if (key === 'time') {
      const opts: Array<{ sec: 60 | 99; inf: boolean }> = [
        { sec: 99, inf: false },
        { sec: 60, inf: false },
        { sec: 99, inf: true },
      ];
      const curIdx = sel.infiniteTime ? 2 : (sel.roundSeconds ?? 99) === 60 ? 1 : 0;
      const next = opts[(curIdx + opts.length + step) % opts.length];
      sel.roundSeconds = next.sec;
      sel.infiniteTime = next.inf;
    } else if (key === 'diff') {
      const opts: CpuDifficulty[] = ['easy', 'normal', 'hard'];
      const idx = Math.max(0, opts.indexOf(sel.cpuDifficulty));
      sel.cpuDifficulty = opts[(idx + opts.length + step) % opts.length];
    } else if (key === 'boss') {
      const bossId = packRegistry.getBossFighterId();
      const curBoss = sel.mode === '1p_cpu' && sel.p2Char === bossId && Boolean(sel.isBoss);
      if (!curBoss) {
        sel.p2Char = bossId;
        sel.isBoss = true;
      } else {
        sel.isBoss = false;
      }
    } else if (key === 'superBars') {
      const opts: Array<0 | 1 | 2 | 3 | 'infinite'> = [0, 1, 2, 3, 'infinite'];
      const idx = Math.max(0, opts.indexOf(sel.startingSuperBars ?? 0));
      sel.startingSuperBars = opts[(idx + opts.length + step) % opts.length];
    } else if (key === 'maxPct') {
      const opts: Array<0 | 50 | 100> = [0, 50, 100];
      const idx = Math.max(0, opts.indexOf(sel.startingMaxPct ?? 0));
      sel.startingMaxPct = opts[(idx + opts.length + step) % opts.length];
    } else if (key === 'comeback') {
      sel.comebackMeterAid = !sel.comebackMeterAid;
    }
    saveMatchRulesPrefs(sel);
  }

  private renderMatchRulesModalContents(sel: AppSelection): void {
    const keys = this.getMatchRulesKeys(sel);
    this.modalCursorIdx = Math.max(0, Math.min(keys.length - 1, this.modalCursorIdx));

    const roundsLabel = sel.roundsToWin === 1 ? '1 戰決勝' : sel.roundsToWin === 2 ? 'BEST OF 3' : 'BEST OF 5';
    const timeLabel = sel.infiniteTime ? '無限 ∞' : `${sel.roundSeconds ?? 99} 秒`;
    const diffLabel = sel.cpuDifficulty === 'easy' ? '簡單' : sel.cpuDifficulty === 'normal' ? '普通' : '困難';
    const bossId = packRegistry.getBossFighterId();
    const isBoss = sel.mode === '1p_cpu' && sel.p2Char === bossId && Boolean(sel.isBoss);
    const bossLabel = isBoss ? `👹 鎖定${this.getCharName(bossId)} BOSS` : '關閉';
    const sb = sel.startingSuperBars ?? 0;
    const superLabel =
      sb === 'infinite' ? '無限氣（爽打）' : sb === 3 ? '3 格（滿氣）' : sb === 0 ? '0 格（標準）' : `${sb} 格`;
    const mp = sel.startingMaxPct ?? 0;
    const maxLabel = mp === 100 ? '100%（滿格）' : mp === 50 ? '50%' : '0%（標準）';
    const comebackLabel = sel.comebackMeterAid ? '開（+500）' : '關';

    const rowDefs: Array<{
      key: 'rounds' | 'time' | 'diff' | 'boss' | 'superBars' | 'maxPct' | 'comeback';
      label: string;
      val: string;
      highlight?: boolean;
    }> = [
      { key: 'rounds', label: '🏆 勝場制', val: roundsLabel },
      { key: 'time', label: '⏱ 回合時間', val: timeLabel },
    ];
    if (sel.mode === '1p_cpu') {
      rowDefs.push({ key: 'diff', label: '🤖 CPU 難度', val: diffLabel });
      if (bossId) rowDefs.push({ key: 'boss', label: '👹 最終頭目挑戰', val: bossLabel, highlight: isBoss });
    }
    rowDefs.push(
      { key: 'superBars', label: '⚡ 開場 SUPER 氣量', val: superLabel, highlight: sb !== 0 },
      { key: 'maxPct', label: '🔥 開場 MAX 爆氣槽', val: maxLabel, highlight: mp !== 0 },
      { key: 'comeback', label: '💪 落敗方氣槽補助', val: comebackLabel }
    );

    const closeIdx = rowDefs.length;
    this.modalContent.innerHTML = `
      <div class="match-rules-modal">
        <div class="pm-header">
          <div class="pm-title-wrap">
            <span class="pm-badge">MATCH RULES</span>
            <h2 class="pm-title">⚙ 對戰規則設定</h2>
          </div>
          <span class="pm-stage-tag">${sel.mode === '1p_cpu' ? 'ARCADE' : sel.mode === '2p_local' ? 'VERSUS 2P' : 'TRAINING'}</span>
        </div>

        <div class="match-rules-list" role="listbox" aria-label="對戰規則">
          ${rowDefs
            .map(
              (row, i) => `
              <div class="match-rule-row ${this.modalCursorIdx === i ? 'gp-focus' : ''}" data-rule-idx="${i}" data-rule-key="${row.key}" role="option" aria-selected="${this.modalCursorIdx === i}">
                <span class="match-rule-label">${row.label}</span>
                <div class="match-rule-ctrl">
                  <button class="match-rule-arrow" type="button" data-rule-act="${row.key}:-1" aria-label="上一項">◀</button>
                  <button class="match-rule-val ${row.highlight ? 'is-accent' : ''}" type="button" data-rule-act="${row.key}:1">${row.val}</button>
                  <button class="match-rule-arrow" type="button" data-rule-act="${row.key}:1" aria-label="下一項">▶</button>
                </div>
              </div>`
            )
            .join('')}
        </div>

        <div class="match-rules-footer">
          <button id="mr-close" class="btn btn-gold match-rules-done ${this.modalCursorIdx === closeIdx ? 'gp-focus' : ''}" type="button">
            ✓ 完成並返回選角 (B)
          </button>
          <div class="pm-nav-hint">
            <span><kbd>↑↓</kbd> 選項目</span>
            <span><kbd>←→</kbd> 調數值</span>
            <span><kbd>A</kbd> 切換</span>
            <span><kbd>B</kbd>/<kbd>Y</kbd> 關閉</span>
          </div>
        </div>
      </div>
    `;

    this.modalContent.querySelectorAll<HTMLElement>('.match-rule-row').forEach((rowEl) => {
      rowEl.addEventListener('mouseenter', () => {
        const idx = Number(rowEl.dataset.ruleIdx);
        if (!Number.isNaN(idx)) {
          this.modalCursorIdx = idx;
          this.modalContent.querySelectorAll('.match-rule-row, #mr-close').forEach((el, j) => {
            el.classList.toggle('gp-focus', j === idx);
          });
        }
      });
    });

    this.modalContent.querySelectorAll<HTMLButtonElement>('[data-rule-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [rawKey, rawDelta] = btn.dataset.ruleAct!.split(':');
        const key = rawKey as 'rounds' | 'time' | 'diff' | 'boss' | 'superBars' | 'maxPct' | 'comeback';
        const delta = Number(rawDelta) || 1;
        this.audio.unlock();
        this.modalCursorIdx = keys.indexOf(key);
        this.adjustMatchRule(sel, key, delta);
        this.audio.playSfx('ui_move');
        this.renderMatchRulesModalContents(sel);
      });
    });

    this.modalContent.querySelector('#mr-close')?.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playSfx('ui_confirm');
      this.closeMatchRulesModal();
    });
  }

  private closeMatchRulesModal(): void {
    const sel = this.matchRulesSel ?? this.lastSelection;
    this.matchRulesSel = null;
    this.closeModalIfOpen();
    if (sel && this.currentScreen === 'char_select') {
      this.renderCharSelect(sel);
    }
  }

  public openMatchRulesModal(sel: AppSelection): void {
    this.stopMovePreviewLoop();
    this.modalMode = 'match_rules';
    this.matchRulesSel = sel;
    this.modalCursorIdx = 0;
    this.modal.classList.add('modal-match-rules');
    this.modal.classList.remove('modal-pause', 'modal-movelist');
    this.renderMatchRulesModalContents(sel);
    if (!this.modal.open) {
      this.modal.showModal();
    }
  }

  private handleMatchRulesModalNav(ev: {
    dy: number;
    dx: number;
    pressA: boolean;
    pressB: boolean;
    pressStart: boolean;
  }): void {
    const sel = this.matchRulesSel ?? this.lastSelection;
    if (!sel) {
      this.closeMatchRulesModal();
      return;
    }
    if (ev.pressB || ev.pressStart) {
      this.audio.playSfx('ui_cancel');
      this.closeMatchRulesModal();
      return;
    }
    const keys = this.getMatchRulesKeys(sel);
    if (ev.dy !== 0) {
      this.modalCursorIdx = (this.modalCursorIdx + keys.length + ev.dy) % keys.length;
      this.audio.playSfx('ui_move');
      this.modalContent.querySelectorAll('.match-rule-row, #mr-close').forEach((el, idx) => {
        el.classList.toggle('gp-focus', idx === this.modalCursorIdx);
        if (idx === this.modalCursorIdx) (el as HTMLElement).scrollIntoView({ block: 'nearest' });
      });
      return;
    }
    const activeKey = keys[Math.min(this.modalCursorIdx, keys.length - 1)];
    if (!activeKey) return;
    if (activeKey === 'close') {
      if (ev.pressA) {
        this.audio.playSfx('ui_confirm');
        this.closeMatchRulesModal();
      }
      return;
    }
    if (ev.dx !== 0 || ev.pressA) {
      this.adjustMatchRule(sel, activeKey, ev.dx !== 0 ? ev.dx : 1);
      this.audio.playSfx(ev.pressA ? 'ui_confirm' : 'ui_move');
      this.renderMatchRulesModalContents(sel);
    }
  }

  public openPauseModal(): void {
    this.stopMovePreviewLoop();
    this.modalMode = 'pause';
    this.modalCursorIdx = 0;
    this.modal.classList.add('modal-pause');
    this.modal.classList.remove('modal-movelist', 'modal-match-rules');

    const audioState = this.audio.getState();
    const bgmPct = Math.round(audioState.bgmVol * 100);
    const sfxPct = Math.round(audioState.sfxVol * 100);

    this.modalContent.innerHTML = `
      <div class="pm-header">
        <div class="pm-title-wrap">
          <span class="pm-badge">PAUSED</span>
          <h2 class="pm-title">⏸ 遊戲暫停</h2>
        </div>
        <span class="pm-stage-tag">${this.lastSelection ? this.getStageName(this.lastSelection.stageId) : '對戰中'}</span>
      </div>

      <div class="pm-list" role="listbox" aria-label="暫停選單">
        <button id="m-resume" class="pm-row pm-row-action pm-row-gold" type="button" data-modal-nav="action" data-nav-idx="0">
          <span class="pm-row-label">▶ 繼續對戰</span>
          <span class="pm-row-hint">RESUME</span>
        </button>

        <div id="m-bgm-row" class="pm-row pm-row-range" data-modal-nav="range" data-nav-idx="1" role="option" tabindex="-1">
          <span class="pm-row-label">🎵 BGM 音量</span>
          <div class="pm-range-ctrl">
            <input id="m-bgm" type="range" min="0" max="100" step="5" value="${bgmPct}" aria-label="BGM 音量" tabindex="-1" />
            <span id="m-bgm-val" class="pm-val-pill">${bgmPct}%</span>
          </div>
        </div>

        <div id="m-sfx-row" class="pm-row pm-row-range" data-modal-nav="range" data-nav-idx="2" role="option" tabindex="-1">
          <span class="pm-row-label">💥 SFX 音量</span>
          <div class="pm-range-ctrl">
            <input id="m-sfx" type="range" min="0" max="100" step="5" value="${sfxPct}" aria-label="SFX 音量" tabindex="-1" />
            <span id="m-sfx-val" class="pm-val-pill">${sfxPct}%</span>
          </div>
        </div>

        <label id="m-hitbox-row" class="pm-row pm-row-toggle" data-modal-nav="toggle" data-nav-idx="3" role="option" tabindex="-1">
          <span class="pm-row-label">📦 顯示 5 類碰撞判定框</span>
          <span class="pm-toggle-ctrl">
            <input id="m-hitbox" type="checkbox" ${this.showHitboxes ? 'checked' : ''} tabindex="-1" />
            <span id="m-hitbox-val" class="pm-toggle-pill ${this.showHitboxes ? 'on' : ''}">${this.showHitboxes ? '開啟' : '關閉'}</span>
          </span>
        </label>

        <label id="m-assist-row" class="pm-row pm-row-toggle" data-modal-nav="toggle" data-nav-idx="4" role="option" tabindex="-1">
          <span class="pm-row-label">✨ 連段輔助（12f 輸入緩衝）</span>
          <span class="pm-toggle-ctrl">
            <input id="m-assist" type="checkbox" ${this.input.settings.comboAssist ? 'checked' : ''} tabindex="-1" />
            <span id="m-assist-val" class="pm-toggle-pill ${this.input.settings.comboAssist ? 'on' : ''}">${this.input.settings.comboAssist ? '開啟' : '關閉'}</span>
          </span>
        </label>

        <label id="m-assist-mode-row" class="pm-row pm-row-toggle" data-modal-nav="toggle" data-nav-idx="5" role="option" tabindex="-1">
          <span class="pm-row-label">🎯 幫手模式（方向指定 / 派對隨機）</span>
          <span class="pm-toggle-ctrl">
            <input id="m-assist-mode" type="checkbox" ${(this.lastSelection?.assistControlMode ?? 'directional') === 'directional' ? 'checked' : ''} tabindex="-1" />
            <span id="m-assist-mode-val" class="pm-toggle-pill ${(this.lastSelection?.assistControlMode ?? 'directional') === 'directional' ? 'on' : ''}">${(this.lastSelection?.assistControlMode ?? 'directional') === 'directional' ? '方向指定' : '派對隨機'}</span>
          </span>
        </label>

        <button id="m-movelist" class="pm-row pm-row-action pm-row-primary" type="button" data-modal-nav="action" data-nav-idx="6">
          <span class="pm-row-label">📖 角色招式表與動畫展示</span>
          <span class="pm-row-hint">MOVE LIST</span>
        </button>

        <button id="m-restart" class="pm-row pm-row-action" type="button" data-modal-nav="action" data-nav-idx="7">
          <span class="pm-row-label">🔄 重新開局</span>
          <span class="pm-row-hint">RESTART</span>
        </button>

        <button id="m-char" class="pm-row pm-row-action" type="button" data-modal-nav="action" data-nav-idx="8">
          <span class="pm-row-label">👥 回選角畫面</span>
          <span class="pm-row-hint">CHAR SELECT</span>
        </button>

        <button id="m-exit" class="pm-row pm-row-action pm-row-danger" type="button" data-modal-nav="action" data-nav-idx="9">
          <span class="pm-row-label">🏠 回主選單</span>
          <span class="pm-row-hint">TITLE</span>
        </button>
      </div>

      <div class="modal-legend-bar">
        <span><kbd>↕</kbd> 選擇</span>
        <span><kbd>↔</kbd> 調整/切換</span>
        <span><kbd>A</kbd> 確認</span>
        <span><kbd>B / START</kbd> 繼續</span>
      </div>
    `;

    if (!this.modal.open) this.modal.showModal();

    const navItems = this.getPauseNavItems();
    navItems.forEach((el, idx) => {
      el.addEventListener('pointerenter', () => {
        this.modalCursorIdx = idx;
        this.syncPauseFocus(navItems);
      });
    });
    this.syncPauseFocus(navItems);

    this.modalContent.querySelector('#m-resume')?.addEventListener('click', () => {
      this.closeModalIfOpen();
    });

    const bgmValEl = this.modalContent.querySelector('#m-bgm-val');
    this.modalContent.querySelector('#m-bgm')?.addEventListener('input', (e) => {
      const pct = Number((e.currentTarget as HTMLInputElement).value);
      if (bgmValEl) bgmValEl.textContent = `${pct}%`;
      this.audio.setVolumes(pct / 100, this.audio.getState().sfxVol);
    });

    const sfxValEl = this.modalContent.querySelector('#m-sfx-val');
    this.modalContent.querySelector('#m-sfx')?.addEventListener('input', (e) => {
      const pct = Number((e.currentTarget as HTMLInputElement).value);
      if (sfxValEl) sfxValEl.textContent = `${pct}%`;
      this.audio.setVolumes(this.audio.getState().bgmVol, pct / 100);
    });

    const hitboxValEl = this.modalContent.querySelector('#m-hitbox-val');
    this.modalContent.querySelector('#m-hitbox')?.addEventListener('change', (e) => {
      this.showHitboxes = (e.currentTarget as HTMLInputElement).checked;
      this.btnHitboxToggle.textContent = this.showHitboxes ? '📦 框:開' : '📦 框';
      if (hitboxValEl) {
        hitboxValEl.textContent = this.showHitboxes ? '開啟' : '關閉';
        hitboxValEl.classList.toggle('on', this.showHitboxes);
      }
      this.callbacks.onToggleDebugBoxes(this.showHitboxes);
    });

    const assistValEl = this.modalContent.querySelector('#m-assist-val');
    this.modalContent.querySelector('#m-assist')?.addEventListener('change', (e) => {
      const enabled = (e.currentTarget as HTMLInputElement).checked;
      this.input.settings.comboAssist = enabled;
      saveControlSettings(this.input.settings);
      if (assistValEl) {
        assistValEl.textContent = enabled ? '開啟' : '關閉';
        assistValEl.classList.toggle('on', enabled);
      }
      this.callbacks.onComboAssistChange(enabled);
    });

    const assistModeValEl = this.modalContent.querySelector('#m-assist-mode-val');
    this.modalContent.querySelector('#m-assist-mode')?.addEventListener('change', (e) => {
      const isDir = (e.currentTarget as HTMLInputElement).checked;
      if (this.lastSelection) {
        this.lastSelection.assistControlMode = isDir ? 'directional' : 'random';
      }
      if (assistModeValEl) {
        assistModeValEl.textContent = isDir ? '方向指定' : '派對隨機';
        assistModeValEl.classList.toggle('on', isDir);
      }
      this.showToast(isDir ? '🎯 幫手模式已切換：方向指定，下局生效' : '🎲 幫手模式已切換：派對隨機，下局生效');
    });

    this.modalContent.querySelector('#m-movelist')?.addEventListener('click', () => {
      this.openMoveListModal(true);
    });
    this.modalContent.querySelector('#m-restart')?.addEventListener('click', () => {
      this.modalSuppressClosePause = true;
      this.closeModalIfOpen();
      this.callbacks.onStartMatch();
    });
    this.modalContent.querySelector('#m-char')?.addEventListener('click', () => {
      this.modalSuppressClosePause = true;
      this.closeModalIfOpen();
      if (this.lastSelection) this.renderCharSelect(this.lastSelection);
    });
    this.modalContent.querySelector('#m-exit')?.addEventListener('click', () => {
      this.modalSuppressClosePause = true;
      this.closeModalIfOpen();
      this.callbacks.onExitToMenu();
    });
  }

  private getMoveMetaDict(): {
    inputTokens: Partial<Record<MoveId, string[]>>;
    inputHint: Partial<Record<MoveId, string>>;
    moveNote: Partial<Record<CharacterId, Partial<Record<MoveId, string>>>>;
  } {
    return {
      inputTokens: {
        '5LP': ['站', 'LP'],
        '5HP': ['站', 'HP'],
        '2HK': ['↓', '+', 'HK'],
        '6LP': ['→', '+', 'LP'],
        '6MP': ['→', '+', 'MP'],
        '6HP': ['→', '+', 'HP'],
        '6LK': ['→', '+', 'LK'],
        '6MK': ['→', '+', 'MK'],
        '6HK': ['→', '+', 'HK'],
        '4LP': ['←', '+', 'LP'],
        '4MP': ['←', '+', 'MP'],
        '4HP': ['←', '+', 'HP'],
        '4LK': ['←', '+', 'LK'],
        '4MK': ['←', '+', 'MK'],
        '4HK': ['←', '+', 'HK'],
        M14P: ['←蓄22f', '→', '+', '拳'],
        M14K: ['←蓄22f', '→', '+', '腳'],
        M5: ['LP', '+', 'LK'],
        M6: ['↓', '↘', '→', '+', '拳'],
        M7: ['→', '↓', '↘', '+', '拳'],
        M8: ['↓', '↙', '←', '+', '腳'],
        M9: ['↓', '↙', '←', '+', '拳'],
        M13: ['↓', '↘', '→', '+', '腳'],
        M10: ['↓↘→×2', '+', '拳/腳'],
        M11: ['HP', '+', 'HK'],
        M12: ['MP', '+', 'MK'],
      },
      inputHint: {
        '5LP': '站姿輕拳 · 快速起手搶招',
        '5HP': '站姿重拳 · 高傷害/破防主軸',
        '2HK': '蹲姿重腳 · 下段掃倒起倒',
        '6LP': '→ + LP（前壓特殊技）',
        '6MP': '→ + MP（特殊技 · 可取消必殺）',
        '6HP': '→ + HP（特殊技 · 可取消必殺）',
        '6LK': '→ + LK（前壓特殊技）',
        '6MK': '→ + MK（特殊技 · 可取消必殺）',
        '6HK': '→ + HK（特殊技 · 可取消必殺）',
        '4LP': '← + LP（退步反擊特殊技）',
        '4MP': '← + MP（防反／牽制特殊技）',
        '4HP': '← + HP（防反／對空特殊技）',
        '4LK': '← + LK（退步下段牽制）',
        '4MK': '← + MK（防反／中距牽制）',
        '4HK': '← + HK（退步反擊／對空重腳）',
        M14P: '按住 ←/↙ 22f 蓄力後 → + 拳（雙拳 EX 強化）',
        M14K: '按住 ←/↙ 22f 蓄力後 → + 腳（雙腳 EX 強化）',
        M5: 'LP + LK（←為後投 · 7f 可拆投）',
        M6: '↓↘→ + 拳（雙拳 EX）',
        M7: '→↓↘ + 拳（雙拳 EX）',
        M8: '↓↙← + 腳（雙腳 EX）',
        M9: '↓↙← + 拳（雙拳 EX）',
        M13: '↓↘→ + 腳（雙腳 EX）',
        M10: '↓↘→↓↘→ / ↓↙←↓↙← + 拳/腳（2格氣）',
        M11: 'HP + HK（指令重摔 · 不可防禦）',
        M12: 'MP + MK（當身反擊架勢）',
      },
      moveNote: {
      },
    };
  }

  private handleMoveListModalNav(ev: {
    dy: number;
    pressA: boolean;
    pressB: boolean;
    pressX: boolean;
    pressY: boolean;
    pressLB: boolean;
    pressRB: boolean;
    pressStart: boolean;
  }): void {
    if (ev.pressStart) {
      this.audio.playSfx('ui_cancel');
      this.closeModalIfOpen();
      return;
    }
    if (ev.pressB) {
      this.handleModalBackAction();
      return;
    }
    if (ev.pressLB || ev.pressRB) {
      const order = packRegistry.getFighterOrder();
      const idx = Math.max(0, order.indexOf(this.movePreviewCharId));
      const step = ev.pressLB ? -1 : 1;
      const nextCid = order[(idx + order.length + step) % order.length];
      this.audio.playSfx('ui_move');
      this.renderMoveListCharacter(nextCid);
      return;
    }
    if (ev.dy !== 0) {
      const tcList = packRegistry.getFighterSpec(this.movePreviewCharId)?.targetCombos ?? [];
      const total = tcList.length + this.movePreviewList.length;
      if (total > 0) {
        this.movePreviewCursorIdx = (this.movePreviewCursorIdx + total + ev.dy) % total;
        this.audio.playSfx('ui_move');
        if (this.movePreviewCursorIdx < tcList.length) {
          this.selectTargetComboPreview(tcList[this.movePreviewCursorIdx].id, true);
        } else {
          this.selectMovePreview(this.movePreviewCursorIdx - tcList.length, true);
        }
        return;
      }
    }
    if (ev.pressA) {
      this.audio.playSfx('ui_confirm');
      this.replayMovePreview();
      return;
    }
    if (ev.pressX) {
      this.movePreviewSlowMo = !this.movePreviewSlowMo;
      this.audio.playSfx('ui_move');
      this.syncMovePreviewControls();
      return;
    }
    if (ev.pressY) {
      this.movePreviewAltColor = !this.movePreviewAltColor;
      this.audio.playSfx('ui_move');
      this.syncMovePreviewControls();
    }
  }

  private replayMovePreview(): void {
    this.movePreviewElapsedMs = 0;
    this.movePreviewLastTs = performance.now();
    this.movePreviewProgress = 0;
    this.drawMovePreviewCanvas();
  }

  private syncMovePreviewControls(): void {
    const slowBtn = this.modalContent.querySelector('#ml-btn-slow');
    const palBtn = this.modalContent.querySelector('#ml-btn-palette');
    const speedBadge = this.modalContent.querySelector('#ml-badge-speed');
    const palBadge = this.modalContent.querySelector('#ml-badge-pal');
    if (slowBtn) {
      slowBtn.textContent = `🐢 速度 ${this.movePreviewSlowMo ? '0.5x' : '1.0x'} (X)`;
      slowBtn.classList.toggle('active', this.movePreviewSlowMo);
    }
    if (palBtn) {
      palBtn.textContent = `🎨 配色 ${this.movePreviewAltColor ? 'P2' : 'P1'} (Y)`;
      palBtn.classList.toggle('active', this.movePreviewAltColor);
    }
    if (speedBadge) speedBadge.textContent = this.movePreviewSlowMo ? '0.5x' : '1.0x';
    if (palBadge) {
      palBadge.textContent = this.movePreviewAltColor ? 'P2' : 'P1';
      palBadge.classList.toggle('p2', this.movePreviewAltColor);
    }
    this.drawMovePreviewCanvas();
  }

  private getMoveKindLabel(mid: MoveId, kind: string, chargeRequired?: boolean): { label: string; cls: string } {
    if (mid === 'M10') return { label: '超必殺', cls: 'k-super' };
    if (mid === 'M14P' || mid === 'M14K' || chargeRequired) return { label: '蓄力技', cls: 'k-charge' };
    if (mid === 'M11' || mid === 'M5' || kind === 'T') return { label: '投技', cls: 'k-throw' };
    if (mid === 'M12') return { label: '當身', cls: 'k-counter' };
    if (
      mid === '6LP' ||
      mid === '6MP' ||
      mid === '6HP' ||
      mid === '6LK' ||
      mid === '6MK' ||
      mid === '6HK' ||
      mid === '4LP' ||
      mid === '4MP' ||
      mid === '4HP' ||
      mid === '4LK' ||
      mid === '4MK' ||
      mid === '4HK'
    ) {
      return { label: '特殊技', cls: 'k-cmd' };
    }
    if (mid === '5LP' || mid === '5HP' || mid === '2HK') return { label: '基本技', cls: 'k-norm' };
    return { label: '必殺技', cls: 'k-spec' };
  }

  private getMoveGuardLabel(level: string): string {
    switch (level) {
      case 'H': return '上段 H';
      case 'M': return '中段 M';
      case 'L': return '下段 L';
      case 'T': return '摔技 T';
      case 'UB': return '破防 UB';
      default: return '—';
    }
  }

  private formatTcStepButton(mid: MoveId): string {
    if (mid.startsWith('5')) return mid.slice(1);
    if (mid.startsWith('2')) return `↓${mid.slice(1)}`;
    if (mid.startsWith('6')) return `→${mid.slice(1)}`;
    if (mid.startsWith('4')) return `←${mid.slice(1)}`;
    if (mid.startsWith('j')) return `空${mid.slice(1)}`;
    return mid;
  }

  private getCommandTraitBadges(m: {
    level: string;
    isOverhead?: boolean;
    invuln?: { flags: string[] } | null;
    motionDisplacement?: unknown;
    guardPointWindow?: unknown;
    armorHits?: number;
    chargeRequired?: boolean;
  }): string[] {
    const out: string[] = [];
    if (m.chargeRequired) out.push('22f蓄力');
    if (m.isOverhead || m.level === 'M') out.push('中段 Overhead');
    else if (m.level === 'L') out.push('下段 Low');
    if (m.invuln?.flags?.includes('antiair')) out.push('對空 Anti-Air');
    if (m.guardPointWindow) out.push('防反');
    if (m.armorHits && m.armorHits > 0) out.push('霸體');
    if (m.motionDisplacement) out.push('突進');
    return out.slice(0, 3);
  }

  private getMoveListForChar(cid: CharacterId): MoveId[] {
    const sp = packRegistry.getFighterSpec(cid);
    const order: MoveId[] = [
      '6LP', '6MP', '6HP', '6LK', '6MK', '6HK',
      '4LP', '4MP', '4HP', '4LK', '4MK', '4HK',
      'M14P', 'M14K',
      'M6', 'M7', 'M8', 'M9', 'M13',
      'M10', 'M5', 'M11', 'M12',
      '5LP', '5HP', '2HK',
    ];
    if (!sp) return [];
    return order.filter((mid) => Boolean(sp.moves[mid] && !sp.moves[mid].disabled));
  }

  private renderMoveListCharacter(cid: CharacterId): void {
    this.stopMovePreviewLoop();
    this.movePreviewCharId = cid;
    this.movePreviewTcRoute = null;
    void spriteAtlas.ensureFightersLoaded([cid]).catch(() => {});
    void vfxAtlas.ensureFightersLoaded([cid]).catch(() => {});
    this.movePreviewMoveIdx = 0;
    this.movePreviewCursorIdx = 0;
    this.movePreviewElapsedMs = 0;
    this.movePreviewProgress = 0;
    this.movePreviewList = this.getMoveListForChar(cid);

    const sp = packRegistry.getFighterSpec(cid);
    const meta = charMeta(cid);
    const dict = this.getMoveMetaDict();

    // Update top char strip active state
    this.modalContent.querySelectorAll<HTMLButtonElement>('.ml-char-pill').forEach((btn) => {
      const isActive = btn.dataset.char === cid;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      if (isActive) btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });

    // Update left hero column
    const heroCol = this.modalContent.querySelector<HTMLElement>('#ml-hero-col');
    if (heroCol) {
      heroCol.style.setProperty('--char-accent', meta.color);
      const hpPct = Math.min(100, Math.round(((sp?.hp ?? 1000) / 1200) * 100));
      const guardPct = Math.min(100, Math.round(((sp?.guardMax ?? 100) / 125) * 100));
      const spdVal = sp?.mobility?.walkFwd ?? 2.6;
      const spdPct = Math.min(100, Math.round(((spdVal - 1.6) / 2.2) * 100));
      heroCol.innerHTML = `
        <div class="ml-hero-art-wrap">
          <div class="ml-hero-glow"></div>
          <img id="ml-hero-img" class="ml-hero-img" src="${this.getHeroArtUrl(cid)}" alt="${sp?.name ?? meta.zhName}" />
          <div class="ml-hero-top-badges">
            <span class="ml-char-role">${meta.role}</span>
          </div>
          <div class="ml-hero-name-plate">
            <div class="ml-hero-zh">${sp?.name ?? meta.zhName}</div>
            <div class="ml-hero-en">${meta.enName}</div>
          </div>
        </div>
        <div class="ml-hero-stats">
          <div class="ml-stat-row">
            <span class="ml-stat-label">體力 HP</span>
            <div class="ml-stat-track"><div class="ml-stat-fill hp" style="width:${hpPct}%;"></div></div>
            <span class="ml-stat-num">${sp?.hp ?? '—'}</span>
          </div>
          <div class="ml-stat-row">
            <span class="ml-stat-label">防禦 GD</span>
            <div class="ml-stat-track"><div class="ml-stat-fill gd" style="width:${guardPct}%;"></div></div>
            <span class="ml-stat-num">${sp?.guardMax ?? '—'}</span>
          </div>
          <div class="ml-stat-row">
            <span class="ml-stat-label">機動 SPD</span>
            <div class="ml-stat-track"><div class="ml-stat-fill spd" style="width:${spdPct}%;"></div></div>
            <span class="ml-stat-num">${spdVal.toFixed(1)}</span>
          </div>
        </div>
        <div class="ml-hero-tags">
          ${meta.highlights.map((h) => `<span class="ml-hero-tag">${h}</span>`).join('')}
        </div>
      `;
    }

    // Update middle move list column (grouped: Target Combos, 6/4 Command Normals, Charge Specials, Specials/Super, Throws/Basics)
    const movesEl = this.modalContent.querySelector<HTMLElement>('#ml-moves-list');
    if (movesEl && sp) {
      const tcList: TargetComboRoute[] = sp.targetCombos ?? [];
      const tcSectionHtml =
        tcList.length > 0
          ? `
            <div class="ml-group-hdr tc">⚡ 連續技 TARGET COMBO (${tcList.length})</div>
            <div class="ml-tc-list">
              ${tcList
                .map((tc) => {
                  const chainHtml = tc.sequence
                    .map((stepMid) => `<kbd class="ml-tc-key">${this.formatTcStepButton(stepMid)}</kbd>`)
                    .join('<span class="ml-tc-arrow">→</span>');
                  const lastStep = tc.steps[tc.steps.length - 1];
                  const badges: string[] = [];
                  if (lastStep?.onFinalHit === 'knockdown' || lastStep?.onFinalHit === 'hardKnockdown') badges.push('擊倒');
                  else if (lastStep?.onFinalHit === 'wallBounce') badges.push('彈牆');
                  else if (lastStep?.onFinalHit === 'launch') badges.push('浮空');
                  if (lastStep?.finalCancel?.includes('SC')) badges.push('可取消必殺');
                  if (lastStep?.finalCancel?.includes('SU')) badges.push('可取消大絕');
                  return `
                    <div class="ml-tc-card" data-tc-id="${tc.id}" title="點擊播放完整連續技動畫">
                      <div class="ml-tc-top">
                        <span class="ml-tc-name">${tc.name}</span>
                        <span class="ml-tc-badges">${badges.map((b) => `<span class="ml-trait-chip tc">${b}</span>`).join('')}</span>
                      </div>
                      <div class="ml-tc-chain">${chainHtml}</div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
          : '';

      const groupOf = (mid: MoveId, chargeReq?: boolean): 'cmd' | 'charge' | 'spec' | 'util' => {
        if (mid === 'M14P' || mid === 'M14K' || chargeReq) return 'charge';
        if (
          mid === '6LP' || mid === '6MP' || mid === '6HP' || mid === '6LK' || mid === '6MK' || mid === '6HK' ||
          mid === '4LP' || mid === '4MP' || mid === '4HP' || mid === '4LK' || mid === '4MK' || mid === '4HK'
        ) {
          return 'cmd';
        }
        if (mid === 'M6' || mid === 'M7' || mid === 'M8' || mid === 'M9' || mid === 'M13' || mid === 'M10') {
          return 'spec';
        }
        return 'util';
      };

      const groupTitles: Record<'cmd' | 'charge' | 'spec' | 'util', string> = {
        cmd: '🎯 特殊通常技（6/4 + 手/腳）',
        charge: '⚡ 蓄力必殺（←蓄22f → + P/K）',
        spec: '🔥 必殺技 / 超必殺',
        util: '🤼 投技・當身・基本技',
      };

      let lastGroup: string = '';
      const moveRowsHtml = this.movePreviewList
        .map((mid, idx) => {
          const m = sp.moves[mid];
          const grp = groupOf(mid, m.chargeRequired);
          const hdr = grp !== lastGroup ? `<div class="ml-group-hdr ${grp}">${groupTitles[grp]}</div>` : '';
          lastGroup = grp;
          const k = this.getMoveKindLabel(mid, m.kind, m.chargeRequired);
          const tokens = dict.inputTokens[mid] ?? [];
          const shortCmd = tokens.join('');
          const isPlusFrame = typeof m.blockAdv === 'number' && m.blockAdv > 0;
          const traits = grp === 'cmd' || grp === 'charge' ? this.getCommandTraitBadges(m) : [];
          return `${hdr}
            <button type="button" class="ml-move-row ${idx === 0 ? 'active gp-focus' : ''}" data-move-idx="${idx}" data-move-id="${mid}">
              <div class="ml-move-row-top">
                <span class="ml-move-id-pill ${k.cls}">${mid}</span>
                <span class="ml-move-name">${m.name}</span>
                ${isPlusFrame ? `<span class="ml-plus-badge">+${m.blockAdv}f</span>` : ''}
                <span class="ml-move-kind-chip ${k.cls}">${k.label}</span>
              </div>
              <div class="ml-move-row-sub">
                <span class="ml-move-cmd">${shortCmd}</span>
                ${
                  traits.length > 0
                    ? `<span class="ml-row-traits">${traits.map((t) => `<span class="ml-trait-chip">${t}</span>`).join('')}</span>`
                    : ''
                }
                <span class="ml-move-fmini">${m.startup}/${m.active}/${m.recovery}f</span>
              </div>
            </button>
          `;
        })
        .join('');

      movesEl.innerHTML = tcSectionHtml + moveRowsHtml;
      movesEl.scrollTop = 0;

      movesEl.querySelectorAll<HTMLButtonElement>('.ml-move-row').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.moveIdx ?? 0);
          this.movePreviewCursorIdx = tcList.length + idx;
          this.audio.playSfx('ui_move');
          this.selectMovePreview(idx, false);
        });
      });

      movesEl.querySelectorAll<HTMLElement>('.ml-tc-card').forEach((card, tcIdx) => {
        card.addEventListener('click', () => {
          const tcId = card.dataset.tcId;
          if (!tcId) return;
          this.movePreviewCursorIdx = tcIdx;
          this.audio.playSfx('ui_move');
          this.selectTargetComboPreview(tcId, false);
        });
      });
    }

    // Update stage accent
    const previewCol = this.modalContent.querySelector<HTMLElement>('#ml-preview-col');
    if (previewCol) {
      previewCol.style.setProperty('--char-accent', meta.color);
    }

    const firstTc = sp?.targetCombos?.[0];
    if (firstTc) {
      this.movePreviewCursorIdx = 0;
      this.selectTargetComboPreview(firstTc.id, false);
    } else {
      this.movePreviewCursorIdx = 0;
      this.selectMovePreview(0, false);
    }
    this.startMovePreviewLoop();
  }

  private selectTargetComboPreview(tcId: string, scrollIntoView = false): void {
    const sp = packRegistry.getFighterSpec(this.movePreviewCharId);
    const tcIdx = sp?.targetCombos?.findIndex((r) => r.id === tcId) ?? -1;
    const tc = tcIdx >= 0 ? sp?.targetCombos?.[tcIdx] : undefined;
    if (!sp || !tc) return;
    this.movePreviewTcRoute = tc;
    this.movePreviewCursorIdx = tcIdx;

    this.modalContent.querySelectorAll<HTMLButtonElement>('.ml-move-row').forEach((btn) => {
      btn.classList.remove('active', 'gp-focus');
    });
    this.modalContent.querySelectorAll<HTMLElement>('.ml-tc-card').forEach((card) => {
      const isActive = card.dataset.tcId === tcId;
      card.classList.toggle('active', isActive);
      card.classList.toggle('gp-focus', isActive);
      if (isActive && scrollIntoView) {
        card.scrollIntoView({ block: 'nearest' });
      }
    });

    const infoCard = this.modalContent.querySelector<HTMLElement>('#ml-info-card');
    if (infoCard) {
      const chainHtml = tc.sequence
        .map((stepMid) => `<kbd class="ml-tc-key">${this.formatTcStepButton(stepMid)}</kbd>`)
        .join('<span class="ml-tc-arrow">→</span>');
      const lastStep = tc.steps[tc.steps.length - 1];
      const tags: string[] = ['完整連段預覽', '命中取消 (TC)'];
      if (lastStep?.onFinalHit === 'knockdown') tags.push('擊倒');
      else if (lastStep?.onFinalHit === 'hardKnockdown') tags.push('硬擊倒');
      else if (lastStep?.onFinalHit === 'wallBounce') tags.push('彈牆');
      else if (lastStep?.onFinalHit === 'launch') tags.push('浮空追擊');
      else if (lastStep?.onFinalHit === 'groundBounce') tags.push('彈地');
      if (lastStep?.finalCancel?.includes('SC')) tags.push('可取消必殺');
      if (lastStep?.finalCancel?.includes('EC')) tags.push('可取消 EX');
      if (lastStep?.finalCancel?.includes('SU')) tags.push('可取消超必殺');

      const totalStartup = sp.moves[tc.sequence[0]]?.startup ?? 0;
      const totalDmg = tc.sequence.reduce((acc, mid, i) => {
        const base = sp.moves[mid]?.damage ?? 0;
        const scale = i === 0 ? 1 : i === 1 ? 0.88 : 0.78;
        return acc + Math.round(base * scale);
      }, 0);
      const totalFrames = tc.sequence.reduce((acc, mid) => {
        const mv = sp.moves[mid];
        return acc + (mv ? mv.startup + mv.active + mv.recovery : 0);
      }, 0);
      const blockStr =
        lastStep && typeof lastStep.finalBlockAdv === 'number'
          ? lastStep.finalBlockAdv > 0
            ? `+${lastStep.finalBlockAdv}f`
            : `${lastStep.finalBlockAdv}f`
          : '—';
      const blockCls =
        lastStep && typeof lastStep.finalBlockAdv === 'number'
          ? lastStep.finalBlockAdv >= 0
            ? 'adv-pos'
            : 'adv-neg'
          : '';

      infoCard.innerHTML = `
        <div class="ml-info-head">
          <div class="ml-info-title-wrap">
            <span class="ml-move-id-pill tc">TC</span>
            <strong class="ml-info-title">${tc.name}</strong>
          </div>
          <div class="ml-cmd-badges">${chainHtml}</div>
        </div>
        <div class="ml-fd-grid">
          <div class="ml-fd-cell"><span class="ml-fd-k">起手 Startup</span><span class="ml-fd-v sky">${totalStartup}f</span></div>
          <div class="ml-fd-cell"><span class="ml-fd-k">段數 Hits</span><span class="ml-fd-v red">${tc.sequence.length} 段</span></div>
          <div class="ml-fd-cell"><span class="ml-fd-k">總長 Total</span><span class="ml-fd-v grn">${totalFrames}f</span></div>
          <div class="ml-fd-cell"><span class="ml-fd-k">預估傷害</span><span class="ml-fd-v gold">~${totalDmg}</span></div>
          <div class="ml-fd-cell"><span class="ml-fd-k">末段被防</span><span class="ml-fd-v ${blockCls}">${blockStr}</span></div>
          <div class="ml-fd-cell"><span class="ml-fd-k">遞減 Scaling</span><span class="ml-fd-v">100→88→78%</span></div>
        </div>
        <div class="ml-prop-tags">${tags.map((t) => `<span class="ml-prop-chip">${t}</span>`).join('')}</div>
        <div class="ml-move-note">依序輸入 ${tc.sequence.join(' → ')}（需命中確認取消；第 2 段起氣條獲得 ×0.5）</div>
      `;
    }

    const sEl = this.modalContent.querySelector<HTMLElement>('#ml-seg-s');
    const aEl = this.modalContent.querySelector<HTMLElement>('#ml-seg-a');
    const rEl = this.modalContent.querySelector<HTMLElement>('#ml-seg-r');
    const pText = this.modalContent.querySelector<HTMLElement>('#ml-phase-text');
    if (sEl && aEl && rEl) {
      sEl.style.width = '33.3%';
      aEl.style.width = '33.3%';
      rEl.style.width = '33.4%';
    }
    if (pText) {
      pText.textContent = `連段預覽：${tc.sequence.join(' → ')}`;
    }

    this.replayMovePreview();
  }

  private selectMovePreview(idx: number, scrollIntoView: boolean): void {
    const sp = packRegistry.getFighterSpec(this.movePreviewCharId);
    if (!sp || this.movePreviewList.length === 0) return;
    this.movePreviewTcRoute = null;
    this.modalContent.querySelectorAll<HTMLElement>('.ml-tc-card').forEach((card) => {
      card.classList.remove('active', 'gp-focus');
    });
    const tcCount = sp.targetCombos?.length ?? 0;
    this.movePreviewMoveIdx = Math.max(0, Math.min(idx, this.movePreviewList.length - 1));
    this.movePreviewCursorIdx = tcCount + this.movePreviewMoveIdx;
    const mid = this.movePreviewList[this.movePreviewMoveIdx];
    const m = sp.moves[mid];
    const dict = this.getMoveMetaDict();

    this.modalContent.querySelectorAll<HTMLButtonElement>('.ml-move-row').forEach((btn, i) => {
      const active = i === this.movePreviewMoveIdx;
      btn.classList.toggle('active', active);
      btn.classList.toggle('gp-focus', active);
      if (active && scrollIntoView) {
        btn.scrollIntoView({ block: 'nearest' });
      }
    });

    const infoCard = this.modalContent.querySelector<HTMLElement>('#ml-info-card');
    if (infoCard && m) {
      const tokens = dict.inputTokens[mid] ?? [];
      const cmdBadges = tokens
        .map((t) =>
          t === '+'
            ? `<span class="ml-cmd-plus">+</span>`
            : `<kbd class="ml-cmd-key">${t}</kbd>`
        )
        .join('');
      const blockAdvVal = m.blockAdv;
      const blockAdvStr = blockAdvVal === null || blockAdvVal === undefined ? '—' : blockAdvVal > 0 ? `+${blockAdvVal}f` : `${blockAdvVal}f`;
      const blockAdvCls = blockAdvVal === null || blockAdvVal === undefined ? '' : blockAdvVal >= 0 ? 'adv-pos' : 'adv-neg';

      // Use real multi-hit cinematic super totals instead of placeholder opener damage (P1 expert-panel fix)
      const cinScript =
        mid === 'M10' ? getCinematicSuperScript(this.movePreviewCharId) : null;
      const cinBeatSum = cinScript ? cinScript.beats.reduce((acc, b) => acc + b.damage, 0) : 0;
      const cinTotal = cinScript ? cinScript.openerDamage + cinBeatSum : 0;
      const dmgStr = cinScript
        ? `${cinTotal} (${cinScript.beats.length + 1}段)`
        : m.maxDamage && m.maxDamage !== m.damage
          ? `${m.damage} / ${m.maxDamage}`
          : `${m.damage}`;

      const tags: string[] = [];
      if (cinScript) tags.push('電影級演出必殺');
      if (m.chargeRequired || mid === 'M14P' || mid === 'M14K') tags.push('22f 蓄力必殺（雙鍵 EX）');
      if (m.isOverhead || m.level === 'M') tags.push('中段 Overhead');
      if (m.level === 'L') tags.push('下段 Low');
      if (m.invuln?.flags?.includes('antiair')) tags.push('對空 Anti-Air');
      if (m.guardPointWindow) tags.push('防反格擋點');
      if (m.armorHits && m.armorHits > 0) tags.push(`霸體 (${m.armorHits}-hit)`);
      if (typeof blockAdvVal === 'number' && blockAdvVal > 0) tags.push(`+幀優勢 (+${blockAdvVal}f)`);
      if (m.cancel?.includes('TC')) tags.push('可接 Target Combo');
      if (m.cancel?.includes('SC')) tags.push('可取消必殺');
      if (m.cancel?.includes('SU')) tags.push('可取消超必殺');
      if (m.invuln) tags.push('具無敵幀');
      if (m.onHit === 'knockdown') tags.push('擊倒');
      if (m.onHit === 'hardKnockdown') tags.push('硬擊倒');
      if (m.onHit === 'wallBounce') tags.push('彈牆');
      if (m.onHit === 'launch') tags.push('浮空追擊');
      if (m.meterCost >= 2000) tags.push(`消耗 ${Math.round(m.meterCost / 1000)} 格氣`);
      else if (m.meterCost > 0) tags.push(`EX ${Math.round(m.meterCost / 1000)} 格`);

      const note = m.note || dict.moveNote[this.movePreviewCharId]?.[mid] || dict.inputHint[mid] || '';
      const k = this.getMoveKindLabel(mid, m.kind, m.chargeRequired);

      infoCard.innerHTML = `
        <div class="ml-info-head">
          <div class="ml-info-title-wrap">
            <span class="ml-move-id-pill ${k.cls}">${mid}</span>
            <strong class="ml-info-title">${m.name}</strong>
          </div>
          <div class="ml-cmd-badges">${cmdBadges}</div>
        </div>
        <div class="ml-fd-grid">
          <div class="ml-fd-cell"><span class="ml-fd-k">發生 Startup</span><span class="ml-fd-v sky">${m.startup}f</span></div>
          <div class="ml-fd-cell"><span class="ml-fd-k">持續 Active</span><span class="ml-fd-v red">${m.active}f</span></div>
          <div class="ml-fd-cell"><span class="ml-fd-k">收招 Recovery</span><span class="ml-fd-v grn">${m.recovery}f</span></div>
          <div class="ml-fd-cell"><span class="ml-fd-k">傷害 Damage</span><span class="ml-fd-v gold">${dmgStr}</span></div>
          <div class="ml-fd-cell"><span class="ml-fd-k">被防 Block</span><span class="ml-fd-v ${blockAdvCls}">${blockAdvStr}</span></div>
          <div class="ml-fd-cell"><span class="ml-fd-k">判定 Guard</span><span class="ml-fd-v">${this.getMoveGuardLabel(m.level)}</span></div>
        </div>
        ${tags.length > 0 ? `<div class="ml-prop-tags">${tags.map((t) => `<span class="ml-prop-chip">${t}</span>`).join('')}</div>` : ''}
        <div class="ml-move-note">${note}</div>
      `;
    }

    // Update phase bar segment ratios
    const sEl = this.modalContent.querySelector<HTMLElement>('#ml-seg-s');
    const aEl = this.modalContent.querySelector<HTMLElement>('#ml-seg-a');
    const rEl = this.modalContent.querySelector<HTMLElement>('#ml-seg-r');
    const pText = this.modalContent.querySelector<HTMLElement>('#ml-phase-text');
    if (m && sEl && aEl && rEl) {
      const s = Math.max(1, m.startup);
      const a = Math.max(1, m.active);
      const r = Math.max(1, m.recovery);
      const sum = s + a + r;
      sEl.style.width = `${(s / sum) * 100}%`;
      aEl.style.width = `${(a / sum) * 100}%`;
      rEl.style.width = `${(r / sum) * 100}%`;
      if (pText) {
        pText.textContent = `發生 ${m.startup}f · 持續 ${m.active}f · 收招 ${m.recovery}f (總長 ${m.startup + m.active + m.recovery}f)`;
      }
    }

    this.replayMovePreview();
  }

  private getCurrentPreviewMoveDurationMs(): number {
    if (this.movePreviewTcRoute) {
      return Math.max(1500, this.movePreviewTcRoute.sequence.length * 560);
    }
    const mid = this.movePreviewList[this.movePreviewMoveIdx] ?? '5LP';
    if (mid === 'M10') {
      const ticks = getCinematicSuperScript(this.movePreviewCharId)?.duration ?? 95;
      return Math.max(2400, Math.min(6200, (ticks / SIM_HZ) * 1000));
    }
    const meta = spriteAtlas.getMovePreviewMeta(this.movePreviewCharId, mid);
    if (meta?.durationMs && meta.durationMs > 0) {
      return Math.max(900, Math.min(3400, meta.durationMs));
    }
    const sp = packRegistry.getFighterSpec(this.movePreviewCharId);
    const m = sp && mid ? sp.moves[mid] : null;
    if (!m) return 1000;
    const totalSimFrames = Math.max(16, (m.startup || 0) + (m.active || 0) + (m.recovery || 0));
    const simMs = (totalSimFrames / SIM_HZ) * 1000;
    return Math.max(850, Math.min(2600, simMs * 1.15));
  }

  private drawMovePreviewCanvas(): void {
    const canvas = this.modalContent.querySelector<HTMLCanvasElement>('#ml-preview-canvas');
    if (!canvas || !canvas.isConnected) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const cid = this.movePreviewCharId;
    const mid = this.movePreviewList[this.movePreviewMoveIdx] ?? '5LP';
    const meta = charMeta(cid);
    const sp = packRegistry.getFighterSpec(cid);
    const m = sp?.moves[mid];

    const s = Math.max(1, m?.startup ?? 6);
    const a = Math.max(1, m?.active ?? 4);
    const r = Math.max(1, m?.recovery ?? 12);
    const sum = s + a + r;
    const normP = Math.max(0, Math.min(0.9999, this.movePreviewProgress));
    let phase: 'startup' | 'active' | 'recovery' = 'startup';
    if (normP < s / sum) phase = 'startup';
    else if (normP < (s + a) / sum) phase = 'active';
    else phase = 'recovery';

    // 1. Background stage backdrop (grid + theme glow + floor)
    ctx.clearRect(0, 0, w, h);
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#071122');
    bgGrad.addColorStop(0.72, '#0e1f3d');
    bgGrad.addColorStop(1, '#091224');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Subtle arcade perspective grid
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.11)';
    ctx.lineWidth = 1;
    const floorY = Math.round(h * 0.88);
    for (let x = 24; x < w; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, floorY);
      ctx.stroke();
    }
    for (let y = 28; y < floorY; y += 36) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    // Floor plane with perspective lines
    ctx.fillStyle = 'rgba(15, 23, 42, 0.82)';
    ctx.fillRect(0, floorY, w, h - floorY);
    ctx.strokeStyle = meta.color;
    ctx.globalAlpha = 0.55;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, floorY);
    ctx.lineTo(w, floorY);
    ctx.stroke();
    ctx.globalAlpha = 0.16;
    ctx.lineWidth = 1;
    for (let i = -5; i <= 5; i++) {
      ctx.beginPath();
      ctx.moveTo(w / 2 + i * 36, floorY);
      ctx.lineTo(w / 2 + i * 74, h);
      ctx.stroke();
    }
    ctx.restore();

    // Character aura spotlight (changes hue slightly on active phase)
    ctx.save();
    const auraRadius = phase === 'active' ? 140 : 112;
    const aura = ctx.createRadialGradient(w / 2, floorY - 72, 10, w / 2, floorY - 72, auraRadius);
    aura.addColorStop(0, phase === 'active' ? 'rgba(239, 68, 68, 0.28)' : `${meta.color}38`);
    aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = aura;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();

    // Ground contact shadow ellipse
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.58)';
    ctx.beginPath();
    ctx.ellipse(w / 2, floorY + 2, 54, 10, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 2. Render actual fighter sprite frame directly via SpriteAtlas.drawMovePreviewFrame
    const tcRoute = this.movePreviewTcRoute;
    if (spriteAtlas.isReady()) {
      if (tcRoute && tcRoute.sequence.length > 0) {
        const stepCount = tcRoute.sequence.length;
        const scaled = normP * stepCount;
        const stepIdx = Math.min(stepCount - 1, Math.floor(scaled));
        const stepLocalP = Math.max(0, Math.min(0.9999, scaled - stepIdx));
        const stepMid = tcRoute.sequence[stepIdx];
        const stepMove = sp?.moves[stepMid];
        const ss = Math.max(1, stepMove?.startup ?? 6);
        const sa = Math.max(1, stepMove?.active ?? 4);
        const sr = Math.max(1, stepMove?.recovery ?? 12);
        const ssum = ss + sa + sr;
        const stepPhase: 'startup' | 'active' | 'recovery' =
          stepLocalP < ss / ssum ? 'startup' : stepLocalP < (ss + sa) / ssum ? 'active' : 'recovery';

        spriteAtlas.drawMovePreviewFrame(ctx, cid, stepMid, stepLocalP, {
          altColor: this.movePreviewAltColor,
          width: w,
          height: h,
          phaseLabel: stepPhase.toUpperCase(),
          facing: 1,
          isTcFinish: stepIdx === stepCount - 1,
          accentColor: meta.color,
        });

        // Brief crisp cyan-white TC Cancel flash ring on step transitions
        if (stepIdx > 0 && stepLocalP < 0.18) {
          const ringP = stepLocalP / 0.18;
          ctx.save();
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = '#67e8f9';
          ctx.globalAlpha = Math.max(0, 1 - ringP) * 0.85;
          ctx.lineWidth = Math.max(1.5, 4 * (1 - ringP));
          ctx.beginPath();
          ctx.arc(w / 2, floorY - 68, 22 + ringP * 54, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }

        const phaseBadge = this.modalContent.querySelector<HTMLElement>('#ml-badge-phase');
        if (phaseBadge) {
          phaseBadge.className = `ml-hud-pill phase-${stepPhase}`;
          phaseBadge.textContent = `連段 ${stepIdx + 1}/${stepCount} · ${stepMid}`;
        }
        const pText = this.modalContent.querySelector<HTMLElement>('#ml-phase-text');
        if (pText) {
          pText.textContent = tcRoute.sequence
            .map((id, i) => (i === stepIdx ? `【${id}】` : id))
            .join(' → ');
        }
        const playhead = this.modalContent.querySelector<HTMLElement>('#ml-phase-playhead');
        if (playhead) {
          playhead.style.left = `${(normP * 100).toFixed(1)}%`;
        }
        return;
      }

      spriteAtlas.drawMovePreviewFrame(ctx, cid, mid, normP, {
        altColor: this.movePreviewAltColor,
        width: w,
        height: h,
        phaseLabel: phase.toUpperCase(),
        facing: 1,
        accentColor: meta.color,
      });
    } else {
      ctx.save();
      ctx.fillStyle = '#94a3b8';
      ctx.font = '700 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('角色精靈載入中…', w / 2, floorY - 72);
      ctx.restore();
    }

    // 3. Sync phase pill & playhead marker
    const phaseBadge = this.modalContent.querySelector<HTMLElement>('#ml-badge-phase');
    if (phaseBadge) {
      phaseBadge.className = `ml-hud-pill phase-${phase}`;
      phaseBadge.textContent = phase === 'startup' ? '發生 STARTUP' : phase === 'active' ? '持續 ACTIVE' : '收招 RECOVERY';
    }
    const playhead = this.modalContent.querySelector<HTMLElement>('#ml-phase-playhead');
    if (playhead) {
      playhead.style.left = `${(normP * 100).toFixed(1)}%`;
    }
  }

  private startMovePreviewLoop(): void {
    this.stopMovePreviewLoop();
    this.movePreviewLastTs = performance.now();

    const tick = (ts: number) => {
      if (!this.modal.open || this.modalMode !== 'movelist') {
        this.movePreviewRafId = 0;
        return;
      }
      const dt = Math.min(64, Math.max(0, ts - this.movePreviewLastTs));
      this.movePreviewLastTs = ts;
      const speed = this.movePreviewSlowMo ? 0.5 : 1.0;
      const durMs = this.getCurrentPreviewMoveDurationMs();
      this.movePreviewElapsedMs += dt * speed;
      // Add 220ms pause gap at end of loop so players can read recovery pose clearly
      const cycleMs = durMs + 220;
      const local = this.movePreviewElapsedMs % cycleMs;
      this.movePreviewProgress = Math.min(0.999, local / durMs);
      this.drawMovePreviewCanvas();
      this.movePreviewRafId = requestAnimationFrame(tick);
    };

    this.movePreviewRafId = requestAnimationFrame(tick);
  }

  public openMoveListModal(fromPause: boolean, initialCharId?: CharacterId): void {
    const roster = packRegistry.getFighterOrder();
    if (roster.length === 0) {
      this.showToast(NO_CONTENT_HINT);
      return;
    }
    this.stopMovePreviewLoop();
    this.modalMode = 'movelist';
    this.movePreviewFromPause = fromPause;
    this.movePreviewAltColor = false;
    this.movePreviewSlowMo = false;
    this.modal.classList.add('modal-movelist');
    this.modal.classList.remove('modal-pause', 'modal-match-rules');

    const startChar: CharacterId =
      initialCharId ?? (fromPause ? this.lastSelection?.p1Char : undefined) ?? roster[0];

    this.modalContent.innerHTML = `
      <div class="ml-shell">
        <div class="ml-header">
          <div class="ml-header-title">
            <span class="ml-badge-ex">FRAME DATA</span>
            <h2>📖 角色招式表與動畫展示</h2>
          </div>
          <button id="ml-close" class="btn btn-sm btn-gold" type="button">${fromPause ? '↩ 返回暫停 (B)' : '✕ 關閉 (B)'}</button>
        </div>

        <div class="ml-char-strip" role="tablist" aria-label="選擇角色">
          ${packRegistry.getFighterOrder().map((cid) => {
            const m = charMeta(cid);
            return `
              <button type="button" class="ml-char-pill" data-char="${cid}" style="--pill-color:${m.color};" role="tab" aria-selected="false">
                <canvas class="ml-char-pill-cv" data-portrait-char="${cid}" width="28" height="28"></canvas>
                <span class="ml-char-pill-name">${m.zhName}</span>
              </button>
            `;
          }).join('')}
        </div>

        <div class="ml-body">
          <section id="ml-hero-col" class="ml-hero-col"></section>

          <section class="ml-moves-col">
            <div class="ml-col-label">招式清單 <span class="ml-col-sub">(↕ 切換)</span></div>
            <div id="ml-moves-list" class="ml-moves-list" role="listbox" aria-label="招式清單"></div>
          </section>

          <section id="ml-preview-col" class="ml-preview-col">
            <div class="ml-stage-box">
              <div class="ml-stage-hud-top">
                <span class="ml-hud-pill title">招式動畫展示</span>
                <div class="ml-hud-right">
                  <span id="ml-badge-phase" class="ml-hud-pill phase-startup">發生 STARTUP</span>
                  <span id="ml-badge-speed" class="ml-hud-pill">1.0x</span>
                  <span id="ml-badge-pal" class="ml-hud-pill">P1</span>
                </div>
              </div>
              <canvas id="ml-preview-canvas" width="480" height="260" aria-label="招式動畫預覽畫布"></canvas>
            </div>

            <div class="ml-phase-wrap">
              <div class="ml-phase-bar">
                <div id="ml-seg-s" class="ml-seg-s" style="width:30%;"></div>
                <div id="ml-seg-a" class="ml-seg-a" style="width:20%;"></div>
                <div id="ml-seg-r" class="ml-seg-r" style="width:50%;"></div>
                <div id="ml-phase-playhead" class="ml-phase-playhead" style="left:0%;"></div>
              </div>
              <div id="ml-phase-text" class="ml-phase-text"></div>
            </div>

            <div class="ml-ctrl-row">
              <button id="ml-btn-replay" type="button" class="ml-ctrl-btn">↻ 重播 (A)</button>
              <button id="ml-btn-slow" type="button" class="ml-ctrl-btn">🐢 速度 1.0x (X)</button>
              <button id="ml-btn-palette" type="button" class="ml-ctrl-btn">🎨 配色 P1 (Y)</button>
            </div>

            <div id="ml-info-card" class="ml-info-card"></div>
          </section>
        </div>

        <div class="modal-legend-bar">
          <span><kbd>LB / RB</kbd> 或 <kbd>Q / E</kbd> 換角色</span>
          <span><kbd>↕</kbd> 選招式</span>
          <span><kbd>A</kbd> 重播</span>
          <span><kbd>X</kbd> 慢動作</span>
          <span><kbd>Y</kbd> P1/P2 配色</span>
          <span><kbd>B</kbd> ${fromPause ? '返回暫停' : '關閉'}</span>
          <span><kbd>START</kbd> ${this.currentScreen === 'battle' ? '繼續對戰' : '關閉'}</span>
        </div>
      </div>
    `;

    if (!this.modal.open) this.modal.showModal();

    // Draw mini portrait sprites on the character selector strip
    this.modalContent.querySelectorAll<HTMLCanvasElement>('[data-portrait-char]').forEach((cv) => {
      const cid = cv.dataset.portraitChar as CharacterId;
      this.drawPortraitToCanvas(cv, cid, false, true);
    });

    this.modalContent.querySelectorAll<HTMLButtonElement>('.ml-char-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.char as CharacterId;
        this.audio.playSfx('ui_move');
        this.renderMoveListCharacter(cid);
      });
    });

    this.modalContent.querySelector('#ml-btn-replay')?.addEventListener('click', () => {
      this.audio.playSfx('ui_confirm');
      this.replayMovePreview();
    });
    this.modalContent.querySelector('#ml-btn-slow')?.addEventListener('click', () => {
      this.movePreviewSlowMo = !this.movePreviewSlowMo;
      this.audio.playSfx('ui_move');
      this.syncMovePreviewControls();
    });
    this.modalContent.querySelector('#ml-btn-palette')?.addEventListener('click', () => {
      this.movePreviewAltColor = !this.movePreviewAltColor;
      this.audio.playSfx('ui_move');
      this.syncMovePreviewControls();
    });

    this.modalContent.querySelector('#ml-close')?.addEventListener('click', () => {
      this.handleModalBackAction();
    });

    this.renderMoveListCharacter(startChar);
  }

  private bindTouchControls(): void {
    const zone = document.getElementById('touch-left-zone') ?? document.getElementById('touch-stick')!;
    const stick = document.getElementById('touch-stick')!;
    const knob = document.getElementById('touch-stick-knob')!;
    let stickPointerId: number | null = null;
    let originX = 0;
    let originY = 0;
    let downAt = 0;
    let flicked = false;

    const updateStick = (clientX: number, clientY: number) => {
      const maxR = Math.max(36, stick.offsetWidth * 0.42);
      const dx = clientX - originX;
      const dy = clientY - originY;
      const dist = Math.hypot(dx, dy);
      const clamped = Math.min(dist, maxR);
      const angle = Math.atan2(dy, dx);
      const nx = dist > 8 ? (Math.cos(angle) * clamped) / maxR : 0;
      const ny = dist > 8 ? (-Math.sin(angle) * clamped) / maxR : 0;
      this.input.touchDir = quantizeTouchDir(nx, ny);
      knob.style.transform = `translate(${Math.cos(angle) * clamped}px, ${Math.sin(angle) * clamped}px)`;

      // Quick horizontal flick dash (dist > 28px within 160ms)
      if (!flicked && dist > 28 && performance.now() - downAt <= 160 && Math.abs(dx) > Math.abs(dy) * 1.45) {
        flicked = true;
        const absDir: Dir = dx > 0 ? 6 : 4;
        const relDir: Dir = this.lastP1Facing === 1 ? absDir : absDir === 6 ? 4 : 6;
        this.input.queueTouchMotion([relDir, 5, relDir], undefined, this.lastP1Facing);
        this.input.triggerTouchHaptic(14);
      }
    };

    zone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.audio.unlock();
      this.input.notifyTouchInput();
      if (stickPointerId !== null) return;
      stickPointerId = e.pointerId;
      zone.setPointerCapture(e.pointerId);
      const zr = zone.getBoundingClientRect();
      const half = (stick.offsetWidth || 108) / 2;
      const lx = Math.max(half + 6, Math.min(zr.width - half - 6, e.clientX - zr.left));
      const ly = Math.max(half + 6, Math.min(zr.height - half - 6, e.clientY - zr.top));
      stick.style.left = `${lx - half}px`;
      stick.style.top = `${ly - half}px`;
      stick.style.bottom = 'auto';
      stick.classList.add('is-floating-active');
      originX = zr.left + lx;
      originY = zr.top + ly;
      downAt = performance.now();
      flicked = false;
      updateStick(e.clientX, e.clientY);
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId === stickPointerId) {
        updateStick(e.clientX, e.clientY);
      }
    });
    const resetStick = (e: PointerEvent) => {
      if (e.pointerId === stickPointerId) {
        stickPointerId = null;
        this.input.touchDir = 5;
        knob.style.transform = 'translate(0px, 0px)';
        stick.classList.remove('is-floating-active');
        stick.style.left = '';
        stick.style.top = '';
        stick.style.bottom = '';
      }
    };
    zone.addEventListener('pointerup', resetStick);
    zone.addEventListener('pointercancel', resetStick);

    // Classic & shared action buttons (LP/MP/HP/LK/MK/HK/macroThrow/macroAssist)
    this.touchControls.querySelectorAll<HTMLButtonElement>('[data-btn]').forEach((btn) => {
      const action = btn.dataset.btn as keyof InputManager['touchButtons'];
      let activePid: number | null = null;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.audio.unlock();
        this.input.notifyTouchInput();
        if (activePid === null) {
          activePid = e.pointerId;
          btn.setPointerCapture(e.pointerId);
          this.input.touchButtons[action] = true;
          btn.classList.add('active');
          this.input.triggerTouchHaptic(action === 'macroAssist' || action === 'macroThrow' ? 24 : 16);
        }
      });
      const release = (e: PointerEvent) => {
        if (e.pointerId === activePid) {
          activePid = null;
          this.input.touchButtons[action] = false;
          btn.classList.remove('active');
        }
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
    });

    // Modern 4+1 thumb-arc smart buttons (P: LP->MP->HP / K: LK->MK->HK / SP / SUPER)
    let punchStep = 0;
    let lastPunchTapAt = 0;
    let kickStep = 0;
    let lastKickTapAt = 0;
    this.touchControls.querySelectorAll<HTMLButtonElement>('[data-modern]').forEach((btn) => {
      const kind = btn.dataset.modern as 'P' | 'K' | 'SP' | 'SUPER';
      let activePid: number | null = null;
      let heldBtn: 'LP' | 'MP' | 'HP' | 'LK' | 'MK' | 'HK' | null = null;

      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.audio.unlock();
        this.input.notifyTouchInput();
        if (activePid !== null) return;
        activePid = e.pointerId;
        btn.setPointerCapture(e.pointerId);
        btn.classList.add('active');

        const f = this.lastP1Facing;
        const absDir = this.input.touchDir;
        const relDir: Dir =
          f === 1
            ? absDir
            : absDir === 1
              ? 3
              : absDir === 3
                ? 1
                : absDir === 4
                  ? 6
                  : absDir === 6
                    ? 4
                    : absDir === 7
                      ? 9
                      : absDir === 9
                        ? 7
                        : absDir;

        if (kind === 'P') {
          const now = performance.now();
          if (now - lastPunchTapAt < 480) {
            punchStep = (punchStep + 1) % 3;
          } else {
            punchStep = 0;
          }
          lastPunchTapAt = now;
          heldBtn = punchStep === 0 ? 'LP' : punchStep === 1 ? 'MP' : 'HP';
          this.input.touchButtons[heldBtn] = true;
          this.input.triggerTouchHaptic(punchStep === 2 ? 22 : 14);
        } else if (kind === 'K') {
          const now = performance.now();
          if (now - lastKickTapAt < 480) {
            kickStep = (kickStep + 1) % 3;
          } else {
            kickStep = 0;
          }
          lastKickTapAt = now;
          heldBtn = kickStep === 0 ? 'LK' : kickStep === 1 ? 'MK' : 'HK';
          this.input.touchButtons[heldBtn] = true;
          this.input.triggerTouchHaptic(kickStep === 2 ? 24 : 16);
        } else if (kind === 'SP') {
          if (relDir === 7 || relDir === 8 || relDir === 9) {
            this.input.queueTouchMotion([6, 2, 3], 'HP', f);
          } else if (relDir === 1 || relDir === 2 || relDir === 3) {
            this.input.queueTouchMotion([2, 1, 4], 'MK', f);
          } else if (relDir === 6) {
            this.input.queueTouchMotion([2, 3, 6], 'HP', f);
          } else {
            this.input.queueTouchMotion([2, 3, 6], 'MP', f);
          }
          this.input.triggerTouchHaptic(26);
        } else if (kind === 'SUPER') {
          if (this.lastP1CrossoverOpen) {
            this.input.touchButtons.macroAssist = true;
            this.input.triggerTouchHaptic(38);
          } else if (this.lastP1Meter >= 1000) {
            this.input.queueTouchMotion([2, 3, 6, 2, 3, 6], 'HP', f);
            this.input.triggerTouchHaptic(36);
          } else {
            this.showToast('氣量不足 1 格，無法施放超必殺！');
          }
        }
      });
      const release = (e: PointerEvent) => {
        if (e.pointerId !== activePid) return;
        activePid = null;
        btn.classList.remove('active');
        if (heldBtn) {
          this.input.touchButtons[heldBtn] = false;
          heldBtn = null;
        }
        if (kind === 'SUPER') {
          this.input.touchButtons.macroAssist = false;
        }
      };
      btn.addEventListener('pointerup', release);
      btn.addEventListener('pointercancel', release);
    });
  }
}

export function buildFightRulesFromSelection(sel: AppSelection): FightRules {
  return {
    mode: sel.mode,
    roundsToWin: sel.roundsToWin,
    roundSeconds: sel.roundSeconds ?? 99,
    infiniteTime: sel.infiniteTime || sel.mode === 'training',
    cpuDifficulty: sel.cpuDifficulty,
    p1Char: sel.p1Char,
    p2Char: sel.p2Char,
    p1Assist: sel.p1Assist,
    p2Assist: sel.p2Assist,
    assistControlMode: sel.assistControlMode ?? 'directional',
    stageId: sel.stageId,
    comebackMeterAid: sel.comebackMeterAid,
    startingSuperBars: sel.startingSuperBars ?? 0,
    startingMaxPct: sel.startingMaxPct ?? 0,
    isBoss: Boolean(sel.mode === '1p_cpu' && sel.isBoss && sel.p2Char === packRegistry.getBossFighterId()),
  };
}
