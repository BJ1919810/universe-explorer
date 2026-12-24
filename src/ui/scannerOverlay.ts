/**
 * Y 键生态扫描仪 3D 方位微标叠加层（零 WebGL 依赖，支持 Node 单测无 DOM 安全降级）。
 *
 * 视觉与交互设计：
 *   - 动漫科技感克制方位微标：未收录物种以青碧棱形脉冲标牌高亮，已收录物种以低对比冰蓝胶囊标牌辅助提示；
 *   - 同屏最多展示 10 个最近目标（优先未收录，其次按距离升序），防止视觉拥挤；
 *   - 视野外或相机背后的目标自动贴合屏幕安全边缘并呈现方向箭头指示；
 *   - 单次扫描脉冲持续 4.5 秒后平滑淡出并自动隐藏；提供幂等 clear() 与 dispose()。
 */

export type Vec3Tuple = readonly [number, number, number];
export type Matrix4Like = ArrayLike<number> | { readonly elements: ArrayLike<number> };

export interface ScreenProjection {
  readonly screenX: number;
  readonly screenY: number;
  readonly inFront: boolean;
  readonly ndcX: number;
  readonly ndcY: number;
  readonly inViewport: boolean;
}

export interface ScannerMarkerInput {
  readonly id: string;
  readonly label: string;
  readonly categoryLabel: string;
  readonly distance: number;
  readonly screenX: number;
  readonly screenY: number;
  readonly inFront: boolean;
  readonly unlocked: boolean;
  readonly accent?: string;
}

export interface ResolvedScannerMarker extends ScannerMarkerInput {
  readonly displayX: number;
  readonly displayY: number;
  readonly offscreen: boolean;
  readonly arrowAngleRad: number;
  readonly distanceText: string;
}

export interface ScannerSafeInsets {
  readonly topPx?: number;
  readonly bottomPx?: number;
  readonly leftPx?: number;
  readonly rightPx?: number;
}

export interface ScannerOverlayOptions {
  readonly parent?: HTMLElement | null;
  readonly maxMarkers?: number;
  readonly durationMs?: number;
  readonly edgeMarginPx?: number;
  readonly safeInsets?: ScannerSafeInsets;
  readonly viewportWidth?: number;
  readonly viewportHeight?: number;
}

export const SCANNER_DEFAULT_DURATION_MS = 4500;
export const SCANNER_FADE_IN_MS = 220;
export const SCANNER_FADE_OUT_MS = 900;
export const SCANNER_DEFAULT_MAX_MARKERS = 10;
export const SCANNER_DEFAULT_EDGE_MARGIN_PX = 44;

const STYLE_ELEMENT_ID = 'ue-scanner-overlay-style';
const OVERLAY_ELEMENT_ID = 'ue-scanner-overlay';

const defaultNowMs = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));
const smoothstep01 = (t: number): number => {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
};

/**
 * 纯函数：将行星固定系/世界坐标投影为屏幕像素坐标（先在 float64 中减去 cameraPos，杜绝大坐标截断）。
 *
 * `viewProjMatrix` 按 Three.js / WebGL 列主序 `m[0..15]` 乘法解释，
 * 且假定相机平移已由 `worldPos - cameraPos` 抵消（匹配 `ExplorerApp` 的相机相对坐标体系）。
 */
export function projectWorldToScreen(
  worldPos: Vec3Tuple,
  cameraPos: Vec3Tuple,
  viewProjMatrix: Matrix4Like,
  width: number,
  height: number,
): ScreenProjection {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return {
      screenX: 0,
      screenY: 0,
      inFront: false,
      ndcX: 0,
      ndcY: 0,
      inViewport: false,
    };
  }

  const m = 'elements' in viewProjMatrix ? viewProjMatrix.elements : viewProjMatrix;
  const dx = worldPos[0] - cameraPos[0];
  const dy = worldPos[1] - cameraPos[1];
  const dz = worldPos[2] - cameraPos[2];

  const cx = (m[0] ?? 0) * dx + (m[4] ?? 0) * dy + (m[8] ?? 0) * dz + (m[12] ?? 0);
  const cy = (m[1] ?? 0) * dx + (m[5] ?? 0) * dy + (m[9] ?? 0) * dz + (m[13] ?? 0);
  const cz = (m[2] ?? 0) * dx + (m[6] ?? 0) * dy + (m[10] ?? 0) * dz + (m[14] ?? 0);
  const cw = (m[3] ?? 0) * dx + (m[7] ?? 0) * dy + (m[11] ?? 0) * dz + (m[15] ?? 0);

  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !Number.isFinite(cz) || !Number.isFinite(cw)) {
    return {
      screenX: width * 0.5,
      screenY: height * 0.5,
      inFront: false,
      ndcX: 0,
      ndcY: 0,
      inViewport: false,
    };
  }

  if (cw > 1e-6) {
    const ndcX = cx / cw;
    const ndcY = cy / cw;
    const screenX = (ndcX * 0.5 + 0.5) * width;
    const screenY = (0.5 - ndcY * 0.5) * height;
    const inViewport =
      screenX >= 0 &&
      screenX <= width &&
      screenY >= 0 &&
      screenY <= height;
    return { screenX, screenY, inFront: true, ndcX, ndcY, inViewport };
  }

  // 位于相机后方或极近裁剪面：保持水平/垂直方向符号不变，供边缘方位箭头指向正确象限
  const absCw = Math.max(1e-4, Math.abs(cw));
  const ndcX = cx / absCw;
  const ndcY = cy / absCw;
  const screenX = (ndcX * 0.5 + 0.5) * width;
  const screenY = (0.5 - ndcY * 0.5) * height;
  return { screenX, screenY, inFront: false, ndcX, ndcY, inViewport: false };
}

export function formatScanDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '--';
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  if (meters >= 100) return `${Math.round(meters)} m`;
  return `${meters.toFixed(1)} m`;
}

/** 选出同屏展示的最多 maxMarkers 个最近物种（未收录优先，按 ID 去重）。 */
export function selectScannerMarkers(
  markers: readonly ScannerMarkerInput[],
  maxMarkers = SCANNER_DEFAULT_MAX_MARKERS,
): ScannerMarkerInput[] {
  const limit = Math.max(0, Math.floor(maxMarkers));
  if (limit === 0 || markers.length === 0) return [];

  const dedup = new Map<string, ScannerMarkerInput>();
  for (const m of markers) {
    if (
      !Number.isFinite(m.distance) ||
      m.distance < 0 ||
      !Number.isFinite(m.screenX) ||
      !Number.isFinite(m.screenY)
    ) {
      continue;
    }
    const prev = dedup.get(m.id);
    if (prev === undefined || m.distance < prev.distance) {
      dedup.set(m.id, m);
    }
  }

  return [...dedup.values()]
    .sort((a, b) => {
      if (a.unlocked !== b.unlocked) return a.unlocked ? 1 : -1;
      if (a.distance !== b.distance) return a.distance - b.distance;
      return a.id.localeCompare(b.id);
    })
    .slice(0, limit);
}

/** 计算标牌最终屏幕坐标；若在视口外、相机背后或越过安全区则吸附到安全区并输出箭头朝向角（弧度）。 */
export function resolveMarkerScreenPlacement(
  marker: ScannerMarkerInput,
  width: number,
  height: number,
  edgeMarginPx = SCANNER_DEFAULT_EDGE_MARGIN_PX,
  safeInsets?: ScannerSafeInsets,
): ResolvedScannerMarker {
  const safeW = Math.max(2, width);
  const safeH = Math.max(2, height);
  const margin = Math.max(8, Math.min(edgeMarginPx, safeW * 0.35, safeH * 0.35));

  const minX = Math.min(safeW * 0.45, Math.max(margin, safeInsets?.leftPx ?? 0));
  const maxX = Math.max(safeW * 0.55, Math.min(safeW - margin, safeW - (safeInsets?.rightPx ?? 0)));
  const minY = Math.min(safeH * 0.42, Math.max(margin, safeInsets?.topPx ?? 0));
  const maxY = Math.max(safeH * 0.58, Math.min(safeH - margin, safeH - (safeInsets?.bottomPx ?? 0)));

  const inside =
    marker.inFront &&
    marker.screenX >= minX &&
    marker.screenX <= maxX &&
    marker.screenY >= minY &&
    marker.screenY <= maxY;

  if (inside) {
    return {
      ...marker,
      displayX: marker.screenX,
      displayY: marker.screenY,
      offscreen: false,
      arrowAngleRad: 0,
      distanceText: formatScanDistance(marker.distance),
    };
  }

  const cx = safeW * 0.5;
  const cy = safeH * 0.5;
  let vx = marker.screenX - cx;
  let vy = marker.screenY - cy;

  // 正背后目标默认指向底部边缘提示转身搜寻
  if (Math.hypot(vx, vy) < 1e-4) {
    vx = 0;
    vy = 1;
  }

  const tx = vx < -1e-6 ? (minX - cx) / vx : vx > 1e-6 ? (maxX - cx) / vx : Infinity;
  const ty = vy < -1e-6 ? (minY - cy) / vy : vy > 1e-6 ? (maxY - cy) / vy : Infinity;
  const t = Math.max(0, Math.min(tx, ty));

  return {
    ...marker,
    displayX: Math.max(minX, Math.min(maxX, cx + vx * t)),
    displayY: Math.max(minY, Math.min(maxY, cy + vy * t)),
    offscreen: true,
    arrowAngleRad: Math.atan2(vy, vx),
    distanceText: formatScanDistance(marker.distance),
  };
}

export function computePulseOpacity(elapsedMs: number, durationMs = SCANNER_DEFAULT_DURATION_MS): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0 || elapsedMs >= durationMs || durationMs <= 0) {
    return 0;
  }
  const fadeIn = Math.min(SCANNER_FADE_IN_MS, durationMs * 0.2);
  const fadeOut = Math.min(SCANNER_FADE_OUT_MS, durationMs * 0.4);
  if (elapsedMs < fadeIn && fadeIn > 0) {
    return 0.12 + 0.88 * smoothstep01(elapsedMs / fadeIn);
  }
  const fadeOutStart = durationMs - fadeOut;
  if (elapsedMs > fadeOutStart && fadeOut > 0) {
    return smoothstep01((durationMs - elapsedMs) / fadeOut);
  }
  return 1;
}

const SCOPED_CSS = `
#${OVERLAY_ELEMENT_ID} {
  position: fixed;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
  z-index: 24;
  opacity: 0;
  will-change: opacity;
}
#${OVERLAY_ELEMENT_ID}[data-active="true"] {
  display: block;
}
#${OVERLAY_ELEMENT_ID}[data-active="false"] {
  display: none;
}
#${OVERLAY_ELEMENT_ID} .ue-scan-pin {
  position: absolute;
  left: 0;
  top: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  transform: translate3d(-9999px, -9999px, 0);
  will-change: transform;
  user-select: none;
}
#${OVERLAY_ELEMENT_ID} .ue-scan-node {
  position: relative;
  width: 14px;
  height: 14px;
  flex: none;
  transform: translate(-50%, -50%) rotate(45deg);
  border-radius: 3px;
  border: 1.5px solid var(--pin-accent, #7be8e0);
  background: rgba(9, 20, 34, 0.72);
  box-shadow: 0 0 12px color-mix(in srgb, var(--pin-accent, #7be8e0) 55%, transparent);
}
#${OVERLAY_ELEMENT_ID} .ue-scan-pin.is-unlocked .ue-scan-node {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  transform: translate(-50%, -50%);
  border-color: rgba(152, 206, 255, 0.55);
  box-shadow: 0 0 6px rgba(142, 202, 255, 0.25);
}
#${OVERLAY_ELEMENT_ID} .ue-scan-arrow {
  display: none;
  position: absolute;
  left: 0;
  top: 0;
  width: 0;
  height: 0;
  margin-left: -4px;
  margin-top: -5px;
  border-top: 5px solid transparent;
  border-bottom: 5px solid transparent;
  border-left: 8px solid var(--pin-accent, #7be8e0);
  transform-origin: 4px 5px;
  filter: drop-shadow(0 0 5px rgba(123, 232, 224, 0.65));
}
#${OVERLAY_ELEMENT_ID} .ue-scan-pin.is-edge .ue-scan-arrow {
  display: block;
}
#${OVERLAY_ELEMENT_ID} .ue-scan-card {
  transform: translate(-12px, -50%);
  margin-left: 14px;
  padding: 4px 9px;
  border-radius: 8px;
  background: rgba(7, 14, 26, 0.76);
  border: 1px solid color-mix(in srgb, var(--pin-accent, #7be8e0) 48%, rgba(148, 206, 255, 0.22));
  backdrop-filter: blur(10px);
  box-shadow: 0 6px 18px rgba(2, 6, 16, 0.48);
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 78px;
  max-width: 176px;
}
#${OVERLAY_ELEMENT_ID} .ue-scan-pin.is-unlocked .ue-scan-card {
  background: rgba(8, 15, 28, 0.56);
  border-color: rgba(148, 206, 255, 0.2);
  padding: 3px 7px;
}
#${OVERLAY_ELEMENT_ID} .ue-scan-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  line-height: 1.25;
}
#${OVERLAY_ELEMENT_ID} .ue-scan-tag {
  font-size: 9.5px;
  letter-spacing: 0.05em;
  padding: 0 5px;
  border-radius: 999px;
  color: #062126;
  background: var(--pin-accent, #7be8e0);
  font-weight: 650;
}
#${OVERLAY_ELEMENT_ID} .ue-scan-pin.is-unlocked .ue-scan-tag {
  color: #9ec0df;
  background: rgba(148, 206, 255, 0.14);
  font-weight: 500;
}
#${OVERLAY_ELEMENT_ID} .ue-scan-dist {
  font-family: var(--font-mono, ui-monospace, monospace);
  font-size: 10.5px;
  color: #cbe7ff;
  font-variant-numeric: tabular-nums;
}
#${OVERLAY_ELEMENT_ID} .ue-scan-name {
  font-size: 12px;
  font-weight: 600;
  color: #f0f7ff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
#${OVERLAY_ELEMENT_ID} .ue-scan-pin.is-unlocked .ue-scan-name {
  color: #bdd5ec;
  font-weight: 500;
}
`;

interface PinDomNode {
  readonly root: HTMLElement;
  readonly arrow: HTMLElement;
  readonly tag: HTMLElement;
  readonly dist: HTMLElement;
  readonly name: HTMLElement;
}

export class ScannerOverlay {
  readonly maxMarkers: number;
  readonly durationMs: number;
  private readonly edgeMarginPx: number;
  private safeInsets?: ScannerSafeInsets;
  private viewportWidth: number;
  private viewportHeight: number;

  private container: HTMLElement | null = null;
  private styleEl: HTMLStyleElement | null = null;
  private readonly pinPool: PinDomNode[] = [];

  private pulseStartMs: number | null = null;
  private opacity = 0;
  private selectedMarkers: ScannerMarkerInput[] = [];
  private resolvedMarkers: ResolvedScannerMarker[] = [];
  private disposed = false;

  constructor(options: ScannerOverlayOptions = {}) {
    this.maxMarkers = options.maxMarkers ?? SCANNER_DEFAULT_MAX_MARKERS;
    this.durationMs = options.durationMs ?? SCANNER_DEFAULT_DURATION_MS;
    this.edgeMarginPx = options.edgeMarginPx ?? SCANNER_DEFAULT_EDGE_MARGIN_PX;
    this.safeInsets = options.safeInsets;

    const hasWindow = typeof window !== 'undefined';
    this.viewportWidth = options.viewportWidth ?? (hasWindow ? Math.max(1, window.innerWidth) : 1280);
    this.viewportHeight = options.viewportHeight ?? (hasWindow ? Math.max(1, window.innerHeight) : 720);

    if (typeof document !== 'undefined') {
      this.mountDom(options.parent ?? document.body);
    }
  }

  get isActive(): boolean {
    return !this.disposed && this.pulseStartMs !== null && this.opacity > 0;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get currentOpacity(): number {
    return this.opacity;
  }

  get visibleMarkers(): readonly ResolvedScannerMarker[] {
    return this.resolvedMarkers;
  }

  setViewport(width: number, height: number): void {
    if (Number.isFinite(width) && width > 0) this.viewportWidth = width;
    if (Number.isFinite(height) && height > 0) this.viewportHeight = height;
    if (this.pulseStartMs !== null && !this.disposed) {
      this.recomputeLayout();
      this.syncDom(defaultNowMs());
    }
  }

  setSafeInsets(insets: ScannerSafeInsets): void {
    this.safeInsets = insets;
    if (this.pulseStartMs !== null && !this.disposed) {
      this.recomputeLayout();
      this.syncDom(defaultNowMs());
    }
  }

  /**
   * 触发 Y 键主动生态扫描脉冲，筛选最多 10 个最近目标并呈现 4.5 秒后平滑淡出。
   */
  triggerPulse(markers: readonly ScannerMarkerInput[], nowMs = defaultNowMs()): void {
    if (this.disposed) return;
    const selected = selectScannerMarkers(markers, this.maxMarkers);
    if (selected.length === 0) {
      this.clear();
      return;
    }
    this.pulseStartMs = nowMs;
    this.selectedMarkers = selected;
    this.recomputeLayout();
    this.opacity = computePulseOpacity(0, this.durationMs);
    this.syncDom(nowMs);
  }

  /**
   * 在脉冲持续期间用最新相机投影位置刷新标牌，不重置 4.5 秒倒计时。
   */
  updateMarkers(markers: readonly ScannerMarkerInput[], nowMs = defaultNowMs()): void {
    if (this.disposed || this.pulseStartMs === null) return;
    const selected = selectScannerMarkers(markers, this.maxMarkers);
    if (selected.length === 0) {
      this.clear();
      return;
    }
    this.selectedMarkers = selected;
    this.recomputeLayout();
    this.update(nowMs);
    if (this.isActive) this.syncDom(nowMs);
  }

  /**
   * 推进脉冲透明度动画，超过 4.5 秒后自动清空并隐藏。
   */
  update(nowMs = defaultNowMs()): void {
    if (this.disposed || this.pulseStartMs === null) return;
    const elapsed = nowMs - this.pulseStartMs;
    const nextOpacity = computePulseOpacity(elapsed, this.durationMs);
    if (nextOpacity <= 0) {
      this.clear();
      return;
    }
    this.opacity = nextOpacity;
    if (this.container) {
      this.container.style.opacity = nextOpacity.toFixed(3);
      this.container.dataset.active = 'true';
    }
  }

  clear(): void {
    this.pulseStartMs = null;
    this.opacity = 0;
    this.selectedMarkers = [];
    this.resolvedMarkers = [];
    if (this.container) {
      this.container.style.opacity = '0';
      this.container.dataset.active = 'false';
      for (const pin of this.pinPool) {
        pin.root.style.display = 'none';
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.clear();
    if (this.container) {
      this.container.remove();
      this.container = null;
    }
    if (this.styleEl) {
      this.styleEl.remove();
      this.styleEl = null;
    }
    this.pinPool.length = 0;
  }

  private recomputeLayout(): void {
    const placed = this.selectedMarkers.map((m) =>
      resolveMarkerScreenPlacement(m, this.viewportWidth, this.viewportHeight, this.edgeMarginPx, this.safeInsets),
    );
    // 轻度垂直防重叠推开（同屏最多 10 个标签，O(N²) 零开销）
    const safeH = Math.max(2, this.viewportHeight);
    const minY = Math.min(safeH * 0.42, Math.max(this.edgeMarginPx, this.safeInsets?.topPx ?? 0));
    const maxY = Math.max(safeH * 0.58, Math.min(safeH - this.edgeMarginPx, safeH - (this.safeInsets?.bottomPx ?? 0)));
    const minDy = 52;
    const minDx = 178;
    const mutable = placed.map((m) => ({ ...m }));
    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < mutable.length; i++) {
        for (let j = i + 1; j < mutable.length; j++) {
          const a = mutable[i]!;
          const b = mutable[j]!;
          const dx = Math.abs(a.displayX - b.displayX);
          const dy = b.displayY - a.displayY;
          if (dx < minDx && Math.abs(dy) < minDy) {
            const push = (minDy - Math.abs(dy)) * 0.5 + 1;
            const sign = dy >= 0 ? 1 : -1;
            mutable[i] = { ...a, displayY: Math.max(minY, Math.min(maxY, a.displayY - sign * push)) };
            mutable[j] = { ...b, displayY: Math.max(minY, Math.min(maxY, b.displayY + sign * push)) };
          }
        }
      }
    }
    this.resolvedMarkers = mutable;
  }

  private mountDom(parent: HTMLElement | null): void {
    if (!parent || typeof document === 'undefined') return;
    if (!document.getElementById(STYLE_ELEMENT_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ELEMENT_ID;
      style.textContent = SCOPED_CSS;
      document.head?.appendChild(style);
      this.styleEl = style;
    }

    const existing = document.getElementById(OVERLAY_ELEMENT_ID);
    if (existing) existing.remove();

    const container = document.createElement('div');
    container.id = OVERLAY_ELEMENT_ID;
    container.setAttribute('aria-hidden', 'true');
    container.dataset.active = 'false';
    parent.appendChild(container);
    this.container = container;
  }

  private ensurePinNode(index: number): PinDomNode | null {
    if (!this.container || typeof document === 'undefined') return null;
    while (this.pinPool.length <= index) {
      const root = document.createElement('div');
      root.className = 'ue-scan-pin';

      const node = document.createElement('span');
      node.className = 'ue-scan-node';

      const arrow = document.createElement('span');
      arrow.className = 'ue-scan-arrow';

      const card = document.createElement('div');
      card.className = 'ue-scan-card';

      const top = document.createElement('div');
      top.className = 'ue-scan-top';

      const tag = document.createElement('span');
      tag.className = 'ue-scan-tag';

      const dist = document.createElement('span');
      dist.className = 'ue-scan-dist';

      const name = document.createElement('div');
      name.className = 'ue-scan-name';

      top.append(tag, dist);
      card.append(top, name);
      root.append(node, arrow, card);
      root.style.display = 'none';
      this.container.appendChild(root);
      this.pinPool.push({ root, arrow, tag, dist, name });
    }
    return this.pinPool[index] ?? null;
  }

  private syncDom(nowMs: number): void {
    if (!this.container) return;
    const elapsed = this.pulseStartMs === null ? -1 : nowMs - this.pulseStartMs;
    this.opacity = computePulseOpacity(elapsed, this.durationMs);

    if (this.opacity <= 0 || this.resolvedMarkers.length === 0) {
      this.container.dataset.active = 'false';
      this.container.style.opacity = '0';
      for (const pin of this.pinPool) pin.root.style.display = 'none';
      return;
    }

    this.container.dataset.active = 'true';
    this.container.style.opacity = this.opacity.toFixed(3);

    for (let i = 0; i < this.resolvedMarkers.length; i++) {
      const m = this.resolvedMarkers[i]!;
      const pin = this.ensurePinNode(i);
      if (!pin) continue;

      pin.root.style.display = 'flex';
      pin.root.style.transform = `translate3d(${m.displayX.toFixed(1)}px, ${m.displayY.toFixed(1)}px, 0)`;
      if (m.accent) pin.root.style.setProperty('--pin-accent', m.accent);
      else pin.root.style.removeProperty('--pin-accent');

      pin.root.classList.toggle('is-unlocked', m.unlocked);
      pin.root.classList.toggle('is-edge', m.offscreen);
      if (m.offscreen) {
        const deg = (m.arrowAngleRad * 180) / Math.PI;
        const offsetDist = 14;
        const ox = Math.cos(m.arrowAngleRad) * offsetDist;
        const oy = Math.sin(m.arrowAngleRad) * offsetDist;
        pin.arrow.style.transform = `translate(${ox.toFixed(1)}px, ${oy.toFixed(1)}px) rotate(${deg.toFixed(1)}deg)`;
      } else {
        pin.arrow.style.transform = '';
      }

      pin.tag.textContent = m.unlocked ? m.categoryLabel : `未收录 · ${m.categoryLabel}`;
      pin.dist.textContent = m.distanceText;
      pin.name.textContent = m.label;
    }

    for (let i = this.resolvedMarkers.length; i < this.pinPool.length; i++) {
      this.pinPool[i]!.root.style.display = 'none';
    }
  }
}
