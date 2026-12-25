import type { AudioEvent, CharacterId, StageId } from '../fight/types';
import { packRegistry } from '../packs/registry';

export type BgmTrack =
  'title'
  | 'menu'
  | 'sudden_death'
  | 'victory'
  | 'boss'
  | 'battle'
  | `stage:${string}`;

export type VoiceClipId =
  'round1'
  | 'round2'
  | 'final_round'
  | 'fight'
  | 'ko'
  | 'perfect'
  | 'counter'
  | 'you_win'
  | 'versus';

/** Shared music and announcer files. The engine ships none; stages (`bgmUrl`) and fighters (`voiceUrl`) bring their own. */
const BGM_ASSET_URLS: Partial<Record<BgmTrack, string>> = {};
const VOICE_ASSET_URLS: Partial<Record<VoiceClipId, string>> = {};

export type FightSfxType = AudioEvent['type'];

export interface SfxPlayOptions {
  pan?: number;
  pitchScale?: number;
  volume?: number;
}

export interface FightAudioEvent {
  type: FightSfxType;
  pan?: number;
  pitchScale?: number;
  volume?: number;
}

const AUDIO_STORAGE_KEY = 'openfighter_audio_v1';
const MAX_CONCURRENT_SFX = 22;

interface AudioSettings {
  muted: boolean;
  bgmVol: number;
  sfxVol: number;
}

type SfxPriority = 0 | 1 | 2 | 3;

interface SfxRule {
  priority: SfxPriority;
  cooldownMs: number;
}

const SFX_RULES: Record<string, SfxRule> = {
  ko_slowmo: { priority: 0, cooldownMs: 180 },
  ko_boom: { priority: 0, cooldownMs: 180 },
  super_flash: { priority: 0, cooldownMs: 200 },
  final_smash: { priority: 0, cooldownMs: 200 },
  perfect_fanfare: { priority: 0, cooldownMs: 300 },
  round_announce: { priority: 0, cooldownMs: 200 },
  guard_crush: { priority: 0, cooldownMs: 200 },
  shield_break: { priority: 0, cooldownMs: 200 },

  hit_counter: { priority: 1, cooldownMs: 50 },
  hit_heavy: { priority: 1, cooldownMs: 45 },
  hit_medium: { priority: 1, cooldownMs: 40 },
  hit_light: { priority: 1, cooldownMs: 35 },
  metal_clang: { priority: 1, cooldownMs: 55 },
  ex_flash: { priority: 1, cooldownMs: 100 },
  throw_grab: { priority: 1, cooldownMs: 70 },
  throw_tech: { priority: 1, cooldownMs: 100 },
  command_throw: { priority: 1, cooldownMs: 90 },
  counter_parry: { priority: 0, cooldownMs: 100 },
  knockdown_thud: { priority: 2, cooldownMs: 80 },
  voice_round1: { priority: 0, cooldownMs: 400 },
  voice_round2: { priority: 0, cooldownMs: 400 },
  voice_final_round: { priority: 0, cooldownMs: 400 },
  voice_fight: { priority: 0, cooldownMs: 350 },
  voice_ko: { priority: 0, cooldownMs: 400 },
  voice_perfect: { priority: 0, cooldownMs: 400 },
  voice_counter: { priority: 1, cooldownMs: 250 },
  voice_you_win: { priority: 0, cooldownMs: 400 },
  guard_block: { priority: 1, cooldownMs: 40 },
  shield_block: { priority: 1, cooldownMs: 40 },
  hazard_tick: { priority: 2, cooldownMs: 240 },
  roar: { priority: 1, cooldownMs: 140 },
  fire_shot: { priority: 1, cooldownMs: 90 },
  stone_snap: { priority: 1, cooldownMs: 45 },
  wind_shot: { priority: 1, cooldownMs: 80 },
  crit_chime: { priority: 0, cooldownMs: 200 },
  blade_slash: { priority: 1, cooldownMs: 75 },
  ink_slash: { priority: 1, cooldownMs: 65 },
  beat_drop: { priority: 1, cooldownMs: 60 },
  horn_beep: { priority: 1, cooldownMs: 80 },
  mini_roar: { priority: 1, cooldownMs: 95 },
  dog_bark: { priority: 1, cooldownMs: 90 },
  trap_pop: { priority: 1, cooldownMs: 110 },
  glass_clink: { priority: 1, cooldownMs: 75 },
  drum_crash: { priority: 1, cooldownMs: 65 },
  paddle_pop: { priority: 1, cooldownMs: 70 },
  bass_drop: { priority: 0, cooldownMs: 160 },
  assist_call: { priority: 1, cooldownMs: 110 },
  assist_interrupt: { priority: 1, cooldownMs: 120 },
  crossover_super: { priority: 0, cooldownMs: 280 },
  ui_confirm: { priority: 1, cooldownMs: 50 },

  assist_exit: { priority: 2, cooldownMs: 100 },
  assist_ready: { priority: 2, cooldownMs: 320 },
  ball_bounce: { priority: 2, cooldownMs: 55 },
  dice_roll: { priority: 2, cooldownMs: 60 },
  cat_meow: { priority: 2, cooldownMs: 140 },
  spin_whoosh: { priority: 2, cooldownMs: 90 },
  throw_whiff: { priority: 2, cooldownMs: 80 },
  attack_whoosh: { priority: 2, cooldownMs: 55 },
  jump: { priority: 2, cooldownMs: 55 },
  double_jump: { priority: 2, cooldownMs: 70 },
  dodge: { priority: 2, cooldownMs: 80 },
  dash: { priority: 2, cooldownMs: 80 },
  wall_bounce: { priority: 2, cooldownMs: 90 },
  land: { priority: 2, cooldownMs: 70 },
  ui_cancel: { priority: 2, cooldownMs: 50 },

  crowd_cheer: { priority: 3, cooldownMs: 600 },
  ui_move: { priority: 3, cooldownMs: 35 },
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function nowMilliseconds(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function makeOverdriveCurve(drive: number): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    // Asymmetric warm tube-like overdrive saturation
    const biased = x + 0.08;
    curve[i] = Math.tanh(biased * drive) - Math.tanh(0.08 * drive);
  }
  return curve;
}

function createPulseWave(ctx: AudioContext, duty: number): PeriodicWave {
  const harmonics = 32;
  const real = new Float32Array(harmonics);
  const imag = new Float32Array(harmonics);
  for (let n = 1; n < harmonics; n++) {
    imag[n] = (2 / (n * Math.PI)) * Math.sin(n * Math.PI * duty);
  }
  return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
}

interface ActiveVoice {
  priority: SfxPriority;
  endTime: number;
  gain: GainNode;
  stop: () => void;
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private bgmGain: GainNode | null = null;
  private bgmDuckGain: GainNode | null = null;
  private guitarBusInput: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private preMasterGain: GainNode | null = null;
  private masterGain: GainNode | null = null;

  private whiteNoiseBuffer: AudioBuffer | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private lfsrNoiseBuffer: AudioBuffer | null = null;
  private pulse25Wave: PeriodicWave | null = null;
  private pulse125Wave: PeriodicWave | null = null;

  public unlocked = false;
  public settings: AudioSettings;

  private currentTrack: BgmTrack = 'title';
  private pausedFilter = false;
  private tempoScale = 1.0;

  private duckResetTimer: number | null = null;
  private lastPlayedAt = new Map<string, number>();
  private activeVoices: ActiveVoice[] = [];
  private lifecycleBound = false;

  // High-quality studio MP3 BGM & Voice Announcer buffers
  private bgmBuffers = new Map<BgmTrack, AudioBuffer>();
  private bgmLoading = new Set<BgmTrack>();
  private voiceBuffers = new Map<VoiceClipId, AudioBuffer>();
  private voiceLoading = new Set<VoiceClipId>();
  private mediaPreloaded = false;
  private activeSampledTrack: BgmTrack | null = null;
  private activeSampledRate = 1.0;
  private activeSampledSource: AudioBufferSourceNode | null = null;
  private activeSampledGain: GainNode | null = null;
  private activeVoiceNodes: AudioBufferSourceNode[] = [];

  constructor() {
    this.settings = this.loadSettings();
  }

  private loadSettings(): AudioSettings {
    try {
      if (typeof localStorage === 'undefined') {
        return { muted: false, bgmVol: 0.45, sfxVol: 0.75 };
      }
      const raw = localStorage.getItem(AUDIO_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AudioSettings>;
        const bgmVol =
          typeof parsed.bgmVol === 'number' && Number.isFinite(parsed.bgmVol)
            ? clamp(parsed.bgmVol, 0, 1)
            : 0.45;
        const sfxVol =
          typeof parsed.sfxVol === 'number' && Number.isFinite(parsed.sfxVol)
            ? clamp(parsed.sfxVol, 0, 1)
            : 0.75;
        return {
          muted: Boolean(parsed.muted),
          bgmVol,
          sfxVol,
        };
      }
    } catch {
      // ignore storage errors
    }
    return { muted: false, bgmVol: 0.45, sfxVol: 0.75 };
  }

  public saveSettings(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(AUDIO_STORAGE_KEY, JSON.stringify(this.settings));
      }
    } catch {
      // ignore storage errors
    }
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (this.unlocked && this.ctx?.state === 'running') return;

    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      this.ctx = new AudioCtx({ latencyHint: 'interactive' });

      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.12;

      this.preMasterGain = this.ctx.createGain();
      this.preMasterGain.gain.value = 0.85;

      this.masterGain = this.ctx.createGain();
      this.filterNode = this.ctx.createBiquadFilter();
      this.filterNode.type = 'lowpass';
      this.filterNode.frequency.value = this.pausedFilter ? 800 : 20000;

      this.bgmDuckGain = this.ctx.createGain();
      this.bgmDuckGain.gain.value = 1.0;

      this.bgmGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      // Persistent Overdriven Electric Guitar Amp + Cabinet Bus
      this.guitarBusInput = this.ctx.createGain();
      this.guitarBusInput.gain.value = 0.9;
      const guitarDrive = this.ctx.createWaveShaper();
      guitarDrive.curve = makeOverdriveCurve(11);
      guitarDrive.oversample = '2x';
      const guitarCab = this.ctx.createBiquadFilter();
      guitarCab.type = 'lowpass';
      guitarCab.frequency.value = 2700;
      guitarCab.Q.value = 1.2;

      this.guitarBusInput.connect(guitarDrive);
      guitarDrive.connect(guitarCab);
      guitarCab.connect(this.bgmGain);

      this.bgmGain.connect(this.filterNode);
      this.filterNode.connect(this.bgmDuckGain);
      this.bgmDuckGain.connect(this.preMasterGain);

      this.sfxGain.connect(this.preMasterGain);
      this.preMasterGain.connect(limiter);
      limiter.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.preBakeAssets(this.ctx);
      this.preloadAudioBuffers();
      this.applyVolumes();
      this.bindLifecycleHandlers();
    }

    const state = this.ctx.state as string;
    if (state === 'suspended' || state === 'interrupted') {
      this.ctx.resume().catch(() => {});
    }

    // Legacy iOS Safari silent 1-sample unlock pulse
    try {
      const silent = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      const src = this.ctx.createBufferSource();
      src.buffer = silent;
      src.connect(this.ctx.destination);
      src.start(0);
    } catch {
      // ignore
    }

    this.unlocked = true;
    this.syncSampledBgm();
  }

  private async decodeAudioAsset(url: string): Promise<AudioBuffer | null> {
    if (!this.ctx || typeof fetch !== 'function') return null;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      return await this.ctx.decodeAudioData(arr);
    } catch {
      return null;
    }
  }

  private resolveBgmUrl(track: BgmTrack): string | undefined {
    if (track.startsWith('stage:')) return packRegistry.getStageManifest(track.slice(6))?.bgmUrl;
    return BGM_ASSET_URLS[track];
  }

  private ensureBgmLoaded(track: BgmTrack): void {
    if (!this.ctx || this.bgmBuffers.has(track) || this.bgmLoading.has(track)) return;
    const url = this.resolveBgmUrl(track);
    if (!url) return;
    this.bgmLoading.add(track);
    void this.decodeAudioAsset(url).then((buf) => {
      this.bgmLoading.delete(track);
      if (!buf) return;
      this.bgmBuffers.set(track, buf);
      if (this.currentTrack === track && this.unlocked) {
        this.syncSampledBgm();
      }
    });
  }

  public resolveVoiceUrl(clip: string): string | undefined {
    const builtin = (VOICE_ASSET_URLS as Record<string, string | undefined>)[clip];
    if (builtin) return builtin;
    if (clip.startsWith('super_')) {
      return packRegistry.getFighterAudio(clip.slice(6))?.superVoiceUrl;
    }
    return packRegistry.getFighterAudio(clip)?.voiceUrl;
  }

  private ensureVoiceLoaded(clip: VoiceClipId | string): void {
    const url = this.resolveVoiceUrl(clip);
    if (!url || !this.ctx) return;
    const key = clip as VoiceClipId;
    if (this.voiceBuffers.has(key) || this.voiceLoading.has(key)) return;
    this.voiceLoading.add(key);
    void this.decodeAudioAsset(url).then((buf) => {
      this.voiceLoading.delete(key);
      if (buf) this.voiceBuffers.set(key, buf);
    });
  }

  private preloadAudioBuffers(): void {
    if (this.mediaPreloaded || !this.ctx || typeof fetch !== 'function') return;
    this.mediaPreloaded = true;
    // Per-fighter voices are loaded on demand via preloadMatchVoices(p1, p2).
    this.ensureBgmLoaded(this.currentTrack);
    for (const clip of Object.keys(VOICE_ASSET_URLS)) this.ensureVoiceLoaded(clip);
  }

  /** Preload only the active fighters' voice clips and evict non-match super/summon buffers (Xbox RAM friendly). */
  public preloadMatchVoices(p1: CharacterId, p2: CharacterId): void {
    const keep = new Set<string>([
      p1,
      p2,
      `super_${p1}`,
      `super_${p2}`,
    ]);

    for (const key of Array.from(this.voiceBuffers.keys())) {
      if (key.startsWith('super_') && !keep.has(key)) {
        this.voiceBuffers.delete(key);
      }
    }

    if (!this.ctx || typeof fetch !== 'function') return;
    for (const key of keep) {
      if (this.resolveVoiceUrl(key)) {
        this.ensureVoiceLoaded(key);
      }
    }
  }

  private stopSampledBgm(): void {
    if (this.activeSampledGain && this.ctx) {
      const now = this.ctx.currentTime;
      try {
        this.activeSampledGain.gain.cancelScheduledValues(now);
        this.activeSampledGain.gain.setTargetAtTime(0.0001, now, 0.04);
      } catch {
        // ignore
      }
    }
    const oldSrc = this.activeSampledSource;
    if (oldSrc) {
      try {
        oldSrc.stop((this.ctx?.currentTime ?? 0) + 0.12);
      } catch {
        // ignore
      }
    }
    this.activeSampledSource = null;
    this.activeSampledGain = null;
    this.activeSampledTrack = null;
  }

  private syncSampledBgm(): void {
    if (!this.unlocked || !this.ctx || !this.bgmGain) return;
    this.ensureBgmLoaded(this.currentTrack);
    const buf = this.bgmBuffers.get(this.currentTrack);
    if (!buf) {
      this.stopSampledBgm();
      return;
    }
    if (this.activeSampledTrack === this.currentTrack && this.activeSampledSource) {
      if (Math.abs(this.activeSampledRate - this.tempoScale) > 0.005) {
        this.activeSampledRate = this.tempoScale;
        try {
          const now = this.ctx.currentTime;
          this.activeSampledSource.playbackRate.cancelScheduledValues(now);
          this.activeSampledSource.playbackRate.setTargetAtTime(this.tempoScale, now, 0.08);
        } catch {
          // ignore
        }
      }
      return;
    }

    this.stopSampledBgm();
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.playbackRate.setValueAtTime(this.tempoScale, now);
    this.activeSampledRate = this.tempoScale;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(1.05, now + 0.12);

    src.connect(g);
    g.connect(this.bgmGain);
    src.start(now);

    this.activeSampledSource = src;
    this.activeSampledGain = g;
    this.activeSampledTrack = this.currentTrack;

    // Keep ONLY the currently playing BGM decoded PCM buffer in RAM (saves ~300-400 MB on Xbox Edge!).
    for (const trackKey of Array.from(this.bgmBuffers.keys())) {
      if (trackKey !== this.currentTrack) {
        this.bgmBuffers.delete(trackKey);
      }
    }
  }

  public playVoice(clip: VoiceClipId | CharacterId, delaySec = 0): void {
    if (!this.unlocked || !this.ctx || !this.sfxGain || this.settings.muted) return;
    if (this.ctx.state !== 'running') return;
    const url = this.resolveVoiceUrl(clip);
    if (!url) return;
    const voiceKey = clip as VoiceClipId;
    const buf = this.voiceBuffers.get(voiceKey);
    if (!buf) {
      this.ensureVoiceLoaded(voiceKey);
      return;
    }

    const now = this.ctx.currentTime;
    const t0 = now + Math.max(0, delaySec);
    const src = this.ctx.createBufferSource();
    src.buffer = buf;

    const vg = this.ctx.createGain();
    vg.gain.setValueAtTime(1.18, t0);
    src.connect(vg);
    vg.connect(this.sfxGain);

    this.duckBgm(0.42, Math.round((buf.duration + delaySec) * 1000));
    src.start(t0);
    this.activeVoiceNodes.push(src);
    src.onended = () => {
      const idx = this.activeVoiceNodes.indexOf(src);
      if (idx >= 0) this.activeVoiceNodes.splice(idx, 1);
    };
  }

  public getCharStingerSfx(cid: CharacterId): FightSfxType {
    return (packRegistry.getFighterAudio(cid)?.stingerSfx ?? 'ui_confirm') as FightSfxType;
  }

  public playVsAnnounce(p1: CharacterId, p2: CharacterId): void {
    const hasVoice = (cid: CharacterId): boolean => Boolean(this.resolveVoiceUrl(cid));

    const p1Has = hasVoice(p1);
    const p2Has = hasVoice(p2);

    if (p1Has) {
      this.playVoice(p1, 0.08);
      if (!this.voiceBuffers.has(p1 as VoiceClipId)) {
        this.playSfx(this.getCharStingerSfx(p1), { pan: -0.3 });
      }
    } else {
      this.playSfx(this.getCharStingerSfx(p1), { pan: -0.3 });
    }

    const vsDelay = p1Has ? 0.68 : 0.36;
    this.playVoice('versus', vsDelay);

    if (p2Has) {
      this.playVoice(p2, vsDelay + 0.54);
      if (!this.voiceBuffers.has(p2 as VoiceClipId)) {
        const stingerSfx = this.getCharStingerSfx(p2);
        if (typeof window !== 'undefined') {
          window.setTimeout(() => {
            this.playSfx(stingerSfx, { pan: 0.3 });
          }, Math.round((vsDelay + 0.45) * 1000));
        }
      }
    } else {
      const stingerSfx = this.getCharStingerSfx(p2);
      if (typeof window !== 'undefined') {
        window.setTimeout(() => {
          this.playSfx(stingerSfx, { pan: 0.3 });
        }, Math.round((vsDelay + 0.45) * 1000));
      }
    }
  }

  private preBakeAssets(ctx: AudioContext): void {
    this.pulse25Wave = createPulseWave(ctx, 0.25);
    this.pulse125Wave = createPulseWave(ctx, 0.125);

    const len = Math.floor(ctx.sampleRate * 1.4);
    // White noise
    const white = ctx.createBuffer(1, len, ctx.sampleRate);
    const wData = white.getChannelData(0);
    for (let i = 0; i < len; i++) {
      wData[i] = Math.random() * 2 - 1;
    }
    this.whiteNoiseBuffer = white;

    // Pink noise (Paul Kellet's approximation, great for wind, train roar & sub booms)
    const pink = ctx.createBuffer(1, len, ctx.sampleRate);
    const pData = pink.getChannelData(0);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.96900 * b2 + w * 0.1538520;
      b3 = 0.86650 * b3 + w * 0.3104856;
      b4 = 0.55000 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.0168980;
      pData[i] = clamp((b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11, -1, 1);
      b6 = w * 0.115926;
    }
    this.pinkNoiseBuffer = pink;

    // Metallic LFSR short-loop noise (hats, electric lightning, guard break)
    const lfsr = ctx.createBuffer(1, len, ctx.sampleRate);
    const lData = lfsr.getChannelData(0);
    let reg = 0x7fff;
    const holdSamples = Math.max(1, Math.floor(ctx.sampleRate / 16000));
    let held = 1;
    for (let i = 0; i < len; i++) {
      if (i % holdSamples === 0) {
        const bit = ((reg >> 0) ^ (reg >> 6)) & 1;
        reg = (reg >> 1) | (bit << 14);
        held = (reg & 1) === 1 ? 0.82 : -0.82;
      }
      lData[i] = held;
    }
    this.lfsrNoiseBuffer = lfsr;
  }

  private bindLifecycleHandlers(): void {
    if (this.lifecycleBound || typeof document === 'undefined') return;
    this.lifecycleBound = true;
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx || !this.masterGain) return;
      if (document.hidden) {
        this.masterGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.015);
        this.ctx.suspend().catch(() => {});
      } else {
        this.ctx
          .resume()
          .then(() => {
            if (!this.ctx) return;
            this.applyVolumes();
          })
          .catch(() => {});
      }
    });
  }

  public setMuted(muted: boolean): void {
    this.settings.muted = muted;
    this.applyVolumes();
    this.saveSettings();
  }

  public toggleMute(): boolean {
    this.setMuted(!this.settings.muted);
    return this.settings.muted;
  }

  public setVolumes(bgmVol: number, sfxVol: number): void {
    this.settings.bgmVol = Number.isFinite(bgmVol) ? clamp(bgmVol, 0, 1) : this.settings.bgmVol;
    this.settings.sfxVol = Number.isFinite(sfxVol) ? clamp(sfxVol, 0, 1) : this.settings.sfxVol;
    this.applyVolumes();
    this.saveSettings();
  }

  public getState(): { unlocked: boolean; muted: boolean; bgmVol: number; sfxVol: number } {
    return {
      unlocked: this.unlocked,
      muted: this.settings.muted,
      bgmVol: this.settings.bgmVol,
      sfxVol: this.settings.sfxVol,
    };
  }

  private applyVolumes(): void {
    if (!this.ctx || !this.masterGain || !this.bgmGain || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const masterTarget = this.settings.muted ? 0 : 1.0;
    const bgmCurve = this.settings.bgmVol * this.settings.bgmVol;
    const sfxCurve = Math.sqrt(this.settings.sfxVol) * this.settings.sfxVol;
    this.masterGain.gain.setTargetAtTime(masterTarget, now, 0.015);
    this.bgmGain.gain.setTargetAtTime(bgmCurve * 0.44, now, 0.025);
    this.sfxGain.gain.setTargetAtTime(sfxCurve * 0.82, now, 0.015);
  }

  public playBgm(track: BgmTrack, tempoScale = 1.0): void {
    const nextScale = clamp(tempoScale, 0.5, 1.5);
    if (this.tempoScale !== nextScale) {
      this.tempoScale = nextScale;
    }
    if (this.currentTrack !== track) {
      this.currentTrack = track;
    }
    this.syncSampledBgm();
  }

  public playStageBgm(stageId: StageId | string, urgent = false, suddenDeath = false, isBoss = false): void {
    if (suddenDeath) {
      this.playBgm('sudden_death', 1.0);
      return;
    }
    const urgentMult = urgent ? 1.12 : 1.0;
    if (isBoss) {
      this.playBgm('boss', urgentMult);
      return;
    }
    const stageManifest = packRegistry.getStageManifest(stageId);
    if (stageManifest) {
      if (stageManifest.bgmUrl) {
        this.playBgm(`stage:${stageId}`, urgentMult);
        return;
      }
      if (stageManifest.bgmTrack && stageManifest.bgmTrack in BGM_ASSET_URLS) {
        this.playBgm(stageManifest.bgmTrack as BgmTrack, urgentMult);
        return;
      }
    }
    this.playBgm('battle', urgentMult);
  }

  public setPausedMuffle(paused: boolean): void {
    this.pausedFilter = paused;
    if (this.ctx && this.filterNode) {
      const now = this.ctx.currentTime;
      this.filterNode.Q.setTargetAtTime(0.707, now, 0.05);
      this.filterNode.frequency.setTargetAtTime(paused ? 800 : 20000, now, 0.06);
    }
    if (this.ctx && this.bgmDuckGain) {
      this.bgmDuckGain.gain.setTargetAtTime(paused ? 0.5 : 1.0, this.ctx.currentTime, 0.06);
    }
  }

  private duckBgm(targetGain: number, holdMs: number): void {
    if (!this.ctx || !this.bgmDuckGain || typeof window === 'undefined') return;
    const now = this.ctx.currentTime;
    const target = this.pausedFilter ? Math.min(0.5, targetGain) : targetGain;
    this.bgmDuckGain.gain.cancelScheduledValues(now);
    this.bgmDuckGain.gain.setTargetAtTime(target, now, 0.015);
    if (this.duckResetTimer !== null) {
      window.clearTimeout(this.duckResetTimer);
    }
    this.duckResetTimer = window.setTimeout(() => {
      this.duckResetTimer = null;
      if (!this.ctx || !this.bgmDuckGain) return;
      this.bgmDuckGain.gain.setTargetAtTime(this.pausedFilter ? 0.5 : 1.0, this.ctx.currentTime, 0.14);
    }, holdMs);
  }

  public playEvents(events: FightAudioEvent[]): void {
    for (const ev of events) {
      this.playSfx(ev.type, {
        pan: ev.pan,
        pitchScale: ev.pitchScale,
        volume: ev.volume,
      });
    }
  }

  public playSfx(rawType: FightSfxType, options?: SfxPlayOptions): void {
    if (!this.unlocked || !this.ctx || !this.sfxGain || this.settings.muted) return;
    if (this.ctx.state !== 'running') return;

    const type = rawType;
    const rule =
      SFX_RULES[type] ??
      (typeof type === 'string' && type.startsWith('voice_super_')
        ? { priority: 0 as SfxPriority, cooldownMs: 800 }
        : { priority: 2 as SfxPriority, cooldownMs: 50 });

    const nowMs = nowMilliseconds();
    const lastMs = this.lastPlayedAt.get(type) ?? 0;
    if (rule.cooldownMs > 0 && nowMs - lastMs < rule.cooldownMs) {
      return;
    }

    const now = this.ctx.currentTime;
    this.pruneExpiredVoices(now);

    if (this.activeVoices.length >= MAX_CONCURRENT_SFX) {
      if (rule.priority >= 3) return;
      if (!this.stealLowestVoice(rule.priority)) {
        if (rule.priority > 0) return;
      }
    }

    this.lastPlayedAt.set(type, nowMs);

    const pitchScale = clamp(options?.pitchScale ?? 1.0, 0.5, 2.0);
    const volScale = clamp(options?.volume ?? 1.0, 0, 1.5);
    const pan = clamp(options?.pan ?? 0, -0.85, 0.85);

    const voiceGain = this.ctx.createGain();
    voiceGain.gain.setValueAtTime(volScale, now);

    let dest: AudioNode = voiceGain;
    let pannerNode: StereoPannerNode | null = null;
    if (typeof this.ctx.createStereoPanner === 'function' && (Math.abs(pan) > 0.02)) {
      pannerNode = this.ctx.createStereoPanner();
      pannerNode.pan.setValueAtTime(pan, now);
      voiceGain.connect(pannerNode);
      pannerNode.connect(this.sfxGain);
    } else {
      voiceGain.connect(this.sfxGain);
    }

    const disposables: Array<{ stop: () => void }> = [];
    let maxEnd = now + 0.1;

    const addTone = (
      fStart: number,
      fEnd: number,
      dur: number,
      wave: OscillatorType | 'pulse25' | 'pulse125',
      vol: number,
      delay = 0
    ) => {
      if (!this.ctx) return;
      const t0 = now + delay;
      const t1 = t0 + dur;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      if (wave === 'pulse25' && this.pulse25Wave) {
        osc.setPeriodicWave(this.pulse25Wave);
      } else if (wave === 'pulse125' && this.pulse125Wave) {
        osc.setPeriodicWave(this.pulse125Wave);
      } else {
        osc.type = wave === 'pulse25' || wave === 'pulse125' ? 'square' : wave;
      }
      osc.frequency.setValueAtTime(Math.max(20, fStart * pitchScale), t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, fEnd * pitchScale), t1);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.005, dur * 0.2));
      g.gain.exponentialRampToValueAtTime(0.0001, t1);
      osc.connect(g);
      g.connect(dest);
      osc.start(t0);
      osc.stop(t1 + 0.015);
      disposables.push({
        stop: () => {
          try {
            osc.stop();
          } catch {
            // already stopped
          }
        },
      });
      if (t1 + 0.02 > maxEnd) maxEnd = t1 + 0.02;
    };

    const addNoise = (
      dur: number,
      freqStart: number,
      freqEnd: number,
      filterType: BiquadFilterType,
      vol: number,
      bufferKind: 'white' | 'pink' | 'lfsr' = 'white',
      delay = 0,
      q = 1.0
    ) => {
      if (!this.ctx) return;
      const buf =
        bufferKind === 'pink'
          ? this.pinkNoiseBuffer
          : bufferKind === 'lfsr'
            ? this.lfsrNoiseBuffer
            : this.whiteNoiseBuffer;
      if (!buf) return;
      const t0 = now + delay;
      const t1 = t0 + dur;
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const filter = this.ctx.createBiquadFilter();
      filter.type = filterType;
      filter.Q.value = q;
      filter.frequency.setValueAtTime(clamp(freqStart * pitchScale, 40, 18000), t0);
      filter.frequency.exponentialRampToValueAtTime(clamp(freqEnd * pitchScale, 40, 18000), t1);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.006, dur * 0.2));
      g.gain.exponentialRampToValueAtTime(0.0001, t1);
      src.connect(filter);
      filter.connect(g);
      g.connect(dest);
      src.start(t0);
      src.stop(t1 + 0.015);
      disposables.push({
        stop: () => {
          try {
            src.stop();
          } catch {
            // already stopped
          }
        },
      });
      if (t1 + 0.02 > maxEnd) maxEnd = t1 + 0.02;
    };

    switch (type) {
      // === UI Events ===
      case 'ui_move':
        addTone(680, 920, 0.045, 'pulse25', 0.14);
        break;
      case 'ui_confirm':
        addTone(523.25, 659.25, 0.075, 'pulse25', 0.2);
        addTone(783.99, 1046.5, 0.14, 'sawtooth', 0.16, 0.065);
        addTone(1046.5, 1046.5, 0.14, 'triangle', 0.18, 0.065);
        break;
      case 'ui_cancel':
        addTone(440, 293.66, 0.095, 'square', 0.18);
        break;

      // === Impactful Layered Fighting Hits (Light / Medium / Heavy / Counter) ===
      case 'hit_light':
        // Sub thump + crisp palm snap + tight bandpass burst
        addTone(145, 58, 0.06, 'sine', 0.36);
        addNoise(0.02, 2600, 1400, 'highpass', 0.26, 'white');
        addNoise(0.048, 1750, 820, 'bandpass', 0.28, 'white');
        break;
      case 'hit_medium':
        // Punchy mid-weight sub thump + midrange bite + snappy transient + shaped noise
        addTone(170, 46, 0.105, 'sine', 0.44);
        addTone(320, 105, 0.075, 'triangle', 0.28);
        addNoise(0.018, 3000, 1800, 'highpass', 0.3, 'white');
        addNoise(0.095, 1300, 460, 'bandpass', 0.34, 'pink');
        break;
      case 'hit_heavy':
        // Visceral sub cannon + distorted saw crunch + wide low-mid boom + sharp crack
        this.duckBgm(0.72, 140);
        addTone(195, 32, 0.21, 'sine', 0.54);
        addTone(148, 45, 0.15, 'sawtooth', 0.32);
        addNoise(0.022, 3400, 1900, 'highpass', 0.34, 'white');
        addNoise(0.18, 880, 220, 'bandpass', 0.44, 'pink');
        break;
      case 'hit_counter':
        // Heavy slam + electric purple-lightning crackle + resonant counter ring
        this.duckBgm(0.62, 180);
        addTone(205, 32, 0.23, 'sine', 0.54);
        addTone(165, 44, 0.16, 'sawtooth', 0.34);
        addTone(880, 1760, 0.19, 'pulse25', 0.28, 0.015);
        addNoise(0.2, 3200, 1200, 'highpass', 0.36, 'lfsr');
        addNoise(0.18, 760, 240, 'lowpass', 0.4, 'pink');
        break;
      case 'guard_block':
      case 'shield_block':
        addTone(145, 68, 0.05, 'sine', 0.28);
        addTone(560, 230, 0.065, 'square', 0.22);
        addNoise(0.038, 3400, 1700, 'highpass', 0.2, 'lfsr');
        break;
      case 'guard_crush':
      case 'shield_break':
        addTone(145, 30, 0.3, 'sine', 0.52);
        addNoise(0.34, 3200, 820, 'bandpass', 0.44, 'lfsr', 0, 1.5);
        addNoise(0.24, 4200, 1750, 'highpass', 0.32, 'white', 0.025, 1.1);
        addTone(1318.5, 659.25, 0.11, 'pulse25', 0.32, 0);
        addTone(987.77, 392.0, 0.13, 'pulse25', 0.32, 0.1);
        addTone(659.25, 130.81, 0.24, 'sawtooth', 0.38, 0.2);
        break;

      // === Throws & Movement ===
      case 'throw_grab':
        addTone(160, 72, 0.055, 'sine', 0.28);
        addNoise(0.045, 1950, 1050, 'bandpass', 0.26, 'white');
        addTone(310, 540, 0.075, 'triangle', 0.28);
        break;
      case 'command_throw':
        this.duckBgm(0.35, 280);
        addTone(190, 36, 0.26, 'sine', 0.56);
        addTone(260, 72, 0.18, 'sawtooth', 0.34, 0.02);
        addNoise(0.22, 1600, 260, 'bandpass', 0.44, 'pink');
        break;
      case 'counter_parry':
        this.duckBgm(0.28, 360);
        addTone(1240, 2480, 0.18, 'triangle', 0.36);
        addTone(620, 1860, 0.16, 'pulse125', 0.26, 0.015);
        addTone(185, 48, 0.16, 'sine', 0.44);
        addNoise(0.18, 4200, 1400, 'highpass', 0.32, 'lfsr');
        this.playVoice('counter', 0.04);
        break;
      case 'knockdown_thud':
        addTone(115, 34, 0.16, 'sine', 0.42);
        addNoise(0.11, 520, 130, 'lowpass', 0.34, 'pink');
        break;
      case 'voice_round1':
        this.playVoice('round1');
        break;
      case 'voice_round2':
        this.playVoice('round2');
        break;
      case 'voice_final_round':
        this.playVoice('final_round');
        break;
      case 'voice_fight':
        this.playVoice('fight');
        break;
      case 'voice_ko':
        this.playVoice('ko', 0.05);
        break;
      case 'voice_perfect':
        this.playVoice('perfect', 0.08);
        break;
      case 'voice_counter':
        this.playVoice('counter');
        break;
      case 'voice_you_win':
        this.playVoice('you_win');
        break;
      case 'throw_tech':
        addTone(180, 60, 0.09, 'sine', 0.32);
        addTone(987.77, 1479.98, 0.15, 'pulse125', 0.28);
        addTone(1318.5, 1975.5, 0.16, 'pulse25', 0.22, 0.02);
        addNoise(0.12, 2400, 1100, 'bandpass', 0.28, 'lfsr');
        break;
      case 'throw_whiff':
        addNoise(0.095, 1350, 450, 'bandpass', 0.2, 'white');
        break;
      case 'attack_whoosh':
        addNoise(0.065, 1900, 700, 'bandpass', 0.21, 'white', 0, 1.2);
        if (pitchScale < 0.92) {
          addNoise(0.085, 720, 260, 'lowpass', 0.16, 'pink');
          // Faint airy cloth-whiff tail for heavy swings (separates empty-air miss from meaty hit)
          addNoise(0.11, 2400, 950, 'bandpass', 0.09, 'pink', 0.045, 0.85);
        }
        break;
      case 'dash':
      case 'dodge':
        addTone(140, 62, 0.045, 'sine', 0.24);
        addNoise(0.1, 2600, 540, 'bandpass', 0.22, 'pink');
        break;
      case 'jump':
        addTone(220, 540, 0.11, 'pulse25', 0.21);
        break;
      case 'double_jump':
        addTone(360, 880, 0.12, 'pulse125', 0.22);
        addNoise(0.07, 1800, 2800, 'highpass', 0.14, 'white');
        break;
      case 'land':
        addTone(115, 46, 0.055, 'sine', 0.26);
        addNoise(0.045, 580, 180, 'lowpass', 0.2, 'pink');
        break;
      case 'wall_bounce':
        addTone(160, 48, 0.16, 'sine', 0.42);
        addNoise(0.12, 950, 280, 'lowpass', 0.32, 'pink');
        break;

      // === EX, Super Flash, KO & Announcements ===
      case 'ex_flash':
        addTone(180, 60, 0.09, 'sine', 0.34);
        addTone(587.33, 1760, 0.17, 'pulse25', 0.3);
        addTone(880, 2349.32, 0.19, 'pulse125', 0.24, 0.025);
        addNoise(0.14, 3400, 1600, 'highpass', 0.24, 'lfsr');
        break;
      case 'super_flash':
      case 'final_smash':
        this.duckBgm(0.18, 400);
        addTone(160, 26, 0.32, 'sine', 0.52);
        addTone(220, 2100, 0.36, 'sawtooth', 0.34, 0.02);
        addTone(880, 1760, 0.26, 'pulse125', 0.24, 0.08);
        addTone(1318.5, 2637, 0.26, 'pulse25', 0.2, 0.11);
        addNoise(0.24, 1200, 3800, 'bandpass', 0.28, 'lfsr', 0.04);
        break;
      case 'ko_slowmo':
      case 'ko_boom':
        this.duckBgm(0.2, 650);
        addTone(145, 22, 0.72, 'sine', 0.58);
        addTone(320, 48, 0.48, 'sawtooth', 0.36, 0.02);
        addNoise(0.75, 920, 140, 'lowpass', 0.52, 'pink');
        addNoise(0.36, 2400, 650, 'bandpass', 0.3, 'lfsr', 0.04);
        break;
      case 'perfect_fanfare':
        this.duckBgm(0.28, 650);
        addTone(523.25, 523.25, 0.09, 'sawtooth', 0.22, 0);
        addTone(659.25, 659.25, 0.09, 'sawtooth', 0.22, 0.08);
        addTone(783.99, 783.99, 0.09, 'sawtooth', 0.22, 0.16);
        addTone(1046.5, 1046.5, 0.44, 'sawtooth', 0.24, 0.24);
        addTone(783.99, 783.99, 0.44, 'pulse125', 0.2, 0.24);
        addTone(261.63, 261.63, 0.44, 'triangle', 0.3, 0.24);
        break;
      case 'round_announce':
        this.duckBgm(0.45, 420);
        addTone(130, 58, 0.12, 'sine', 0.34, 0);
        addTone(392.0, 392.0, 0.13, 'sawtooth', 0.22, 0);
        addTone(523.25, 523.25, 0.26, 'sawtooth', 0.24, 0.14);
        addTone(783.99, 783.99, 0.26, 'pulse25', 0.22, 0.14);
        addNoise(0.11, 1800, 900, 'bandpass', 0.2, 'white', 0.14);
        break;

      // === Extra palette for pack moves (`onTickFx.sfx`, `stingerSfx`) ===
      case 'metal_clang':
        addTone(180, 70, 0.08, 'sine', 0.38);
        addTone(540, 515, 0.4, 'triangle', 0.42);
        addTone(1280, 1245, 0.32, 'pulse25', 0.28);
        addTone(2120, 2060, 0.24, 'square', 0.2);
        addTone(3180, 3090, 0.16, 'sine', 0.14);
        addNoise(0.025, 3000, 1600, 'highpass', 0.28, 'white');
        break;
      case 'hazard_tick':
        addNoise(0.22, 1650, 720, 'bandpass', 0.18, 'pink', 0, 1.4);
        addTone(190, 115, 0.1, 'triangle', 0.12, 0.03);
        break;
      case 'roar':
        addTone(140, 78, 0.34, 'sine', 0.4);
        addTone(225, 160, 0.34, 'sawtooth', 0.32);
        addTone(340, 245, 0.32, 'square', 0.24, 0.02);
        addNoise(0.36, 1400, 420, 'bandpass', 0.34, 'pink');
        break;
      case 'fire_shot':
        addTone(220, 68, 0.09, 'sine', 0.36);
        addNoise(0.07, 2800, 900, 'bandpass', 0.28, 'white');
        addTone(190, 420, 0.12, 'sawtooth', 0.22, 0.02);
        addTone(420, 140, 0.16, 'sawtooth', 0.22, 0.14);
        addNoise(0.26, 1600, 460, 'bandpass', 0.34, 'pink', 0.02, 1.1);
        addNoise(0.18, 3400, 1600, 'highpass', 0.22, 'lfsr', 0.04);
        break;
      case 'stone_snap':
        addTone(940, 280, 0.026, 'triangle', 0.34);
        addNoise(0.022, 3200, 2200, 'bandpass', 0.28, 'white', 0, 3.2);
        addTone(1480, 640, 0.055, 'pulse25', 0.18, 0.015);
        break;
      case 'spin_whoosh':
        addTone(150, 65, 0.06, 'sine', 0.22);
        addNoise(0.18, 920, 2350, 'bandpass', 0.24, 'pink', 0, 1.1);
        addNoise(0.12, 2350, 580, 'bandpass', 0.2, 'pink', 0.08, 1.0);
        break;
      case 'crowd_cheer':
        addNoise(0.45, 850, 1550, 'bandpass', 0.2, 'pink', 0, 1.3);
        addNoise(0.38, 1600, 920, 'bandpass', 0.14, 'white', 0.08, 1.5);
        break;
      case 'ball_bounce':
        addTone(230, 92, 0.085, 'sine', 0.36);
        addNoise(0.025, 1300, 560, 'bandpass', 0.22, 'white', 0, 1.4);
        break;
      case 'wind_shot':
        addNoise(0.11, 2800, 4800, 'highpass', 0.24, 'white');
        addNoise(0.18, 1450, 520, 'bandpass', 0.28, 'pink', 0.02, 1.1);
        addTone(480, 960, 0.095, 'pulse25', 0.2, 0.01);
        break;
      case 'dice_roll': {
        const clicks = [0, 0.045, 0.085, 0.13];
        for (let i = 0; i < clicks.length; i++) {
          const dt = clicks[i];
          addTone(780 + i * 95, 310, 0.024, 'triangle', 0.24, dt);
          addNoise(0.02, 2500, 1500, 'bandpass', 0.22, 'white', dt, 2.2);
        }
        break;
      }
      case 'crit_chime':
        addTone(165, 34, 0.24, 'sine', 0.48);
        addTone(1046.5, 1046.5, 0.075, 'pulse25', 0.24, 0.02);
        addTone(1318.5, 1318.5, 0.075, 'pulse25', 0.24, 0.08);
        addTone(1567.98, 1567.98, 0.085, 'pulse25', 0.24, 0.14);
        addTone(2093.0, 2093.0, 0.28, 'pulse125', 0.24, 0.2);
        addNoise(0.22, 3200, 1400, 'highpass', 0.2, 'lfsr', 0.04);
        break;
      case 'blade_slash':
        addTone(980, 2480, 0.11, 'pulse125', 0.24);
        addTone(520, 1480, 0.095, 'sawtooth', 0.2, 0.015);
        addNoise(0.085, 3400, 1600, 'highpass', 0.24, 'white');
        break;
      case 'ink_slash':
        addNoise(0.07, 3400, 1200, 'bandpass', 0.24, 'white', 0, 1.5);
        addTone(1320, 580, 0.08, 'pulse25', 0.22);
        break;
      case 'beat_drop':
        addTone(148, 48, 0.09, 'sine', 0.34);
        addNoise(0.065, 2200, 1400, 'bandpass', 0.24, 'white', 0, 1.2);
        addTone(587.33, 587.33, 0.08, 'pulse25', 0.18, 0.01);
        addTone(880.0, 880.0, 0.08, 'pulse125', 0.14, 0.01);
        break;
      case 'cat_meow':
        addTone(740, 1140, 0.065, 'triangle', 0.24, 0);
        addTone(1140, 620, 0.14, 'triangle', 0.26, 0.065);
        addTone(760, 1160, 0.065, 'pulse25', 0.1, 0);
        addTone(1160, 640, 0.13, 'pulse25', 0.1, 0.065);
        break;
      case 'horn_beep':
        addTone(880, 440, 0.022, 'triangle', 0.2, 0);
        addTone(960, 480, 0.022, 'triangle', 0.2, 0.034);
        addTone(1040, 520, 0.022, 'triangle', 0.22, 0.068);
        addTone(783.99, 783.99, 0.07, 'pulse25', 0.22, 0.1);
        addTone(987.77, 987.77, 0.07, 'pulse125', 0.16, 0.1);
        addTone(783.99, 783.99, 0.095, 'pulse25', 0.24, 0.195);
        addTone(987.77, 987.77, 0.095, 'pulse125', 0.18, 0.195);
        addNoise(0.14, 1400, 2600, 'bandpass', 0.18, 'pink', 0.1, 1.1);
        break;
      case 'mini_roar':
        addTone(320, 660, 0.07, 'sawtooth', 0.22, 0);
        addTone(660, 240, 0.13, 'sawtooth', 0.24, 0.068);
        addTone(340, 680, 0.07, 'triangle', 0.22, 0);
        addTone(680, 260, 0.13, 'triangle', 0.22, 0.068);
        addNoise(0.13, 1800, 680, 'bandpass', 0.18, 'lfsr', 0.04, 1.2);
        break;
      case 'dog_bark':
        addTone(250, 108, 0.065, 'sine', 0.34, 0);
        addTone(480, 210, 0.075, 'sawtooth', 0.26, 0.005);
        addNoise(0.065, 1650, 520, 'bandpass', 0.26, 'pink', 0, 1.4);
        addTone(270, 118, 0.075, 'sine', 0.36, 0.115);
        addTone(520, 225, 0.085, 'sawtooth', 0.28, 0.12);
        addNoise(0.075, 1800, 560, 'bandpass', 0.28, 'pink', 0.115, 1.4);
        break;
      case 'trap_pop':
        addTone(210, 780, 0.06, 'sine', 0.3, 0);
        addTone(160, 42, 0.14, 'sine', 0.42, 0.05);
        addNoise(0.16, 1200, 260, 'bandpass', 0.34, 'pink', 0.045, 1.2);
        addTone(1480, 620, 0.14, 'sawtooth', 0.2, 0.08);
        addTone(1520, 650, 0.13, 'pulse25', 0.16, 0.085);
        break;
      case 'glass_clink':
        addTone(1860, 1810, 0.11, 'triangle', 0.28, 0);
        addTone(2840, 2790, 0.09, 'pulse125', 0.18, 0);
        addNoise(0.02, 4200, 2200, 'highpass', 0.2, 'white', 0);
        addTone(1940, 1890, 0.13, 'triangle', 0.3, 0.095);
        addTone(2960, 2900, 0.1, 'pulse125', 0.2, 0.095);
        addNoise(0.02, 4400, 2400, 'highpass', 0.22, 'white', 0.095);
        break;
      case 'finger_snap':
        addTone(180, 620, 0.055, 'triangle', 0.26, 0);
        addNoise(0.032, 2800, 1400, 'bandpass', 0.36, 'white', 0.04, 1.8);
        addTone(980, 420, 0.06, 'sine', 0.22, 0.045);
        break;
      case 'radar_beep':
        addTone(1100, 1320, 0.055, 'sine', 0.2, 0);
        addTone(1480, 1760, 0.08, 'triangle', 0.22, 0.065);
        addTone(1960, 2240, 0.12, 'sine', 0.18, 0.14);
        break;
      case 'bell_ding':
        addTone(587, 587, 0.065, 'triangle', 0.24, 0);
        addTone(880, 880, 0.08, 'triangle', 0.24, 0.06);
        addTone(1174, 1244, 0.18, 'sine', 0.26, 0.12);
        break;
      case 'spring_snap':
        addTone(220, 760, 0.07, 'sawtooth', 0.24, 0);
        addTone(680, 310, 0.14, 'triangle', 0.22, 0.055);
        addNoise(0.032, 3200, 1200, 'bandpass', 0.32, 'white', 0.04, 1.6);
        break;
      case 'drum_crash':
        addTone(240, 110, 0.08, 'triangle', 0.34, 0);
        addNoise(0.07, 2600, 900, 'bandpass', 0.36, 'white', 0, 1.3);
        addNoise(0.28, 5200, 1800, 'highpass', 0.30, 'white', 0.02);
        addTone(180, 68, 0.12, 'sine', 0.32, 0.01);
        break;
      case 'paddle_pop':
        addTone(680, 290, 0.045, 'triangle', 0.34, 0);
        addTone(1120, 740, 0.032, 'sine', 0.22, 0);
        addNoise(0.02, 3200, 1600, 'bandpass', 0.24, 'white', 0, 2.2);
        break;
      case 'bass_drop':
        this.duckBgm(0.22, 720);
        addTone(145, 28, 0.72, 'sine', 0.64, 0);
        addTone(180, 44, 0.42, 'sawtooth', 0.26, 0.01);
        addNoise(0.36, 900, 180, 'lowpass', 0.40, 'pink', 0.01);
        break;
      case 'assist_call':
        // Bright arcade tag-in chime + wind snap
        addTone(587.33, 880, 0.06, 'pulse25', 0.22, 0);
        addTone(880, 1174.66, 0.09, 'triangle', 0.24, 0.045);
        addNoise(0.08, 2200, 850, 'bandpass', 0.2, 'white', 0, 1.1);
        break;
      case 'assist_exit':
        // Airy tag-out retreat whoosh
        addNoise(0.09, 1600, 480, 'bandpass', 0.18, 'pink', 0, 0.9);
        addTone(659.25, 392.0, 0.075, 'triangle', 0.16, 0.01);
        break;
      case 'assist_ready':
        // Crisp C6 -> G6 two-note readiness bell chime
        addTone(1046.5, 1046.5, 0.065, 'triangle', 0.14, 0);
        addTone(1567.98, 1567.98, 0.13, 'triangle', 0.16, 0.06);
        break;
      case 'assist_interrupt':
        // Comedic hit-interrupt thud + downward spin-out whistle
        addTone(165, 48, 0.14, 'sine', 0.42, 0);
        addTone(980, 260, 0.19, 'pulse25', 0.22, 0.02);
        addNoise(0.12, 1900, 420, 'bandpass', 0.28, 'pink', 0);
        break;
      case 'crossover_super':
        this.duckBgm(0.25, 620);
        addTone(115, 36, 0.34, 'sine', 0.48, 0);
        addTone(523.25, 1046.5, 0.18, 'sawtooth', 0.3, 0);
        addTone(659.25, 1318.5, 0.2, 'pulse25', 0.24, 0.04);
        addTone(783.99, 1567.98, 0.24, 'triangle', 0.26, 0.08);
        addTone(1567.98, 2093.0, 0.22, 'triangle', 0.22, 0.1);
        addNoise(0.24, 2400, 900, 'bandpass', 0.28, 'lfsr', 0.02);
        break;
      case 'punish_counter':
        this.duckBgm(0.62, 220);
        addTone(92, 28, 0.28, 'sine', 0.56, 0);
        addTone(620, 180, 0.14, 'sawtooth', 0.3, 0);
        addTone(1174.66, 1760, 0.12, 'triangle', 0.22, 0.02);
        addNoise(0.16, 2200, 620, 'bandpass', 0.38, 'pink', 0);
        break;
      case 'charge_ready':
        addTone(880, 1318.5, 0.07, 'triangle', 0.12, 0);
        addTone(1760, 1760, 0.06, 'sine', 0.08, 0.03);
        break;
      case 'guard_cancel_assist':
        this.duckBgm(0.45, 260);
        addTone(240, 880, 0.14, 'sawtooth', 0.32, 0);
        addTone(140, 48, 0.22, 'sine', 0.44, 0.02);
        addNoise(0.14, 2600, 720, 'bandpass', 0.32, 'lfsr', 0);
        break;
      case 'cancel_flash':
        addTone(987.77, 1567.98, 0.055, 'triangle', 0.15, 0);
        break;
      case 'max_burst':
        this.duckBgm(0.5, 360);
        addTone(220, 880, 0.24, 'sawtooth', 0.34, 0);
        addTone(440, 1320, 0.28, 'triangle', 0.28, 0.05);
        addTone(110, 55, 0.32, 'sine', 0.45, 0.02);
        addNoise(0.22, 3200, 620, 'bandpass', 0.32, 'lfsr', 0.01);
        break;
      default:
        if (typeof type === 'string' && type.startsWith('voice_super_')) {
          this.playVoice(type.slice(6) as VoiceClipId, 0.04);
        } else {
          addTone(440, 220, 0.08, 'triangle', 0.18);
        }
        break;
    }

    this.activeVoices.push({
      priority: rule.priority,
      endTime: maxEnd,
      gain: voiceGain,
      stop: () => {
        try {
          voiceGain.gain.setTargetAtTime(0.0001, this.ctx?.currentTime ?? 0, 0.005);
        } catch {
          // ignore
        }
        for (const d of disposables) d.stop();
      },
    });
  }

  private pruneExpiredVoices(now: number): void {
    for (let i = this.activeVoices.length - 1; i >= 0; i--) {
      if (this.activeVoices[i].endTime <= now) {
        this.activeVoices.splice(i, 1);
      }
    }
  }

  private stealLowestVoice(incomingPriority: SfxPriority): boolean {
    let victimIdx = -1;
    let worstPriority = incomingPriority;
    for (let i = 0; i < this.activeVoices.length; i++) {
      const v = this.activeVoices[i];
      if (v.priority > worstPriority) {
        worstPriority = v.priority;
        victimIdx = i;
      }
    }
    if (victimIdx === -1 && incomingPriority === 0 && this.activeVoices.length > 0) {
      victimIdx = 0;
    }
    if (victimIdx === -1) return false;
    const [victim] = this.activeVoices.splice(victimIdx, 1);
    victim.stop();
    return true;
  }
}
