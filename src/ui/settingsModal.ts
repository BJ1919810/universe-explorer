/**
 * 玩家画质 / 生态密度 / 气象 / 灵敏度 / 音频 / 键位速查与新手引导面板。
 *
 * 设计约束：
 *   - 零耦合 ExplorerApp，通过纯回调接口 SettingsHost 驱动外部渲染/物理/音频系统；
 *   - SettingsStore 负责 localStorage 持久化、合法性校验与边界 clamp、默认值恢复及无存储环境降级；
 *   - SettingsModal 自注入 scoped <style> 与深空毛玻璃弹窗，附带可勾选关闭的 30 秒极简新手引导条，支持幂等 dispose()。
 */

import type { WeatherOverride } from '../render/weather.ts';
import type { StorageLike } from './bookmarks.ts';

export type QualityTier = 'low' | 'medium' | 'high';
export type EcologyDensityTier = 'low' | 'medium' | 'high';

export interface PlayerSettings {
  readonly quality: QualityTier;
  readonly ecologyDensity: EcologyDensityTier;
  readonly weatherMode: WeatherOverride;
  readonly mouseSensitivity: number;
  readonly invertY: boolean;
  readonly masterVolume: number;
  readonly muted: boolean;
  readonly showOnboarding: boolean;
}

export interface GpuDiagnosticInfo {
  readonly requestedBackend: 'webgpu' | 'webgl2';
  readonly actualBackend: 'webgpu' | 'webgl2';
  readonly vendor?: string;
  readonly architecture?: string;
  readonly device?: string;
  readonly description?: string;
  readonly isFallbackAdapter?: boolean | null;
  readonly pixelRatio?: number;
  readonly reversedDepthBuffer?: boolean;
  readonly timestampQuery?: boolean;
  readonly errors?: readonly string[];
}

export interface SettingsHost {
  onQualityChange?(quality: QualityTier, settings: PlayerSettings): void;
  onEcologyDensityChange?(density: EcologyDensityTier, settings: PlayerSettings): void;
  onWeatherChange?(mode: WeatherOverride, settings: PlayerSettings): void;
  onMouseSensitivityChange?(sensitivity: number, invertY: boolean, settings: PlayerSettings): void;
  onAudioChange?(masterVolume: number, muted: boolean, settings: PlayerSettings): void;
  onOnboardingChange?(showOnboarding: boolean, settings: PlayerSettings): void;
  onApplySettings?(settings: PlayerSettings): void;
  getGpuDiagnostics?(): GpuDiagnosticInfo | null;
}

export interface SettingsStoreOptions {
  readonly persist?: boolean;
  readonly storage?: StorageLike | null;
  readonly storageKey?: string;
}

export interface SettingsModalOptions {
  readonly store?: SettingsStore;
  readonly toggleKey?: string | null;
  readonly buttonContainer?: HTMLElement | null;
  readonly onboardingDurationMs?: number;
}

export const DEFAULT_SETTINGS_STORAGE_KEY = 'universe-explorer:settings:v1';
export const MIN_MOUSE_SENSITIVITY = 0.2;
export const MAX_MOUSE_SENSITIVITY = 3.0;
export const MIN_MASTER_VOLUME = 0.0;
export const MAX_MASTER_VOLUME = 1.0;

export const DEFAULT_PLAYER_SETTINGS: PlayerSettings = {
  quality: 'medium',
  ecologyDensity: 'medium',
  weatherMode: 'auto',
  mouseSensitivity: 1.0,
  invertY: false,
  masterVolume: 0.8,
  muted: false,
  showOnboarding: true,
};

const VALID_QUALITY: ReadonlySet<QualityTier> = new Set(['low', 'medium', 'high']);
const VALID_ECOLOGY_DENSITY: ReadonlySet<EcologyDensityTier> = new Set(['low', 'medium', 'high']);
const VALID_WEATHER: ReadonlySet<WeatherOverride> = new Set([
  'auto',
  'petals',
  'rain',
  'snow',
  'dust',
  'embers',
  'clear',
]);

const WEATHER_OPTIONS: readonly { value: WeatherOverride; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 'petals', label: '樱瓣' },
  { value: 'rain', label: '细雨' },
  { value: 'snow', label: '飘雪' },
  { value: 'dust', label: '沙尘' },
  { value: 'embers', label: '余烬' },
  { value: 'clear', label: '晴空' },
];

const KEYBINDING_GROUPS: readonly {
  readonly group: string;
  readonly items: readonly { readonly key: string; readonly desc: string }[];
}[] = [
  {
    group: '飞行与地表操控',
    items: [
      { key: '左键', desc: '单击锁定视角 / 拖动转向' },
      { key: 'WASD', desc: '前 / 后 / 左 / 右移动' },
      { key: 'Space', desc: '上升 / 步行跳跃 / 水中上浮' },
      { key: 'C', desc: '下降 / 蹲低 / 按住下潜 / 取消上浮' },
      { key: 'Shift', desc: '涡轮加速 / 疾跑' },
      { key: 'Q/E · ↑↓←→', desc: '键盘转向与俯仰' },
      { key: '滚轮', desc: '平滑调节飞行巡航速度' },
      { key: 'F', desc: '步行或水中起飞（贴地自动着陆）' },
      { key: 'H', desc: '恢复水平视角（拍照模式隐藏工具栏）' },
      { key: 'Esc', desc: '释放鼠标 / 关闭当前面板' },
    ],
  },
  {
    group: '宇宙导航与星图',
    items: [
      { key: 'K', desc: '银河与星系团星图（= / - 或滚轮缩放）' },
      { key: 'M', desc: '天体目录（0 切星系 / 1–9 选星）' },
      { key: '右键 / L', desc: '按住检视准星天体' },
      { key: 'X', desc: '选定准星所指天体' },
      { key: 'V', desc: '轮换当前星系目标' },
      { key: 'G', desc: '相机对准导航目标' },
      { key: 'P', desc: '开启或中断自动巡航' },
      { key: 'Z', desc: '距地 >100 km 开启星际飞行' },
      { key: 'B', desc: '选中出生母星' },
      { key: 'J', desc: '望远镜倍率（1× / 4× / 10×）' },
    ],
  },
  {
    group: '博物探索与摄影',
    items: [
      { key: 'Y', desc: '触发 3D 生态扫描脉冲' },
      { key: 'U', desc: '万物有灵图鉴' },
      { key: 'O', desc: '进入或退出拍照模式' },
      { key: 'Enter', desc: '拍照导出 PNG / 星图确认航向' },
      { key: '.', desc: '探索者手账' },
      { key: ',', desc: '画面与键位设置' },
      { key: 'F2', desc: '净屏或恢复全部界面' },
    ],
  },
  {
    group: '时间、音频与诊断',
    items: [
      { key: 'T', desc: '循环切换时间流速（0×–3600×）' },
      { key: 'N', desc: '音景静音 / 恢复（与设置同步）' },
      { key: 'I', desc: '左上角探索仪表显隐' },
      { key: 'R', desc: '重载或取消区域地形加载' },
      { key: '1 / 2 / 3', desc: '地形着色调试（真实 / LOD / 法线）' },
    ],
  },
];

function resolveStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) return override;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // 无痕或受限环境安全降级
  }
  return null;
}

function clampRounded(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.max(min, Math.min(max, value));
  return Math.round(clamped * 100) / 100;
}

export function sanitizeSettings(raw: unknown, base: PlayerSettings = DEFAULT_PLAYER_SETTINGS): PlayerSettings {
  if (typeof raw !== 'object' || raw === null) return { ...base };
  const obj = raw as Record<string, unknown>;

  const quality: QualityTier =
    typeof obj.quality === 'string' && VALID_QUALITY.has(obj.quality as QualityTier)
      ? (obj.quality as QualityTier)
      : base.quality;
  const ecologyDensity: EcologyDensityTier =
    typeof obj.ecologyDensity === 'string' && VALID_ECOLOGY_DENSITY.has(obj.ecologyDensity as EcologyDensityTier)
      ? (obj.ecologyDensity as EcologyDensityTier)
      : base.ecologyDensity;
  const weatherMode: WeatherOverride =
    typeof obj.weatherMode === 'string' && VALID_WEATHER.has(obj.weatherMode as WeatherOverride)
      ? (obj.weatherMode as WeatherOverride)
      : base.weatherMode;

  return {
    quality,
    ecologyDensity,
    weatherMode,
    mouseSensitivity: clampRounded(obj.mouseSensitivity, MIN_MOUSE_SENSITIVITY, MAX_MOUSE_SENSITIVITY, base.mouseSensitivity),
    invertY: typeof obj.invertY === 'boolean' ? obj.invertY : base.invertY,
    masterVolume: clampRounded(obj.masterVolume, MIN_MASTER_VOLUME, MAX_MASTER_VOLUME, base.masterVolume),
    muted: typeof obj.muted === 'boolean' ? obj.muted : base.muted,
    showOnboarding: typeof obj.showOnboarding === 'boolean' ? obj.showOnboarding : base.showOnboarding,
  };
}

export function ecologyDensityScale(tier: EcologyDensityTier): number {
  if (tier === 'low') return 0.55;
  if (tier === 'high') return 1.5;
  return 1.0;
}

export class SettingsStore {
  private current: PlayerSettings = { ...DEFAULT_PLAYER_SETTINGS };
  private readonly persist: boolean;
  private readonly storageKey: string;
  private readonly storage: StorageLike | null;
  private readonly listeners = new Set<(settings: PlayerSettings) => void>();

  constructor(options: boolean | SettingsStoreOptions = true) {
    const opts: SettingsStoreOptions = typeof options === 'boolean' ? { persist: options } : options;
    this.persist = opts.persist ?? true;
    this.storageKey = opts.storageKey ?? DEFAULT_SETTINGS_STORAGE_KEY;
    this.storage = this.persist ? resolveStorage(opts.storage) : null;
    if (this.persist) this.loadFromStorage();
  }

  get(): PlayerSettings {
    return { ...this.current };
  }

  update(patch: Partial<PlayerSettings>): PlayerSettings {
    const next = sanitizeSettings({ ...this.current, ...patch }, this.current);
    this.current = next;
    this.saveToStorage();
    this.emit();
    return { ...next };
  }

  reset(): PlayerSettings {
    this.current = { ...DEFAULT_PLAYER_SETTINGS };
    this.saveToStorage();
    this.emit();
    return { ...this.current };
  }

  subscribe(listener: (settings: PlayerSettings) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snapshot = this.get();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  private loadFromStorage(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      this.current = sanitizeSettings(parsed, DEFAULT_PLAYER_SETTINGS);
    } catch {
      this.current = { ...DEFAULT_PLAYER_SETTINGS };
    }
  }

  private saveToStorage(): void {
    if (!this.persist || !this.storage) return;
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this.current));
    } catch {
      // 忽略存储限制
    }
  }
}

const SETTINGS_STYLE_ID = 'ue-settings-style';

const SETTINGS_CSS = `
#ue-settings-dialog {
  width: min(980px, 92vw);
  height: min(780px, 88vh);
  padding: 0;
  border: 1px solid rgba(148, 212, 255, 0.34);
  border-radius: 16px;
  background: linear-gradient(160deg, rgba(10, 19, 34, 0.95), rgba(5, 10, 20, 0.97));
  color: #eef6ff;
  box-shadow: 0 28px 90px rgba(1, 4, 12, 0.86);
  overflow: hidden;
  font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif;
}
#ue-settings-dialog[open] {
  display: flex;
  flex-direction: column;
}
#ue-settings-dialog::backdrop {
  background: rgba(1, 5, 14, 0.78);
  backdrop-filter: blur(8px);
}
.ue-set-header {
  padding: 16px 22px 14px;
  border-bottom: 1px solid rgba(148, 206, 255, 0.16);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.ue-set-header h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
  letter-spacing: 0.04em;
}
.ue-set-header small {
  display: block;
  margin-top: 3px;
  font-size: 12px;
  color: #b7cde4;
}
.ue-set-head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ue-set-btn {
  cursor: pointer;
  border: 1px solid rgba(148, 206, 255, 0.28);
  background: rgba(24, 46, 74, 0.75);
  color: #eef6ff;
  border-radius: 8px;
  padding: 6px 12px;
  font: 12.5px inherit;
  transition: background 140ms ease, border-color 140ms ease;
}
.ue-set-btn:hover {
  background: rgba(38, 72, 112, 0.9);
  border-color: rgba(148, 218, 255, 0.5);
}
.ue-set-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 18px 22px 24px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-content: start;
  scrollbar-width: thin;
  scrollbar-color: rgba(148, 206, 255, 0.28) transparent;
}
.ue-set-card {
  border-radius: 12px;
  border: 1px solid rgba(148, 206, 255, 0.18);
  background: rgba(11, 20, 36, 0.76);
  padding: 14px 16px;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
}
.ue-set-card-full {
  grid-column: 1 / -1;
}
.ue-set-card h3 {
  margin: 0 0 12px;
  font-size: 14px;
  font-weight: 600;
  color: #7be8e0;
  letter-spacing: 0.04em;
}
.ue-set-row {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-bottom: 13px;
}
.ue-set-row:last-child {
  margin-bottom: 0;
}
.ue-set-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12.5px;
  color: #cde0f4;
}
.ue-set-val {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: #7be8e0;
}
.ue-set-segs {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.ue-set-seg {
  cursor: pointer;
  border: 1px solid rgba(148, 206, 255, 0.22);
  background: rgba(16, 30, 50, 0.6);
  color: #b7cde4;
  border-radius: 8px;
  padding: 5px 11px;
  font: 12px inherit;
  transition: background 140ms ease, border-color 140ms ease, color 140ms ease;
}
.ue-set-seg[aria-pressed="true"] {
  background: rgba(88, 198, 204, 0.25);
  border-color: rgba(123, 232, 224, 0.7);
  color: #ffffff;
  font-weight: 600;
}
.ue-set-range {
  width: 100%;
  accent-color: #7be8e0;
  cursor: pointer;
}
.ue-set-check {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: #dcebf9;
  cursor: pointer;
}
.ue-set-check input {
  accent-color: #7be8e0;
  cursor: pointer;
}
.ue-set-gpu-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 10px;
}
.ue-set-gpu-item {
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(6, 13, 24, 0.72);
  border: 1px solid rgba(148, 206, 255, 0.14);
}
.ue-set-gpu-item small {
  display: block;
  font-size: 10.5px;
  color: #7f9bb8;
  margin-bottom: 3px;
}
.ue-set-gpu-item span {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: #eef6ff;
  word-break: break-word;
}
.ue-set-keys-cols {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px 24px;
}
.ue-set-key-group h4 {
  margin: 0 0 8px;
  font-size: 12px;
  color: #8ecaff;
}
.ue-set-key-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 0;
  border-bottom: 1px solid rgba(148, 206, 255, 0.08);
  font-size: 12px;
  color: #b7cde4;
}
.ue-set-key-item kbd {
  padding: 2px 6px;
  border-radius: 4px;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10.5px;
  color: #dff4ff;
  background: rgba(148, 206, 255, 0.14);
  border: 1px solid rgba(148, 206, 255, 0.26);
  white-space: nowrap;
}
#ue-onboarding-bar {
  position: fixed;
  left: 50%;
  bottom: 64px;
  transform: translateX(-50%);
  width: min(760px, calc(100vw - 28px));
  padding: 11px 15px;
  border-radius: 12px;
  background: rgba(7, 14, 26, 0.84);
  border: 1px solid rgba(123, 232, 224, 0.36);
  box-shadow: 0 12px 32px rgba(1, 5, 14, 0.56);
  backdrop-filter: blur(14px);
  color: #eef6ff;
  z-index: 24;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif;
  font-size: 12px;
  line-height: 1.5;
}
#flight-footer > #ue-onboarding-bar {
  position: static;
  align-self: center;
  transform: none;
  pointer-events: auto;
}
#ue-onboarding-bar[hidden] {
  display: none;
}
.ue-onboard-steps {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 14px;
}
.ue-onboard-steps b {
  color: #7be8e0;
  font-weight: 600;
}
.ue-onboard-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
@media (max-width: 820px) {
  .ue-set-body {
    grid-template-columns: 1fr;
  }
  .ue-set-keys-cols {
    grid-template-columns: 1fr;
  }
  #ue-onboarding-bar {
    flex-direction: column;
    align-items: flex-start;
  }
}
`;

export class SettingsModal {
  readonly store: SettingsStore;
  private readonly toggleKey: string | null;
  private readonly onboardingDurationMs: number;
  private styleEl: HTMLStyleElement | null = null;
  private dialog: HTMLDialogElement | null = null;
  private toggleBtn: HTMLButtonElement | null = null;
  private onboardingBar: HTMLElement | null = null;
  private onboardingTimer: number | null = null;

  private qualityButtons = new Map<QualityTier, HTMLButtonElement>();
  private ecologyButtons = new Map<EcologyDensityTier, HTMLButtonElement>();
  private weatherButtons = new Map<WeatherOverride, HTMLButtonElement>();
  private sensSlider: HTMLInputElement | null = null;
  private sensVal: HTMLElement | null = null;
  private invertYCheck: HTMLInputElement | null = null;
  private volumeSlider: HTMLInputElement | null = null;
  private volumeVal: HTMLElement | null = null;
  private mutedCheck: HTMLInputElement | null = null;
  private onboardingCheck: HTMLInputElement | null = null;
  private gpuHost: HTMLElement | null = null;
  private unsubscribeStore: (() => void) | null = null;
  private disposed = false;

  constructor(
    private readonly host: SettingsHost = {},
    options: SettingsModalOptions = {},
  ) {
    this.store = options.store ?? new SettingsStore(true);
    this.toggleKey = options.toggleKey ?? null;
    this.onboardingDurationMs = options.onboardingDurationMs ?? 30_000;

    this.unsubscribeStore = this.store.subscribe((next) => {
      this.syncDom(next);
    });

    if (typeof document !== 'undefined') {
      this.ensureStyle();
      this.buildDialog();
      this.buildOnboardingBar();
      this.syncDom(this.store.get());
      if (options.buttonContainer) {
        this.mountButton(options.buttonContainer);
      }
    }
  }

  get isOpen(): boolean {
    if (!this.dialog) return false;
    return Boolean(this.dialog.open || this.dialog.hasAttribute('open'));
  }

  mountButton(container: HTMLElement): HTMLButtonElement {
    if (this.toggleBtn && this.toggleBtn.parentElement === container) {
      return this.toggleBtn;
    }
    this.toggleBtn?.removeEventListener('click', this.onToggleClick);
    this.toggleBtn?.remove();

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'ue-settings-toggle';
    const kbd = document.createElement('kbd');
    kbd.className = 'ue-nav-kbd';
    kbd.textContent = ',';
    const label = document.createElement('span');
    label.textContent = '设置';
    btn.append(kbd, label);
    btn.setAttribute('aria-label', '画面与键位设置（快捷键 ,）');
    btn.addEventListener('click', this.onToggleClick);
    container.append(btn);
    this.toggleBtn = btn;
    return btn;
  }

  open(): void {
    if (this.disposed || !this.dialog || this.isOpen) return;
    if (typeof document !== 'undefined' && document.pointerLockElement && typeof document.exitPointerLock === 'function') {
      document.exitPointerLock();
    }
    this.syncDom(this.store.get());
    this.refreshGpuDiagnostics();
    if (typeof this.dialog.showModal === 'function') {
      this.dialog.showModal();
    } else {
      this.dialog.setAttribute('open', '');
    }
  }

  openToKeybindings(): void {
    this.open();
    const card = this.dialog?.querySelector('#ue-set-keys-card');
    card?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }

  close(): void {
    if (!this.dialog || !this.isOpen) return;
    if (typeof this.dialog.close === 'function') {
      this.dialog.close();
    } else {
      this.dialog.removeAttribute('open');
    }
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  key(code: string): boolean {
    if (this.disposed) return false;
    if (this.toggleKey && code === this.toggleKey) {
      this.toggle();
      return true;
    }
    if (this.isOpen && code === 'Escape') {
      this.close();
      return true;
    }
    return false;
  }

  setQuality(quality: QualityTier): PlayerSettings {
    const next = this.store.update({ quality });
    this.host.onQualityChange?.(next.quality, next);
    this.host.onApplySettings?.(next);
    return next;
  }

  setEcologyDensity(ecologyDensity: EcologyDensityTier): PlayerSettings {
    const next = this.store.update({ ecologyDensity });
    this.host.onEcologyDensityChange?.(next.ecologyDensity, next);
    this.host.onApplySettings?.(next);
    return next;
  }

  setWeatherMode(weatherMode: WeatherOverride): PlayerSettings {
    const next = this.store.update({ weatherMode });
    this.host.onWeatherChange?.(next.weatherMode, next);
    this.host.onApplySettings?.(next);
    return next;
  }

  setMouseSensitivity(mouseSensitivity: number): PlayerSettings {
    const next = this.store.update({ mouseSensitivity });
    this.host.onMouseSensitivityChange?.(next.mouseSensitivity, next.invertY, next);
    this.host.onApplySettings?.(next);
    return next;
  }

  setInvertY(invertY: boolean): PlayerSettings {
    const next = this.store.update({ invertY });
    this.host.onMouseSensitivityChange?.(next.mouseSensitivity, next.invertY, next);
    this.host.onApplySettings?.(next);
    return next;
  }

  setAudio(masterVolume: number, muted?: boolean): PlayerSettings {
    const patch: Partial<PlayerSettings> =
      muted === undefined ? { masterVolume } : { masterVolume, muted };
    const next = this.store.update(patch);
    this.host.onAudioChange?.(next.masterVolume, next.muted, next);
    this.host.onApplySettings?.(next);
    return next;
  }

  setShowOnboarding(showOnboarding: boolean): PlayerSettings {
    const next = this.store.update({ showOnboarding });
    if (showOnboarding) {
      this.showOnboardingBanner();
    } else if (this.onboardingBar) {
      this.onboardingBar.hidden = true;
    }
    this.host.onOnboardingChange?.(next.showOnboarding, next);
    this.host.onApplySettings?.(next);
    return next;
  }

  dismissOnboarding(persistHide = true): void {
    this.clearOnboardingTimer();
    if (this.onboardingBar) this.onboardingBar.hidden = true;
    if (persistHide) {
      const next = this.store.update({ showOnboarding: false });
      this.host.onOnboardingChange?.(false, next);
      this.host.onApplySettings?.(next);
    }
  }

  resetDefaults(): PlayerSettings {
    const next = this.store.reset();
    this.applyToHost();
    if (next.showOnboarding) this.showOnboardingBanner();
    return next;
  }

  applyToHost(): void {
    const current = this.store.get();
    this.host.onQualityChange?.(current.quality, current);
    this.host.onEcologyDensityChange?.(current.ecologyDensity, current);
    this.host.onWeatherChange?.(current.weatherMode, current);
    this.host.onMouseSensitivityChange?.(current.mouseSensitivity, current.invertY, current);
    this.host.onAudioChange?.(current.masterVolume, current.muted, current);
    this.host.onOnboardingChange?.(current.showOnboarding, current);
    this.host.onApplySettings?.(current);
  }

  refreshGpuDiagnostics(): void {
    if (!this.gpuHost || typeof document === 'undefined') return;
    const info = this.host.getGpuDiagnostics?.() ?? null;
    this.gpuHost.textContent = '';

    if (!info) {
      const item = document.createElement('div');
      item.className = 'ue-set-gpu-item';
      const label = document.createElement('small');
      label.textContent = '渲染后端状态';
      const val = document.createElement('span');
      val.textContent = '等待渲染器诊断数据';
      item.append(label, val);
      this.gpuHost.append(item);
      return;
    }

    const fields: readonly [string, string][] = [
      ['实际后端 / 请求后端', `${info.actualBackend.toUpperCase()}（请求 ${info.requestedBackend.toUpperCase()}）`],
      ['图形设备', info.description || info.device || info.vendor || '未知适配器'],
      ['架构 / 回退适配器', `${info.architecture || 'n/a'} · ${info.isFallbackAdapter === true ? '软件回退' : info.isFallbackAdapter === false ? '硬件加速' : '未报告'}`],
      [
        '管线特性',
        `DPR ${info.pixelRatio ?? 1} · ${info.reversedDepthBuffer ? 'Reversed-Z' : '标准深度'} · ${info.timestampQuery ? 'GPU计时开' : 'GPU计时关'}`,
      ],
    ];

    for (const [k, v] of fields) {
      const box = document.createElement('div');
      box.className = 'ue-set-gpu-item';
      const sm = document.createElement('small');
      sm.textContent = k;
      const sp = document.createElement('span');
      sp.textContent = v;
      box.append(sm, sp);
      this.gpuHost.append(box);
    }

    if (info.errors && info.errors.length > 0) {
      const errBox = document.createElement('div');
      errBox.className = 'ue-set-gpu-item';
      errBox.style.gridColumn = '1 / -1';
      const sm = document.createElement('small');
      sm.textContent = '近期诊断警告';
      const sp = document.createElement('span');
      sp.style.color = '#ffb87a';
      sp.textContent = info.errors.slice(-3).join(' | ');
      errBox.append(sm, sp);
      this.gpuHost.append(errBox);
    }
  }

  private ensureStyle(): void {
    const existing = document.getElementById(SETTINGS_STYLE_ID);
    if (existing) {
      this.styleEl = existing as HTMLStyleElement;
      return;
    }
    const style = document.createElement('style');
    style.id = SETTINGS_STYLE_ID;
    style.textContent = SETTINGS_CSS;
    document.head.append(style);
    this.styleEl = style;
  }

  private buildDialog(): void {
    const dialog = document.createElement('dialog');
    dialog.id = 'ue-settings-dialog';
    dialog.setAttribute('aria-label', '探索设置与键位指南');

    const header = document.createElement('header');
    header.className = 'ue-set-header';
    const titleWrap = document.createElement('div');
    const h2 = document.createElement('h2');
    h2.textContent = '探索设置 · 画面与操控面板';
    const sub = document.createElement('small');
    sub.textContent = '所有画质、气象、鼠标手感与音景参数即时生效并自动保存至本地';
    titleWrap.append(h2, sub);

    const headActions = document.createElement('div');
    headActions.className = 'ue-set-head-actions';
    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'ue-set-btn';
    resetBtn.textContent = '恢复默认';
    resetBtn.addEventListener('click', this.onResetClick);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ue-set-btn';
    closeBtn.textContent = '关闭 Esc';
    closeBtn.addEventListener('click', this.onCloseClick);
    headActions.append(resetBtn, closeBtn);
    header.append(titleWrap, headActions);

    const body = document.createElement('div');
    body.className = 'ue-set-body';

    // Card 1: 画质、生态密度与天气
    const visualCard = document.createElement('section');
    visualCard.className = 'ue-set-card';
    const visualH3 = document.createElement('h3');
    visualH3.textContent = '画质、生态与气象';
    visualCard.append(visualH3);

    visualCard.append(
      this.makeSegmentRow<QualityTier>(
        '画质档位（分辨率与地形细节）',
        [
          { value: 'low', label: '低（0.75× · 简远景）' },
          { value: 'medium', label: '中（推荐 · 均衡）' },
          { value: 'high', label: '高（原生 DPR · 精细节）' },
        ],
        this.qualityButtons,
        (val) => this.setQuality(val),
      ),
      this.makeSegmentRow<EcologyDensityTier>(
        '行星生态密度',
        [
          { value: 'low', label: '稀疏' },
          { value: 'medium', label: '标准' },
          { value: 'high', label: '繁茂' },
        ],
        this.ecologyButtons,
        (val) => this.setEcologyDensity(val),
      ),
      this.makeSegmentRow<WeatherOverride>(
        '局部动态气象',
        WEATHER_OPTIONS,
        this.weatherButtons,
        (val) => this.setWeatherMode(val),
      ),
    );

    // Card 2: 操控手感、音景与新手引导开关
    const ctrlCard = document.createElement('section');
    ctrlCard.className = 'ue-set-card';
    const ctrlH3 = document.createElement('h3');
    ctrlH3.textContent = '操控、音景与引导';
    ctrlCard.append(ctrlH3);

    const sensRow = document.createElement('div');
    sensRow.className = 'ue-set-row';
    const sensLabel = document.createElement('div');
    sensLabel.className = 'ue-set-label';
    const sensText = document.createElement('span');
    sensText.textContent = '鼠标视角灵敏度';
    const sensVal = document.createElement('span');
    sensVal.className = 'ue-set-val';
    sensLabel.append(sensText, sensVal);
    const sensSlider = document.createElement('input');
    sensSlider.type = 'range';
    sensSlider.className = 'ue-set-range';
    sensSlider.setAttribute('aria-label', '鼠标视角灵敏度');
    sensSlider.min = String(MIN_MOUSE_SENSITIVITY);
    sensSlider.max = String(MAX_MOUSE_SENSITIVITY);
    sensSlider.step = '0.05';
    sensSlider.addEventListener('input', () => {
      this.setMouseSensitivity(Number(sensSlider.value));
    });
    sensRow.append(sensLabel, sensSlider);

    const invertRow = document.createElement('div');
    invertRow.className = 'ue-set-row';
    const invertLabel = document.createElement('label');
    invertLabel.className = 'ue-set-check';
    const invertCheck = document.createElement('input');
    invertCheck.type = 'checkbox';
    invertCheck.addEventListener('change', () => {
      this.setInvertY(invertCheck.checked);
    });
    invertLabel.append(invertCheck, document.createTextNode('反转鼠标 Y 轴（飞行拉杆式）'));
    invertRow.append(invertLabel);

    const volRow = document.createElement('div');
    volRow.className = 'ue-set-row';
    const volLabel = document.createElement('div');
    volLabel.className = 'ue-set-label';
    const volText = document.createElement('span');
    volText.textContent = '宇宙音景主音量';
    const volVal = document.createElement('span');
    volVal.className = 'ue-set-val';
    volLabel.append(volText, volVal);
    const volSlider = document.createElement('input');
    volSlider.type = 'range';
    volSlider.className = 'ue-set-range';
    volSlider.setAttribute('aria-label', '宇宙音景主音量');
    volSlider.min = String(MIN_MASTER_VOLUME);
    volSlider.max = String(MAX_MASTER_VOLUME);
    volSlider.step = '0.02';
    volSlider.addEventListener('input', () => {
      this.setAudio(Number(volSlider.value));
    });
    volRow.append(volLabel, volSlider);

    const muteRow = document.createElement('div');
    muteRow.className = 'ue-set-row';
    const muteLabel = document.createElement('label');
    muteLabel.className = 'ue-set-check';
    const muteCheck = document.createElement('input');
    muteCheck.type = 'checkbox';
    muteCheck.addEventListener('change', () => {
      this.setAudio(this.store.get().masterVolume, muteCheck.checked);
    });
    muteLabel.append(muteCheck, document.createTextNode('静音宇宙音景（快捷键 N）'));
    muteRow.append(muteLabel);

    const onboardRow = document.createElement('div');
    onboardRow.className = 'ue-set-row';
    const onboardLabel = document.createElement('label');
    onboardLabel.className = 'ue-set-check';
    const onboardCheck = document.createElement('input');
    onboardCheck.type = 'checkbox';
    onboardCheck.addEventListener('change', () => {
      this.setShowOnboarding(onboardCheck.checked);
    });
    onboardLabel.append(onboardCheck, document.createTextNode('启动时显示 30 秒新手引导提示条'));
    onboardRow.append(onboardLabel);

    ctrlCard.append(sensRow, invertRow, volRow, muteRow, onboardRow);

    // Card 3: 只读 GPU 后端诊断卡片
    const gpuCard = document.createElement('section');
    gpuCard.className = 'ue-set-card ue-set-card-full';
    const gpuH3 = document.createElement('h3');
    gpuH3.textContent = 'GPU 渲染后端诊断（只读）';
    const gpuHost = document.createElement('div');
    gpuHost.className = 'ue-set-gpu-grid';
    gpuCard.append(gpuH3, gpuHost);

    // Card 4: 完整键位速查表
    const keysCard = document.createElement('section');
    keysCard.id = 'ue-set-keys-card';
    keysCard.className = 'ue-set-card ue-set-card-full';
    const keysH3 = document.createElement('h3');
    keysH3.textContent = '探索键位速查表';
    const keysCols = document.createElement('div');
    keysCols.className = 'ue-set-keys-cols';
    for (const grp of KEYBINDING_GROUPS) {
      const col = document.createElement('div');
      col.className = 'ue-set-key-group';
      const h4 = document.createElement('h4');
      h4.textContent = grp.group;
      col.append(h4);
      for (const item of grp.items) {
        const row = document.createElement('div');
        row.className = 'ue-set-key-item';
        const kbd = document.createElement('kbd');
        kbd.textContent = item.key;
        const desc = document.createElement('span');
        desc.textContent = item.desc;
        row.append(desc, kbd);
        col.append(row);
      }
      keysCols.append(col);
    }
    keysCard.append(keysH3, keysCols);

    body.append(visualCard, ctrlCard, gpuCard, keysCard);
    dialog.append(header, body);
    dialog.addEventListener('click', this.onBackdropClick);
    document.body.append(dialog);

    this.dialog = dialog;
    this.sensSlider = sensSlider;
    this.sensVal = sensVal;
    this.invertYCheck = invertCheck;
    this.volumeSlider = volSlider;
    this.volumeVal = volVal;
    this.mutedCheck = muteCheck;
    this.onboardingCheck = onboardCheck;
    this.gpuHost = gpuHost;
    this.refreshGpuDiagnostics();
  }

  private makeSegmentRow<T extends string>(
    title: string,
    options: readonly { value: T; label: string }[],
    buttonMap: Map<T, HTMLButtonElement>,
    onSelect: (val: T) => void,
  ): HTMLElement {
    const row = document.createElement('div');
    row.className = 'ue-set-row';
    const label = document.createElement('div');
    label.className = 'ue-set-label';
    label.textContent = title;
    const segs = document.createElement('div');
    segs.className = 'ue-set-segs';
    for (const opt of options) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ue-set-seg';
      btn.textContent = opt.label;
      btn.setAttribute('aria-pressed', 'false');
      btn.addEventListener('click', () => onSelect(opt.value));
      buttonMap.set(opt.value, btn);
      segs.append(btn);
    }
    row.append(label, segs);
    return row;
  }

  private buildOnboardingBar(): void {
    const bar = document.createElement('aside');
    bar.id = 'ue-onboarding-bar';
    bar.setAttribute('aria-label', '新手探索引导');

    const steps = document.createElement('div');
    steps.className = 'ue-onboard-steps';
    const items: readonly [string, string][] = [
      ['1. 自由探索', '单击锁定视角 · WASD/Space/C 飞行 · 贴地自动着陆（步行/水中 F 起飞）'],
      ['2. 星际远航', 'K 星图 / M 目录选星 · G 对准 · P 自动巡航直达'],
      ['3. 博物摄影', 'Y 扫描生态 · U 万物图鉴 · O 定格拍照 · , 全部键位'],
    ];
    for (const [lead, text] of items) {
      const span = document.createElement('span');
      const b = document.createElement('b');
      b.textContent = lead + ' ';
      span.append(b, document.createTextNode(text));
      steps.append(span);
    }

    const actions = document.createElement('div');
    actions.className = 'ue-onboard-actions';
    const keysBtn = document.createElement('button');
    keysBtn.type = 'button';
    keysBtn.className = 'ue-set-btn';
    keysBtn.textContent = '查看全部键位 (,)';
    keysBtn.addEventListener('click', () => this.openToKeybindings());

    const hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.className = 'ue-set-btn';
    hideBtn.textContent = '不再显示';
    hideBtn.addEventListener('click', () => this.dismissOnboarding(true));

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ue-set-btn';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', '暂时收起新手引导');
    closeBtn.addEventListener('click', () => this.dismissOnboarding(false));

    actions.append(keysBtn, hideBtn, closeBtn);
    bar.append(steps, actions);
    bar.addEventListener('mouseenter', () => this.clearOnboardingTimer());
    bar.addEventListener('focusin', () => this.clearOnboardingTimer());
    bar.addEventListener('mouseleave', () => {
      if (this.store.get().showOnboarding && !bar.hidden) this.showOnboardingBanner();
    });
    (document.getElementById('flight-footer') ?? document.body).append(bar);
    this.onboardingBar = bar;

    if (this.store.get().showOnboarding) {
      this.showOnboardingBanner();
    } else {
      bar.hidden = true;
    }
  }

  private showOnboardingBanner(): void {
    if (!this.onboardingBar) return;
    this.onboardingBar.hidden = false;
    this.clearOnboardingTimer();
    if (this.onboardingDurationMs > 0) {
      this.onboardingTimer = globalThis.setTimeout(() => {
        if (this.onboardingBar) this.onboardingBar.hidden = true;
        this.onboardingTimer = null;
      }, this.onboardingDurationMs) as unknown as number;
    }
  }

  private clearOnboardingTimer(): void {
    if (this.onboardingTimer !== null) {
      globalThis.clearTimeout(this.onboardingTimer);
      this.onboardingTimer = null;
    }
  }

  private syncDom(s: PlayerSettings): void {
    for (const [val, btn] of this.qualityButtons) {
      btn.setAttribute('aria-pressed', String(val === s.quality));
    }
    for (const [val, btn] of this.ecologyButtons) {
      btn.setAttribute('aria-pressed', String(val === s.ecologyDensity));
    }
    for (const [val, btn] of this.weatherButtons) {
      btn.setAttribute('aria-pressed', String(val === s.weatherMode));
    }
    if (this.sensSlider) this.sensSlider.value = String(s.mouseSensitivity);
    if (this.sensVal) this.sensVal.textContent = `${s.mouseSensitivity.toFixed(2)}×`;
    if (this.invertYCheck) this.invertYCheck.checked = s.invertY;
    if (this.volumeSlider) this.volumeSlider.value = String(s.masterVolume);
    if (this.volumeVal) this.volumeVal.textContent = s.muted ? '已静音' : `${Math.round(s.masterVolume * 100)}%`;
    if (this.mutedCheck) this.mutedCheck.checked = s.muted;
    if (this.onboardingCheck) this.onboardingCheck.checked = s.showOnboarding;
    if (!s.showOnboarding && this.onboardingBar) {
      this.clearOnboardingTimer();
      this.onboardingBar.hidden = true;
    }
  }

  private readonly onToggleClick = (): void => {
    this.toggleBtn?.blur();
    this.toggle();
  };

  private readonly onCloseClick = (): void => {
    this.close();
  };

  private readonly onResetClick = (): void => {
    this.resetDefaults();
  };

  private readonly onBackdropClick = (e: MouseEvent): void => {
    if (e.target === this.dialog) this.close();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.close();
    this.clearOnboardingTimer();
    this.unsubscribeStore?.();
    this.unsubscribeStore = null;

    this.toggleBtn?.removeEventListener('click', this.onToggleClick);
    this.toggleBtn?.remove();
    this.toggleBtn = null;

    this.onboardingBar?.remove();
    this.onboardingBar = null;

    this.dialog?.removeEventListener('click', this.onBackdropClick);
    this.dialog?.remove();
    this.dialog = null;

    this.styleEl?.remove();
    this.styleEl = null;

    this.qualityButtons.clear();
    this.ecologyButtons.clear();
    this.weatherButtons.clear();
  }
}
