/**
 * 程序化 Web Audio 宇宙与大气音景（Route 3）：
 *   - 零外部音频文件依赖，纯 Web Audio API 实时合成；
 *   - 首次键鼠交互时安全解锁 AudioContext，无头浏览器/禁用音频环境下静默降级零报错；
 *   - 动态混音：
 *       1. 大气风声与高速气流/大气突破呼啸（随速度 × 空气密度平滑扫频）
 *       2. 水下低通潜流共鸣（潜入海面自动切换）
 *       3. 深空星海五度低鸣 + 星际曲速晶莹泛音（Z 键星际飞行时渐强）
 *       4. 探索发现五声音阶风铃提示音（发现新星球 / 新生态 / 潜入深海）
 */

import type { WeatherKind } from '../render/weather.ts';
import type { SurfaceStyle } from '../universe/bodies.ts';

export interface SoundscapeFrame {
  readonly speed: number;
  readonly airDensity: number;
  readonly submerged: boolean;
  readonly warp: boolean;
  readonly boost: boolean;
  readonly weather?: WeatherKind;
  readonly surfaceStyle?: SurfaceStyle;
  readonly inRings?: number;
  readonly reentry?: number;
  readonly biome?: string | null;
  readonly eyeDepth?: number;
  readonly sunElevationDeg?: number;
}

export class CosmicSoundscape {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private waterGain: GainNode | null = null;
  private spaceGain: GainNode | null = null;
  private warpGain: GainNode | null = null;
  private warpOsc: OscillatorNode | null = null;
  private rainGain: GainNode | null = null;
  private biomeGain: GainNode | null = null;
  private biomeOsc: OscillatorNode | null = null;
  private ringGain: GainNode | null = null;
  private reentryGain: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private masterVolume = 0.8;
  private muted = false;
  private started = false;
  private disposed = false;

  get isMuted(): boolean {
    return this.muted;
  }

  /** 在首次用户交互时调用，创建并启动 Web Audio 合成图。 */
  unlock(): void {
    if (this.started || this.disposed) return;
    const Ctor =
      typeof window !== 'undefined'
        ? (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
        : undefined;
    if (!Ctor) return;
    try {
      const ctx = new Ctor();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.30 * this.masterVolume;
      master.connect(ctx.destination);
      this.master = master;

      // 2 秒循环粉红噪声缓冲区（风声与水下潜流共用）
      const sr = ctx.sampleRate;
      const buf = ctx.createBuffer(1, sr * 2, sr);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < data.length; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.950 * b2 + white * 0.048;
        data[i] = (b0 + b1 + b2 + white * 0.018) * 1.4;
      }

      // 1. 大气风声 / 高速气流通道
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = buf;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 340;
      windFilter.Q.value = 1.4;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc.connect(windFilter).connect(windGain).connect(master);
      windSrc.start();
      this.windFilter = windFilter;
      this.windGain = windGain;

      // 2. 水下低通潜流通道
      const waterSrc = ctx.createBufferSource();
      waterSrc.buffer = buf;
      waterSrc.loop = true;
      const waterFilter = ctx.createBiquadFilter();
      waterFilter.type = 'lowpass';
      waterFilter.frequency.value = 185;
      const waterGain = ctx.createGain();
      waterGain.gain.value = 0;
      waterSrc.connect(waterFilter).connect(waterGain).connect(master);
      waterSrc.start();
      this.waterGain = waterGain;

      // 3. 深空宇宙温暖五度低鸣（C2 + G2）
      const spaceGain = ctx.createGain();
      spaceGain.gain.value = 0;
      const spaceFilter = ctx.createBiquadFilter();
      spaceFilter.type = 'lowpass';
      spaceFilter.frequency.value = 220;
      spaceFilter.connect(spaceGain).connect(master);
      for (const freq of [65.41, 98.0]) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        osc.connect(spaceFilter);
        osc.start();
      }
      this.spaceGain = spaceGain;

      // 4. 星际曲速晶莹泛音
      const warpOsc = ctx.createOscillator();
      warpOsc.type = 'triangle';
      warpOsc.frequency.value = 196;
      const warpFilter = ctx.createBiquadFilter();
      warpFilter.type = 'bandpass';
      warpFilter.frequency.value = 520;
      warpFilter.Q.value = 3.2;
      const warpGain = ctx.createGain();
      warpGain.gain.value = 0;
      warpOsc.connect(warpFilter).connect(warpGain).connect(master);
      warpOsc.start();
      this.warpOsc = warpOsc;
      this.warpGain = warpGain;

      // 5. 细雨/沙尘高频环境通道（高通滤波粉红噪声）
      const rainSrc = ctx.createBufferSource();
      rainSrc.buffer = buf;
      rainSrc.loop = true;
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'highpass';
      rainFilter.frequency.value = 1850;
      const rainGain = ctx.createGain();
      rainGain.gain.value = 0;
      rainSrc.connect(rainFilter).connect(rainGain).connect(master);
      rainSrc.start();
      this.rainGain = rainGain;

      // 6. 星球地貌共鸣通道（火山熔岩低频涌动 / 冰原极光晶莹高泛音）
      const biomeOsc = ctx.createOscillator();
      biomeOsc.type = 'sine';
      biomeOsc.frequency.value = 55;
      const biomeGain = ctx.createGain();
      biomeGain.gain.value = 0;
      biomeOsc.connect(biomeGain).connect(master);
      biomeOsc.start();
      this.biomeOsc = biomeOsc;
      this.biomeGain = biomeGain;
      this.noiseBuf = buf;

      // 7. 行星环冰晶闪烁泛音通道
      const ringOsc = ctx.createOscillator();
      ringOsc.type = 'sine';
      ringOsc.frequency.value = 1046.5;
      const ringGain = ctx.createGain();
      ringGain.gain.value = 0;
      ringOsc.connect(ringGain).connect(master);
      ringOsc.start();
      this.ringGain = ringGain;

      // 8. 高速再入大气层轰鸣通道
      const reSrc = ctx.createBufferSource();
      reSrc.buffer = buf;
      reSrc.loop = true;
      const reFilter = ctx.createBiquadFilter();
      reFilter.type = 'lowpass';
      reFilter.frequency.value = 420;
      const reentryGain = ctx.createGain();
      reentryGain.gain.value = 0;
      reSrc.connect(reFilter).connect(reentryGain).connect(master);
      reSrc.start();
      this.reentryGain = reentryGain;

      this.started = true;
    } catch {
      // 浏览器策略或无声卡环境静默忽略
    }
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    this.applyMasterGain();
    return this.muted;
  }

  setVolume(masterVolume: number, muted: boolean): void {
    this.masterVolume = Math.max(0, Math.min(1, Number.isFinite(masterVolume) ? masterVolume : 0.8));
    this.muted = muted;
    this.applyMasterGain();
  }

  private applyMasterGain(): void {
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.30 * this.masterVolume, this.ctx.currentTime, 0.08);
    }
  }

  update(f: SoundscapeFrame): void {
    if (!this.started || !this.ctx || this.disposed) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => undefined);
    }
    const now = this.ctx.currentTime;
    const speedFactor = Math.min(1, Math.log10(1 + f.speed) / 4.2);

    // 大气风声与高速突破呼啸
    const windVol = f.submerged ? 0 : f.airDensity * (0.08 + speedFactor * (f.boost ? 0.65 : 0.42));
    const windFreq = 220 + speedFactor * (f.boost ? 1350 : 880);
    this.windGain?.gain.setTargetAtTime(windVol, now, 0.12);
    this.windFilter?.frequency.setTargetAtTime(windFreq, now, 0.12);

    // 水下潜流
    const waterVol = f.submerged ? 0.38 + speedFactor * 0.18 : 0;
    this.waterGain?.gain.setTargetAtTime(waterVol, now, 0.15);

    // 深空星海氛围
    const spaceFactor = Math.max(0, 1 - f.airDensity * 1.4);
    this.spaceGain?.gain.setTargetAtTime(f.submerged ? 0 : spaceFactor * 0.14, now, 0.35);

    // 星际曲速泛音
    const warpVol = f.warp ? 0.22 : f.boost && spaceFactor > 0.5 ? 0.09 : 0;
    this.warpGain?.gain.setTargetAtTime(warpVol, now, 0.2);
    this.warpOsc?.frequency.setTargetAtTime(f.warp ? 261.63 + speedFactor * 140 : 196, now, 0.25);

    // 局部降雨/沙尘/飘雪/余烬环境音
    const weatherVol = f.submerged
      ? 0
      : f.weather === 'rain'
        ? 0.14 * f.airDensity
        : f.weather === 'dust'
          ? 0.09 * f.airDensity
          : f.weather === 'snow'
            ? 0.055 * f.airDensity
            : f.weather === 'embers'
              ? 0.065 * f.airDensity
              : 0;
    this.rainGain?.gain.setTargetAtTime(weatherVol, now, 0.25);

    // 行星环冰晶微鸣 & 高速再入轰鸣
    const ringAct = Math.max(0, Math.min(1, f.inRings ?? 0));
    this.ringGain?.gain.setTargetAtTime(ringAct * 0.032, now, 0.28);
    const reentryAct = Math.max(0, Math.min(1, f.reentry ?? 0));
    this.reentryGain?.gain.setTargetAtTime(f.submerged ? 0 : reentryAct * 0.28, now, 0.12);

    // 火山星地壳低鸣（48 Hz）与冰原极光空灵高泛音（528 Hz）
    const nearGround = !f.submerged && f.airDensity > 0.25;
    if (nearGround && f.surfaceStyle === 'volcanic') {
      this.biomeOsc?.frequency.setTargetAtTime(48, now, 0.3);
      this.biomeGain?.gain.setTargetAtTime(0.08 * f.airDensity, now, 0.3);
    } else if (nearGround && f.surfaceStyle === 'ice') {
      this.biomeOsc?.frequency.setTargetAtTime(528, now, 0.3);
      this.biomeGain?.gain.setTargetAtTime(0.025 * f.airDensity, now, 0.3);
    } else {
      this.biomeGain?.gain.setTargetAtTime(0, now, 0.3);
    }
  }

  /** 发现新天体/新生态时的轻柔五声音阶和弦提示音 */
  playDiscovery(): void {
    if (!this.started || !this.ctx || !this.master || this.muted || this.disposed) return;
    const now = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99]; // C5 - E5 - G5
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.master) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t0 = now + idx * 0.085;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.11, t0 + 0.04);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.95);
      osc.connect(g).connect(this.master);
      osc.start(t0);
      osc.stop(t0 + 1.0);
    });
  }

  /** 主动生态扫描脉冲的轻灵声纳扫频音 */
  playScan(): void {
    if (!this.started || !this.ctx || !this.master || this.muted || this.disposed) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(980, now + 0.34);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.12, now + 0.05);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.45);
  }

  /** 拍照快门清脆提示音 */
  playShutter(): void {
    if (!this.started || !this.ctx || !this.master || this.muted || this.disposed) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1400, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.06);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.14, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  /** 分地表材质脚步声 */
  playFootstep(surface: 'grass' | 'sand' | 'rock' | 'snow' | 'water'): void {
    if (!this.started || !this.ctx || !this.master || !this.noiseBuf || this.muted || this.disposed) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = surface === 'rock' ? 'bandpass' : 'lowpass';
    filter.frequency.value =
      surface === 'rock' ? 920 : surface === 'sand' ? 680 : surface === 'snow' ? 520 : surface === 'water' ? 1100 : 420;
    filter.Q.value = surface === 'rock' ? 1.8 : 0.8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(surface === 'water' ? 0.075 : 0.048, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + (surface === 'water' ? 0.14 : 0.085));
    src.connect(filter).connect(g).connect(this.master);
    src.start(now, Math.random() * 1.4, 0.16);
  }

  /** 起跳轻风声 */
  playJump(): void {
    if (!this.started || !this.ctx || !this.master || this.muted || this.disposed) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(290, now + 0.11);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.06, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  /** 落地闷响（按垂直冲击速度缩放） */
  playLand(impactSpeed: number): void {
    if (!this.started || !this.ctx || !this.master || this.muted || this.disposed) return;
    const strength = Math.max(0.25, Math.min(1, Math.abs(impactSpeed) / 10));
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(125, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.11 * strength, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
    osc.connect(g).connect(this.master);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  /** 入水 / 出水扑通水花音 */
  playSplash(entering: boolean): void {
    if (!this.started || !this.ctx || !this.master || !this.noiseBuf || this.muted || this.disposed) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(entering ? 1200 : 750, now);
    filter.frequency.exponentialRampToValueAtTime(entering ? 260 : 1400, now + 0.28);
    filter.Q.value = 1.1;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(entering ? 0.14 : 0.08, now + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.34);
    src.connect(filter).connect(g).connect(this.master);
    src.start(now, Math.random() * 1.1, 0.36);
  }

  /** 巡航抵达提示音 */
  playArrival(): void {
    if (!this.started || !this.ctx || !this.master || this.muted || this.disposed) return;
    const now = this.ctx.currentTime;
    const notes = [392.0, 523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.master) return;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const t0 = now + i * 0.07;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.08, t0 + 0.035);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.75);
      osc.connect(g).connect(this.master);
      osc.start(t0);
      osc.stop(t0 + 0.8);
    });
  }

  /** 稀疏自然生物点缀声（海鸥 / 鲸歌 / 夜间虫鸣） */
  playAmbientCue(kind: 'gull' | 'whale' | 'cricket'): void {
    if (!this.started || !this.ctx || !this.master || this.muted || this.disposed) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    if (kind === 'gull') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1650, now);
      osc.frequency.exponentialRampToValueAtTime(1180, now + 0.32);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.018, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
      osc.connect(g).connect(this.master);
      osc.start(now);
      osc.stop(now + 0.42);
    } else if (kind === 'whale') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(165, now);
      osc.frequency.exponentialRampToValueAtTime(118, now + 1.35);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.042, now + 0.28);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 1.55);
      osc.connect(g).connect(this.master);
      osc.start(now);
      osc.stop(now + 1.6);
    } else {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(3420, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(0.008, now + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
      osc.connect(g).connect(this.master);
      osc.start(now);
      osc.stop(now + 0.11);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
      this.ctx = null;
    }
  }
}
