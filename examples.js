// examples.js — 自產範例模型（不使用任何合作單位檔案）。
// 每個範例回傳三角形頂點陣列，單位公釐。

function box(x0, y0, z0, x1, y1, z1) {
  const v = {
    a:[x0,y0,z0], b:[x1,y0,z0], c:[x1,y1,z0], d:[x0,y1,z0],
    e:[x0,y0,z1], f:[x1,y0,z1], g:[x1,y1,z1], h:[x0,y1,z1],
  };
  const faces = [
    ["a","c","b"],["a","d","c"], ["e","f","g"],["e","g","h"],
    ["a","b","f"],["a","f","e"], ["d","h","g"],["d","g","c"],
    ["a","e","h"],["a","h","d"], ["b","c","g"],["b","g","f"],
  ];
  return faces.flatMap(([p,q,r]) => [...v[p], ...v[q], ...v[r]]);
}

// x-z 剖面沿 y 擠出，蓋面用耳切法三角化剖面多邊形
function triangulate(profile) {
  const pts = profile.map(([x, z], i) => ({ x, z, i }));
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    area += a.x * b.z - b.x * a.z;
  }
  if (area < 0) pts.reverse();
  const cross = (a, b, c) => (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
  const inTri = (p, a, b, c) =>
    cross(a, b, p) > 1e-9 && cross(b, c, p) > 1e-9 && cross(c, a, p) > 1e-9;
  const tris = [];
  const work = [...pts];
  let guard = 0;
  while (work.length > 3 && guard++ < 1000) {
    let clipped = false;
    for (let i = 0; i < work.length; i++) {
      const a = work[(i + work.length - 1) % work.length];
      const b = work[i];
      const c = work[(i + 1) % work.length];
      if (cross(a, b, c) <= 1e-9) continue;
      if (work.some((p) => p !== a && p !== b && p !== c && inTri(p, a, b, c))) continue;
      tris.push([a, b, c]);
      work.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (work.length === 3) tris.push(work);
  return tris;
}

function extrude(profile, depth) {
  const tris = [];
  for (let i = 0; i < profile.length; i++) {
    const [x1, z1] = profile[i];
    const [x2, z2] = profile[(i + 1) % profile.length];
    tris.push(
      x1, 0, z1, x2, depth, z2, x2, 0, z2,
      x1, 0, z1, x1, depth, z1, x2, depth, z2);
  }
  for (const [a, b, c] of triangulate(profile)) {
    // y=0 蓋法線 -y，y=depth 蓋法線 +y（剖面為逆時針時）
    tris.push(a.x, 0, a.z, b.x, 0, b.z, c.x, 0, c.z);
    tris.push(a.x, depth, a.z, c.x, depth, c.z, b.x, depth, b.z);
  }
  return new Float32Array(tris);
}

// 正常支架：L 形角鐵
export function sampleBracket() {
  const profile = [[0,0],[60,0],[60,4],[4,4],[4,44],[0,44]];
  return extrude(profile, 40);
}

// 有破洞盒子：20mm 立方體拿掉頂面
export function sampleHoleBox() {
  const all = box(0, 0, 0, 20, 20, 20);
  return new Float32Array([...all.slice(0, 18), ...all.slice(36)]);
}

// 薄壁懸空零件：細柱撐著一片 0.6mm 薄板
export function sampleThinOverhang() {
  const profile = [[18,0],[22,0],[22,30],[40,30],[40,30.6],[0,30.6],[0,30],[18,30]];
  return extrude(profile, 40);
}

export const SAMPLES = [
  { id: "bracket", label: "範例：正常支架", make: sampleBracket },
  { id: "hole", label: "範例：有破洞盒子", make: sampleHoleBox },
  { id: "thin", label: "範例：薄壁懸空零件", make: sampleThinOverhang },
];
