/**
 * 最小场景阴影能力探针（BUG-013 裁定用）。
 *
 * 与游戏渲染完全隔离：一个地面 + 一个悬空方块 + 一盏平行光。
 * 只切换 renderer.shadowMap.enabled / light.castShadow，比较「方块正下方地面」的平均亮度。
 * 若最小场景也测不到阴影，说明是 three.js WebGPU 后端的能力边界，
 * 而不是本项目的接线/坐标系问题。
 */
import {
  AmbientLight,
  BoxGeometry,
  Color,
  DirectionalLight,
  Mesh,
  MeshStandardNodeMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  WebGPURenderer,
} from 'three/webgpu';

const renderOnce = async (shadowsEnabled: boolean) => {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const renderer = new WebGPURenderer({ canvas, antialias: false });
  await renderer.init();
  renderer.shadowMap.enabled = shadowsEnabled;
  renderer.setSize(256, 256, false);

  const scene = new Scene();
  scene.background = new Color(0x000000);
  const cam = new PerspectiveCamera(50, 1, 0.1, 100);
  cam.position.set(0, 5, 9);
  cam.lookAt(0, 1, 0);

  const ground = new Mesh(new PlaneGeometry(24, 24), new MeshStandardNodeMaterial({ color: 0x888888 }));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const box = new Mesh(new BoxGeometry(2, 2, 2), new MeshStandardNodeMaterial({ color: 0xffffff }));
  box.position.set(0, 2.4, 0);
  box.castShadow = true;
  scene.add(box);

  const light = new DirectionalLight(0xffffff, 3.4);
  light.position.set(4, 9, 3);
  light.castShadow = shadowsEnabled;
  light.shadow.mapSize.set(512, 512);
  light.shadow.camera.left = -12;
  light.shadow.camera.right = 12;
  light.shadow.camera.top = 12;
  light.shadow.camera.bottom = -12;
  light.shadow.camera.near = 0.5;
  light.shadow.camera.far = 40;
  scene.add(light, light.target);
  scene.add(new AmbientLight(0xffffff, 0.25));

  renderer.render(scene, cam);
  await renderer.resolveTimestampsAsync('render');

  const copy = document.createElement('canvas');
  copy.width = 256;
  copy.height = 256;
  const ctx = copy.getContext('2d');
  const out = { meanUnderBox: -1, meanGroundFar: -1 };
  if (ctx !== null) {
    ctx.drawImage(canvas, 0, 0);
    const data = ctx.getImageData(0, 0, 256, 256).data;
    const mean = (x0: number, y0: number, w: number, h: number): number => {
      let s = 0;
      let n = 0;
      for (let y = y0; y < y0 + h; y++) {
        for (let x = x0; x < x0 + w; x++) {
          const i = (y * 256 + x) * 4;
          s += data[i]! * 0.2126 + data[i + 1]! * 0.7152 + data[i + 2]! * 0.0722;
          n++;
        }
      }
      return n > 0 ? s / n : -1;
    };
    // 方块下方（偏左下，与光方向相反） vs 远处地面
    out.meanUnderBox = mean(70, 150, 60, 30);
    out.meanGroundFar = mean(190, 210, 50, 26);
  }
  renderer.dispose();
  return out;
};

export const runShadowProbe = async () => {
  const off = await renderOnce(false);
  const on = await renderOnce(true);
  return {
    off,
    on,
    deltaUnderBox: on.meanUnderBox - off.meanUnderBox,
    verdict:
      Math.abs(on.meanUnderBox - off.meanUnderBox) < 3
        ? 'no-shadow-effect'
        : 'shadow-effect-present',
  };
};
