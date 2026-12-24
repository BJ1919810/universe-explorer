/** 低频 HUD：只在每 6 帧更新 DOM，不进入渲染热路径。 */

import { LY } from '../universe/sector.ts';
import type { FlightSnapshot } from '../controls/flight.ts';
import type { AppState } from '../render/app.ts';

export interface HudElements {
  readonly stats: HTMLElement | null;
  readonly help: HTMLElement | null;
  readonly target: HTMLElement | null;
  readonly banner: HTMLElement | null;
  readonly onOpenKeybindings?: () => void;
}

interface StatsDom {
  readonly dot: HTMLSpanElement;
  readonly body: HTMLSpanElement;
  readonly mode: HTMLSpanElement;
  readonly sub: HTMLDivElement;
  readonly m1Label: HTMLSpanElement;
  readonly m1Val: HTMLSpanElement;
  readonly m2Label: HTMLSpanElement;
  readonly m2Val: HTMLSpanElement;
  readonly m3Label: HTMLSpanElement;
  readonly m3Val: HTMLSpanElement;
  readonly alert: HTMLDivElement;
  readonly perf: HTMLSpanElement;
  readonly toggle: HTMLButtonElement;
  readonly telemetry: HTMLPreElement;
}

interface TargetDom {
  readonly warn: HTMLDivElement;
  readonly sight: HTMLDivElement;
  readonly nav: HTMLDivElement;
  readonly meta: HTMLDivElement;
}

interface HelpChip {
  readonly key?: string;
  readonly label: string;
  readonly prefix?: string;
  readonly onClick?: () => void;
}

const fmt = (v: number): string => {
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(3)}e9`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(3)}e6`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(2)}k`;
  return v.toFixed(2);
};

const fmtCompactDist = (m: number): string => {
  const a = Math.abs(m);
  if (a >= 1e6) return `${(m / 1e6).toFixed(2)} Mm`;
  if (a >= 1e3) return `${(m / 1e3).toFixed(2)} km`;
  return `${m.toFixed(1)} m`;
};

const fmtSpeed = (mps: number): string => {
  if (mps > 9.46e11) return `${(mps / LY).toFixed(3)} ly/s`;
  if (mps >= 1e6) return `${(mps / 1e6).toFixed(2)} Mm/s`;
  if (mps >= 1e3) return `${(mps / 1e3).toFixed(2)} km/s`;
  return `${mps.toFixed(1)} m/s`;
};

export const rangeLabel = (m: number): string =>
  m > 1000 * LY
    ? Math.round(m / LY).toLocaleString('zh-CN') + ' ly'
    : m > 9.46e13
      ? (m / LY).toFixed(3) + ' ly'
      : (m / 1000).toLocaleString('zh-CN', { maximumFractionDigits: 0 }) + ' km';

/** 行星固定系 → 经纬度。自转轴 +Y，本初子午线 +X。 */
export const latLon = (p: readonly [number, number, number]): [number, number] => {
  const r = Math.hypot(p[0], p[1], p[2]) || 1;
  return [
    (Math.asin(p[1] / r) * 180) / Math.PI,
    (Math.atan2(p[2], p[0]) * 180) / Math.PI,
  ];
};

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const modeText = (flight: FlightSnapshot, diving: boolean): string => {
  if (flight.mode === 'swim') return diving ? '潜泳' : '游泳';
  if (flight.mode === 'walk') return flight.grounded ? '步行' : '跃起';
  return '飞行';
};

export class Hud {
  private readonly el: HudElements;
  private readonly focus = typeof document !== 'undefined' ? document.getElementById('star-focus') : null;
  private readonly statsDom: StatsDom | null = null;
  private readonly targetDom: TargetDom | null = null;
  private showStats = true;
  private expanded = false;
  private lastMode = '';

  constructor(elements: HudElements) {
    this.el = elements;

    if (this.el.stats !== null && typeof document !== 'undefined') {
      const root = this.el.stats;
      root.textContent = '';

      const head = el('div', 'hud-head');
      const titleWrap = el('div', 'hud-title-wrap');
      const dot = el('span', 'hud-dot');
      const body = el('span', 'hud-body', '启动中…');
      titleWrap.append(dot, body);
      const mode = el('span', 'hud-mode', '待机');
      head.append(titleWrap, mode);

      const sub = el('div', 'hud-sub', '正在初始化宇宙渲染管线');

      const metrics = el('div', 'hud-metrics');
      const m1 = el('div', 'hud-metric');
      const m1Label = el('span', 'hud-metric-label', '高度');
      const m1Val = el('span', 'hud-metric-val', '--');
      m1.append(m1Label, m1Val);

      const m2 = el('div', 'hud-metric');
      const m2Label = el('span', 'hud-metric-label', '速度');
      const m2Val = el('span', 'hud-metric-val', '--');
      m2.append(m2Label, m2Val);

      const m3 = el('div', 'hud-metric');
      const m3Label = el('span', 'hud-metric-label', '太阳');
      const m3Val = el('span', 'hud-metric-val', '--');
      m3.append(m3Label, m3Val);

      metrics.append(m1, m2, m3);

      const alert = el('div', 'hud-alert');
      alert.hidden = true;

      const foot = el('div', 'hud-foot');
      const perf = el('span', 'hud-perf', 'I 隐藏');
      const toggle = el('button', 'hud-toggle', '遥测 ▾');
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', 'false');
      toggle.addEventListener('click', (e) => {
        e.stopPropagation();
        this.expanded = !this.expanded;
        root.toggleAttribute('data-expanded', this.expanded);
        toggle.textContent = this.expanded ? '收起 ▴' : '遥测 ▾';
        toggle.setAttribute('aria-expanded', String(this.expanded));
        toggle.blur();
      });
      foot.append(perf, toggle);

      const telemetry = el('pre', 'hud-telemetry');

      root.append(head, sub, metrics, alert, foot, telemetry);
      this.statsDom = {
        dot,
        body,
        mode,
        sub,
        m1Label,
        m1Val,
        m2Label,
        m2Val,
        m3Label,
        m3Val,
        alert,
        perf,
        toggle,
        telemetry,
      };
    }

    if (this.el.target !== null && typeof document !== 'undefined') {
      const root = this.el.target;
      root.textContent = '';
      const warn = el('div', 'target-warn');
      warn.hidden = true;
      const sight = el('div', 'target-sight');
      sight.hidden = true;
      const nav = el('div', 'target-nav', 'TARGET');
      const meta = el('div', 'target-meta');
      meta.hidden = true;
      root.append(warn, sight, nav, meta);
      this.targetDom = { warn, sight, nav, meta };
    }
  }

  toggleStats(): void {
    this.showStats = !this.showStats;
    if (this.el.stats !== null) this.el.stats.style.display = this.showStats ? '' : 'none';
  }

  update(state: AppState, flight: FlightSnapshot, presetId: string | null): void {
    const swimming = flight.mode === 'swim';
    const diving = (state.water?.eyeDepth ?? 0) > 0;

    if (this.statsDom !== null && this.showStats) {
      const s = state;
      const t = s.tiles;
      const [lat, lon] = latLon(state.locationNormal);
      const modeUpper = flight.mode.toUpperCase();
      const source = s.surface;
      const gpu = s.backend.adapter;
      const gpuName = gpu?.description || [gpu?.vendor, gpu?.architecture].filter(Boolean).join(' / ');
      const origin = !source
        ? '不可登陆'
        : source.observedWeight > 0
          ? `${source.source} · 观测权重 ${(100 * source.observedWeight).toFixed(0)}%`
          : source.provenance === 'derived'
            ? `${source.source} · 测高衍生 0.5°`
            : source.provenance === 'synthetic'
              ? '合成 DEM'
              : '程序化地形';

      this.statsDom.dot.dataset.mode = flight.mode;
      this.statsDom.body.textContent = state.bodyName;
      this.statsDom.mode.dataset.mode = flight.mode;
      this.statsDom.mode.textContent = modeText(flight, diving);

      const rateTag = s.clockRate !== 1 ? ` · 时间 ${s.clockRate}×` : '';
      const biomeTag = s.biomeLabel ? ` · ${s.biomeLabel}` : '';
      const solarOrigin = !source
        ? '不可着陆'
        : source.observedWeight > 0
          ? '星历近似 · 局部测高'
          : source.provenance === 'derived'
            ? '星历近似 · 测高衍生'
            : source.provenance === 'synthetic'
              ? '合成 DEM'
              : '星历近似 · 地表生成';
      this.statsDom.sub.textContent = s.utc && s.sector
        ? `${s.sector.galaxy ?? '太阳系'} · 恒星 ${s.sector.kelvin} K · ${solarOrigin}${biomeTag}${rateTag}`
        : s.sector
          ? `${s.sector.galaxy ?? '星系际空间'} · 恒星 ${s.sector.kelvin} K${biomeTag}${rateTag}`
          : s.utc
            ? `${s.utc.replace('T', ' ').slice(0, 16)} UTC · ${solarOrigin}${biomeTag}${rateTag}`
            : `${origin}${biomeTag} · 时间 ×${s.clockRate}`;

      if (s.water && swimming) {
        this.statsDom.m1Label.textContent = diving ? '下潜' : '水深';
        this.statsDom.m1Val.textContent = diving ? `${fmt(s.water.eyeDepth)} m` : `${fmt(s.water.depth)} m`;
      } else if (s.landable) {
        this.statsDom.m1Label.textContent = '高度';
        this.statsDom.m1Val.textContent = fmtCompactDist(flight.altitudeAboveGround);
      } else {
        this.statsDom.m1Label.textContent = '距中心';
        this.statsDom.m1Val.textContent = rangeLabel(Math.hypot(...state.cameraPos));
      }

      this.statsDom.m2Label.textContent = '速度';
      this.statsDom.m2Val.textContent = fmtSpeed(flight.speed);

      if (s.landable) {
        this.statsDom.m3Label.textContent = '纬度 / 经度';
        this.statsDom.m3Val.textContent = `${lat.toFixed(1)}°, ${lon.toFixed(1)}°`;
      } else {
        this.statsDom.m3Label.textContent = '太阳';
        this.statsDom.m3Val.textContent = `${state.sunElevationDeg.toFixed(1)}°`;
      }

      const alerts: string[] = [];
      if (source?.loading) alerts.push('正在载入 DEM · R 取消');
      else if (source?.missingRegion) alerts.push('DEM 未载入 · R 重试');
      else if (source?.loadError) alerts.push('重载失败 · 已保留原地形 · R 重试');
      if (s.sector?.boundary?.warning) {
        alerts.push(
          `边界余量 ${rangeLabel(s.sector.boundary.distanceLY * LY)} · 外向限速 ${(s.sector.boundary.speedFactor * 100).toFixed(1)}%`,
        );
      } else if (s.water && !swimming && flight.altitudeAboveGround - s.water.depth < 1000) {
        alerts.push(`下方水域深度 ${fmt(s.water.depth)} m`);
      }
      this.statsDom.alert.hidden = alerts.length === 0;
      if (alerts.length > 0) this.statsDom.alert.textContent = alerts.join(' · ');

      const fps = s.frameTimeMs.p50 > 0.1 ? Math.min(999, Math.round(1000 / s.frameTimeMs.p50)) : 0;
      this.statsDom.perf.textContent =
        fps > 0
          ? `${s.backend.actual.toUpperCase()} · ${fps} FPS · I 隐藏`
          : `${s.backend.actual.toUpperCase()} · I 隐藏`;

      if (this.expanded) {
        const lines = [
          `扎啤宇宙 · ${state.bodyName}`,
          ...(s.sector
            ? [`${s.sector.galaxy ?? '星系际空间'} · 参考恒星 ${s.sector.kelvin} K · 近星缓存 ${s.sector.stars}`]
            : []),
          ...(s.utc
            ? [`${s.utc.replace('T', ' ').slice(0, 19)} UTC · ${s.clockRate}× · 近似星历`]
            : [`仿真时间 ×${s.clockRate}`]),
          `${origin}${s.biomeLabel ? ' · ' + s.biomeLabel : ''}${s.utc && source ? ' · 材质合成' : ''}`,
          `视角 / 模式  ${presetId ?? '自由'} · ${modeText(flight, diving)}${flight.grounded ? ' / 接地' : ''}`,
          ...(s.landable
            ? [
                `经纬坐标     ${lat.toFixed(2)}° / ${lon.toFixed(2)}°`,
                `离地 / 半径  ${fmt(flight.altitudeAboveGround)} m AGL · ${fmt(state.altitude)} m R`,
              ]
            : [`距中心       ${rangeLabel(Math.hypot(...state.cameraPos))}`]),
          ...(s.water && swimming
            ? [`水深 / 下潜  ${fmt(s.water.depth)} m · ${fmt(s.water.eyeDepth)} m`]
            : s.water && flight.altitudeAboveGround - s.water.depth < 1000
              ? [`下方水深     ${fmt(s.water.depth)} m`]
              : []),
          `飞行速度     ${flight.speed > 9.46e11 ? (flight.speed / LY).toFixed(4) + ' ly/s' : fmt(flight.speed) + ' m/s'}  ×${flight.speedScale.toFixed(2)}`,
          ...(s.landable
            ? [`脚下高程     ${fmt(flight.groundHeight)} m · L${flight.groundLevel} ${flight.groundKey ?? '-'}`]
            : []),
          `太阳高度     ${state.sunElevationDeg.toFixed(1)}° · t=${state.simTime.toFixed(0)} s`,
          `渲染设备     ${s.backend.actual.toUpperCase()} · ${gpuName || '设备信息不可用'}`,
          ...(s.landable
            ? [
                `地形瓦片     渲染 ${t.renderTiles} · 目标 ${t.desiredLeaves} · 缓存 ${t.cacheEntries}`,
                `异步队列     运行 ${t.running} · 排队 ${t.queued} · 待定 ${t.pending}`,
              ]
            : []),
          `显存 / 绘制  ${(s.gpuBytes / 1048576).toFixed(1)} MiB · ${s.drawCalls} 批次 · ${s.triangles} 三角面`,
          `帧耗时       p50 ${s.frameTimeMs.p50.toFixed(2)} · p95 ${s.frameTimeMs.p95.toFixed(2)} ms`,
          `GPU 耗时     ${s.gpuFrameMs > 0 ? s.gpuFrameMs.toFixed(2) + ' ms' : '当前后端不支持'}`,
          `着色调试     ${s.debugMode} · 1/2/3 切换`,
        ];
        this.statsDom.telemetry.textContent = lines.join('\n');
      }
    }

    const modeKey = `${flight.mode}|${state.mouseMode}|${diving}|${state.water?.surfacing}|${state.sector?.drive}`;
    if (this.el.help !== null && this.lastMode !== modeKey) {
      this.lastMode = modeKey;
      this.renderHelp(state, flight, swimming, diving);
    }

    if (this.focus) {
      const f = state.inspection;
      this.focus.hidden = !f;
      if (f) {
        if (f.kind === 'subject') {
          this.focus.classList.toggle('locked', !!f.hasCloseup);
          this.focus.style.left = `${100 * f.x}%`;
          this.focus.style.top = `${100 * f.y}%`;
          this.focus.dataset.hint =
            `${f.name}   ${rangeLabel(f.distance)}` +
            (f.trait ? `\n${f.trait}` : '') +
            `\n${f.hasCloseup ? 'X  更新特写记录' : 'X  拍摄特写并收录'}`;
        } else {
          const locked = state.target.id === f.targetId;
          this.focus.classList.toggle('locked', locked);
          this.focus.style.left = `${100 * f.x}%`;
          this.focus.style.top = `${100 * f.y}%`;
          this.focus.dataset.hint =
            `${f.name}   ${rangeLabel(f.distance)}\n` +
            (locked ? '已选定' : f.remote ? 'X  选择此星系的行星 b' : 'X  选择此天体');
        }
      }
    }

    if (this.el.target !== null && this.targetDom !== null) {
      const { sight, target, cruise } = state;
      const sector = state.sector;
      const crossing = !!sector && sector.routeLength > 120000 * LY && target.distance > 100 * LY;
      this.el.target.toggleAttribute('data-crossing', crossing);
      if (crossing) {
        const ratio = Math.max(0, Math.min(1, 1 - target.distance / sector.routeLength));
        this.el.target.style.setProperty('--traveled', `${ratio * 100}%`);
        this.el.target.style.setProperty('--traveled-ratio', String(ratio));
      }

      const warnLines: string[] = [];
      if (state.landingRefusal === 'gasgiant') warnLines.push('已到云顶外缘 · 无固体表面，无法着陆');
      else if (state.landingRefusal === 'star') warnLines.push('已到恒星接近极限 · 无法着陆');
      if (sector?.boundary?.warning) {
        warnLines.push(
          `宇宙边界警告 · 最近边界余量 ${rangeLabel(sector.boundary.distanceLY * LY)} · 法向外向速度上限 ${(sector.boundary.speedFactor * 100).toFixed(1)}%`,
        );
      }
      this.targetDom.warn.hidden = warnLines.length === 0;
      if (warnLines.length > 0) this.targetDom.warn.textContent = warnLines.join('\n');

      const destination = sector?.goalGalaxy ? `${sector.goalGalaxy} · ` : '';
      const drivePrefix = sector?.drive ? '星际飞行 · ' : '';
      const nav = `${cruise ?? '导航'} ${destination}${target.name} · ${rangeLabel(target.distance)}`;
      const first = sight[0];

      if (first) {
        const note = first.marker ? ' · 远景标记' : '';
        if (sight.length === 1 && first.name === target.name) {
          this.targetDom.sight.hidden = true;
          this.targetDom.nav.textContent = `${drivePrefix}已对准 · ${nav}${note}`;
        } else {
          this.targetDom.sight.hidden = false;
          this.targetDom.sight.textContent = `视线 ${sight.map((item) => item.name).join(' / ')}${note}`;
          this.targetDom.nav.textContent = `${drivePrefix}${nav}`;
        }
      } else {
        this.targetDom.sight.hidden = true;
        this.targetDom.nav.textContent = `${drivePrefix}${nav}`;
      }

      if (crossing) {
        this.targetDom.meta.hidden = false;
        this.targetDom.meta.textContent = `${sector.galaxy ?? '星系际空间'} · G 对准 · K 查看航线 · P 中断巡航`;
      } else if (sector) {
        const bodies = sector.targets;
        const index = bodies.findIndex((b) => b.id === target.id);
        const selected = index >= 0 ? bodies[index] : undefined;
        if (selected) {
          this.targetDom.meta.hidden = false;
          this.targetDom.meta.textContent =
            `${selected.type} · ${selected.landable ? '可着陆' : '不可着陆'} · G 对准 · P 巡航 · V 切换 ${index + 1}/${bodies.length} · M 目录 · J 望远镜` +
            (sector.zoom > 1 ? ` ×${sector.zoom.toFixed(1)}` : '');
        } else {
          this.targetDom.meta.hidden = false;
          this.targetDom.meta.textContent = 'G 对准 · P 巡航 · H 平视 · T 时间';
        }
      } else {
        this.targetDom.meta.hidden = false;
        this.targetDom.meta.textContent = 'G 对准 · P 巡航 · H 平视 · T 时间';
      }
    }
  }

  private renderHelp(state: AppState, flight: FlightSnapshot, swimming: boolean, diving: boolean): void {
    const host = this.el.help;
    if (host === null || typeof document === 'undefined') return;
    host.textContent = '';

    const groups: HelpChip[][] = [];

    const mouseChip: HelpChip =
      state.mouseMode === 'locked'
        ? { key: 'Esc', label: '释放鼠标' }
        : state.mouseMode === 'drag'
          ? { label: '左键拖动转向 · 单击锁定' }
          : { label: '单击锁定鼠标' };
    groups.push([mouseChip]);

    if (swimming) {
      if (state.water?.surfacing) {
        groups.push([{ label: '正在上浮起飞' }, { key: 'C', label: '取消' }]);
      } else {
        groups.push([
          { key: 'WASD', label: diving ? '潜泳' : '游泳' },
          { prefix: '按住 ', key: 'C', label: ' 下潜' },
          { key: 'Space', label: '上浮' },
          { key: 'F', label: '起飞' },
          { key: 'Shift', label: '加速' },
        ]);
      }
    } else if (flight.mode === 'walk') {
      groups.push([
        { key: 'WASD', label: '行走' },
        { key: 'Space', label: '跳跃' },
        { key: 'C', label: '蹲低' },
        { key: 'Shift', label: '疾跑' },
        { key: 'F', label: '起飞' },
        { key: 'H', label: '平视' },
      ]);
    } else {
      groups.push([
        { key: 'WASD', label: '飞行' },
        { key: 'Space/C', label: '升降' },
        { key: 'Shift', label: '加速' },
        { key: '滚轮', label: '调速' },
        { key: 'Q/E', label: '转向' },
      ]);
    }

    if (flight.mode === 'fly' && state.sector) {
      groups.push([
        { key: 'G', label: '对准' },
        { key: 'P', label: '巡航' },
        { key: 'V', label: '切目标' },
        { key: '右键/L', label: '检视' },
        { key: 'J', label: '望远镜' },
        { key: 'B', label: '母星' },
        { key: 'Z', label: state.sector.drive ? '关闭星际' : '星际飞行' },
        { key: 'H', label: '平视' },
        { key: 'T', label: '时间' },
      ]);
    } else if (flight.mode === 'fly') {
      groups.push([
        { key: 'G', label: '对准' },
        { key: 'P', label: '巡航' },
        { key: '右键/L', label: '检视' },
        { key: 'H', label: '平视' },
        { key: 'T', label: '时间' },
        { key: 'N', label: '静音' },
      ]);
    } else {
      const exploreChips: HelpChip[] = [];
      if (state.sector) {
        exploreChips.push({ key: 'M', label: '目录' }, { key: 'K', label: '星图' });
      }
      exploreChips.push(
        { key: 'Y', label: '扫描' },
        { key: 'T', label: '时间' },
        { key: 'N', label: '静音' },
      );
      groups.push(exploreChips);
    }

    groups.push([
      { key: 'I', label: '仪表' },
      { key: 'F2', label: '净屏' },
      {
        key: ',',
        label: '全部键位',
        ...(this.el.onOpenKeybindings ? { onClick: this.el.onOpenKeybindings } : {}),
      },
    ]);
    groups.forEach((group, groupIdx) => {
      if (groupIdx > 0) host.append(el('span', 'help-sep'));
      for (const chip of group) {
        if (chip.onClick) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'help-key-btn';
          if (chip.prefix) btn.append(document.createTextNode(chip.prefix));
          if (chip.key) btn.append(el('kbd', undefined, chip.key));
          btn.append(document.createTextNode(chip.label));
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            btn.blur();
            chip.onClick?.();
          });
          host.append(btn);
        } else {
          const item = el('span', 'help-item');
          if (chip.prefix) item.append(document.createTextNode(chip.prefix));
          if (chip.key) item.append(el('kbd', undefined, chip.key));
          item.append(document.createTextNode(chip.label));
          host.append(item);
        }
      }
    });
  }

  setBanner(text: string | null): void {
    if (this.el.banner === null) return;
    if (text === null || text === '') {
      this.el.banner.style.display = 'none';
    } else {
      this.el.banner.style.display = 'block';
      this.el.banner.textContent = text;
    }
  }
}
