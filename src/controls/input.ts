/**
 * 键鼠输入 → 飞行意图。
 *
 * 左键与右键均可在未锁定时请求 Pointer Lock，从而在物理层阻断浏览器/插件的右键鼠标手势；
 * 浏览器拒绝 Pointer Lock 时仍支持左键/右键拖动，并仅在画布上拦截 contextmenu/auxclick/dragstart。
 * 边沿脉冲只在 consume() 那一帧为真，避免按住键时反复触发模式切换。
 */

import { EMPTY_INTENT, type FlightIntent } from '../controls/flight.ts';

export class InputManager {
  private readonly keys = new Set<string>();
  private intent: FlightIntent = { ...EMPTY_INTENT };
  private pendingYaw = 0;
  private pendingPitch = 0;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private canvas: HTMLCanvasElement | null = null;
  private denied = false;
  private pending = false;
  private rightHeld = false;
  private sensitivity = 1.0;
  private invertY = false;

  setMouseOptions(sensitivity: number, invertY: boolean): void {
    this.sensitivity = Math.max(0.2, Math.min(3.0, Number.isFinite(sensitivity) ? sensitivity : 1.0));
    this.invertY = invertY;
  }

  get inspecting(): boolean { return this.rightHeld || this.keys.has('KeyL'); }

  get mouseMode(): 'locked' | 'drag' | 'free' {
    if (this.canvas && document.pointerLockElement === this.canvas) return 'locked';
    return this.denied ? 'drag' : 'free';
  }

  private requestLock(): void {
    if (!this.canvas || this.mouseMode === 'locked' || this.pending) return;
    this.pending = true;
    try {
      // Older implementations return void and report refusal via pointerlockerror.
      this.canvas.requestPointerLock()?.catch(this.onLockError);
    } catch {
      this.onLockError();
    }
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (typeof HTMLElement !== 'undefined' && e.target instanceof HTMLElement &&
        (e.target.isContentEditable || e.target.matches('input,textarea,select'))) return;
    if (e.code === 'Escape' && this.mouseMode === 'locked') {
      document.exitPointerLock();
      e.stopImmediatePropagation();
      return;
    }
    this.keys.add(e.code);
    if (e.code === 'KeyC') this.intent.descendPressed = true;
    if (e.code === 'KeyF') this.intent.toggleMode = true;
    if (e.code === 'Space') this.intent.jump = true;
  };
  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };
  private readonly onBlur = (): void => {
    this.rightHeld = false;
    this.keys.clear();
    this.pendingPitch = this.pendingYaw = 0;
    this.intent.jump = this.intent.toggleMode = this.intent.descendPressed = false;
    this.dragging = false;
    if (this.mouseMode === 'locked') document.exitPointerLock();
  };
  private readonly onLockChange = (): void => {
    this.pending = false;
    if (this.mouseMode === 'locked') {
      this.dragging = false;
      this.denied = false;
    } else this.onBlur();
  };
  private readonly onLockError = (): void => {
    this.pending = false;
    if (this.mouseMode !== 'locked') this.denied = true;
  };
  private readonly blockMenu = (e: Event): void => {
    if (e.type === 'contextmenu' || e.type === 'dragstart' ||
        (e instanceof MouseEvent && e.button === 2)) {
      e.preventDefault();
    }
  };
  private readonly blockWindowMenuWhileRightDrag = (e: MouseEvent): void => {
    // 仅在画布上按下右键并拖动到边缘松开时拦截右键菜单，不影响 nav 等页面 UI 元素的默认右键行为。
    if (this.rightHeld) e.preventDefault();
  };
  private readonly onPointerDown = (e: PointerEvent): void => {
    if (e.button === 2) {
      e.preventDefault();
      // preventDefault 会抑制兼容 mousedown；右键按住/拖动的状态必须在这里开始。
      this.rightHeld = true;
      if (this.canvas && this.mouseMode !== 'locked') {
        this.canvas.focus({ preventScroll: true });
        this.dragging = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.requestLock();
      }
      try {
        this.canvas?.setPointerCapture(e.pointerId);
      } catch {
        // 合成事件或无有效 pointerId 时忽略
      }
    }
  };
  private readonly onMouseDown = (e: MouseEvent): void => {
    if (e.button === 2) {
      e.preventDefault();
      this.rightHeld = true;
      if (this.canvas && this.mouseMode !== 'locked') {
        this.canvas.focus({ preventScroll: true });
        this.dragging = true;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        // 请求 Pointer Lock：光标一旦锁定到画布，浏览器/扩展的右键拖拽手势将完全无法触发。
        this.requestLock();
      }
      return;
    }
    if (e.button !== 0 || !this.canvas || this.mouseMode === 'locked') return;
    this.canvas.focus({ preventScroll: true });
    this.dragging = true;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    this.requestLock();
  };
  private readonly onMouseUp = (e: MouseEvent): void => {
    if (e.button === 2) {
      this.rightHeld = false;
      if ((e.buttons & 1) === 0) this.dragging = false;
    }
    if (e.button === 0 && (e.buttons & 2) === 0) this.dragging = false;
  };
  private readonly onMouseMove = (e: MouseEvent): void => {
    const locked = this.mouseMode === 'locked';
    if (!locked && !this.dragging) return;
    const scale = 0.004 * this.sensitivity;
    this.pendingYaw -= (locked ? e.movementX : e.clientX - this.lastX) * scale;
    this.pendingPitch -= (locked ? e.movementY : e.clientY - this.lastY) * scale * (this.invertY ? -1 : 1);
    this.lastX = e.clientX;
    this.lastY = e.clientY;
  };

  bind(canvas: HTMLCanvasElement): void {
    if (this.canvas) return;
    this.canvas = canvas;
    canvas.style.touchAction = 'none';
    canvas.addEventListener('contextmenu', this.blockMenu);
    canvas.addEventListener('auxclick', this.blockMenu);
    canvas.addEventListener('dragstart', this.blockMenu);
    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('contextmenu', this.blockWindowMenuWhileRightDrag);
    document.addEventListener('pointerlockchange', this.onLockChange);
    document.addEventListener('pointerlockerror', this.onLockError);
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
  }

  unbind(canvas: HTMLCanvasElement): void {
    if (this.canvas !== canvas) return;
    this.onBlur();
    this.canvas = null;
    this.pending = this.denied = false;
    canvas.removeEventListener('contextmenu', this.blockMenu);
    canvas.removeEventListener('auxclick', this.blockMenu);
    canvas.removeEventListener('dragstart', this.blockMenu);
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('contextmenu', this.blockWindowMenuWhileRightDrag);
    document.removeEventListener('pointerlockchange', this.onLockChange);
    document.removeEventListener('pointerlockerror', this.onLockError);
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    canvas.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
  }

  /** 取本帧意图，并清除边沿脉冲与鼠标增量。 */
  /** 供巡航模式过滤微小鼠标抖动，避免 1–6 px 手部轻颤误退 P 巡航。 */
  consume(dt: number): FlightIntent & { mouseYawRad: number; mousePitchRad: number } {
    const k = this.keys;
    const safeDt = Math.max(dt, 1e-4);
    const mouseYawRad = this.pendingYaw;
    const mousePitchRad = this.pendingPitch;
    const i: FlightIntent & { mouseYawRad: number; mousePitchRad: number } = {
      forward: (k.has('KeyW') ? 1 : 0) - (k.has('KeyS') ? 1 : 0),
      right: (k.has('KeyD') ? 1 : 0) - (k.has('KeyA') ? 1 : 0),
      up: (k.has('Space') ? 1 : 0) - (k.has('KeyC') ? 1 : 0),
      descendPressed: this.intent.descendPressed ?? false,
      yawRate: mouseYawRad / safeDt + ((k.has('KeyQ') || k.has('ArrowLeft') ? 1 : 0) - (k.has('KeyE') || k.has('ArrowRight') ? 1 : 0)) * 1.2,
      pitchRate:
        mousePitchRad / safeDt +
        ((k.has('ArrowUp') ? 1 : 0) - (k.has('ArrowDown') ? 1 : 0)) * 0.9,
      boost: k.has('ShiftLeft') || k.has('ShiftRight'),
      toggleMode: this.intent.toggleMode,
      jump: this.intent.jump,
      mouseYawRad,
      mousePitchRad,
    };
    this.pendingYaw = 0;
    this.pendingPitch = 0;
    this.intent.toggleMode = false;
    this.intent.descendPressed = false;
    this.intent.jump = false;
    return i;
  }

  /** 测试用：直接注入一次边沿脉冲。 */
  pulse(name: 'toggleMode' | 'jump'): void {
    this.intent[name] = true;
  }
}
