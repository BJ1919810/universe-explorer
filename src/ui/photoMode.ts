/**
 * 拍照模式控制器（O 键或右上角「拍照」按钮进入/退出）。
 *
 * 功能：
 *   - 隐藏全部游戏 HUD（#hud / #target / #help / #reticle / nav / toast）；
 *   - 自由调节太阳高度角（-12°～+85°）、仿真时间微调（±3600 s）、时间冻结/恢复与镜头焦距（FOV 10°～95°）；
 *   - 可切换三分法九宫格构图辅助线与 H 键隐藏摄影面板实现 0 UI 纯净预览；
 *   - 一键同步拷贝最新渲染帧导出无损高清 PNG 截图（规避 WebGPU/WebGL 缓冲区清空黑图问题）。
 */

export interface PhotoModeState {
  readonly active: boolean;
  readonly controlsHidden: boolean;
  readonly gridVisible: boolean;
  readonly frozen: boolean;
  readonly fovDeg: number;
  readonly sunElevationDeg: number;
  readonly timeOffsetSec: number;
  readonly captureCount: number;
}

export interface PhotoModeHost {
  getSunElevationDeg(): number;
  getFovDeg(): number;
  getClockRate(): number;
  getSimTime(): number;
  getBodyName(): string;
  setSunElevationDeg(deg: number): void;
  setTimeOffsetFromBase(baseSimTime: number, offsetSec: number): void;
  setFovDeg(fovDeg: number): void;
  setClockRate(rate: number): void;
  renderFreshFrame(): void;
  getCanvas(): HTMLCanvasElement;
  onCaptureFeedback(message: string): void;
  onSaveBookmark?: () => void;
}

/** 垂直 FOV（度）换算近似全画幅 35mm 等效焦距（24 mm 传感器高度）。 */
export function fovToFocalMm(fovDeg: number): number {
  const rad = (Math.max(10, Math.min(120, fovDeg)) * Math.PI) / 180;
  return Math.round(12 / Math.tan(rad / 2));
}

export class PhotoModeController {
  private readonly toggleBtn: HTMLButtonElement | null;
  private readonly panel: HTMLElement | null;
  private readonly gridOverlay: HTMLElement | null;
  private readonly flashOverlay: HTMLElement | null;
  private readonly sunSlider: HTMLInputElement | null;
  private readonly sunVal: HTMLElement | null;
  private readonly timeSlider: HTMLInputElement | null;
  private readonly timeVal: HTMLElement | null;
  private readonly fovSlider: HTMLInputElement | null;
  private readonly fovVal: HTMLElement | null;
  private readonly freezeBtn: HTMLButtonElement | null;
  private readonly gridBtn: HTMLButtonElement | null;
  private readonly hideBtn: HTMLButtonElement | null;
  private readonly bookmarkBtn: HTMLButtonElement | null;
  private readonly captureBtn: HTMLButtonElement | null;
  private readonly exitBtn: HTMLButtonElement | null;
  private readonly statusText: HTMLElement | null;

  private active = false;
  private controlsHidden = false;
  private gridVisible = false;
  private frozen = true;
  private savedClockRate = 1;
  private savedFovDeg = 60;
  private baseSimTime = 0;
  private currentSunDeg = 30;
  private currentTimeOffset = 0;
  private currentFovDeg = 60;
  private captureCount = 0;
  private flashTimer: number | null = null;
  private statusTimer: number | null = null;
  private disposed = false;

  constructor(private readonly host: PhotoModeHost) {
    const hasDoc = typeof document !== 'undefined';
    this.toggleBtn = hasDoc ? document.querySelector<HTMLButtonElement>('#photo-toggle') : null;
    this.panel = hasDoc ? document.getElementById('photo-bar') : null;
    this.gridOverlay = hasDoc ? document.getElementById('photo-grid') : null;
    this.flashOverlay = hasDoc ? document.getElementById('photo-flash') : null;
    this.sunSlider = hasDoc ? document.querySelector<HTMLInputElement>('#photo-sun') : null;
    this.sunVal = hasDoc ? document.getElementById('photo-sun-val') : null;
    this.timeSlider = hasDoc ? document.querySelector<HTMLInputElement>('#photo-time') : null;
    this.timeVal = hasDoc ? document.getElementById('photo-time-val') : null;
    this.fovSlider = hasDoc ? document.querySelector<HTMLInputElement>('#photo-fov') : null;
    this.fovVal = hasDoc ? document.getElementById('photo-fov-val') : null;
    this.freezeBtn = hasDoc ? document.querySelector<HTMLButtonElement>('#photo-freeze') : null;
    this.gridBtn = hasDoc ? document.querySelector<HTMLButtonElement>('#photo-grid-btn') : null;
    this.hideBtn = hasDoc ? document.querySelector<HTMLButtonElement>('#photo-hide-btn') : null;
    this.bookmarkBtn = hasDoc ? document.querySelector<HTMLButtonElement>('#photo-bookmark-btn') : null;
    this.captureBtn = hasDoc ? document.querySelector<HTMLButtonElement>('#photo-capture-btn') : null;
    this.exitBtn = hasDoc ? document.querySelector<HTMLButtonElement>('#photo-exit-btn') : null;
    this.statusText = hasDoc ? document.getElementById('photo-status') : null;

    if (this.toggleBtn) {
      this.toggleBtn.hidden = false;
      this.updateToggleButtonContent();
      this.toggleBtn.addEventListener('click', this.onToggleClick);
    }
    this.sunSlider?.addEventListener('input', this.onSunInput);
    this.timeSlider?.addEventListener('input', this.onTimeInput);
    this.fovSlider?.addEventListener('input', this.onFovInput);
    this.freezeBtn?.addEventListener('click', this.onFreezeClick);
    this.gridBtn?.addEventListener('click', this.onGridClick);
    this.hideBtn?.addEventListener('click', this.onHideClick);
    this.bookmarkBtn?.addEventListener('click', this.onBookmarkClick);
    this.captureBtn?.addEventListener('click', this.onCaptureClick);
    this.exitBtn?.addEventListener('click', this.onExitClick);
  }

  get isActive(): boolean {
    return this.active;
  }

  enter(): void {
    if (this.disposed || this.active) return;
    if (typeof document !== 'undefined' && document.pointerLockElement) {
      document.exitPointerLock();
    }
    this.active = true;
    this.controlsHidden = false;
    this.frozen = true;
    this.savedClockRate = this.host.getClockRate();
    this.savedFovDeg = this.host.getFovDeg();
    this.baseSimTime = this.host.getSimTime();
    this.currentSunDeg = Math.round(Math.max(-12, Math.min(85, this.host.getSunElevationDeg())));
    this.currentTimeOffset = 0;
    this.currentFovDeg = Math.max(10, Math.min(95, this.savedFovDeg));
    this.host.setClockRate(0);
    this.syncDom();
  }

  exit(): void {
    if (!this.active) return;
    this.active = false;
    this.controlsHidden = false;
    this.gridVisible = false;
    this.host.setClockRate(this.savedClockRate);
    this.host.setFovDeg(this.savedFovDeg);
    this.syncDom();
  }

  toggle(): void {
    if (this.active) this.exit();
    else this.enter();
  }

  setFov(deg: number): void {
    const clamped = Math.max(10, Math.min(95, deg));
    this.currentFovDeg = clamped;
    this.host.setFovDeg(clamped);
    this.syncDom();
  }

  setSunElevation(deg: number): void {
    const clamped = Math.max(-12, Math.min(85, deg));
    this.currentSunDeg = clamped;
    this.currentTimeOffset = 0;
    this.host.setSunElevationDeg(clamped);
    this.baseSimTime = this.host.getSimTime();
    this.syncDom();
  }

  setTimeOffset(offsetSec: number): void {
    const clamped = Math.max(-3600, Math.min(3600, offsetSec));
    this.currentTimeOffset = clamped;
    this.host.setTimeOffsetFromBase(this.baseSimTime, clamped);
    this.currentSunDeg = Math.round(Math.max(-12, Math.min(85, this.host.getSunElevationDeg())));
    this.syncDom();
  }

  setControlsHidden(hidden: boolean): void {
    this.controlsHidden = hidden;
    this.syncDom();
  }

  setGridVisible(visible: boolean): void {
    this.gridVisible = visible;
    this.syncDom();
  }

  /**
   * 一键导出全分辨率无损高清 PNG：
   * 先强制同步渲染一帧并立刻拷贝到离屏 2D 画布，确保 WebGPU/WebGL 下 100% 非黑图。
   */
  captureSnapshot(triggerDownload = true): { width: number; height: number; filename: string; dataUrlLength: number } {
    this.host.renderFreshFrame();
    const src = this.host.getCanvas();
    const width = src.width || 1920;
    const height = src.height || 1080;
    const copy = document.createElement('canvas');
    copy.width = width;
    copy.height = height;
    const ctx = copy.getContext('2d');
    if (ctx) ctx.drawImage(src, 0, 0, width, height);

    const slug = this.host
      .getBodyName()
      .toLowerCase()
      .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
      .replace(/^-|-$/g, '') || 'universe';
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `universe-explorer-${slug}-${stamp}.png`;
    const dataUrl = copy.toDataURL('image/png');

    if (triggerDownload && typeof document !== 'undefined') {
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = filename;
      document.body.append(a);
      a.click();
      a.remove();
    }

    this.captureCount++;
    this.triggerFlash();
    this.showStatus(`已导出 ${width}×${height} 高清 PNG`);
    this.host.onCaptureFeedback(`高清截图已保存 · ${filename}`);
    return { width, height, filename, dataUrlLength: dataUrl.length };
  }

  key(code: string): boolean {
    if (code === 'KeyO') {
      this.toggle();
      return true;
    }
    if (!this.active) return false;
    if (code === 'Escape') {
      this.exit();
      return true;
    }
    if (code === 'KeyH') {
      this.setControlsHidden(!this.controlsHidden);
      return true;
    }
    if (code === 'Enter') {
      this.captureSnapshot(true);
      return true;
    }
    return false;
  }

  status(): PhotoModeState {
    return {
      active: this.active,
      controlsHidden: this.controlsHidden,
      gridVisible: this.gridVisible,
      frozen: this.frozen,
      fovDeg: Math.round(this.currentFovDeg * 10) / 10,
      sunElevationDeg: Math.round(this.currentSunDeg * 10) / 10,
      timeOffsetSec: Math.round(this.currentTimeOffset),
      captureCount: this.captureCount,
    };
  }

  private triggerFlash(): void {
    if (!this.flashOverlay) return;
    this.flashOverlay.classList.remove('active');
    void this.flashOverlay.offsetWidth;
    this.flashOverlay.classList.add('active');
    if (this.flashTimer !== null) window.clearTimeout(this.flashTimer);
    this.flashTimer = window.setTimeout(() => {
      this.flashOverlay?.classList.remove('active');
      this.flashTimer = null;
    }, 320);
  }

  private showStatus(text: string): void {
    if (!this.statusText) return;
    this.statusText.textContent = text;
    if (this.statusTimer !== null) window.clearTimeout(this.statusTimer);
    this.statusTimer = window.setTimeout(() => {
      if (this.statusText) this.statusText.textContent = 'WASD/鼠标构图 · H 隐藏栏 · Enter 拍照 · O/Esc 退出';
      this.statusTimer = null;
    }, 2600);
  }

  private syncDom(): void {
    if (typeof document !== 'undefined') {
      if (this.active) document.body.dataset.photoMode = 'true';
      else delete document.body.dataset.photoMode;
    }
    if (this.panel) {
      this.panel.hidden = !this.active;
      this.panel.classList.toggle('collapsed', this.controlsHidden);
    }
    if (this.gridOverlay) {
      this.gridOverlay.hidden = !this.active || !this.gridVisible;
    }
    if (this.sunSlider) this.sunSlider.value = String(Math.round(this.currentSunDeg));
    if (this.sunVal) this.sunVal.textContent = `${Math.round(this.currentSunDeg)}°`;
    if (this.timeSlider) this.timeSlider.value = String(Math.round(this.currentTimeOffset));
    if (this.timeVal) {
      const m = Math.round(this.currentTimeOffset / 60);
      this.timeVal.textContent = m === 0 ? '0 min' : `${m > 0 ? '+' : ''}${m} min`;
    }
    if (this.fovSlider) this.fovSlider.value = this.currentFovDeg.toFixed(1);
    if (this.fovVal) {
      this.fovVal.textContent = `${fovToFocalMm(this.currentFovDeg)}mm (${+this.currentFovDeg.toFixed(1)}°)`;
    }
    if (this.freezeBtn) {
      this.freezeBtn.textContent = this.frozen ? '时间已冻结' : '时间流逝中';
      this.freezeBtn.setAttribute('aria-pressed', String(this.frozen));
    }
    if (this.gridBtn) {
      this.gridBtn.textContent = this.gridVisible ? '九宫格 · 开' : '九宫格 · 关';
      this.gridBtn.setAttribute('aria-pressed', String(this.gridVisible));
    }
    if (this.hideBtn) {
      this.hideBtn.textContent = this.controlsHidden ? '显示面板 H' : '隐藏面板 H';
    }
  }

  private readonly onToggleClick = (): void => {
    this.toggleBtn?.blur();
    this.toggle();
  };

  private readonly onSunInput = (): void => {
    if (!this.sunSlider) return;
    this.setSunElevation(Number(this.sunSlider.value));
  };

  private readonly onTimeInput = (): void => {
    if (!this.timeSlider) return;
    this.setTimeOffset(Number(this.timeSlider.value));
  };

  private readonly onFovInput = (): void => {
    if (!this.fovSlider) return;
    this.setFov(Number(this.fovSlider.value));
  };

  private readonly onFreezeClick = (): void => {
    this.frozen = !this.frozen;
    this.host.setClockRate(this.frozen ? 0 : Math.max(1, this.savedClockRate));
    this.syncDom();
  };

  private readonly onGridClick = (): void => {
    this.setGridVisible(!this.gridVisible);
  };

  private readonly onHideClick = (): void => {
    this.setControlsHidden(!this.controlsHidden);
  };

  private updateToggleButtonContent(): void {
    if (!this.toggleBtn || typeof document === 'undefined') return;
    this.toggleBtn.textContent = '';
    const kbd = document.createElement('kbd');
    kbd.className = 'ue-nav-kbd';
    kbd.textContent = 'O';
    const label = document.createElement('span');
    label.textContent = '拍照';
    this.toggleBtn.append(kbd, label);
    this.toggleBtn.setAttribute('aria-label', '拍照模式（快捷键 O）');
  }

  private readonly onBookmarkClick = (): void => {
    this.bookmarkBtn?.blur();
    if (this.host.onSaveBookmark) {
      this.host.onSaveBookmark();
      this.showStatus('已保存到探索者手账');
    }
  };

  private readonly onCaptureClick = (): void => {
    this.captureSnapshot(true);
  };

  private readonly onExitClick = (): void => {
    this.exit();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.active) this.exit();
    if (this.flashTimer !== null) {
      window.clearTimeout(this.flashTimer);
      this.flashTimer = null;
    }
    if (this.statusTimer !== null) {
      window.clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    this.toggleBtn?.removeEventListener('click', this.onToggleClick);
    this.sunSlider?.removeEventListener('input', this.onSunInput);
    this.timeSlider?.removeEventListener('input', this.onTimeInput);
    this.fovSlider?.removeEventListener('input', this.onFovInput);
    this.freezeBtn?.removeEventListener('click', this.onFreezeClick);
    this.gridBtn?.removeEventListener('click', this.onGridClick);
    this.hideBtn?.removeEventListener('click', this.onHideClick);
    this.bookmarkBtn?.removeEventListener('click', this.onBookmarkClick);
    this.captureBtn?.removeEventListener('click', this.onCaptureClick);
    this.exitBtn?.removeEventListener('click', this.onExitClick);
    if (this.toggleBtn) this.toggleBtn.hidden = true;
  }
}
