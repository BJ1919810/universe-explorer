import { ProceduralTerrain, type ProceduralTerrainParams } from '../planet/terrain.ts';
import type { BiomeId } from '../planet/climate.ts';

// SphereGeometry u=0 is -X. Rows begin at the south pole, alpha stores water.
const palette: Record<BiomeId, number> = {
  ocean: 0x126aa0, beach: 0xebdbac, desert: 0xdbbf8c, savanna: 0xb7b76c,
  steppe: 0x87b966, temperate: 0x409367, boreal: 0x387567, tundra: 0x91a88f,
  alpine: 0x958f91, snow: 0xeef6ff,
};

self.onmessage = (event: MessageEvent<ProceduralTerrainParams>) => {
  const p = event.data;
  const terrain = new ProceduralTerrain(p);
  // Show geography promptly during tile streaming. Refinement stays in this
  // cancellable worker and never samples climate a second time over the sea.
  for (const width of [192, 1024]) {
    const height = width / 2;
    const pixels = new Uint8Array(width * height * 4);
    const arc = Math.PI * p.bodyRadius / height;
    const longitude = Array.from({length:width}, (_,x) => {
      const lon = (x + 0.5) / width * 2 * Math.PI;
      return [-Math.cos(lon), Math.sin(lon)] as const;
    });
    for (let y = 0; y < height; y++) {
      const lat = ((y + 0.5) / height - 0.5) * Math.PI;
      const ring = Math.cos(lat);
      for (let x = 0; x < width; x++) {
        const [u,v] = longitude[x]!;
        const dir: [number,number,number] = [ring*u, Math.sin(lat), ring*v];
        const h = terrain.sampleHeight(dir, arc);
        const water = h < p.seaLevel;
        const shelf = water ? Math.max(0, 1 - (p.seaLevel - h) / 510) ** 2 : 0;
        const rgb = water ? palette.ocean : palette[terrain.sampleClimate(dir,h).biome];
        const i = (y * width + x) * 4;
        pixels[i] = (rgb >> 16) + 42*shelf;
        pixels[i+1] = ((rgb >> 8) & 255) + 95*shelf;
        pixels[i+2] = (rgb & 255) + 42*shelf;
        pixels[i+3] = water ? 255 - shelf*66 : 0;
      }
    }
    (self as unknown as {postMessage(data:unknown,transfer:Transferable[]):void}).postMessage(
      {width, height, pixels, preview:width === 192}, [pixels.buffer]);
  }
};
