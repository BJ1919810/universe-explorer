/**
 * 万物有灵 · 宇宙博物图鉴弹窗（U 键或右上角「图鉴」按钮打开）。
 *
 * 支持 189 款全宇宙自然图鉴（FullCodexStore，10 大分类）并兼容原 76 款 Wilds CodexManager。
 * 低频按需更新 DOM：仅在打开、切换分类或新收录物种时重绘，不进入每帧渲染循环。
 */

import {
  FULL_CODEX_CATEGORY_LABELS,
  FULL_CODEX_ENTRIES,
  type FullCodexCategory,
  type FullCodexSnapshot,
  type FullCodexStore,
} from '../codex/atlasCodexCatalog.ts';

type FilterTab = 'all' | FullCodexCategory;

const TABS: readonly { id: FilterTab; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'ocean', label: FULL_CODEX_CATEGORY_LABELS.ocean },
  { id: 'flight', label: FULL_CODEX_CATEGORY_LABELS.flight },
  { id: 'trees', label: FULL_CODEX_CATEGORY_LABELS.trees },
  { id: 'forest', label: FULL_CODEX_CATEGORY_LABELS.forest },
  { id: 'summer', label: FULL_CODEX_CATEGORY_LABELS.summer },
  { id: 'shore', label: FULL_CODEX_CATEGORY_LABELS.shore },
  { id: 'reef', label: FULL_CODEX_CATEGORY_LABELS.reef },
  { id: 'land', label: FULL_CODEX_CATEGORY_LABELS.land },
  { id: 'geo', label: FULL_CODEX_CATEGORY_LABELS.geo },
  { id: 'flora', label: FULL_CODEX_CATEGORY_LABELS.flora },
];

export interface CodexModalCallbacks {
  readonly onScan: () => void;
  readonly onGotoPreset: (presetId: string) => void;
}

export class CodexModal {
  private readonly toggleBtn: HTMLButtonElement | null;
  private readonly dialog: HTMLDialogElement | null;
  private readonly progressText: HTMLElement | null;
  private readonly progressFill: HTMLElement | null;
  private readonly tabsHost: HTMLElement | null;
  private readonly gridHost: HTMLElement | null;
  private readonly closeBtn: HTMLButtonElement | null;
  private readonly scanBtn: HTMLButtonElement | null;
  private readonly scanPulseEl: HTMLElement | null;
  private filter: FilterTab = 'all';
  private pulseTimer: number | null = null;
  private badgeTimer: number | null = null;
  private disposed = false;

  constructor(
    private readonly codex: FullCodexStore,
    private readonly callbacks: CodexModalCallbacks,
  ) {
    const hasDoc = typeof document !== 'undefined';
    this.toggleBtn = hasDoc ? document.querySelector<HTMLButtonElement>('#codex-toggle') : null;
    this.dialog = hasDoc ? document.querySelector<HTMLDialogElement>('#codex-modal') : null;
    this.progressText = hasDoc ? document.getElementById('codex-progress-text') : null;
    this.progressFill = hasDoc ? document.getElementById('codex-progress-fill') : null;
    this.tabsHost = hasDoc ? document.getElementById('codex-tabs') : null;
    this.gridHost = hasDoc ? document.getElementById('codex-grid') : null;
    this.closeBtn = hasDoc ? document.querySelector<HTMLButtonElement>('#codex-close') : null;
    this.scanBtn = hasDoc ? document.querySelector<HTMLButtonElement>('#codex-scan-btn') : null;
    this.scanPulseEl = hasDoc ? document.getElementById('scan-pulse') : null;

    if (this.toggleBtn) {
      this.toggleBtn.hidden = false;
      this.toggleBtn.addEventListener('click', this.onToggleClick);
    }
    this.closeBtn?.addEventListener('click', this.onCloseClick);
    this.scanBtn?.addEventListener('click', this.onScanClick);
    this.dialog?.addEventListener('click', this.onBackdropClick);
    this.syncBadge(false);
  }

  get isOpen(): boolean {
    return !!this.dialog?.open;
  }

  open(): void {
    if (this.disposed || !this.dialog || this.dialog.open) return;
    if (document.pointerLockElement) document.exitPointerLock();
    this.render();
    this.dialog.showModal();
  }

  close(): void {
    if (this.dialog?.open) this.dialog.close();
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  key(code: string): boolean {
    if (code === 'KeyU') {
      this.toggle();
      return true;
    }
    if (this.isOpen && code === 'Escape') {
      this.close();
      return true;
    }
    return false;
  }

  /** 触发屏幕中央生态扫描波纹动效。 */
  triggerScanPulse(): void {
    if (!this.scanPulseEl) return;
    this.scanPulseEl.classList.remove('active');
    void this.scanPulseEl.offsetWidth;
    this.scanPulseEl.classList.add('active');
    if (this.pulseTimer !== null) window.clearTimeout(this.pulseTimer);
    this.pulseTimer = window.setTimeout(() => {
      this.scanPulseEl?.classList.remove('active');
      this.pulseTimer = null;
    }, 950);
  }

  /** 刷新右上角计数徽章；若弹窗已打开则同步重绘。 */
  syncBadge(flash = false): void {
    const snap: FullCodexSnapshot = this.codex.snapshot();
    if (this.toggleBtn) {
      this.toggleBtn.textContent = `U 图鉴 ${snap.unlockedCount}/${snap.totalCount}`;
      if (flash) {
        this.toggleBtn.classList.add('flash');
        if (this.badgeTimer !== null) window.clearTimeout(this.badgeTimer);
        this.badgeTimer = window.setTimeout(() => {
          this.toggleBtn?.classList.remove('flash');
          this.badgeTimer = null;
        }, 1200);
      }
    }
    if (this.isOpen) this.render();
  }

  render(): void {
    if (typeof document === 'undefined' || !this.gridHost || !this.tabsHost) return;
    const snap = this.codex.snapshot();

    if (this.progressText) {
      this.progressText.textContent = `已收录 ${snap.unlockedCount} / ${snap.totalCount}（${snap.progressPercent.toFixed(1)}%）`;
    }
    if (this.progressFill) {
      this.progressFill.style.width = `${snap.progressPercent}%`;
    }

    // 10 大自然图鉴分类标签
    this.tabsHost.textContent = '';
    for (const tab of TABS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'codex-tab' + (this.filter === tab.id ? ' active' : '');
      const countText =
        tab.id === 'all'
          ? `${snap.unlockedCount}/${snap.totalCount}`
          : `${snap.byCategory[tab.id].unlocked}/${snap.byCategory[tab.id].total}`;
      btn.textContent = `${tab.label} ${countText}`;
      btn.addEventListener('click', () => {
        this.filter = tab.id;
        this.render();
      });
      this.tabsHost.append(btn);
    }

    // 物种卡片网格（已收录置前）
    const filtered = FULL_CODEX_ENTRIES.filter((e) => this.filter === 'all' || e.category === this.filter);
    const unlockedSet = new Set(snap.unlockedIds);
    const ordered = [
      ...filtered.filter((e) => unlockedSet.has(e.id)),
      ...filtered.filter((e) => !unlockedSet.has(e.id)),
    ];

    this.gridHost.textContent = '';
    for (const entry of ordered) {
      const rec = snap.records[entry.id];
      const unlocked = rec !== undefined;
      const card = document.createElement('article');
      card.className = 'codex-card' + (unlocked ? ' unlocked' : ' locked');
      card.style.setProperty('--codex-accent', entry.accent);

      const head = document.createElement('div');
      head.className = 'codex-card-head';
      const badge = document.createElement('span');
      badge.className = 'codex-badge';
      badge.textContent = FULL_CODEX_CATEGORY_LABELS[entry.category];
      const status = document.createElement('span');
      status.className = 'codex-status';
      status.textContent = unlocked ? `已收录 · ${rec.count} 次` : '未探索';
      head.append(badge, status);

      const title = document.createElement('h4');
      title.className = 'codex-card-title';
      title.textContent = unlocked ? entry.label : '未知物种 / 地貌';

      const habitat = document.createElement('div');
      habitat.className = 'codex-card-habitat';
      habitat.textContent = `栖息地 · ${entry.habitat}`;

      const body = document.createElement('p');
      body.className = 'codex-card-desc';
      body.textContent = unlocked ? entry.summary : entry.hint;

      card.append(head, title, habitat, body);

      const preset = entry.recommendedPreset;
      if (unlocked) {
        const foot = document.createElement('div');
        foot.className = 'codex-card-foot';
        foot.textContent = `首见于 · ${rec.firstBody}`;
        card.append(foot);
      } else if (preset) {
        const go = document.createElement('button');
        go.type = 'button';
        go.className = 'codex-goto';
        go.textContent = '前往栖息地探索 ↗';
        go.addEventListener('click', () => {
          this.close();
          this.callbacks.onGotoPreset(preset);
        });
        card.append(go);
      }

      this.gridHost.append(card);
    }
  }

  private readonly onToggleClick = (): void => {
    this.toggleBtn?.blur();
    this.toggle();
  };

  private readonly onCloseClick = (): void => {
    this.close();
  };

  private readonly onScanClick = (): void => {
    this.close();
    this.callbacks.onScan();
  };

  private readonly onBackdropClick = (e: MouseEvent): void => {
    if (e.target === this.dialog) this.close();
  };

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.close();
    if (this.pulseTimer !== null) {
      window.clearTimeout(this.pulseTimer);
      this.pulseTimer = null;
    }
    if (this.badgeTimer !== null) {
      window.clearTimeout(this.badgeTimer);
      this.badgeTimer = null;
    }
    this.toggleBtn?.removeEventListener('click', this.onToggleClick);
    this.closeBtn?.removeEventListener('click', this.onCloseClick);
    this.scanBtn?.removeEventListener('click', this.onScanClick);
    this.dialog?.removeEventListener('click', this.onBackdropClick);
  }
}
