/**
 * 探索者手账（拍照坐标书签与跨星系瞬间回访）。
 *
 * 特性：
 *   - ExplorerBookmark 完整记录天体、恒星系、双精度局部坐标/朝向/上方向、仿真时刻、太阳高度角、天气、视角与望远镜倍率；
 *   - BookmarkStore 提供 localStorage 持久化、容量上限（默认 36 条）防爆配额、增删改名、JSON 导入导出与无存储安全降级；
 *   - BookmarkModal 自注入 scoped <style>，呼应深空毛玻璃美学，零耦合 ExplorerApp，通过 BookmarkHost 回调联动引擎。
 */

import type { FlightMode } from '../controls/flight.ts';
import type { WeatherOverride } from '../render/weather.ts';
import {
  enrichObservationWithWonders,
  type BookmarkObservation,
} from '../universe/observationFacts.ts';

export type { BookmarkObservation };

export type Vec3Tuple = readonly [number, number, number];

/** Optional for bookmarks exported before precise time and lens capture. */
interface SavedView {
  readonly simTime?: number;
  readonly zoom?: number;
  readonly relief?: 'impacts/1' | 'impacts/2' | 'ice-rifts/1';
  readonly flightMode?: FlightMode;
}

export interface ExplorerBookmark extends SavedView {
  readonly id: string;
  readonly title: string;
  readonly note: string;
  readonly createdAt: number;
  readonly bodyId: string;
  readonly bodyName: string;
  readonly starId?: string;
  readonly position: Vec3Tuple;
  readonly forward: Vec3Tuple;
  readonly up: Vec3Tuple;
  readonly sunElevationDeg: number;
  readonly weatherMode: WeatherOverride;
  readonly fovDeg: number;
  readonly thumbnailDataUrl?: string;
  readonly observation?: BookmarkObservation;
}

export interface ExplorerBookmarkInput extends SavedView {
  readonly id?: string;
  readonly title: string;
  readonly note?: string;
  readonly createdAt?: number;
  readonly bodyId: string;
  readonly bodyName: string;
  readonly starId?: string;
  readonly position: Vec3Tuple;
  readonly forward: Vec3Tuple;
  readonly up: Vec3Tuple;
  readonly sunElevationDeg: number;
  readonly weatherMode: WeatherOverride;
  readonly fovDeg: number;
  readonly thumbnailDataUrl?: string;
  readonly observation?: BookmarkObservation;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface BookmarkStoreOptions {
  readonly persist?: boolean;
  readonly maxItems?: number;
  readonly storage?: StorageLike | null;
  readonly storageKey?: string;
}

export interface BookmarkImportResult {
  readonly imported: number;
  readonly skipped: number;
  readonly total: number;
  readonly errors: readonly string[];
}

export interface BookmarkCaptureContext extends SavedView {
  readonly bodyId: string;
  readonly bodyName: string;
  readonly bodyStyle?: string;
  readonly starId?: string;
  readonly position: Vec3Tuple;
  readonly forward: Vec3Tuple;
  readonly up: Vec3Tuple;
  readonly sunElevationDeg: number;
  readonly weatherMode: WeatherOverride;
  readonly fovDeg: number;
  readonly observation?: BookmarkObservation;
}

export interface BookmarkHost {
  capturePose(): BookmarkCaptureContext;
  renderFreshFrame?(): void;
  getCanvas?(): HTMLCanvasElement | null;
  onTeleport(bookmark: ExplorerBookmark): void;
  onNavigate?(bookmark: ExplorerBookmark): boolean;
  onToast?(message: string): void;
}

export interface BookmarkModalOptions {
  readonly store?: BookmarkStore;
  readonly toggleKey?: string | null;
  readonly buttonContainer?: HTMLElement | null;
}

export const DEFAULT_BOOKMARK_STORAGE_KEY = 'universe-explorer:bookmarks:v1';
export const DEFAULT_MAX_BOOKMARKS = 36;
const MAX_THUMBNAIL_CHARS = 240_000;
const MAX_TITLE_LEN = 64;
const MAX_NOTE_LEN = 240;

const VALID_WEATHER: ReadonlySet<WeatherOverride> = new Set([
  'auto',
  'clear',
  'petals',
  'rain',
  'snow',
  'dust',
  'embers',
]);

const WEATHER_LABELS: Readonly<Record<WeatherOverride, string>> = {
  auto: '自动气象',
  clear: '晴空静默',
  petals: '樱瓣光尘',
  rain: '夏日细雨',
  snow: '极地飘雪',
  dust: '荒漠沙尘',
  embers: '火山余烬',
};

function resolveStorage(override?: StorageLike | null): StorageLike | null {
  if (override !== undefined) return override;
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    // 无痕模式或受限宿主环境下安全降级
  }
  return null;
}

function isFiniteVec3(v: unknown): v is [number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    typeof v[2] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1]) &&
    Number.isFinite(v[2])
  );
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function sanitizeThumbnail(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  if (!raw.startsWith('data:image/')) return undefined;
  if (raw.length > MAX_THUMBNAIL_CHARS) return undefined;
  return raw;
}

function sanitizeObservation(raw: unknown): BookmarkObservation | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const o = raw as Record<string, unknown>;
  const out: {
    seed?: number;
    distanceFromHomeLy?: number;
    parentBodyId?: string;
    parentName?: string;
    parentAngularDeg?: number;
    parentElevationDeg?: number;
    ringedParent?: boolean;
    hasHorizon?: boolean;
    subjectId?: string;
    subjectLabel?: string;
    wonders?: string[];
  } = {};
  if (typeof o.seed === 'number' && Number.isFinite(o.seed)) out.seed = Math.round(o.seed);
  if (typeof o.distanceFromHomeLy === 'number' && Number.isFinite(o.distanceFromHomeLy) && o.distanceFromHomeLy >= 0) {
    out.distanceFromHomeLy = o.distanceFromHomeLy;
  }
  if (typeof o.parentBodyId === 'string' && o.parentBodyId.trim().length > 0) out.parentBodyId = o.parentBodyId.trim();
  if (typeof o.parentName === 'string' && o.parentName.trim().length > 0) out.parentName = o.parentName.trim();
  if (typeof o.parentAngularDeg === 'number' && Number.isFinite(o.parentAngularDeg) && o.parentAngularDeg >= 0) {
    out.parentAngularDeg = o.parentAngularDeg;
  }
  if (typeof o.parentElevationDeg === 'number' && Number.isFinite(o.parentElevationDeg)) {
    out.parentElevationDeg = clamp(o.parentElevationDeg, -90, 90);
  }
  if (o.ringedParent === true) out.ringedParent = true;
  if (typeof o.hasHorizon === 'boolean') out.hasHorizon = o.hasHorizon;
  if (typeof o.subjectId === 'string' && o.subjectId.trim().length > 0) out.subjectId = o.subjectId.trim();
  if (typeof o.subjectLabel === 'string' && o.subjectLabel.trim().length > 0) out.subjectLabel = o.subjectLabel.trim();
  if (Array.isArray(o.wonders)) {
    const clean = o.wonders.filter((w): w is string => typeof w === 'string' && w.trim().length > 0).slice(0, 6);
    if (clean.length > 0) out.wonders = clean;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function cloneBookmark(bm: ExplorerBookmark): ExplorerBookmark {
  return {
    ...bm,
    position: [bm.position[0], bm.position[1], bm.position[2]],
    forward: [bm.forward[0], bm.forward[1], bm.forward[2]],
    up: [bm.up[0], bm.up[1], bm.up[2]],
    ...(bm.observation
      ? {
          observation: {
            ...bm.observation,
            ...(bm.observation.wonders ? { wonders: [...bm.observation.wonders] } : {}),
          },
        }
      : {}),
  };
}

function makeBookmarkId(): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `bm-${Date.now().toString(36)}-${rand}`;
}

function validateBookmark(raw: unknown): ExplorerBookmark | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.bodyId !== 'string' || obj.bodyId.trim().length === 0) return null;
  if (typeof obj.bodyName !== 'string' || obj.bodyName.trim().length === 0) return null;
  if (!isFiniteVec3(obj.position) || !isFiniteVec3(obj.forward) || !isFiniteVec3(obj.up)) return null;

  const id = typeof obj.id === 'string' && obj.id.trim().length > 0 ? obj.id.trim().slice(0, 80) : makeBookmarkId();
  const titleRaw = typeof obj.title === 'string' ? obj.title.trim() : '';
  const title = (titleRaw || obj.bodyName.trim()).slice(0, MAX_TITLE_LEN);
  const note = typeof obj.note === 'string' ? obj.note.trim().slice(0, MAX_NOTE_LEN) : '';
  const createdAt =
    typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt) && obj.createdAt > 0
      ? Math.round(obj.createdAt)
      : Date.now();
  const sunElevationDeg =
    typeof obj.sunElevationDeg === 'number' && Number.isFinite(obj.sunElevationDeg)
      ? clamp(obj.sunElevationDeg, -90, 90)
      : 25;
  const fovDeg =
    typeof obj.fovDeg === 'number' && Number.isFinite(obj.fovDeg)
      ? clamp(obj.fovDeg, 10, 120)
      : 60;
  const weatherMode: WeatherOverride =
    typeof obj.weatherMode === 'string' && VALID_WEATHER.has(obj.weatherMode as WeatherOverride)
      ? (obj.weatherMode as WeatherOverride)
      : 'auto';
  const starId = typeof obj.starId === 'string' && obj.starId.trim().length > 0 ? obj.starId.trim() : undefined;
  const thumbnailDataUrl = sanitizeThumbnail(obj.thumbnailDataUrl);
  const observation = sanitizeObservation(obj.observation);

  return {
    id,
    title,
    note,
    createdAt,
    bodyId: obj.bodyId.trim(),
    bodyName: obj.bodyName.trim(),
    ...(starId !== undefined ? { starId } : {}),
    position: [obj.position[0], obj.position[1], obj.position[2]],
    forward: [obj.forward[0], obj.forward[1], obj.forward[2]],
    up: [obj.up[0], obj.up[1], obj.up[2]],
    sunElevationDeg,
    ...(typeof obj.simTime === 'number' && Number.isFinite(obj.simTime) && Math.abs(obj.simTime) <= Number.MAX_SAFE_INTEGER
      ? { simTime: obj.simTime } : {}),
    ...(typeof obj.zoom === 'number' && Number.isFinite(obj.zoom) ? { zoom: clamp(obj.zoom, 1, 10) } : {}),
    ...(obj.relief === 'impacts/2' || obj.relief === 'impacts/1' || obj.relief === 'ice-rifts/1'
      ? { relief: obj.relief } : {}),
    ...(obj.flightMode === 'fly' || obj.flightMode === 'walk' || obj.flightMode === 'swim'
      ? { flightMode: obj.flightMode } : {}),
    weatherMode,
    fovDeg,
    ...(thumbnailDataUrl !== undefined ? { thumbnailDataUrl } : {}),
    ...(observation !== undefined ? { observation } : {}),
  };
}

export class BookmarkStore {
  private items: ExplorerBookmark[] = [];
  private readonly persist: boolean;
  readonly maxItems: number;
  private readonly storageKey: string;
  private readonly storage: StorageLike | null;

  constructor(options: boolean | BookmarkStoreOptions = true) {
    const opts: BookmarkStoreOptions = typeof options === 'boolean' ? { persist: options } : options;
    this.persist = opts.persist ?? true;
    this.maxItems = Math.max(1, Math.floor(opts.maxItems ?? DEFAULT_MAX_BOOKMARKS));
    this.storageKey = opts.storageKey ?? DEFAULT_BOOKMARK_STORAGE_KEY;
    this.storage = this.persist ? resolveStorage(opts.storage) : null;
    if (this.persist) this.loadFromStorage();
  }

  get count(): number {
    return this.items.length;
  }

  list(): ExplorerBookmark[] {
    return this.items.map(cloneBookmark);
  }

  get(id: string): ExplorerBookmark | undefined {
    const found = this.items.find((b) => b.id === id);
    return found ? cloneBookmark(found) : undefined;
  }

  add(input: ExplorerBookmarkInput): ExplorerBookmark {
    const validated = validateBookmark({
      ...input,
      id: input.id ?? makeBookmarkId(),
      createdAt: input.createdAt ?? Date.now(),
    });
    if (!validated) {
      throw new Error('Invalid bookmark payload: bodyId, bodyName, and finite position/forward/up vectors are required.');
    }

    // 同 ID 覆盖更新，避免重复
    const existingIdx = this.items.findIndex((b) => b.id === validated.id);
    if (existingIdx >= 0) {
      this.items.splice(existingIdx, 1);
    }
    this.items.unshift(validated);
    this.enforceCap();
    this.saveToStorage();
    return cloneBookmark(validated);
  }

  rename(id: string, title: string, note?: string): ExplorerBookmark | undefined {
    const idx = this.items.findIndex((b) => b.id === id);
    if (idx < 0) return undefined;
    const prev = this.items[idx]!;
    const cleanTitle = title.trim().slice(0, MAX_TITLE_LEN);
    const next: ExplorerBookmark = {
      ...prev,
      title: cleanTitle.length > 0 ? cleanTitle : prev.title,
      note: note !== undefined ? note.trim().slice(0, MAX_NOTE_LEN) : prev.note,
    };
    this.items[idx] = next;
    this.saveToStorage();
    return cloneBookmark(next);
  }

  remove(id: string): boolean {
    const idx = this.items.findIndex((b) => b.id === id);
    if (idx < 0) return false;
    this.items.splice(idx, 1);
    this.saveToStorage();
    return true;
  }

  clear(): void {
    this.items = [];
    if (this.persist && this.storage) {
      try {
        this.storage.removeItem(this.storageKey);
      } catch {
        // 忽略存储异常
      }
    }
  }

  exportJson(): string {
    return JSON.stringify(
      {
        version: 1,
        exportedAt: new Date().toISOString(),
        bookmarks: this.items,
      },
      null,
      2,
    );
  }

  importJson(raw: string, mode: 'merge' | 'replace' = 'merge'): BookmarkImportResult {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return {
        imported: 0,
        skipped: 0,
        total: this.items.length,
        errors: ['JSON 解析失败：格式不合法'],
      };
    }

    let candidateList: unknown = null;
    if (Array.isArray(parsed)) {
      candidateList = parsed;
    } else if (typeof parsed === 'object' && parsed !== null && Array.isArray((parsed as { bookmarks?: unknown }).bookmarks)) {
      candidateList = (parsed as { bookmarks: unknown[] }).bookmarks;
    }

    if (!Array.isArray(candidateList)) {
      return {
        imported: 0,
        skipped: 0,
        total: this.items.length,
        errors: ['JSON 缺少 bookmarks 数组'],
      };
    }

    const valid: ExplorerBookmark[] = [];
    let skipped = 0;
    const errors: string[] = [];

    for (let i = 0; i < candidateList.length; i++) {
      const item = validateBookmark(candidateList[i]);
      if (item) {
        valid.push(item);
      } else {
        skipped++;
        if (errors.length < 5) errors.push(`第 ${i + 1} 条书签字段无效，已跳过`);
      }
    }

    if (mode === 'replace') {
      if (valid.length === 0 && candidateList.length > 0) {
        return {
          imported: 0,
          skipped,
          total: this.items.length,
          errors,
        };
      }
      this.items = valid.sort((a, b) => b.createdAt - a.createdAt);
    } else {
      const byId = new Map<string, ExplorerBookmark>();
      for (const existing of this.items) byId.set(existing.id, existing);
      for (const incoming of valid) {
        const prev = byId.get(incoming.id);
        if (!prev || incoming.createdAt >= prev.createdAt) {
          byId.set(incoming.id, incoming);
        }
      }
      this.items = [...byId.values()].sort((a, b) => b.createdAt - a.createdAt);
    }

    this.enforceCap();
    this.saveToStorage();
    return {
      imported: valid.length,
      skipped,
      total: this.items.length,
      errors,
    };
  }

  private enforceCap(): void {
    if (this.items.length > this.maxItems) {
      this.items.length = this.maxItems;
    }
  }

  private loadFromStorage(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(this.storageKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return;
      const loaded: ExplorerBookmark[] = [];
      for (const entry of parsed) {
        const valid = validateBookmark(entry);
        if (valid) loaded.push(valid);
      }
      loaded.sort((a, b) => b.createdAt - a.createdAt);
      this.items = loaded.slice(0, this.maxItems);
    } catch {
      // 忽略损坏的本地存储
    }
  }

  private saveToStorage(): void {
    if (!this.persist || !this.storage) return;
    try {
      this.storage.setItem(this.storageKey, JSON.stringify(this.items));
    } catch {
      // 配额溢出时优先保留最新 8 张缩略图，其余剥离缩略图保坐标不丢失
      try {
        const trimmedThumbs = this.items.map((bm, i) => {
          if (i < 8 || bm.thumbnailDataUrl === undefined) return bm;
          const { thumbnailDataUrl: _, ...rest } = bm;
          return rest;
        });
        this.storage.setItem(this.storageKey, JSON.stringify(trimmedThumbs));
      } catch {
        // 二次降级：剥离全部缩略图
        try {
          const noThumbs = this.items.map(({ thumbnailDataUrl: _, ...rest }) => rest);
          this.storage.setItem(this.storageKey, JSON.stringify(noThumbs));
        } catch {
          // 彻底降级为仅内存态
        }
      }
    }
  }
}

const BOOKMARK_STYLE_ID = 'ue-bookmarks-style';

const BOOKMARK_CSS = `
#ue-bookmarks-dialog {
  width: min(1040px, 92vw);
  height: min(760px, 88vh);
  padding: 0;
  border: 1px solid rgba(148, 212, 255, 0.34);
  border-radius: 16px;
  background: linear-gradient(160deg, rgba(10, 19, 34, 0.95), rgba(5, 10, 20, 0.97));
  color: #eef6ff;
  box-shadow: 0 28px 90px rgba(1, 4, 12, 0.86);
  overflow: hidden;
  font-family: system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", "Noto Sans SC", sans-serif;
}
#ue-bookmarks-dialog[open] {
  display: flex;
  flex-direction: column;
}
#ue-bookmarks-dialog::backdrop {
  background: rgba(1, 5, 14, 0.78);
  backdrop-filter: blur(8px);
}
.ue-bm-header {
  padding: 16px 22px 14px;
  border-bottom: 1px solid rgba(148, 206, 255, 0.16);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.ue-bm-title h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 650;
  letter-spacing: 0.04em;
}
.ue-bm-title small {
  display: block;
  margin-top: 3px;
  font-size: 12px;
  color: #b7cde4;
}
.ue-bm-head-right {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ue-bm-count {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: #7be8e0;
  padding: 4px 10px;
  border-radius: 999px;
  background: rgba(123, 232, 224, 0.12);
  border: 1px solid rgba(123, 232, 224, 0.3);
}
.ue-bm-btn {
  cursor: pointer;
  border: 1px solid rgba(148, 206, 255, 0.28);
  background: rgba(24, 46, 74, 0.75);
  color: #eef6ff;
  border-radius: 8px;
  padding: 7px 12px;
  font: 12.5px inherit;
  transition: background 140ms ease, border-color 140ms ease;
}
.ue-bm-btn:hover {
  background: rgba(38, 72, 112, 0.9);
  border-color: rgba(148, 218, 255, 0.5);
}
.ue-bm-btn-primary {
  background: linear-gradient(135deg, #7be8e0, #8cf2c9);
  color: #042024;
  border: none;
  font-weight: 650;
}
.ue-bm-btn-primary:hover {
  background: linear-gradient(135deg, #9af6ef, #b2fce0);
}
.ue-bm-btn-danger {
  border-color: rgba(255, 146, 138, 0.36);
  color: #ffd0ca;
  background: rgba(74, 24, 28, 0.55);
}
.ue-bm-btn-danger:hover {
  background: rgba(112, 34, 40, 0.78);
  border-color: rgba(255, 160, 152, 0.6);
}
.ue-bm-capture-bar {
  display: grid;
  grid-template-columns: minmax(160px, 1fr) minmax(200px, 1.4fr) auto;
  gap: 10px;
  padding: 12px 22px;
  border-bottom: 1px solid rgba(148, 206, 255, 0.12);
  background: rgba(6, 12, 22, 0.56);
}
.ue-bm-input, .ue-bm-textarea {
  background: rgba(5, 12, 22, 0.85);
  border: 1px solid rgba(128, 178, 224, 0.28);
  color: #eef6ff;
  padding: 8px 11px;
  border-radius: 8px;
  font: 12.5px inherit;
  min-width: 0;
}
.ue-bm-input:focus, .ue-bm-textarea:focus {
  outline: none;
  border-color: rgba(123, 232, 224, 0.68);
}
.ue-bm-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 10px 22px;
  border-bottom: 1px solid rgba(148, 206, 255, 0.1);
  background: rgba(7, 13, 24, 0.45);
}
.ue-bm-toolbar-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ue-bm-status {
  font-size: 12px;
  color: #8ecaff;
}
.ue-bm-import-box {
  padding: 12px 22px;
  border-bottom: 1px solid rgba(148, 206, 255, 0.14);
  background: rgba(8, 16, 30, 0.82);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.ue-bm-import-box[hidden] {
  display: none;
}
.ue-bm-textarea {
  width: 100%;
  min-height: 78px;
  resize: vertical;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
}
.ue-bm-grid {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 18px 22px 24px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(276px, 1fr));
  gap: 14px;
  align-content: start;
  scrollbar-width: thin;
  scrollbar-color: rgba(148, 206, 255, 0.28) transparent;
}
.ue-bm-empty {
  grid-column: 1 / -1;
  text-align: center;
  padding: 56px 20px;
  color: #7f9bb8;
  font-size: 13.5px;
  line-height: 1.7;
  border: 1px dashed rgba(148, 206, 255, 0.22);
  border-radius: 14px;
  background: rgba(10, 18, 32, 0.45);
}
.ue-bm-card {
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  border: 1px solid rgba(148, 206, 255, 0.2);
  background: linear-gradient(155deg, rgba(14, 24, 42, 0.86), rgba(8, 15, 28, 0.9));
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07);
  overflow: hidden;
}
.ue-bm-thumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  display: block;
  background: radial-gradient(ellipse at 35% 30%, #1c3b62, #070e1c 78%);
}
.ue-bm-thumb-empty {
  width: 100%;
  aspect-ratio: 16 / 9;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #8ecaff;
  font-size: 12px;
  letter-spacing: 0.08em;
  background: radial-gradient(ellipse at 35% 30%, #173357, #060c18 82%);
}
.ue-bm-card-body {
  display: flex;
  flex-direction: column;
  flex: 1;
  padding: 12px 14px;
}
.ue-bm-card-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: #eef6ff;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ue-bm-card-meta {
  margin-top: 6px;
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.ue-bm-chip {
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 999px;
  background: rgba(142, 202, 255, 0.12);
  border: 1px solid rgba(142, 202, 255, 0.24);
  color: #cde8ff;
}
.ue-bm-chip-wonder {
  background: rgba(242, 198, 96, 0.18);
  border-color: rgba(242, 206, 114, 0.48);
  color: #ffe8a8;
  font-weight: 600;
}
.ue-bm-wonders-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 8px 22px;
  font-size: 11.5px;
  color: #ffe6a8;
  background: rgba(42, 34, 14, 0.38);
  border-bottom: 1px solid rgba(242, 206, 114, 0.2);
}
.ue-bm-wonders-bar[hidden] {
  display: none;
}
.ue-bm-card-note {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: #b7cde4;
  flex: 1;
  word-break: break-word;
}
.ue-bm-card-time {
  margin-top: 8px;
  font-size: 10.5px;
  color: #7f9bb8;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.ue-bm-card-actions {
  margin-top: 10px;
  padding-top: 9px;
  border-top: 1px solid rgba(148, 206, 255, 0.12);
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.ue-bm-card-actions .ue-bm-btn {
  padding: 5px 9px;
  font-size: 11.5px;
}
.ue-bm-card-actions .ue-bm-btn-primary {
  flex: 1;
}
@media (max-width: 720px) {
  .ue-bm-capture-bar {
    grid-template-columns: 1fr;
  }
}
`;

export function captureCanvasThumbnail(
  canvas: HTMLCanvasElement | null | undefined,
  width = 240,
  height = 135,
): string | undefined {
  if (!canvas || typeof document === 'undefined') return undefined;
  try {
    const offscreen = document.createElement('canvas');
    offscreen.width = width;
    offscreen.height = height;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(canvas, 0, 0, width, height);
    const url = offscreen.toDataURL('image/jpeg', 0.72);
    return sanitizeThumbnail(url);
  } catch {
    return undefined;
  }
}

/** 中心裁剪特写缩略图（精察收录专用，突出准星所瞄准的生物或地貌主体）。 */
export function captureCanvasCloseupThumbnail(
  canvas: HTMLCanvasElement | null | undefined,
  cropRatio = 0.56,
  maxWidth = 320,
  maxHeight = 180,
): string | undefined {
  if (!canvas || typeof document === 'undefined') return undefined;
  const cw = canvas.width;
  const ch = canvas.height;
  if (!cw || !ch || cw < 64 || ch < 64) {
    return captureCanvasThumbnail(canvas, maxWidth, maxHeight);
  }
  try {
    const targetAspect = maxWidth / maxHeight;
    let srcW = Math.round(cw * Math.max(0.25, Math.min(1, cropRatio)));
    let srcH = Math.round(srcW / targetAspect);
    if (srcH > ch) {
      srcH = Math.round(ch * Math.max(0.25, Math.min(1, cropRatio)));
      srcW = Math.round(srcH * targetAspect);
    }
    const sx = Math.max(0, Math.floor((cw - srcW) * 0.5));
    const sy = Math.max(0, Math.floor((ch - srcH) * 0.5));
    const offscreen = document.createElement('canvas');
    offscreen.width = maxWidth;
    offscreen.height = maxHeight;
    const ctx = offscreen.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(canvas, sx, sy, srcW, srcH, 0, 0, maxWidth, maxHeight);
    const url = offscreen.toDataURL('image/jpeg', 0.78);
    return sanitizeThumbnail(url);
  } catch {
    return captureCanvasThumbnail(canvas, maxWidth, maxHeight);
  }
}

export class BookmarkModal {
  readonly store: BookmarkStore;
  private readonly toggleKey: string | null;
  private styleEl: HTMLStyleElement | null = null;
  private dialog: HTMLDialogElement | null = null;
  private toggleBtn: HTMLButtonElement | null = null;
  private countEl: HTMLElement | null = null;
  private titleInput: HTMLInputElement | null = null;
  private noteInput: HTMLInputElement | null = null;
  private statusEl: HTMLElement | null = null;
  private importBox: HTMLElement | null = null;
  private importTextarea: HTMLTextAreaElement | null = null;
  private importFileInput: HTMLInputElement | null = null;
  private wondersBar: HTMLElement | null = null;
  private gridHost: HTMLElement | null = null;
  private clearArmed = false;
  private statusTimer: number | null = null;
  private disposed = false;

  constructor(
    private readonly host: BookmarkHost,
    options: BookmarkModalOptions = {},
  ) {
    this.store = options.store ?? new BookmarkStore(true);
    this.toggleKey = options.toggleKey ?? null;

    if (typeof document !== 'undefined') {
      this.ensureStyle();
      this.buildDialog();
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
    btn.id = 'ue-bookmarks-toggle';
    this.updateToggleButtonContent(btn, this.store.count);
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
    this.clearArmed = false;
    this.render();
    if (typeof this.dialog.showModal === 'function') {
      this.dialog.showModal();
    } else {
      this.dialog.setAttribute('open', '');
    }
  }

  close(): void {
    if (!this.dialog || !this.isOpen) return;
    if (typeof this.dialog.close === 'function') {
      this.dialog.close();
    } else {
      this.dialog.removeAttribute('open');
    }
    this.clearArmed = false;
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

  captureCurrent(customTitle?: string, customNote?: string): ExplorerBookmark {
    const pose = this.host.capturePose();
    this.host.renderFreshFrame?.();
    const thumbnailDataUrl = captureCanvasThumbnail(this.host.getCanvas?.());
    const enriched = pose.observation
      ? enrichObservationWithWonders(pose.observation, this.store.list(), pose.bodyName, pose.bodyStyle)
      : null;
    const defaultTitle = enriched?.defaultTitle ?? `${pose.bodyName} · ${Math.round(pose.sunElevationDeg)}°`;
    const title = (customTitle ?? this.titleInput?.value ?? '').trim() || defaultTitle;
    const note = (customNote ?? this.noteInput?.value ?? '').trim() || (enriched?.defaultNote ?? '');

    const created = this.store.add({
      title,
      note,
      bodyId: pose.bodyId,
      bodyName: pose.bodyName,
      ...(pose.starId !== undefined ? { starId: pose.starId } : {}),
      position: pose.position,
      forward: pose.forward,
      up: pose.up,
      sunElevationDeg: pose.sunElevationDeg,
      ...(pose.simTime !== undefined ? { simTime: pose.simTime } : {}),
      ...(pose.zoom !== undefined ? { zoom: pose.zoom } : {}),
      ...(pose.relief !== undefined ? { relief: pose.relief } : {}),
      ...(pose.flightMode !== undefined ? { flightMode: pose.flightMode } : {}),
      weatherMode: pose.weatherMode,
      fovDeg: pose.fovDeg,
      ...(thumbnailDataUrl !== undefined ? { thumbnailDataUrl } : {}),
      ...(enriched ? { observation: enriched.observation } : {}),
    });

    if (this.titleInput) this.titleInput.value = '';
    if (this.noteInput) this.noteInput.value = '';
    this.syncCount();
    if (this.isOpen) this.render();
    const wonderTag = enriched && enriched.wonders.length > 0 ? ` · 奇观「${enriched.wonders[0]}」` : '';
    this.setStatus(`已记录坐标书签「${created.title}」${wonderTag}`);
    this.host.onToast?.(`探索者手账 · 已保存「${created.title}」${wonderTag}`);
    return created;
  }

  teleport(id: string): boolean {
    const bm = this.store.get(id);
    if (!bm) return false;
    this.close();
    this.host.onTeleport(bm);
    this.host.onToast?.(`正跃迁回访「${bm.title}」`);
    return true;
  }

  render(): void {
    this.syncCount();
    if (!this.gridHost || typeof document === 'undefined') return;
    const list = this.store.list();
    this.gridHost.textContent = '';

    if (this.wondersBar) {
      let maxDist = 0;
      let maxAng = 0;
      let ringCount = 0;
      for (const bm of list) {
        const obs = bm.observation;
        if (!obs) continue;
        if (obs.distanceFromHomeLy !== undefined && obs.distanceFromHomeLy > maxDist) {
          maxDist = obs.distanceFromHomeLy;
        }
        if (obs.parentAngularDeg !== undefined && obs.parentAngularDeg > maxAng) {
          maxAng = obs.parentAngularDeg;
        }
        if (obs.ringedParent) ringCount++;
      }
      const statParts: string[] = [];
      if (ringCount > 0) statParts.push(`地表观星环 ${ringCount} 处`);
      if (maxDist >= 0.5) statParts.push(`最远足迹 ${maxDist.toFixed(1)} 光年`);
      if (maxAng >= 2) statParts.push(`最大母星视角 ${maxAng.toFixed(1)}°`);
      this.wondersBar.hidden = statParts.length === 0;
      this.wondersBar.textContent = statParts.length > 0 ? `✦ 个人探索奇观 · ${statParts.join('  ·  ')}` : '';
    }

    if (list.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ue-bm-empty';
      empty.textContent =
        '尚无坐标书签。点击上方「✦ 保存当前机位」，即可收藏此刻的星辰方位、太阳高度角与天气，随时跨星系瞬间回访。';
      this.gridHost.append(empty);
      return;
    }

    for (const bm of list) {
      const card = document.createElement('article');
      card.className = 'ue-bm-card';
      card.dataset.bookmarkId = bm.id;

      if (bm.thumbnailDataUrl) {
        const img = document.createElement('img');
        img.className = 'ue-bm-thumb';
        img.alt = bm.title;
        img.src = bm.thumbnailDataUrl;
        card.append(img);
      } else {
        const placeholder = document.createElement('div');
        placeholder.className = 'ue-bm-thumb-empty';
        placeholder.textContent = bm.bodyName;
        card.append(placeholder);
      }

      const body = document.createElement('div');
      body.className = 'ue-bm-card-body';

      const title = document.createElement('h4');
      title.className = 'ue-bm-card-title';
      title.textContent = bm.title;
      title.title = bm.title;

      const meta = document.createElement('div');
      meta.className = 'ue-bm-card-meta';
      const bodyChip = document.createElement('span');
      bodyChip.className = 'ue-bm-chip';
      bodyChip.textContent = bm.bodyName;
      const sunChip = document.createElement('span');
      sunChip.className = 'ue-bm-chip';
      sunChip.textContent = `太阳 ${Math.round(bm.sunElevationDeg)}°`;
      const weatherChip = document.createElement('span');
      weatherChip.className = 'ue-bm-chip';
      weatherChip.textContent = WEATHER_LABELS[bm.weatherMode] ?? bm.weatherMode;
      const fovChip = document.createElement('span');
      fovChip.className = 'ue-bm-chip';
      fovChip.textContent = `FOV ${Math.round(bm.fovDeg)}°`;
      meta.append(bodyChip, sunChip, weatherChip, fovChip);
      const obs = bm.observation;
      if (obs) {
        if (obs.wonders) {
          for (const w of obs.wonders) {
            const wc = document.createElement('span');
            wc.className = 'ue-bm-chip ue-bm-chip-wonder';
            wc.textContent = `✦ ${w}`;
            meta.append(wc);
          }
        }
        if (obs.distanceFromHomeLy !== undefined && obs.distanceFromHomeLy >= 0.5) {
          const dc = document.createElement('span');
          dc.className = 'ue-bm-chip';
          dc.textContent = `距出生地 ${obs.distanceFromHomeLy.toFixed(1)} ly`;
          meta.append(dc);
        }
        if (obs.parentAngularDeg !== undefined && obs.parentAngularDeg >= 2) {
          const ac = document.createElement('span');
          ac.className = 'ue-bm-chip';
          const elev = obs.parentElevationDeg !== undefined ? ` · 仰角 ${obs.parentElevationDeg.toFixed(1)}°` : '';
          ac.textContent = `母星 ${obs.parentAngularDeg.toFixed(1)}°${elev}`;
          meta.append(ac);
        }
        if (obs.hasHorizon === true && obs.ringedParent === true) {
          const hc = document.createElement('span');
          hc.className = 'ue-bm-chip';
          hc.textContent = '含地平线';
          meta.append(hc);
        }
      }

      const note = document.createElement('p');
      note.className = 'ue-bm-card-note';
      note.textContent = bm.note || '未填写备注';

      const time = document.createElement('div');
      time.className = 'ue-bm-card-time';
      time.textContent = new Date(bm.createdAt).toLocaleString('zh-CN', { hour12: false });

      const actions = document.createElement('div');
      actions.className = 'ue-bm-card-actions';

      const goBtn = document.createElement('button');
      goBtn.type = 'button';
      goBtn.className = 'ue-bm-btn ue-bm-btn-primary';
      goBtn.textContent = '回访此地 ↗';
      goBtn.addEventListener('click', () => this.teleport(bm.id));

      actions.append(goBtn);
      if (this.host.onNavigate) {
        const navBtn = document.createElement('button');
        navBtn.type = 'button';
        navBtn.className = 'ue-bm-btn';
        navBtn.textContent = '设为航向';
        navBtn.addEventListener('click', () => {
          if (this.host.onNavigate?.(bm)) this.close();
        });
        actions.append(navBtn);
      }

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'ue-bm-btn';
      renameBtn.textContent = '重命名';
      renameBtn.addEventListener('click', () => this.openInlineRename(card, body, title, bm));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ue-bm-btn ue-bm-btn-danger';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', () => {
        this.store.remove(bm.id);
        this.render();
        this.setStatus(`已移除书签「${bm.title}」`);
      });

      actions.append(renameBtn, delBtn);
      body.append(title, meta, note, time, actions);
      card.append(body);
      this.gridHost.append(card);
    }
  }

  private openInlineRename(
    card: HTMLElement,
    body: HTMLElement,
    titleEl: HTMLElement,
    bm: ExplorerBookmark,
  ): void {
    const existing = card.querySelector('.ue-bm-rename-row');
    if (existing) {
      existing.remove();
      return;
    }
    const row = document.createElement('div');
    row.className = 'ue-bm-rename-row';
    row.style.cssText = 'display:flex;gap:6px;margin-top:8px;';
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'ue-bm-input';
    input.setAttribute('aria-label', '重命名书签标题');
    input.style.flex = '1';
    input.maxLength = MAX_TITLE_LEN;
    input.value = bm.title;
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'ue-bm-btn ue-bm-btn-primary';
    save.textContent = '确定';
    save.addEventListener('click', () => {
      const updated = this.store.rename(bm.id, input.value);
      if (updated) {
        titleEl.textContent = updated.title;
        this.setStatus(`已重命名为「${updated.title}」`);
      }
      row.remove();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        save.click();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        row.remove();
      }
    });
    row.append(input, save);
    body.insertBefore(row, titleEl.nextSibling);
    input.focus();
  }

  private ensureStyle(): void {
    if (document.getElementById(BOOKMARK_STYLE_ID)) {
      this.styleEl = document.getElementById(BOOKMARK_STYLE_ID) as HTMLStyleElement;
      return;
    }
    const style = document.createElement('style');
    style.id = BOOKMARK_STYLE_ID;
    style.textContent = BOOKMARK_CSS;
    document.head.append(style);
    this.styleEl = style;
  }

  private buildDialog(): void {
    const dialog = document.createElement('dialog');
    dialog.id = 'ue-bookmarks-dialog';
    dialog.setAttribute('aria-label', '探索者手账');

    const header = document.createElement('header');
    header.className = 'ue-bm-header';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'ue-bm-title';
    const h2 = document.createElement('h2');
    h2.textContent = '探索者手账 · 星海坐标书签';
    const sub = document.createElement('small');
    sub.textContent = '定格天体坐标、相机朝向、太阳高度角与局部气象，跨星系瞬间回访';
    titleWrap.append(h2, sub);

    const headRight = document.createElement('div');
    headRight.className = 'ue-bm-head-right';
    const countEl = document.createElement('span');
    countEl.className = 'ue-bm-count';
    countEl.textContent = `0 / ${this.store.maxItems}`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'ue-bm-btn';
    closeBtn.textContent = '关闭 Esc';
    closeBtn.addEventListener('click', this.onCloseClick);
    headRight.append(countEl, closeBtn);
    header.append(titleWrap, headRight);

    const captureBar = document.createElement('div');
    captureBar.className = 'ue-bm-capture-bar';
    const titleInput = document.createElement('input');
    titleInput.type = 'text';
    titleInput.className = 'ue-bm-input';
    titleInput.maxLength = MAX_TITLE_LEN;
    titleInput.setAttribute('aria-label', '书签标题');
    titleInput.placeholder = '输入书签标题（留空自动生成天体+日照名）';
    const noteInput = document.createElement('input');
    noteInput.type = 'text';
    noteInput.className = 'ue-bm-input';
    noteInput.maxLength = MAX_NOTE_LEN;
    noteInput.setAttribute('aria-label', '拍摄手记或坐标备注');
    noteInput.placeholder = '拍摄手记或坐标备注（可选）';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'ue-bm-btn ue-bm-btn-primary';
    saveBtn.textContent = '✦ 保存当前机位';
    saveBtn.addEventListener('click', this.onSaveClick);
    captureBar.append(titleInput, noteInput, saveBtn);

    const toolbar = document.createElement('div');
    toolbar.className = 'ue-bm-toolbar';
    const statusEl = document.createElement('span');
    statusEl.className = 'ue-bm-status';
    statusEl.textContent = '本地存储就绪';

    const toolbarBtns = document.createElement('div');
    toolbarBtns.className = 'ue-bm-toolbar-actions';
    const exportBtn = document.createElement('button');
    exportBtn.type = 'button';
    exportBtn.className = 'ue-bm-btn';
    exportBtn.textContent = '导出 JSON';
    exportBtn.addEventListener('click', this.onExportClick);

    const importToggleBtn = document.createElement('button');
    importToggleBtn.type = 'button';
    importToggleBtn.className = 'ue-bm-btn';
    importToggleBtn.textContent = '导入 JSON';
    importToggleBtn.addEventListener('click', this.onImportToggleClick);

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'ue-bm-btn ue-bm-btn-danger';
    clearBtn.textContent = '清空';
    clearBtn.addEventListener('click', () => {
      if (!this.clearArmed) {
        this.clearArmed = true;
        this.setStatus('再次点击「清空」以确认清除全部本地书签');
        return;
      }
      this.clearArmed = false;
      this.store.clear();
      this.render();
      this.setStatus('已清空全部书签');
    });

    toolbarBtns.append(exportBtn, importToggleBtn, clearBtn);
    toolbar.append(statusEl, toolbarBtns);

    const importBox = document.createElement('div');
    importBox.className = 'ue-bm-import-box';
    importBox.hidden = true;
    const importTextarea = document.createElement('textarea');
    importTextarea.className = 'ue-bm-textarea';
    importTextarea.setAttribute('aria-label', '导入手账 JSON 文本');
    importTextarea.placeholder = '粘贴手账导出的 JSON 内容，或选择 .json 文件导入…';

    const importActions = document.createElement('div');
    importActions.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';
    const importFileInput = document.createElement('input');
    importFileInput.type = 'file';
    importFileInput.accept = '.json,application/json';
    importFileInput.setAttribute('aria-label', '选择手账 JSON 文件导入');
    importFileInput.style.fontSize = '12px';
    importFileInput.addEventListener('change', this.onFileSelected);

    const importConfirm = document.createElement('button');
    importConfirm.type = 'button';
    importConfirm.className = 'ue-bm-btn ue-bm-btn-primary';
    importConfirm.textContent = '合并导入';
    importConfirm.addEventListener('click', this.onImportConfirm);

    importActions.append(importFileInput, importConfirm);
    importBox.append(importTextarea, importActions);

    const wondersBar = document.createElement('div');
    wondersBar.className = 'ue-bm-wonders-bar';
    wondersBar.hidden = true;

    const gridHost = document.createElement('div');
    gridHost.className = 'ue-bm-grid';

    dialog.append(header, captureBar, toolbar, importBox, wondersBar, gridHost);
    dialog.addEventListener('click', this.onBackdropClick);
    document.body.append(dialog);

    this.dialog = dialog;
    this.countEl = countEl;
    this.titleInput = titleInput;
    this.noteInput = noteInput;
    this.statusEl = statusEl;
    this.importBox = importBox;
    this.importTextarea = importTextarea;
    this.importFileInput = importFileInput;
    this.wondersBar = wondersBar;
    this.gridHost = gridHost;
    this.syncCount();
  }

  private updateToggleButtonContent(btn: HTMLButtonElement, count: number): void {
    btn.textContent = '';
    const kbd = document.createElement('kbd');
    kbd.className = 'ue-nav-kbd';
    kbd.textContent = '.';
    const label = document.createElement('span');
    label.textContent = `手账 ${count}`;
    btn.append(kbd, label);
    btn.setAttribute('aria-label', `探索者手账 ${count} 条（快捷键 .）`);
  }

  private syncCount(): void {
    const count = this.store.count;
    if (this.countEl) {
      this.countEl.textContent = `${count} / ${this.store.maxItems}`;
    }
    if (this.toggleBtn) {
      this.updateToggleButtonContent(this.toggleBtn, count);
    }
  }

  private setStatus(msg: string): void {
    if (!this.statusEl) return;
    this.statusEl.textContent = msg;
    if (this.statusTimer !== null) {
      globalThis.clearTimeout(this.statusTimer);
    }
    this.statusTimer = globalThis.setTimeout(() => {
      if (this.statusEl) this.statusEl.textContent = `共 ${this.store.count} 条坐标书签`;
      this.statusTimer = null;
    }, 3200) as unknown as number;
  }

  private readonly onToggleClick = (): void => {
    this.toggleBtn?.blur();
    this.toggle();
  };

  private readonly onCloseClick = (): void => {
    this.close();
  };

  private readonly onBackdropClick = (e: MouseEvent): void => {
    if (e.target === this.dialog) this.close();
  };

  private readonly onSaveClick = (): void => {
    this.captureCurrent();
  };

  private readonly onExportClick = (): void => {
    const json = this.store.exportJson();
    if (typeof document !== 'undefined' && typeof URL !== 'undefined' && typeof Blob !== 'undefined') {
      try {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `universe-bookmarks-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.append(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } catch {
        // 回退剪贴板或提示
      }
    }
    this.setStatus(`已导出 ${this.store.count} 条书签 JSON`);
    this.host.onToast?.(`探索者手账 · 已导出 ${this.store.count} 条书签`);
  };

  private readonly onImportToggleClick = (): void => {
    if (!this.importBox) return;
    this.importBox.hidden = !this.importBox.hidden;
  };

  private readonly onFileSelected = (): void => {
    const file = this.importFileInput?.files?.[0];
    if (!file) return;
    void file.text().then((text) => {
      if (this.importTextarea) this.importTextarea.value = text;
    });
  };

  private readonly onImportConfirm = (): void => {
    const raw = this.importTextarea?.value ?? '';
    const res = this.store.importJson(raw, 'merge');
    this.render();
    if (res.imported > 0) {
      if (this.importTextarea) this.importTextarea.value = '';
      if (this.importBox) this.importBox.hidden = true;
      this.setStatus(`成功导入 ${res.imported} 条书签（跳过 ${res.skipped} 条）`);
    } else {
      this.setStatus(res.errors[0] ?? '未找到有效书签条目');
    }
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.close();
    if (this.statusTimer !== null) {
      globalThis.clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    this.toggleBtn?.removeEventListener('click', this.onToggleClick);
    this.toggleBtn?.remove();
    this.toggleBtn = null;

    this.dialog?.removeEventListener('click', this.onBackdropClick);
    this.dialog?.remove();
    this.dialog = null;

    this.styleEl?.remove();
    this.styleEl = null;
    this.gridHost = null;
  }
}
