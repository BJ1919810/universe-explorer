import { groupCells } from './galaxy.ts';
self.onmessage=({data}:MessageEvent<number>)=>{
  const cells=groupCells(data);
  self.postMessage(cells,{transfer:[cells.buffer]});
};
