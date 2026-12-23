/**
 * 飞行 / 步行 / 游泳状态机。
 *
 * 不变量：
 *  - 逻辑位置与速度始终是行星固定系中的双精度量（米）；
 *  - 切换模式时保留航向，按实际支撑面约束眼高；
 *  - 步行时脚底严格贴合「当前渲染瓦片」的网格高度，不悬空、不穿地；
 *  - 重力方向是参考面的 −up，坡度超过阈值时禁止继续上坡。
 *
 * 相机位置表示眼睛。步行高度和净空都沿局部大地法线测量。
 */

import {
  QUAT_IDENTITY,
  quatFromAxisAngle,
  quatMultiply,
  quatNormalize,
  quatRotate,
  type Quat,
} from '../core/quat.ts';
import {
  type Vec3,
  add,
  addScaled,
  cross,
  dot,
  length,
  normalize,
  scale,
} from '../core/vec3.ts';
import type { GroundHeight } from '../planet/collision.ts';
import { type BodyShape, surfaceCoordinates, surfacePoint } from '../planet/shape.ts';
import type { Motion } from '../universe/system.ts';

export type FlightMode = 'fly' | 'walk' | 'swim';

const FLOAT_EYE = 0.32;
const BOTTOM_CLEARANCE = 0.6;
export interface WaterState {
  readonly depth: number;       // Surface to bed, in metres
  readonly eyeDepth: number;    // Zero on or above the surface
  readonly surfacing: boolean;
}

export interface FlightIntent {
  /** -1..1：前后（沿视线）、左右、上下。 */
  forward: number;
  right: number;
  up: number;
  /** A second press may occur between two simulation frames. */
  descendPressed?: boolean;
  /** 弧度/秒。 */
  yawRate: number;
  pitchRate: number;
  boost: boolean;
  /** 单帧脉冲：步行时起飞。 */
  toggleMode: boolean;
  /** 单帧脉冲：跳跃。 */
  jump: boolean;
}

export const EMPTY_INTENT: FlightIntent = {
  forward: 0,
  right: 0,
  up: 0,
  yawRate: 0,
  pitchRate: 0,
  boost: false,
  toggleMode: false,
  jump: false,
};

export interface FlightConfig {
  readonly bodyRadius: number;
  readonly shape?: BodyShape;
  readonly landable?: boolean;
  /** Height above the reference surface where full horizon assistance starts. */
  readonly horizonHeight?: number;
  /** Signed height above the reference surface. Omit on dry worlds. */
  readonly seaLevel?: number;
  readonly surfaceGravity: number;
  readonly eyeHeight: number;
  readonly walkSpeed: number;
  readonly sprintSpeed: number;
  readonly jumpSpeed: number;
  readonly maxSlopeDeg: number;
  readonly flySpeedFactor: number;
  readonly flyMinSpeed: number;
  readonly flyMaxSpeed: number;
  readonly flyBoostFactor: number;
  readonly flyResponse: number;
  readonly walkResponse: number;
  /** 飞行时离地最小净空（米）。 */
  readonly minClearance: number;
  /** 步行贴地允许的最大下落速率（米/秒）；超过则视为走下悬崖、进入自由落体。 */
  readonly stickRate: number;
}

export const DEFAULT_FLIGHT_CONFIG: FlightConfig = {
  bodyRadius: 6_371_000,
  surfaceGravity: 9.81,
  eyeHeight: 1.7,
  walkSpeed: 1.8,
  sprintSpeed: 9,
  jumpSpeed: 4.5,
  maxSlopeDeg: 48,
  flySpeedFactor: 0.6,
  flyMinSpeed: 1.5,
  flyMaxSpeed: 2_000_000,
  flyBoostFactor: 10,
  flyResponse: 4,
  walkResponse: 12,
  minClearance: 0.4,
  stickRate: 12,
};

export interface FlightGround {
  walkStep?(eye:Vec3,up:Vec3,delta:Vec3,eyeHeight:number):Vec3;
  heightAt(dir: Vec3): GroundHeight;
  gradientVector(dir: Vec3, step?: number): Vec3;
}

export interface FlightSnapshot {
  readonly mode: FlightMode;
  readonly water: WaterState | null;
  readonly position: Vec3;
  readonly orientation: Quat;
  readonly velocity: Vec3;
  readonly grounded: boolean;
  readonly altitudeAboveGround: number;
  readonly groundHeight: number;
  readonly groundKey: string | null;
  readonly groundLevel: number;
  readonly speed: number;
  readonly speedScale: number;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export class FlightModel {
  private cfg: FlightConfig;
  private shape: BodyShape;
  private readonly sampler: FlightGround;
  private modeValue: FlightMode = 'fly';
  private positionValue: Vec3 = [0, 0, 0];
  private orientationValue: Quat = QUAT_IDENTITY;
  private velocityValue: Vec3 = [0, 0, 0];
  private groundedValue = false;
  private verticalSpeed = 0;
  private feetHeight = 0;
  private heading: Vec3 = [1, 0, 0];
  private pitch = 0;
  private speedScaleValue = 1;
  private splashBrake = 0;
  private crouch = 0;
  private surfacing = false;
  private ground: GroundHeight = { height: 0, key: null, level: -1 };

  constructor(cfg: FlightConfig, ground: FlightGround) {
    this.cfg = cfg;
    this.shape = cfg.shape ?? { kind: 'sphere', radius: cfg.bodyRadius };
    this.sampler = ground;
  }

  get mode(): FlightMode {
    return this.modeValue;
  }
  get position(): Vec3 {
    return this.positionValue;
  }
  get orientation(): Quat {
    return this.orientationValue;
  }
  get velocity(): Vec3 {
    return this.velocityValue;
  }
  get speedScale(): number {
    return this.speedScaleValue;
  }

  /** Same axes in ordinary and accelerated interstellar flight. */
  flightAxes(intent: FlightIntent, up=surfaceCoordinates(this.shape,this.positionValue).dir): Vec3 {
    const viewMotion=quatRotate(this.orientationValue,[intent.right,0,-intent.forward]);
    return addScaled(viewMotion,up,intent.up);
  }

  setSpeedScale(v: number): void {
    this.speedScaleValue = clamp(v, 0.01, 1000);
  }

  /**
   * 切换所环绕的天体（M3-A.5）。
   *
   * 只改「半径 / 重力 / 允许登陆」这类天体属性，**不动位置与朝向**：
   * 跨天体切换时调用方先把位姿换算到新天体的固定系，再调用本方法，
   * 因此玩家感受不到任何传送。
   */
  setBodyConfig(partial: Partial<FlightConfig>): void {
    this.cfg = { ...this.cfg, ...partial };
    this.shape = this.cfg.shape ?? { kind: 'sphere', radius: this.cfg.bodyRadius };
    if (this.cfg.landable === false || (this.modeValue === 'swim' && this.cfg.seaLevel === undefined)) {
      this.surfacing = false;
      this.splashBrake = this.crouch = 0;
      this.modeValue = 'fly';
      this.groundedValue = false;
    }
  }

  /** 当前天体配置（只读副本，供 HUD/测试核对）。 */
  get config(): FlightConfig {
    return this.cfg;
  }

  /** 直接设置位姿（仅用于固定镜头；正常游玩不要调用）。 */
  setPose(position: Vec3, forward: Vec3, up: Vec3, mode: FlightMode = 'fly'): void {
    this.speedScaleValue = 1;
    this.setMotion({ position, orientation: lookRotation(normalize(forward), normalize(up)), velocity: [0, 0, 0] });
    if (mode === 'swim' && this.cfg.seaLevel !== undefined) {
      this.enterWater(surfaceCoordinates(this.shape, position).dir, false);
    } else if (mode === 'walk' && this.cfg.landable !== false) {
      this.modeValue = 'walk';
      this.walkHeading(surfaceCoordinates(this.shape, position).dir);
    }
  }

  /** 跨天体飞行换系。已换算到目标固连系的位姿、速度原样接收，保留玩家倍率。 */
  setMotion(motion: Motion): void {
    const { dir, height } = surfaceCoordinates(this.shape, motion.position);
    this.modeValue = 'fly';
    this.surfacing = false;
    this.splashBrake = this.crouch = 0;
    this.positionValue = motion.position;
    this.orientationValue = motion.orientation;
    this.velocityValue = motion.velocity;
    this.verticalSpeed = 0;
    this.feetHeight = height - this.cfg.eyeHeight;
    this.ground = this.groundOf(dir);
    this.groundedValue = false;
  }

  /** 仅转动视线，不重置速度、倍率、起跳或步行状态。 */
  lookAt(forward: Vec3, up: Vec3): void {
    this.orientationValue = lookRotation(normalize(forward), normalize(up));
    if (this.modeValue !== 'fly') this.walkHeading(surfaceCoordinates(this.shape, this.positionValue).dir,true);
  }

  /** Point parallel to the local reference surface, including from a vertical view. */
  levelView(): void {
    const {dir}=surfaceCoordinates(this.shape,this.positionValue);
    const fwd=quatRotate(this.orientationValue,[0,0,-1]);
    let tangent=addScaled(fwd,dir,-dot(fwd,dir));
    if (length(tangent)<1e-5) tangent=cross(dir,quatRotate(this.orientationValue,[1,0,0]));
    this.lookAt(tangent,dir);
  }

  snapshot(): FlightSnapshot {
    const height = length(this.positionValue) > 0
      ? surfaceCoordinates(this.shape, this.positionValue).height : -this.cfg.bodyRadius;
    const sea = this.cfg.seaLevel;
    return {
      mode: this.modeValue,
      water: sea !== undefined && this.ground.height < sea ? {
        depth: sea - this.ground.height,
        eyeDepth: Math.max(0, sea - height),
        surfacing: this.surfacing,
      } : null,
      position: this.positionValue,
      orientation: this.orientationValue,
      velocity: this.velocityValue,
      grounded: this.groundedValue,
      altitudeAboveGround: height - this.ground.height,
      groundHeight: this.ground.height,
      groundKey: this.ground.key,
      groundLevel: this.ground.level,
      speed: length(this.velocityValue),
      speedScale: this.speedScaleValue,
    };
  }

  update(dt: number, intent: FlightIntent, guidance?: Vec3, constrainVelocity?: (velocity: Vec3) => Vec3): void {
    if (dt <= 0) return;
    if (this.modeValue === 'fly') this.updateFly(dt, intent, guidance, constrainVelocity);
    else if (this.modeValue === 'swim') this.updateSwim(dt, intent);
    else this.updateWalk(dt, intent);
  }

  private groundOf(dir: Vec3): GroundHeight {
    if (this.cfg.landable === false) return { height: 0, key: null, level: -1, ready: false };
    return this.sampler.heightAt(dir);
  }

  /** 瓦片选择或数据代切换后的同帧校正。飞行时只保证净空，不由异步回调触发着陆。 */
  refreshGround(): void {
    if (this.cfg.landable === false) return;
    const { dir, height } = surfaceCoordinates(this.shape, this.positionValue);
    this.ground = this.groundOf(dir);
    const floor = this.ground.height;
    const sea = this.cfg.seaLevel;
    if (sea !== undefined) {
      if (this.modeValue === 'swim') {
        this.resolveSwim(dir, height);
        return;
      }
      // A restored underwater position must retain its depth, even on a DEM reload.
      if (this.deepEnough(this.ground) && height < sea + FLOAT_EYE - 1e-5 && this.ground.ready !== false) {
        this.enterWater(dir, false);
        this.resolveSwim(dir, height);
        return;
      }
    }
    if (this.modeValue === 'walk') {
      if (this.groundedValue || this.feetHeight < floor) {
        this.feetHeight = floor;
        this.verticalSpeed = 0;
        this.groundedValue = this.ground.ready !== false;
        this.positionValue = surfacePoint(this.shape, dir, this.walkEye());
      }
    } else if (height < floor + this.cfg.minClearance) {
      this.positionValue = surfacePoint(this.shape, dir, floor + this.cfg.minClearance);
    }
  }

  private updateFly(dt: number, intent: FlightIntent, guidance?: Vec3, constrainVelocity?: (velocity: Vec3) => Vec3): void {
    const { dir, height } = surfaceCoordinates(this.shape, this.positionValue);
    const limit=this.cfg.horizonHeight ?? 100_000;
    const t=limit>0 ? clamp(2-height/limit,0,1) : 0;
    const assist=t*t*(3-2*t);
    const yaw=intent.yawRate*dt;
    let pitch=intent.pitchRate*dt;
    if (yaw!==0) {
      const localYaw=quatFromAxisAngle([0,1,0],yaw*(1-assist));
      this.orientationValue=quatNormalize(quatMultiply(quatFromAxisAngle(dir,yaw*assist),
        quatMultiply(this.orientationValue,localYaw)));
    }
    if (pitch!==0) {
      if (assist===1) {
        const elevation=Math.asin(clamp(dot(dir,quatRotate(this.orientationValue,[0,0,-1])),-1,1));
        // Allow exact nadir from orbit, but don't flip through a pole on mouse input.
        const cap=Math.max(Math.abs(elevation),Math.PI/2-0.005);
        pitch=clamp(elevation+pitch,-cap,cap)-elevation;
      }
      this.orientationValue=quatNormalize(quatMultiply(this.orientationValue,quatFromAxisAngle([1,0,0],pitch)));
    }

    this.ground = this.groundOf(dir);
    const support = Math.max(this.ground.safetyHeight ?? this.ground.height, this.cfg.seaLevel ?? -Infinity);
    const alt = Math.max(0, height - support);
    const base = clamp(
      alt * this.cfg.flySpeedFactor,
      this.cfg.flyMinSpeed,
      this.cfg.flyMaxSpeed,
    );
    const speed = base * this.speedScaleValue * (intent.boost ? this.cfg.flyBoostFactor : 1);
    const fwd = quatRotate(this.orientationValue, [0, 0, -1]);
    const right = quatRotate(this.orientationValue, [1, 0, 0]);
    const cameraUp = quatRotate(this.orientationValue, [0, 1, 0]);
    const desired: Vec3 = guidance ?? scale(this.flightAxes(intent,dir),speed);
    const current=constrainVelocity?.(this.velocityValue)??this.velocityValue;
    const limitedDesired=constrainVelocity?.(desired)??desired;
    const a = 1 - Math.exp(-this.cfg.flyResponse * dt);
    this.velocityValue = [
      current[0] + (limitedDesired[0] - current[0]) * a,
      current[1] + (limitedDesired[1] - current[1]) * a,
      current[2] + (limitedDesired[2] - current[2]) * a,
    ];

    const candidate = this.flyStep(dt);

    // 防穿地。进入步行前就按眼高制动，避免原先 0.4 → 1.7 m 的单帧弹起。
    const end = surfaceCoordinates(this.shape, candidate);
    const target = this.groundOf(end.dir);
    const vr = dot(this.velocityValue, end.dir);
    const descending = vr < -1e-7 && intent.up <= 0 && this.cfg.landable !== false;
    const clearance = descending ? Math.max(this.cfg.eyeHeight, this.cfg.minClearance) : this.cfg.minClearance;
    let floor = target.height + clearance;
    // 遇到尚未到齐的陡峭边缘，在原地制动，避免横飞进入另一块粗网格时突然向上弹。
    if (target.ready === false && floor - height > Math.max(this.cfg.eyeHeight, length(this.velocityValue) * dt)) {
      this.velocityValue = [0, 0, 0];
      return;
    }
    if (target.brakingHeight && end.height < height) {
      const limit = Math.max(target.safetyHeight ?? target.height, target.brakingHeight(end.height - clearance));
      // 只限制本步下降量。预测不向上推相机，也不改动实际地面高程。
      floor = Math.max(floor, Math.min(height, limit + clearance));
    }
    this.positionValue = candidate;
    if (assist>0) {
      // Roll only. Dot with the local geodetic normal defines the horizon,
      // independent of terrain slope. At zenith/nadir retain the prior heading.
      const rightTilt=dot(right,end.dir);
      const upTilt=dot(cameraUp,end.dir);
      const projection=Math.hypot(rightTilt,upTilt);
      if (projection>1e-6) {
        const roll=Math.atan2(rightTilt,upTilt);
        const gain=1-Math.exp(-12*dt*assist*Math.min(1,projection*32));
        this.orientationValue=quatNormalize(quatMultiply(
          quatFromAxisAngle(fwd,roll*gain),this.orientationValue));
      }
    }
    this.ground = target;
    const sea = this.cfg.seaLevel;
    if (sea !== undefined && this.deepEnough(target) && end.height <= sea + FLOAT_EYE && vr <= 0) {
      // Catch a fast splash at the surface before either the bed or a coarse parent can land us.
      this.enterWater(end.dir, intent.up < 0);
      this.resolveSwim(end.dir, height >= sea ? sea + FLOAT_EYE : end.height);
      return;
    }
    if (end.height < floor) {
      this.positionValue = surfacePoint(this.shape, end.dir, floor);
      if (vr < 0) this.velocityValue = addScaled(this.velocityValue, end.dir, -vr);
      if (descending && this.ground.ready !== false) this.land(end.dir);
    }
  }

  private orientAtSurface(up: Vec3, dt: number, intent: FlightIntent): void {

    // 航向重新正交化，避免球面移动后累积漂移。
    this.heading = normalize([
      this.heading[0] - up[0] * dot(this.heading, up),
      this.heading[1] - up[1] * dot(this.heading, up),
      this.heading[2] - up[2] * dot(this.heading, up),
    ]);
    if (length(this.heading) < 1e-6) {
      this.heading = normalize(cross(up, Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
    }
    if (intent.yawRate !== 0) {
      // Both modes rotate about camera up with positive yaw to the left.
      this.heading = quatRotate(quatFromAxisAngle(up, intent.yawRate * dt), this.heading);
    }
    // Heading is stored separately so even a zenith observation has a
    // stable right vector. Stop at the pole instead of flipping over.
    this.pitch = clamp(this.pitch + intent.pitchRate * dt, -Math.PI/2, Math.PI/2);

    const hp: Vec3 = [
      this.heading[0] * Math.cos(this.pitch) + up[0] * Math.sin(this.pitch),
      this.heading[1] * Math.cos(this.pitch) + up[1] * Math.sin(this.pitch),
      this.heading[2] * Math.cos(this.pitch) + up[2] * Math.sin(this.pitch),
    ];
    const camUp: Vec3 = [
      up[0] * Math.cos(this.pitch) - this.heading[0] * Math.sin(this.pitch),
      up[1] * Math.cos(this.pitch) - this.heading[1] * Math.sin(this.pitch),
      up[2] * Math.cos(this.pitch) - this.heading[2] * Math.sin(this.pitch),
    ];
    this.orientationValue = lookRotation(hp, camUp);

  }

  private walkEye(): number {
    const standing=this.feetHeight+this.cfg.eyeHeight;
    // In the shallows keep the eye above water until buoyancy takes over.
    const surface=(this.cfg.seaLevel ?? -Infinity)+FLOAT_EYE;
    return Math.max(standing-this.crouch,Math.min(standing,surface));
  }

  private updateWalk(dt: number, intent: FlightIntent): void {
    const { dir } = surfaceCoordinates(this.shape, this.positionValue);
    this.orientAtSurface(dir, dt, intent);
    const up = dir;
    // 切平面移动，按坡度限制上坡
    const right = normalize(cross(this.heading, up));
    const speed = intent.boost ? this.cfg.sprintSpeed : this.cfg.walkSpeed;
    let desired: Vec3 = [
      (this.heading[0] * intent.forward + right[0] * intent.right) * speed,
      (this.heading[1] * intent.forward + right[1] * intent.right) * speed,
      (this.heading[2] * intent.forward + right[2] * intent.right) * speed,
    ];
    const grad = this.sampler.gradientVector(dir);
    const slope = length(grad);
    const maxSlope = Math.tan((this.cfg.maxSlopeDeg * Math.PI) / 180);
    if (slope > maxSlope) {
      const uphill = scale(grad, 1 / slope);
      const along = dot(desired, uphill);
      if (along > 0) desired = [desired[0] - uphill[0] * along, desired[1] - uphill[1] * along, desired[2] - uphill[2] * along];
    }
    const a = 1 - Math.exp(-this.cfg.walkResponse * dt);
    this.velocityValue = [
      this.velocityValue[0] + (desired[0] - this.velocityValue[0]) * a,
      this.velocityValue[1] + (desired[1] - this.velocityValue[1]) * a,
      this.velocityValue[2] + (desired[2] - this.velocityValue[2]) * a,
    ];

    // 水平积分后重新投影到参考面，再处理竖直方向。
    const step=scale(this.velocityValue,dt);
    const moved=this.sampler.walkStep?.(this.positionValue,up,step,this.walkEye()-this.feetHeight) ?? add(this.positionValue,step);
    const dir2 = surfaceCoordinates(this.shape, moved).dir;
    const target = this.groundOf(dir2);
    const targetFeet = target.height;
    // 未到齐的邻瓦片不应把玩家托上高台，等待细化时允许继续转身或起飞。
    const permittedRise = Math.max(0.25, maxSlope * length(this.velocityValue) * dt);
    if (target.ready === false && targetFeet - this.feetHeight > permittedRise) {
      this.velocityValue = [0, 0, 0];
      if (intent.toggleMode) this.takeOff(dir);
      return;
    }
    this.ground = target;

    if (this.groundedValue) {
      const dropRate = (this.feetHeight - targetFeet) / Math.max(dt, 1e-6);
      if (intent.jump) {
        this.verticalSpeed = this.cfg.jumpSpeed;
        this.groundedValue = false;
      } else if (dropRate > this.cfg.stickRate) {
        this.groundedValue = false;
        this.verticalSpeed = 0;
      } else {
        this.feetHeight = targetFeet;
        this.verticalSpeed = 0;
        this.groundedValue = this.ground.ready !== false;
      }
    }
    if (!this.groundedValue) {
      // 常加速度解析步进，避免起跳后每帧重复累加一次竖直速度。
      this.feetHeight += (this.verticalSpeed - 0.5 * this.cfg.surfaceGravity * dt) * dt;
      this.verticalSpeed -= this.cfg.surfaceGravity * dt;
      if (this.feetHeight <= targetFeet) {
        this.feetHeight = targetFeet;
        this.verticalSpeed = 0;
        this.groundedValue = this.ground.ready !== false;
      }
    }

    const lower=intent.up<0 && this.groundedValue ? Math.max(0,this.cfg.eyeHeight-1.05) : 0;
    this.crouch+=clamp(lower-this.crouch,-dt*3,dt*3);
    this.positionValue = surfacePoint(this.shape, dir2, this.walkEye());

    const sea = this.cfg.seaLevel;
    if (sea !== undefined && this.deepEnough(target) && this.feetHeight + this.cfg.eyeHeight <= sea + FLOAT_EYE) {
      this.enterWater(dir2, intent.up < 0);
      this.resolveSwim(dir2, sea + FLOAT_EYE);
    }
    if (intent.toggleMode) this.takeOff(dir2);
  }

  private deepEnough(ground: GroundHeight): boolean {
    const sea = this.cfg.seaLevel;
    return sea !== undefined && sea - (ground.safetyHeight ?? ground.height) >= this.cfg.eyeHeight - FLOAT_EYE;
  }

  private enterWater(dir: Vec3, descending: boolean): void {
    this.modeValue = 'swim';
    this.groundedValue = this.surfacing = false;
    this.crouch = 0;
    this.splashBrake = descending ? 0.25 : 0;
    this.verticalSpeed = 0;
    this.velocityValue = [0, 0, 0];
    this.walkHeading(dir);
  }

  private resolveSwim(dir: Vec3, height: number): void {
    const sea = this.cfg.seaLevel!;
    const bed = this.ground.height;
    // Use a small hysteresis band so changing LOD on a beach doesn't toggle modes.
    if (this.ground.ready !== false && sea - bed <= this.cfg.eyeHeight - FLOAT_EYE - 0.14) {
      this.land(dir);
      this.positionValue = surfacePoint(this.shape, dir, bed + this.cfg.eyeHeight);
      if (this.surfacing) this.takeOff(dir);
      return;
    }
    const safe = Math.max(bed, this.ground.safetyHeight ?? bed);
    const freeboard = sea + FLOAT_EYE;
    const y = Math.max(safe + BOTTOM_CLEARANCE, Math.min(height, freeboard));
    this.positionValue = surfacePoint(this.shape, dir, y);
    if (y >= freeboard && this.surfacing) this.takeOff(dir);
  }

  private updateSwim(dt: number, intent: FlightIntent): void {
    const { dir, height } = surfaceCoordinates(this.shape, this.positionValue);
    this.orientAtSurface(dir, dt, intent);
    const sea = this.cfg.seaLevel!;
    if (intent.up >= 0 || intent.descendPressed) this.splashBrake = 0;
    const diving = intent.up < 0 && this.splashBrake <= 0;
    this.splashBrake = Math.max(0,this.splashBrake-dt);
    if (diving) this.surfacing = false;
    if (intent.toggleMode) {
      this.surfacing = true;
    }

    const lateral = addScaled(scale(this.heading, intent.forward), cross(this.heading, dir), intent.right);
    const speed = intent.boost ? 7 : 2.4;
    const desired = scale(lateral, speed / Math.max(1, length(lateral)));
    const response = 1 - Math.exp(-5 * dt);
    const horizontal = addScaled(this.velocityValue, dir, -dot(this.velocityValue, dir));
    this.velocityValue = add(scale(horizontal, 1 - response), scale(desired, response));
    const next = surfaceCoordinates(this.shape, addScaled(this.positionValue, this.velocityValue, dt)).dir;
    const target = this.groundOf(next);
    const blocked = target.ready === false && target.height > height - BOTTOM_CLEARANCE;
    if (!blocked) this.ground = target;

    // Neutral buoyancy at depth, return to a stable eye height near the surface.
    const rise = this.surfacing ? clamp((sea - height) * 1.8, 5, 45)
      : diving ? -speed : intent.up > 0 ? speed : height > sea - 0.18 ? 1.6 : 0;
    const nextHeight = Math.min(sea + FLOAT_EYE, height + rise * dt);
    this.resolveSwim(blocked ? dir : next, nextHeight);
    if (this.modeValue === 'swim') {
      const climb = (surfaceCoordinates(this.shape, this.positionValue).height - height) / dt;
      this.velocityValue = addScaled(blocked ? [0,0,0] : this.velocityValue, dir, clamp(climb, -speed, Math.max(speed, rise)));
    }
  }

  private takeOff(dir: Vec3): void {
    this.modeValue = 'fly';
    this.surfacing = false;
    this.splashBrake = this.crouch = 0;
    this.velocityValue = addScaled(this.velocityValue, dir, 3);
    this.groundedValue = false;
  }

  /** 高倍率单步可能穿过行星进入另一半球。对跨越深部的线段截到入射一侧，
   * 再按实际地形作近地判定。普通移动不裁剪海平面以下的盆地。
   */
  private flyStep(dt: number): Vec3 {
    const start = this.positionValue;
    const delta = scale(this.velocityValue, dt);
    const a = this.shape.kind === 'sphere' ? this.shape.radius : this.shape.a;
    const b = this.shape.kind === 'sphere' ? a : this.shape.b;
    if (length(delta) < b * 0.1) return add(start, delta);
    const p: Vec3 = [start[0] / a, start[1] / b, start[2] / a];
    const d: Vec3 = [delta[0] / a, delta[1] / b, delta[2] / a];
    const dd = dot(d, d);
    const t = -dot(p, d) / dd;
    const closest = addScaled(p, d, clamp(t, 0, 1));
    if (t <= 0 || dot(closest, closest) >= 0.99 ** 2) return add(start, delta);
    const entry = t - Math.sqrt(Math.max(0, t * t - (dot(p, p) - 1) / dd));
    return addScaled(start, delta, Math.max(0, entry));
  }

  /** 飞行 → 步行：保持相机位置不变，脚底初始在眼睛下方 eyeHeight。 */
  private land(dir: Vec3): void {
    if (this.modeValue === 'walk') return;
    this.modeValue = 'walk';
    this.feetHeight = this.ground.height + Math.max(0, this.cfg.minClearance - this.cfg.eyeHeight);
    this.verticalSpeed = 0;
    this.groundedValue = this.feetHeight <= this.ground.height;
    this.walkHeading(dir);
  }

  /** 从当前实际视线恢复航向，地表预设的俯仰不应在第一帧丢失。 */
  private walkHeading(dir: Vec3, aiming=false): void {
    const forward = quatRotate(this.orientationValue, [0, 0, -1]);
    const pitchSin = dot(forward, dir);
    const tangent = addScaled(forward, dir, -pitchSin);
    if (length(tangent) < 1e-6) {
      this.heading = normalize(cross(dir, quatRotate(this.orientationValue, [1, 0, 0])));
      this.pitch = aiming ? Math.sign(pitchSin)*Math.PI/2 :
        this.modeValue === 'swim' ? Math.sign(pitchSin) * 1.45 : 0;
    } else {
      this.heading = normalize(tangent);
      this.pitch = Math.asin(clamp(pitchSin, -1, 1));
    }
  }
}

/** 由 forward/up 构造朝向四元数（相机局部 -Z 为前，+Y 为上）。 */
export const lookRotation = (forward: Vec3, up: Vec3): Quat => {
  const z: Vec3 = [-forward[0], -forward[1], -forward[2]];
  const right = cross(up, z);
  const x = length(right) > 1e-9 ? normalize(right)
    : normalize(cross(Math.abs(z[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], z));
  const y = cross(z, x);
  const m00 = x[0], m01 = y[0], m02 = z[0];
  const m10 = x[1], m11 = y[1], m12 = z[1];
  const m20 = x[2], m21 = y[2], m22 = z[2];
  const trace = m00 + m11 + m22;
  let q: Quat;
  if (trace > 0) {
    const s = 0.5 / Math.sqrt(trace + 1);
    q = [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
  } else if (m11 > m22) {
    // m11 最大：qy = 0.25·S，qw = (m02 − m20)/S。
    //
    // 历史 bug（M3-A 定位）：这里曾把 w 写成 (m02 + m20)，正确是 (m02 − m20)。
    // 只有落入本分支的朝向才会出错，所以长期表现为「某些镜头莫名其妙仰天/偏 90°」：
    // V14（第二行星轨道视角）的相机基里 y 列最大，正好命中本分支，
    // 结果 fwd·toCenter 从 0.976 掉到 0.359 —— 相机根本没朝向行星，画面全黑。
    // 其它三个分支（trace>0 / m00 最大 / m22 最大）的写法是对的。
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
  } else {
    // m22 最大：qz = 0.25·s，qw = (m10-m01)/s。
    // 历史 bug：这里曾把 w/z 写反，导致部分朝向（包括 V04 地表镜头）仰天。
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
  }
  const len = Math.hypot(q[0], q[1], q[2], q[3]);
  return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
};
