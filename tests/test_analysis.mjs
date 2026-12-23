// 3D 列印健檢驗收測試：幾何、破洞、法線、零件、懸空、薄壁、方向、材料。
import { analyzeMesh, estimateMaterial, rankOrientations } from "../analysis/checks.js";
import { parseSTL } from "../stl-parser.js";

let failures = 0;
function check(name, cond, extra = "") {
  if (!cond) { failures++; console.error(`✗ ${name} ${extra}`); }
  else console.log(`✓ ${name}`);
}
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// 軸向盒子，回傳三角形頂點陣列（外法線方向）
function box(x0, y0, z0, x1, y1, z1, flip = false) {
  const v = {
    a:[x0,y0,z0], b:[x1,y0,z0], c:[x1,y1,z0], d:[x0,y1,z0],
    e:[x0,y0,z1], f:[x1,y0,z1], g:[x1,y1,z1], h:[x0,y1,z1],
  };
  let faces = [
    ["a","c","b"],["a","d","c"], ["e","f","g"],["e","g","h"],
    ["a","b","f"],["a","f","e"], ["d","h","g"],["d","g","c"],
    ["a","e","h"],["a","h","d"], ["b","c","g"],["b","g","f"],
  ];
  if (flip) faces = faces.map(([p,q,r]) => [p,r,q]);
  return faces.flatMap(([p,q,r]) => [...v[p], ...v[q], ...v[r]]);
}
const cube20 = () => new Float32Array(box(0,0,0,20,20,20));

let r = analyzeMesh(cube20());
check("20mm cube volume 8000", near(r.geometry.volume, 8000, 1e-3), r.geometry.volume);
check("20mm cube area 2400", near(r.geometry.area, 2400, 1e-3), r.geometry.area);
check("cube no holes", r.holes.edgeCount === 0 && r.holes.holeCount === 0);
check("cube one component", r.components.count === 1);
check("cube no flipped", r.flipped.triangleIndices.length === 0);
check("cube overhang 0 (bottom excluded)", near(r.overhang.area, 0, 1e-6), r.overhang.area);

// 拿掉一個三角形
{
  const pos = cube20().slice(9);
  r = analyzeMesh(pos);
  check("remove 1 tri: 3 hole edges", r.holes.edgeCount === 3, r.holes.edgeCount);
}
// 拿掉一整面（2 個三角形，頂面）
{
  const all = cube20();
  const pos = new Float32Array([...all.slice(0, 18), ...all.slice(36)]);
  r = analyzeMesh(pos);
  check("remove face: 4 hole edges 1 hole", r.holes.edgeCount === 4 && r.holes.holeCount === 1,
    `${r.holes.edgeCount}/${r.holes.holeCount}`);
}
// 反轉一個三角形
{
  const pos = cube20();
  const tmp = [...pos.slice(3, 6)];
  pos.set(pos.slice(6, 9), 3); pos.set(tmp, 6);
  r = analyzeMesh(pos);
  check("flipped tri detected", r.flipped.triangleIndices.includes(0), JSON.stringify(r.flipped));
}
// 兩個分開立方體
{
  const pos = new Float32Array([...box(0,0,0,10,10,10), ...box(30,0,0,40,10,10)]);
  r = analyzeMesh(pos);
  check("two cubes = 2 components", r.components.count === 2, r.components.count);
}
// 空心盒外牆 1mm：外 20、內 18（內壁反向）
{
  const pos = new Float32Array([...box(0,0,0,20,20,20), ...box(1,1,1,19,19,19,true)]);
  r = analyzeMesh(pos, { thinThreshold: 0.8 });
  check("hollow box wall ~1mm", near(r.thinWall.minThickness, 1, 0.05), r.thinWall.minThickness);
}
// T 形：柱 10x10x20 + 頂板 40x10x5（z 20..25），懸空 = 頂板底面扣柱截面 = 300
function tShape() {
  // T 形剖面（x-z 平面）沿 y 擠出 10，單一實體
  const profile = [[15,0],[25,0],[25,20],[40,20],[40,25],[0,25],[0,20],[15,20]];
  const tris = [];
  const y0 = 0, y1 = 10;
  // 側面
  for (let i = 0; i < profile.length; i++) {
    const [x1,z1] = profile[i];
    const [x2,z2] = profile[(i+1)%profile.length];
    tris.push(x1,y0,z1, x2,y1,z2, x2,y0,z2, x1,y0,z1, x1,y1,z1, x2,y1,z2);
  }
  // 前後蓋：剖面是簡單多邊形，用扇形從第 0 點三角化（T 形需檢查覆蓋，改用耳切的簡化：分成柱+板兩個矩形蓋）
  const rectCap = (x0,z0,x1,z1,y,flip) => {
    const quad = flip
      ? [x0,y,z0, x1,y,z1, x1,y,z0, x0,y,z0, x0,y,z1, x1,y,z1]
      : [x0,y,z0, x1,y,z0, x1,y,z1, x0,y,z0, x1,y,z1, x0,y,z1];
    tris.push(...quad);
  };
  for (const [y, flip] of [[y0,true],[y1,false]]) {
    rectCap(15,0,25,20,y,flip);
    rectCap(0,20,40,25,y,flip);
  }
  return new Float32Array(tris);
}
{
  r = analyzeMesh(tShape());
  check("T overhang area 300", near(r.overhang.area, 300, 3), r.overhang.area);
  const ranked = rankOrientations(tShape());
  const upsideDown = ranked.find((o) => o.down[2] > 0.99);
  check("T upside down overhang 0", upsideDown && near(upsideDown.overhangArea, 0, 1e-6),
    upsideDown && upsideDown.overhangArea);
  check("orientation top3 present", ranked.length >= 3 && ranked[0].overhangArea <= ranked[1].overhangArea);
}
// 材料估算公式
{
  const est = estimateMaterial({ volume: 8000, area: 2400 },
    { density: 1.24, infill: 0.2, wallThickness: 1.2, filamentDiameter: 1.75 });
  const shell = Math.min(8000, 2400 * 1.2);
  const used = shell + (8000 - shell) * 0.2;
  check("material used volume", near(est.usedVolume, used, 1e-6), est.usedVolume);
  check("material grams", near(est.grams, used / 1000 * 1.24, 1e-6), est.grams);
  check("material meters", near(est.meters, used / (Math.PI * 0.875 ** 2) / 1000, 1e-6), est.meters);
}
// 尺寸超出列印機
{
  r = analyzeMesh(new Float32Array(box(0,0,0,300,10,10)), { printerSize: [256,256,256] });
  check("oversize flagged", r.sizeCheck.oversize === true && r.sizeCheck.exceeds[0] === true);
}
// 解析：尾端多 2 bytes 的二進位 STL
{
  const tris = 12;
  const buffer = new ArrayBuffer(84 + tris * 50 + 2);
  const view = new DataView(buffer);
  view.setUint32(80, tris, true);
  const pos = cube20();
  for (let i = 0; i < tris; i++) {
    for (let v = 0; v < 9; v++) view.setFloat32(84 + i * 50 + 12 + v * 4, pos[i * 9 + v], true);
  }
  const parsed = parseSTL(buffer);
  check("binary trailing bytes ok", parsed.length === tris * 9, parsed.length);
}
// 解析錯誤要清楚
for (const [name, buf] of [
  ["too short", new ArrayBuffer(10)],
  ["zero triangles", new ArrayBuffer(84)],
]) {
  let threw = false;
  try { parseSTL(buf); } catch { threw = true; }
  check(`parse error: ${name}`, threw);
}
{
  const buffer = new ArrayBuffer(84 + 50);
  const view = new DataView(buffer);
  view.setUint32(80, 1, true);
  view.setFloat32(84 + 12, NaN, true);
  let threw = false;
  try { parseSTL(buffer); } catch { threw = true; }
  check("parse error: NaN coordinate", threw);
}

if (failures) { console.error(`\n${failures} test(s) failed`); process.exit(1); }
console.log("\nAll analysis tests passed");
