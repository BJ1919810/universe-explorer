import { ProceduralTerrain, type ProceduralTerrainParams } from '../planet/terrain.ts';
import type { BiomeId } from '../planet/climate.ts';
import type { SurfaceStyle } from '../universe/bodies.ts';
import { woodland } from '../render/woodland.ts';

// SphereGeometry u=0 is -X. Rows begin at the south pole, alpha stores water.
// Match orbital deep ocean (ocean.ts:104) & Cube-Sphere slight desaturation (terrainMaterial.ts:144-147).
const palette: Record<BiomeId, number> = {
  ocean: 0x0a2e5c, beach: 0xdccca2, desert: 0xcab286, savanna: 0xa4a668,
  steppe: 0x79a45f, temperate: 0x428658, boreal: 0x3b6e56, tundra: 0x879986,
  alpine: 0x8d8889, snow: 0xe2ecf6,
};

type GlobeJob = ProceduralTerrainParams | { params: ProceduralTerrainParams; style?: SurfaceStyle };

const clampByte = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
const desat = (r: number, g: number, b: number, amount: number): [number, number, number] => {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [r + (lum - r) * amount, g + (lum - g) * amount, b + (lum - b) * amount];
};
const hash3 = (x: number, y: number, z: number): number => {
  const s = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
  return s - Math.floor(s);
};

self.onmessage = (event: MessageEvent<GlobeJob>) => {
  const payload = event.data;
  const p = 'params' in payload ? payload.params : payload;
  const style: SurfaceStyle | undefined = 'params' in payload ? payload.style : undefined;
  const terrain = new ProceduralTerrain(p);
  const isTemperate = !style || style === 'temperate';
  // Show geography promptly during tile streaming. Refinement stays in this
  // cancellable worker and never samples climate a second time over the sea.
  for (const width of [192, 1024]) {
    const height = width / 2;
    const pixels = new Uint8Array(width * height * 4);
    const arc = Math.PI * p.bodyRadius / height;
    const longitude = Array.from({ length: width }, (_, x) => {
      const lon = (x + 0.5) / width * 2 * Math.PI;
      return [-Math.cos(lon), Math.sin(lon)] as const;
    });
    for (let y = 0; y < height; y++) {
      const lat = ((y + 0.5) / height - 0.5) * Math.PI;
      const ring = Math.cos(lat);
      const sy = Math.sin(lat);
      for (let x = 0; x < width; x++) {
        const [u, v] = longitude[x]!;
        const dir: [number, number, number] = [ring * u, sy, ring * v];
        const h = terrain.sampleHeight(dir, arc);
        const i = (y * width + x) * 4;

        if (isTemperate) {
          const water = h < p.seaLevel;
          if (water) {
            const shelf = Math.max(0, 1 - (p.seaLevel - h) / 510) ** 2;
            const rgb = palette.ocean;
            pixels[i] = clampByte((rgb >> 16) + 28 * shelf);
            pixels[i + 1] = clampByte(((rgb >> 8) & 255) + 74 * shelf);
            pixels[i + 2] = clampByte((rgb & 255) + 46 * shelf);
            pixels[i + 3] = clampByte(255 - shelf * 56);
          } else {
            const cli = terrain.sampleClimate(dir, h);
            const rgb = palette[cli.biome];
            let [r, g, b] = desat(rgb >> 16, (rgb >> 8) & 255, rgb & 255, 0.18);
            const above = h - p.seaLevel;
            if (cli.moisture > 0.436 && cli.temperature > 0.27 && above > 1 && above < 2400) {
              const w = woodland(dir, p.bodyRadius);
              const cover = w * 0.62;
              r = r * (1 - cover) + (r * 0.34 + 3) * cover;
              g = g * (1 - cover) + (g * 0.58 + 7) * cover;
              b = b * (1 - cover) + (b * 0.32 + 3) * cover;
            }
            pixels[i] = clampByte(r);
            pixels[i + 1] = clampByte(g);
            pixels[i + 2] = clampByte(b);
            pixels[i + 3] = 0;
          }
        } else if (style === 'volcanic') {
          const t = Math.max(0, Math.min(1, (h + 1400) / 3600));
          const rift = Math.abs(Math.sin(dir[0] * 17 + dir[1] * 13 + hash3(dir[0], dir[1], dir[2]) * 0.6));
          const low = Math.max(0, 1 - Math.max(0, (h + 600) / 1400));
          const lava = rift < 0.06 ? (1 - rift / 0.06) * low : 0;
          const r = (20 + 34 * t) + lava * 195;
          const g = (17 + 26 * t) + lava * 72;
          const b = (20 + 24 * t) + lava * 12;
          pixels[i] = clampByte(r);
          pixels[i + 1] = clampByte(g);
          pixels[i + 2] = clampByte(b);
          pixels[i + 3] = 0;
        } else if (style === 'martian') {
          const t = Math.max(0, Math.min(1, (h + 2400) / 6200));
          pixels[i] = clampByte(82 + 96 * t);
          pixels[i + 1] = clampByte(38 + 56 * t);
          pixels[i + 2] = clampByte(26 + 34 * t);
          pixels[i + 3] = 0;
        } else if (style === 'ice') {
          const t = Math.max(0, Math.min(1, (h + 850) / 1530));
          const crack = Math.abs(Math.sin(dir[0] * 11 + dir[2] * 9));
          const r = crack < 0.05 ? 22 : 12 + 136 * t;
          const g = crack < 0.05 ? 87 : 84 + 130 * t;
          const b = crack < 0.05 ? 136 : 124 + 124 * t;
          pixels[i] = clampByte(r);
          pixels[i + 1] = clampByte(g);
          pixels[i + 2] = clampByte(b);
          pixels[i + 3] = 0;
        } else {
          // lunar / basalt cool blue-grey matching terrainMaterial.ts:495-499
          const t = Math.max(0, Math.min(1, (h + 2400) / 6200));
          pixels[i] = clampByte(48 + 94 * t);
          pixels[i + 1] = clampByte(62 + 106 * t);
          pixels[i + 2] = clampByte(84 + 114 * t);
          pixels[i + 3] = 0;
        }
      }
    }
    (self as unknown as { postMessage(data: unknown, transfer: Transferable[]): void }).postMessage(
      { width, height, pixels, preview: width === 192 },
      [pixels.buffer],
    );
  }
};
