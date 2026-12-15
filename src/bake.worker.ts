// Bakes the mask's normal map off the main thread (≈1–3 s on a phone).
import { bakeNormalMap } from './doomMask';
self.onmessage = (e: MessageEvent<{ size: number }>) => {
  const data = bakeNormalMap(e.data.size);
  (self as unknown as Worker).postMessage(data, [data.buffer]);
};
