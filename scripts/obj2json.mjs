import fs from 'fs';
const t = fs.readFileSync(process.argv[2], 'utf8').split('\n');
const V = [], VT = [], F = [];
for (const l of t) {
  const p = l.trim().split(/\s+/);
  if (p[0] === 'v') V.push(p.slice(1, 4).map(Number));
  if (p[0] === 'vt') VT.push(p.slice(1, 3).map(Number));
  if (p[0] === 'f') F.push(p.slice(1, 4).map(s => s.split('/').map(n => +n - 1)));
}
const uv = new Array(V.length).fill(null);
for (const f of F) for (const [v, t] of f) if (!uv[v]) uv[v] = VT[t];
const r = (x) => Math.round(x * 1e4) / 1e4;
fs.writeFileSync(process.argv[3], JSON.stringify({
  positions: V.flat().map(r),
  uvs: uv.flat().map(r),
  faces: F.flatMap(f => f.map(([v]) => v)),
}));
