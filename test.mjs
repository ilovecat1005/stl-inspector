// 10mm 立方體的 binary STL fixture + ASCII fixture，驗證解析與量測。

function buildBinaryCubeSTL(size = 10) {
  // 立方體 12 個三角形，頂點故意逆時針（法向量填 0，量測不依賴它）
  const s = size;
  const v = {
    p000: [0, 0, 0], p100: [s, 0, 0], p010: [0, s, 0], p110: [s, s, 0],
    p001: [0, 0, s], p101: [s, 0, s], p011: [0, s, s], p111: [s, s, s],
  };
  const faces = [
    ["p000", "p100", "p110"], ["p000", "p110", "p010"], // bottom (z=0)
    ["p001", "p011", "p111"], ["p001", "p111", "p101"], // top
    ["p000", "p010", "p011"], ["p000", "p011", "p001"], // front
    ["p100", "p101", "p111"], ["p100", "p111", "p110"], // back
    ["p000", "p001", "p101"], ["p000", "p101", "p100"], // left
    ["p010", "p110", "p111"], ["p010", "p111", "p011"], // right
  ];
  const tris = faces.map(([a, b, c]) => [v[a], v[b], v[c]]);
  const buffer = new ArrayBuffer(84 + tris.length * 50);
  const view = new DataView(buffer);
  view.setUint32(80, tris.length, true);
  let offset = 84;
  for (const tri of tris) {
    for (let n = 0; n < 3; n++) { view.setFloat32(offset, 0, true); offset += 4; } // 法向量，量測不依賴
    for (const vertex of tri) {
      view.setFloat32(offset, vertex[0], true);
      view.setFloat32(offset + 4, vertex[1], true);
      view.setFloat32(offset + 8, vertex[2], true);
      offset += 12;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }
  return buffer;
}

const ASCII_STL = `solid cube
facet normal 0 0 -1
  outer loop
    vertex 0 0 0
    vertex 1 0 0
    vertex 1 1 0
  endloop
endfacet
facet normal 0 0 -1
  outer loop
    vertex 0 0 0
    vertex 1 1 0
    vertex 0 1 0
  endloop
endfacet
endsolid cube`;

let failures = 0;
function check(name, cond, extra = "") {
  if (!cond) { failures += 1; console.error(`✗ ${name}${extra ? "\n   " + extra : ""}`); }
  else console.log(`✓ ${name}`);
}

const { parseSTL, isBinarySTL, computeMetrics } = await import("./stl-parser.js");

const cube = buildBinaryCubeSTL(10);
check("binary detection", isBinarySTL(cube));

const positions = parseSTL(cube);
check("triangle count", positions.length === 12 * 9, `got ${positions.length}`);

const m = computeMetrics(positions);
check("bbox 10x10x10", Math.abs(m.size.x - 10) < 1e-5 && Math.abs(m.size.y - 10) < 1e-5 && Math.abs(m.size.z - 10) < 1e-5, JSON.stringify(m.size));
check("area 600 cm2/100", Math.abs(m.areaCm2 - 6) < 1e-4, `got ${m.areaCm2}`);
check("volume 1000mm3 = 1cm3", Math.abs(m.volumeCm3 - 1) < 1e-6, `got ${m.volumeCm3}`);
check("filament estimate positive", m.filamentMeters > 0.4 && m.filamentMeters < 0.5, `got ${m.filamentMeters}`);
check("grams", Math.abs(m.filamentGrams - 1.24) < 1e-6, `got ${m.filamentGrams}`);

// ASCII
const asciiPositions = parseSTL(new TextEncoder().encode(ASCII_STL).buffer);
check("ascii parse", asciiPositions.length === 18);
const asciiMetrics = computeMetrics(asciiPositions);
check("ascii square area", Math.abs(asciiMetrics.areaCm2 - 0.01) < 1e-6, `got ${asciiMetrics.areaCm2}`);
check("ascii open mesh volume is fine (abs)", asciiMetrics.volumeCm3 >= 0);

if (failures) { console.error(`\n${failures} test(s) failed`); process.exit(1); }
console.log("\nAll tests passed");
