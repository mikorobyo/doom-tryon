// Dev: prints where the designed mask had to be pushed out to clear the face (mm), in front view.
import { faceZ, halfWidth, designZ } from '../src/doomMask';
const rows: string[] = [];
for (let y = 8.5; y >= -9.9; y -= 0.5) {
  let line = y.toFixed(1).padStart(5) + ' ';
  for (let a = 0; a <= 7.6; a += 0.4) {
    if (a > halfWidth(y)) { line += '   '; continue; }
    const f = faceZ(a, y), d = designZ(a, y);
    const push = f < -90 ? 0 : Math.max(0, f + 0.35 - d);
    line += push > 0.005 ? String(Math.min(99, Math.round(push * 10))).padStart(3) : '  .';
  }
  rows.push(line);
}
console.log('  y \\ a ' + Array.from({ length: 20 }, (_, k) => (k * 0.4).toFixed(1).padStart(3).slice(-3)).join(''));
console.log(rows.join('\n'));
