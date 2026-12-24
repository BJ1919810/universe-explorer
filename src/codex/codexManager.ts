/**
 * 万物有灵图鉴收录状态机与持久化管理。
 *
 * 特性：
 *   - 靠近自动收录 + 主动生态扫描（扩大 1.85× 扫描半径批量收录视野周围可见物种）；
 *   - 支持 localStorage 持久化（无头/隐私模式/Node 单测环境安全降级不报错）；
 *   - 只读快照输出供 HUD、图鉴弹窗与 __UE__.codexStatus() 使用。
 */

import type { FlightMode } from '../controls/flight.ts';
import {
  CODEX_BY_ID,
  CODEX_ENTRIES,
  type CodexCategory,
  type CodexEntry,
} from './codexCatalog.ts';

export interface CodexObservation {
  readonly id: string;
  readonly distance: number;
}

export interface CodexObservationContext {
  readonly bodyId?: string;
  readonly starId?: string;
  readonly seed?: number;
  readonly position?: readonly [number, number, number];
  readonly forward?: readonly [number, number, number];
  readonly up?: readonly [number, number, number];
  readonly simTime?: number;
  readonly flightMode?: FlightMode;
  readonly zoom?: number;
  readonly fovDeg?: number;
  readonly photoKind?: 'ambient' | 'closeup';
  readonly bookmarkId?: string;
}

export interface CodexDiscoveryRecord {
  readonly id: string;
  readonly firstBody: string;
  readonly firstSeenAt: number;
  count: number;
  thumbnailDataUrl?: string;
  photoKind?: 'ambient' | 'closeup';
  firstBodyId?: string;
  firstStarId?: string;
  firstSeed?: number;
  firstPosition?: readonly [number, number, number];
  firstForward?: readonly [number, number, number];
  firstUp?: readonly [number, number, number];
  firstSimTime?: number;
  firstFlightMode?: FlightMode;
  firstZoom?: number;
  firstFovDeg?: number;
  bookmarkId?: string;
}

export interface CodexCategoryProgress {
  readonly unlocked: number;
  readonly total: number;
}

export interface CodexSnapshot {
  readonly unlockedCount: number;
  readonly totalCount: number;
  readonly progressPercent: number;
  readonly byCategory: Readonly<Record<CodexCategory, CodexCategoryProgress>>;
  readonly unlockedIds: readonly string[];
  readonly records: Readonly<Record<string, Readonly<CodexDiscoveryRecord>>>;
}

const STORAGE_KEY = 'universe-explorer:codex:v1';

export class CodexManager {
  private readonly records = new Map<string, CodexDiscoveryRecord>();
  private readonly persist: boolean;
  private lastScanCount = 0;

  constructor(persist = true) {
    this.persist = persist;
    if (persist) this.loadFromStorage();
  }

  /**
   * 处理一轮周边已渲染物种观测，返回本轮新解锁的图鉴词条。
   * mode='proximity' 使用物种默认观察半径；mode='scan' 使用 1.85× 主动扫描脉冲半径。
   */
  observe(
    samples: readonly CodexObservation[],
    bodyName: string,
    mode: 'proximity' | 'scan' = 'proximity',
  ): CodexEntry[] {
    const mult = mode === 'scan' ? 1.85 : 1.0;
    const newlyUnlocked: CodexEntry[] = [];
    let dirty = false;

    for (const s of samples) {
      const entry = CODEX_BY_ID.get(s.id);
      if (entry === undefined) continue;
      if (s.distance > entry.scanRadius * mult) continue;

      const existing = this.records.get(entry.id);
      if (existing === undefined) {
        this.records.set(entry.id, {
          id: entry.id,
          firstBody: bodyName,
          firstSeenAt: Date.now(),
          count: 1,
        });
        newlyUnlocked.push(entry);
        dirty = true;
      } else if (mode === 'scan') {
        existing.count++;
        dirty = true;
      }
    }

    if (mode === 'scan') this.lastScanCount++;
    if (dirty && this.persist) this.saveToStorage();
    return newlyUnlocked;
  }

  isUnlocked(id: string): boolean {
    return this.records.has(id);
  }

  getRecord(id: string): Readonly<CodexDiscoveryRecord> | undefined {
    return this.records.get(id);
  }

  get scanCount(): number {
    return this.lastScanCount;
  }

  clearProgress(): void {
    this.records.clear();
    if (this.persist) {
      try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
      } catch {
        // 忽略存储限制
      }
    }
  }

  snapshot(): CodexSnapshot {
    const byCategory: Record<CodexCategory, { unlocked: number; total: number }> = {
      ocean: { unlocked: 0, total: 0 },
      flight: { unlocked: 0, total: 0 },
      geo: { unlocked: 0, total: 0 },
      flora: { unlocked: 0, total: 0 },
      summer: { unlocked: 0, total: 0 },
    };
    const unlockedIds: string[] = [];
    for (const entry of CODEX_ENTRIES) {
      const bucket = byCategory[entry.category];
      bucket.total++;
      if (this.records.has(entry.id)) {
        bucket.unlocked++;
        unlockedIds.push(entry.id);
      }
    }
    const totalCount = CODEX_ENTRIES.length;
    const unlockedCount = unlockedIds.length;
    const recordsObj: Record<string, Readonly<CodexDiscoveryRecord>> = {};
    for (const [k, v] of this.records) recordsObj[k] = { ...v };
    return {
      unlockedCount,
      totalCount,
      progressPercent: totalCount > 0 ? Math.round((unlockedCount / totalCount) * 1000) / 10 : 0,
      byCategory,
      unlockedIds,
      records: recordsObj,
    };
  }

  private loadFromStorage(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return;
      for (const item of parsed) {
        if (
          typeof item === 'object' &&
          item !== null &&
          typeof (item as { id?: unknown }).id === 'string' &&
          CODEX_BY_ID.has((item as { id: string }).id)
        ) {
          const rec = item as { id: string; firstBody?: string; firstSeenAt?: number; count?: number };
          this.records.set(rec.id, {
            id: rec.id,
            firstBody: typeof rec.firstBody === 'string' ? rec.firstBody : '未知天体',
            firstSeenAt: typeof rec.firstSeenAt === 'number' ? rec.firstSeenAt : Date.now(),
            count: typeof rec.count === 'number' && rec.count > 0 ? rec.count : 1,
          });
        }
      }
    } catch {
      // 损坏或无权限时静默忽略
    }
  }

  private saveToStorage(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...this.records.values()]));
    } catch {
      // 配额满或隐私模式静默忽略
    }
  }
}
