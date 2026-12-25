/// <reference types="vite/client" />
import './style.css';
import { AudioEngine, type FightAudioEvent } from './audio/AudioEngine';
import { GAME_CONFIG } from './config/gameConfig';
import { InputManager } from './engine/input';
import { FightAI } from './fight/ai';
import { FightSimulator } from './fight/simulation';
import { SIM_HZ, URGENT_TICKS, VIEWPORT_HEIGHT, VIEWPORT_WIDTH, type FightWorld, type TrainingConfig } from './fight/types';
import { packRegistry } from './packs/registry';
import {
  FightRenderer2D,
  type SpriteAtlasLike,
  type StageRenderer2DLike,
} from './render/FightRenderer2D';
import { assistSpriteAtlas } from './render/AssistSpriteAtlas';
import { spriteAtlas } from './render/SpriteAtlas';
import { stageRenderer2D } from './render/StageRenderer2D';
import { vfxAtlas } from './render/VfxAtlas';
import {
  buildFightRulesFromSelection,
  FightingUI,
  loadMatchRulesPrefs,
  type AppSelection,
  type MatchStats,
  type ScreenName,
} from './ui/FightingUI';

// 48Hz 確定性模擬步進（每幀 ~20.83ms），配合顯示層 alpha 位置插值流暢對齊 60Hz/120Hz 螢幕
const FIXED_DT = 1000 / SIM_HZ;

interface EngineTelemetry {
  renderer: {
    backend: 'canvas2d';
    estimatedVramBytes: number;
    activeParticles: number;
    activeAfterimages: number;
    stageCacheCount: number;
    residentStages: string[];
  };
  sim: {
    roundPhase: string;
    activeProjectiles: number;
    worldTick: number;
    realTick: number;
  };
  errorsCount: number;
}

declare global {
  interface Window {
    __OPENFIGHTER_TELEMETRY__?: EngineTelemetry;
  }
}

class GameApp {
  private canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private vfxCanvas = document.getElementById('vfx-canvas') as HTMLCanvasElement | null;
  private vfxCtx: CanvasRenderingContext2D | null = null;
  private input = new InputManager();
  private audio = new AudioEngine();
  private fightRenderer: FightRenderer2D;
  private ui: FightingUI;

  private screen: ScreenName = 'title';
  private paused = false;
  private sim: FightSimulator | null = null;
  private cpuAI: FightAI | null = null;
  private matchEndHandled = false;
  private lastBgmKey = '';
  private matchLoadToken = 0;

  private stats: MatchStats = { damageDealt: [0, 0], maxCombo: [0, 0] };
  private prevHp: [number, number] = [1000, 1000];
  private crowdCheerCooldown = 0;

  private selection: AppSelection = {
    mode: '1p_cpu',
    cpuDifficulty: 'normal',
    roundsToWin: 2,
    roundSeconds: 99,
    infiniteTime: false,
    comebackMeterAid: true,
    startingSuperBars: 0,
    startingMaxPct: 0,
    p1Char: GAME_CONFIG.defaults.p1Char,
    p2Char: GAME_CONFIG.defaults.p2Char,
    p1Assist: GAME_CONFIG.defaults.p1Assist,
    p2Assist: GAME_CONFIG.defaults.p2Assist,
    stageId: GAME_CONFIG.defaults.stageId,
    ...loadMatchRulesPrefs(),
  };

  private lastTs = performance.now();
  private accumulator = 0;
  private rafId = 0;
  private lastErrorToastAt = 0;
  private errorCount = 0;
  private readonly scratchAudioEvents: FightAudioEvent[] = [];
  private readonly telemetry: EngineTelemetry = {
    renderer: {
      backend: 'canvas2d',
      estimatedVramBytes: 0,
      activeParticles: 0,
      activeAfterimages: 0,
      stageCacheCount: 0,
      residentStages: [],
    },
    sim: {
      roundPhase: 'TITLE',
      activeProjectiles: 0,
      worldTick: 0,
      realTick: 0,
    },
    errorsCount: 0,
  };

  constructor() {
    packRegistry.injectThemeCss();
    this.canvas.width = VIEWPORT_WIDTH * 2;
    this.canvas.height = VIEWPORT_HEIGHT * 2;
    const context = this.canvas.getContext('2d');
    if (!context) {
      throw new Error('Could not acquire 2D canvas context');
    }
    this.ctx = context;
    this.ctx.setTransform(2, 0, 0, 2, 0, 0);
    this.ctx.imageSmoothingEnabled = false;

    if (this.vfxCanvas) {
      this.vfxCanvas.width = VIEWPORT_WIDTH * 2;
      this.vfxCanvas.height = VIEWPORT_HEIGHT * 2;
      const vctx = this.vfxCanvas.getContext('2d');
      if (vctx) {
        vctx.setTransform(2, 0, 0, 2, 0, 0);
        vctx.imageSmoothingEnabled = true;
        this.vfxCtx = vctx;
      }
    }

    const atlasAdapter: SpriteAtlasLike = {
      getFrameCanvas: (fighterId, stateOrMove, frameIdx, totalFrames, useAltColor, animPhase) =>
        spriteAtlas.getFrameCanvas(fighterId, stateOrMove, frameIdx, totalFrames, useAltColor, animPhase),
      getFlashFrameCanvas: (fighterId, stateOrMove, frameIdx, totalFrames, animPhase) =>
        spriteAtlas.getFlashCanvas(fighterId, stateOrMove, frameIdx, totalFrames, animPhase),
      getSuperPortrait: (fighterId, useAltColor) =>
        spriteAtlas.getPortraitCanvas(fighterId, useAltColor),
      hasFrames: (fighterId, key) => spriteAtlas.hasFrames(fighterId, key),
      getStandHeight: (fighterId) => spriteAtlas.getStandHeight(fighterId),
      getSuperFlashBanner: (fighterId) =>
        spriteAtlas.getSuperFlashBannerCanvas(fighterId),
    };

    const toLeftCamX = (cameraX: number): number => Math.max(0, Math.min(320, cameraX - 320));
    const stageAdapter: StageRenderer2DLike = {
      renderBackground: (ctx, stageId, cameraX, cameraY) =>
        stageRenderer2D.renderBackground(ctx, stageId, toLeftCamX(cameraX), cameraY),
      renderFloor: (ctx, stageId, cameraX, cameraY) =>
        stageRenderer2D.renderFloor(ctx, stageId, toLeftCamX(cameraX), cameraY),
    };

    this.fightRenderer = new FightRenderer2D({
      spriteAtlas: atlasAdapter,
      stageRenderer: stageAdapter,
    });
    if (typeof window !== 'undefined') {
      window.__OPENFIGHTER_TELEMETRY__ = this.telemetry;
    }

    this.input.onUserActivation = () => {
      this.audio.unlock();
      this.ui.setAudioUnlockHintVisible(false);
    };
    this.input.onGamepadNotice = (msg) => {
      this.ui.showToast(msg);
      if (this.screen === 'battle' && msg.includes('斷線')) {
        this.setPaused(true);
      }
    };
    this.input.onGamepadChange = () => {
      this.ui.refreshCurrentScreen();
    };
    this.input.onInputSourceChange = () => {
      this.ui.updateTouchVisibility();
    };

    window.addEventListener(
      'pointerdown',
      (e) => {
        this.audio.unlock();
        this.ui.setAudioUnlockHintVisible(false);
        if (e.pointerType === 'touch') {
          this.input.notifyTouchInput();
        }
      },
      { passive: true }
    );
    window.addEventListener('resize', () => this.ui.updateTouchVisibility());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.screen === 'battle' && !this.paused) {
        this.setPaused(true);
      }
    });

    this.ui = new FightingUI(this.input, this.audio, {
      onStartMatch: () => this.startMatch(),
      onExitToMenu: () => this.exitToMenu(),
      onTogglePause: (pause) => this.setPaused(pause),
      onScreenChange: (s) => {
        this.screen = s;
      },
      onToggleDebugBoxes: (enabled) => {
        this.fightRenderer.setShowDebugBoxes(enabled);
      },
      onComboAssistChange: (enabled) => {
        this.sim?.setComboAssist(0, enabled);
        this.sim?.setComboAssist(1, enabled);
      },
      onTrainingConfigChange: (partial: Partial<TrainingConfig>) => {
        this.sim?.setTrainingConfig(partial);
      },
      onTrainingReset: () => {
        this.sim?.resetTrainingPositions();
      },
    });

    this.bootWithLoadingScreen();
    this.rafId = requestAnimationFrame(this.loop);
  }

  public dispose(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private bootWithLoadingScreen(): void {
    let entered = false;
    const enterTitleNow = () => {
      if (entered) return;
      entered = true;
      window.clearTimeout(slowTimer);
      this.ui.renderTitle(this.selection);
    };

    this.ui.showLoadingScreen('準備載入遊戲核心素材…', 4, {
      subtitle: 'Xbox Edge 與行動裝置會先確認頭像與特效再進入選單',
      onEnterNow: enterTitleNow,
      onRetry: () => window.location.reload(),
    });

    const slowTimer = window.setTimeout(() => {
      if (!entered) {
        this.ui.revealLoadingActions('網路或解碼較慢，可繼續等待，或點選下方按鈕先進入／重新整理。');
      }
    }, 18000);

    void this.preloadConceptAssets(enterTitleNow);
  }

  private async preloadConceptAssets(onBootComplete?: () => void): Promise<void> {
    // Stage 1 (4% -> 58%): fighter IDLE[0] slices & P1/P2/card portraits
    this.ui.updateLoadingProgress('載入角色圖集與對戰頭像…', 6);
    try {
      await spriteAtlas.load((done, total) => {
        const pct = 6 + (done / Math.max(1, total)) * 52;
        this.ui.updateLoadingProgress(`載入角色圖集與對戰頭像 (${done}/${total})…`, pct);
      });
    } catch (err) {
      console.warn('SpriteAtlas preload warning:', err);
    }

    // Stage 2 (58% -> 74%): default stage
    this.ui.updateLoadingProgress('載入預設對戰場地…', 60);
    try {
      await stageRenderer2D.load();
    } catch (err) {
      console.warn('StageRenderer2D preload warning:', err);
    }
    this.ui.updateLoadingProgress('載入完成！', 100);
    if (onBootComplete) {
      onBootComplete();
    } else if (this.screen === 'char_select') {
      this.ui.renderCharSelect(this.selection);
    } else if (this.screen === 'assist_select') {
      this.ui.renderAssistSelect(this.selection);
    } else if (this.screen === 'stage_select') {
      this.ui.renderStageSelect(this.selection);
    } else if (this.screen === 'battle' && this.sim) {
      this.ui.refreshBattlePortraits(this.sim.world);
    }
  }

  private startMatch(): void {
    const token = ++this.matchLoadToken;
    const rules = buildFightRulesFromSelection(this.selection);
    const stageReady = stageRenderer2D.getResidentStageIds().includes(rules.stageId);
    const fightersReady = spriteAtlas.hasFightersLoaded([rules.p1Char, rules.p2Char]);
    if (!spriteAtlas.isReady() || !fightersReady || !stageReady) {
      this.ui.showLoadingScreen('正在載入對戰角色、招式特效與場地…', 15, {
        subtitle: '首次切換角色或場景需載入專屬圖集',
      });
      let done = 0;
      const bump = (label: string) => {
        done++;
        if (token === this.matchLoadToken) {
          this.ui.updateLoadingProgress(label, Math.min(95, 15 + done * 20));
        }
      };
      void Promise.all([
        spriteAtlas.ensureFightersLoaded([rules.p1Char, rules.p2Char]).catch(() => {}).finally(() => bump('角色動作圖集就緒…')),
        vfxAtlas.ensureFightersLoaded([rules.p1Char, rules.p2Char]).catch(() => {}).finally(() => bump('角色必殺特效與特寫就緒…')),
        stageRenderer2D.ensureStageLoaded(rules.stageId).catch(() => {}).finally(() => bump('對戰場地就緒…')),
      ]).then(() => {
        if (token !== this.matchLoadToken) return;
        this.ui.updateLoadingProgress('開戰！', 100);
        this.beginMatchNow(rules);
      });
      return;
    }
    void vfxAtlas.ensureFightersLoaded([rules.p1Char, rules.p2Char]).catch(() => {});
    this.beginMatchNow(rules);
  }

  private beginMatchNow(rules: ReturnType<typeof buildFightRulesFromSelection>): void {
    const seed = Date.now() & 0xfffffff;
    this.sim = new FightSimulator(rules, seed);
    this.sim.setComboAssist(0, this.input.settings.comboAssist);
    this.sim.setComboAssist(1, this.input.settings.comboAssist);

    this.cpuAI =
      rules.mode === '1p_cpu'
        ? new FightAI(1, rules.cpuDifficulty, seed ^ 0x9e3779b9)
        : null;

    this.paused = false;
    this.matchEndHandled = false;
    this.lastBgmKey = `${rules.stageId}:false:false`;
    this.accumulator = 0;
    this.lastTs = performance.now();
    this.crowdCheerCooldown = 0;
    this.stats = { damageDealt: [0, 0], maxCombo: [0, 0] };
    this.prevHp = [this.sim.world.fighters[0].hp, this.sim.world.fighters[1].hp];

    this.fightRenderer.reset();
    this.fightRenderer.snapCamera(
      this.sim.world.fighters[0].x,
      this.sim.world.fighters[1].x
    );

    this.audio.setPausedMuffle(false);
    void stageRenderer2D.ensureStageLoaded(rules.stageId);
    if (rules.p1Assist) assistSpriteAtlas.ensureAssistLoaded(rules.p1Assist);
    if (rules.p2Assist) assistSpriteAtlas.ensureAssistLoaded(rules.p2Assist);
    void vfxAtlas.ensureAssistsLoaded([rules.p1Assist, rules.p2Assist]);
    this.audio.preloadMatchVoices(rules.p1Char, rules.p2Char);
    this.audio.playStageBgm(rules.stageId, false);
    this.ui.enterBattleUI(this.sim.world);
  }

  private exitToMenu(): void {
    this.matchLoadToken++;
    this.paused = false;
    this.sim = null;
    this.cpuAI = null;
    if (this.vfxCtx) {
      this.vfxCtx.clearRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);
    }
    this.audio.setPausedMuffle(false);
    this.audio.playBgm('title');
    this.ui.renderTitle(this.selection);
  }

  private setPaused(pause: boolean): void {
    if (this.screen !== 'battle') return;
    this.paused = pause;
    this.audio.setPausedMuffle(pause);
    if (pause) {
      this.ui.openPauseModal();
    } else {
      this.ui.closeModalIfOpen();
    }
  }

  private trackStatsAndRumble(world: FightWorld): void {
    const [p1, p2] = world.fighters;
    const dmgToP2 = Math.max(0, this.prevHp[1] - p2.hp);
    const dmgToP1 = Math.max(0, this.prevHp[0] - p1.hp);
    this.stats.damageDealt[0] += dmgToP2;
    this.stats.damageDealt[1] += dmgToP1;
    this.prevHp = [p1.hp, p2.hp];

    this.stats.maxCombo[0] = Math.max(this.stats.maxCombo[0], world.comboHud[0].count);
    this.stats.maxCombo[1] = Math.max(this.stats.maxCombo[1], world.comboHud[1].count);

    for (const ev of world.vfxEvents) {
      if (ev.type === 'hit_spark') {
        const isHeavyTier =
          ev.strength === 'heavy' ||
          ev.strength === 'special' ||
          ev.strength === 'ex' ||
          ev.strength === 'superFinal' ||
          ev.level >= 3;
        const isMedTier = ev.strength === 'medium';
        const intensity = ev.level >= 6 ? 1.0 : isHeavyTier ? 0.72 : isMedTier ? 0.48 : 0.24;
        const duration = ev.level >= 6 ? 260 : isHeavyTier ? 120 : isMedTier ? 85 : 55;
        this.input.triggerRumble(0, intensity, duration);
        this.input.triggerRumble(1, intensity, duration);
      } else if (ev.type === 'guard_crush') {
        this.input.triggerRumble(ev.fighterId, 0.9, 240);
      }
    }
  }

  private loop = (ts: number): void => {
    try {
      const dt = Math.min(100, ts - this.lastTs);
    this.lastTs = ts;

    this.input.sampleAndLatch();

    if (!this.audio.unlocked && this.input.hasActiveGamepadInput()) {
      this.ui.setAudioUnlockHintVisible(true);
    }

    if (this.screen !== 'battle' || this.paused) {
      this.ui.pollMenuGamepad();
    }

    if (this.screen === 'battle' && this.sim) {
      const world = this.sim.world;
      if (!this.paused && world.roundPhase !== 'MATCH_END') {
        this.accumulator += dt;
        const MAX_STEPS_PER_FRAME = 2;
        let steps = 0;

        while (this.accumulator >= FIXED_DT && steps < MAX_STEPS_PER_FRAME) {
          const p1Slot = this.input.consumeSlot(0);
          if (p1Slot.pausePressed) {
            this.setPaused(true);
            this.accumulator = 0;
            break;
          }

          let p2Raw;
          if (world.rules.mode === '1p_cpu' && this.cpuAI) {
            p2Raw = this.cpuAI.decide(world);
          } else {
            const p2Slot = this.input.consumeSlot(1);
            if (p2Slot.pausePressed) {
              this.setPaused(true);
              this.accumulator = 0;
              break;
            }
            p2Raw = p2Slot.raw;
          }

          this.sim.step([p1Slot.raw, p2Raw]);
          steps++;
          this.accumulator -= FIXED_DT;

          this.trackStatsAndRumble(world);

          // Zero-allocation Audio event forwarding with stereo panning, pitchScale & volume
          const audioEvents = this.scratchAudioEvents;
          audioEvents.length = 0;
          for (let i = 0; i < world.audioEvents.length; i++) {
            const e = world.audioEvents[i];
            const pan =
              e.pan !== undefined
                ? e.pan
                : e.x !== undefined
                  ? Math.max(-0.55, Math.min(0.55, (e.x - world.camera.x) / 320))
                  : 0;
            audioEvents.push({ type: e.type, pan, pitchScale: e.pitchScale, volume: e.volume });
          }
          if (this.crowdCheerCooldown > 0) this.crowdCheerCooldown--;

          const maxComboNow = Math.max(world.comboHud[0].count, world.comboHud[1].count);
          if (
            this.crowdCheerCooldown === 0 &&
            (maxComboNow >= 3 || world.superFlash.active || world.roundPhase === 'KO_SLOWMO')
          ) {
            audioEvents.push({ type: 'crowd_cheer', pan: 0, volume: 0.65 });
            this.crowdCheerCooldown = 160;
          }

          this.audio.playEvents(audioEvents);

          // Update stage/urgent/sudden-death BGM only on state transitions (avoid flooding AudioParam queue)
          if (world.roundPhase === 'FIGHT' || world.roundPhase === 'SUPER_FLASH') {
            const urgent =
              world.fighters.some((f) => f.hp <= f.maxHp * 0.28) ||
              (!world.rules.infiniteTime && world.roundTimerTicks <= URGENT_TICKS);
            const isMatchPoint =
              (world.roundWins[0] === world.rules.roundsToWin - 1 ||
                world.roundWins[1] === world.rules.roundsToWin - 1) &&
              world.fighters.some((f) => f.hp <= f.maxHp * 0.35);
            const isBoss = Boolean(world.rules.isBoss);
            const bgmKey = `${world.rules.stageId}:${urgent}:${isMatchPoint}:${isBoss}`;
            if (bgmKey !== this.lastBgmKey) {
              this.lastBgmKey = bgmKey;
              this.audio.playStageBgm(world.rules.stageId, urgent, isMatchPoint, isBoss);
            }
          }

          // Advance presentation/particles/events once per sim tick WITHOUT drawing full canvas inside loop
          this.fightRenderer.stepFightWorldPresentation(world);

          if (world.matchWinner !== null && !this.matchEndHandled) {
            this.matchEndHandled = true;
            this.audio.playBgm('victory');
            window.setTimeout(() => {
              if (this.sim && this.sim.world.roundPhase === 'MATCH_END') {
                if (this.vfxCtx) this.vfxCtx.clearRect(0, 0, VIEWPORT_WIDTH, VIEWPORT_HEIGHT);
                this.ui.renderResult(this.sim.world, this.selection, this.stats);
              }
            }, 950);
            break;
          }
        }

        // Prevent catch-up death spiral if the tab or renderer hiccups
        if (this.accumulator >= FIXED_DT) {
          this.accumulator = 0;
        }

        if (steps > 0) {
          this.ui.updateBattleHUD(world);
        }
      }

      // Render strictly once per requestAnimationFrame with 48Hz -> 60/120Hz position interpolation
      const alpha =
        !this.paused && world.roundPhase === 'FIGHT'
          ? Math.max(0, Math.min(1, this.accumulator / FIXED_DT))
          : 1;
      this.ctx.setTransform(2, 0, 0, 2, 0, 0);
      if (this.vfxCtx) this.vfxCtx.setTransform(2, 0, 0, 2, 0, 0);
      this.fightRenderer.renderFightWorld(this.ctx, world, false, this.vfxCtx, alpha);
    }

    this.updateTelemetry();

    } catch (err) {
      this.errorCount++;
      this.telemetry.errorsCount = this.errorCount;
      console.error('Game loop error:', err);
      this.accumulator = 0;
      const now = performance.now();
      if (now - this.lastErrorToastAt > 3000) {
        this.lastErrorToastAt = now;
        const msg = err instanceof Error ? err.message : String(err);
        this.ui.showToast(`⚠️ 偵測到執行錯誤：${msg.slice(0, 60)}`);
      }
    } finally {
      this.rafId = requestAnimationFrame(this.loop);
    }
  };

  private updateTelemetry(): void {
    const poolStats = this.fightRenderer.vfx.getPoolStats();
    const resident = stageRenderer2D.getResidentStageIds();
    const atlasBytes =
      spriteAtlas.getEstimatedVramBytes() + assistSpriteAtlas.getEstimatedVramBytes();
    const vramBytes =
      atlasBytes +
      stageRenderer2D.getEstimatedVramBytes() +
      this.fightRenderer.vfx.getEstimatedVramBytes();

    this.telemetry.renderer.estimatedVramBytes = vramBytes;
    this.telemetry.renderer.activeParticles = poolStats.activeParticles;
    this.telemetry.renderer.activeAfterimages = poolStats.activeAfterimages;
    this.telemetry.renderer.stageCacheCount = resident.length;
    this.telemetry.renderer.residentStages.length = 0;
    for (let i = 0; i < resident.length; i++) this.telemetry.renderer.residentStages.push(resident[i]);

    const w = this.sim?.world;
    this.telemetry.sim.roundPhase = w ? w.roundPhase : this.screen.toUpperCase();
    this.telemetry.sim.activeProjectiles = w ? w.projectiles.length : 0;
    this.telemetry.sim.worldTick = w ? w.worldTick : 0;
    this.telemetry.sim.realTick = w ? w.realTick : 0;
    this.telemetry.errorsCount = this.errorCount;
  }
}

const app = new GameApp();
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    app.dispose();
  });
}
