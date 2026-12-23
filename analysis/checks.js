// analysis/checks.js — 3D 列印健檢的純運算模組，不依賴畫面，可在 Web Worker 執行。
// 輸入是三角形頂點陣列（每三角形 9 個數字），單位預設公釐。

export function computeGeometry(positions) {
  const triCount = positions.length / 9;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let area = 0;
  let signedVolume = 0;
  const normals = new Float64Array(triCount * 3);
  const areas = new Float64Array(triCount);
  const centroids = new Float64Array(triCount * 3);
  for (let i = 0; i < triCount; i++) {
    const o = i * 9;
    const a = [positions[o], positions[o + 1], positions[o + 2]];
    const b = [positions[o + 3], positions[o + 4], positions[o + 5]];
    const c = [positions[o + 6], positions[o + 7], positions[o + 8]];
    for (const p of [a, b, c]) {
      for (let k = 0; k < 3; k++) {
        if (p[k] < min[k]) min[k] = p[k];
        if (p[k] > max[k]) max[k] = p[k];
      }
    }
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    ];
    const len = Math.hypot(n[0], n[1], n[2]);
    areas[i] = 0.5 * len;
    area += areas[i];
    if (len > 0) {
      normals[i * 3] = n[0] / len;
      normals[i * 3 + 1] = n[1] / len;
      normals[i * 3 + 2] = n[2] / len;
    }
    centroids[i * 3] = (a[0] + b[0] + c[0]) / 3;
    centroids[i * 3 + 1] = (a[1] + b[1] + c[1]) / 3;
    centroids[i * 3 + 2] = (a[2] + b[2] + c[2]) / 3;
    signedVolume +=
      (a[0] * (b[1] * c[2] - b[2] * c[1]) +
        a[1] * (b[2] * c[0] - b[0] * c[2]) +
        a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  return {
    triangleCount: triCount, min, max, size, area,
    signedVolume, volume: Math.abs(signedVolume),
    normals, areas, centroids,
    diagonal: Math.hypot(size[0], size[1], size[2]),
  };
}

// 合併重複頂點。容許距離預設外框對角線的十萬分之一。
export function weldVertices(positions, tolerance) {
  const triCount = positions.length / 9;
  const indices = new Uint32Array(triCount * 3);
  const vertices = [];
  const map = new Map();
  const inv = 1 / tolerance;
  for (let i = 0; i < triCount * 3; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const key = `${Math.round(x * inv)},${Math.round(y * inv)},${Math.round(z * inv)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = vertices.length / 3;
      map.set(key, id);
      vertices.push(x, y, z);
    }
    indices[i] = id;
  }
  return { vertices: new Float64Array(vertices), indices };
}

function buildEdges(indices, vertexCount) {
  const edges = new Map();
  const triCount = indices.length / 3;
  const stride = Math.max(vertexCount, 1);
  for (let t = 0; t < triCount; t++) {
    for (let e = 0; e < 3; e++) {
      const a = indices[t * 3 + e];
      const b = indices[t * 3 + ((e + 1) % 3)];
      if (a === b) continue;
      const lo = Math.min(a, b), hi = Math.max(a, b);
      const key = lo * stride + hi;
      let edge = edges.get(key);
      if (!edge) {
        edge = { a: lo, b: hi, tris: [], dirs: [] };
        edges.set(key, edge);
      }
      edge.tris.push(t);
      edge.dirs.push(a === lo ? 1 : -1);
    }
  }
  return edges;
}

// BVH 加速的射線-三角形求交，給薄壁量測用。
class TriangleBVH {
  constructor(positions) {
    this.positions = positions;
    this.triCount = positions.length / 9;
    this.order = new Uint32Array(this.triCount);
    for (let i = 0; i < this.triCount; i++) this.order[i] = i;
    this.nodes = [];
    this._build(0, this.triCount);
  }
  _bounds(start, end) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    const cent = [0, 0, 0];
    for (let i = start; i < end; i++) {
      const o = this.order[i] * 9;
      for (let v = 0; v < 3; v++) {
        for (let k = 0; k < 3; k++) {
          const val = this.positions[o + v * 3 + k];
          if (val < min[k]) min[k] = val;
          if (val > max[k]) max[k] = val;
        }
      }
    }
    for (let k = 0; k < 3; k++) cent[k] = (min[k] + max[k]) / 2;
    return { min, max, cent };
  }
  _build(start, end) {
    const nodeIndex = this.nodes.length;
    const { min, max } = this._bounds(start, end);
    const node = { min, max, start, end, left: -1, right: -1 };
    this.nodes.push(node);
    if (end - start <= 8) return nodeIndex;
    const ext = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    const axis = ext.indexOf(Math.max(...ext));
    const slice = Array.from(this.order.slice(start, end));
    slice.sort((p, q) => this._centroid(p, axis) - this._centroid(q, axis));
    this.order.set(slice, start);
    const mid = (start + end) >> 1;
    node.left = this._build(start, mid);
    node.right = this._build(mid, end);
    return nodeIndex;
  }
  _centroid(tri, axis) {
    const o = tri * 9 + axis;
    return (this.positions[o] + this.positions[o + 3] + this.positions[o + 6]) / 3;
  }
  // 回傳最近命中距離（> minDist），沒有回傳 Infinity。
  raycast(origin, dir, minDist = 1e-6) {
    let best = Infinity;
    const stack = [0];
    while (stack.length) {
      const node = this.nodes[stack.pop()];
      if (!rayHitsBox(origin, dir, node.min, node.max, best)) continue;
      if (node.left === -1) {
        for (let i = node.start; i < node.end; i++) {
          const t = rayTriangle(origin, dir, this.positions, this.order[i]);
          if (t > minDist && t < best) best = t;
        }
      } else {
        stack.push(node.left, node.right);
      }
    }
    return best;
  }
}

function rayHitsBox(origin, dir, min, max, best) {
  let tmin = 0, tmax = best;
  for (let k = 0; k < 3; k++) {
    if (Math.abs(dir[k]) < 1e-12) {
      if (origin[k] < min[k] || origin[k] > max[k]) return false;
    } else {
      let t1 = (min[k] - origin[k]) / dir[k];
      let t2 = (max[k] - origin[k]) / dir[k];
      if (t1 > t2) [t1, t2] = [t2, t1];
      tmin = Math.max(tmin, t1);
      tmax = Math.min(tmax, t2);
      if (tmin > tmax) return false;
    }
  }
  return true;
}

function rayTriangle(origin, dir, positions, tri) {
  const o = tri * 9;
  const a = [positions[o], positions[o + 1], positions[o + 2]];
  const b = [positions[o + 3], positions[o + 4], positions[o + 5]];
  const c = [positions[o + 6], positions[o + 7], positions[o + 8]];
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const p = [
    dir[1] * e2[2] - dir[2] * e2[1],
    dir[2] * e2[0] - dir[0] * e2[2],
    dir[0] * e2[1] - dir[1] * e2[0],
  ];
  const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
  if (Math.abs(det) < 1e-12) return Infinity;
  const inv = 1 / det;
  const tvec = [origin[0] - a[0], origin[1] - a[1], origin[2] - a[2]];
  const u = (tvec[0] * p[0] + tvec[1] * p[1] + tvec[2] * p[2]) * inv;
  if (u < -1e-9 || u > 1 + 1e-9) return Infinity;
  const q = [
    tvec[1] * e1[2] - tvec[2] * e1[1],
    tvec[2] * e1[0] - tvec[0] * e1[2],
    tvec[0] * e1[1] - tvec[1] * e1[0],
  ];
  const v = (dir[0] * q[0] + dir[1] * q[1] + dir[2] * q[2]) * inv;
  if (v < -1e-9 || u + v > 1 + 1e-9) return Infinity;
  return (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * inv;
}

export function analyzeMesh(positions, options = {}) {
  const {
    overhangAngle = 45,
    thinThreshold = 0.8,
    printerSize = [256, 256, 256],
    thinSamples = 8000,
  } = options;
  const geo = computeGeometry(positions);
  const tolerance = Math.max(geo.diagonal * 1e-5, 1e-9);
  const { vertices, indices } = weldVertices(positions, tolerance);
  const vertexCount = vertices.length / 3;
  const edges = buildEdges(indices, vertexCount);

  const holeEdges = [];
  const nonManifoldEdges = [];
  const inconsistentPerTri = new Map();
  const parent = new Uint32Array(geo.triangleCount);
  for (let i = 0; i < parent.length; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const union = (a, b) => { parent[find(a)] = find(b); };

  for (const edge of edges.values()) {
    if (edge.tris.length === 1) holeEdges.push(edge);
    else if (edge.tris.length >= 3) nonManifoldEdges.push(edge);
    else if (edge.dirs[0] === edge.dirs[1]) {
      // 共用邊方向相同 = 兩面法線不一致
      for (const t of edge.tris) {
        inconsistentPerTri.set(t, (inconsistentPerTri.get(t) || 0) + 1);
      }
    }
    for (let i = 1; i < edge.tris.length; i++) union(edge.tris[0], edge.tris[i]);
  }

  // 破洞數量 = 破洞邊圖的連通區塊數
  const holeVertexParent = new Map();
  const hFind = (x) => {
    if (!holeVertexParent.has(x)) holeVertexParent.set(x, x);
    let root = x;
    while (holeVertexParent.get(root) !== root) root = holeVertexParent.get(root);
    return root;
  };
  for (const e of holeEdges) holeVertexParent.set(hFind(e.a), hFind(e.b));
  const holeRoots = new Set(holeEdges.map((e) => hFind(e.a)));

  const edgeSegments = (list) => list.map((e) => [
    vertices[e.a * 3], vertices[e.a * 3 + 1], vertices[e.a * 3 + 2],
    vertices[e.b * 3], vertices[e.b * 3 + 1], vertices[e.b * 3 + 2],
  ]);

  // 法線方向錯誤：不一致邊數 >= 2 的面（反轉面通常 3 條全不一致）
  const flipped = [...inconsistentPerTri.entries()]
    .filter(([, count]) => count >= 2)
    .map(([tri]) => tri);
  const inward = geo.signedVolume < 0 && holeEdges.length === 0;

  // 分離零件
  const compMap = new Map();
  const triangleComponent = new Uint32Array(geo.triangleCount);
  for (let t = 0; t < geo.triangleCount; t++) {
    const root = find(t);
    if (!compMap.has(root)) compMap.set(root, compMap.size);
    triangleComponent[t] = compMap.get(root);
  }
  const compSizes = new Array(compMap.size).fill(0);
  for (let t = 0; t < geo.triangleCount; t++) compSizes[triangleComponent[t]]++;

  // 懸空：朝下面與水平夾角小於門檻，排除貼底板
  const cosLimit = Math.cos((overhangAngle * Math.PI) / 180);
  const overhangTris = [];
  let overhangArea = 0;
  for (let t = 0; t < geo.triangleCount; t++) {
    const nz = geo.normals[t * 3 + 2];
    if (nz >= -cosLimit) continue;
    const cz = geo.centroids[t * 3 + 2];
    if (cz - geo.min[2] <= tolerance * 10) continue; // 貼底板
    overhangTris.push(t);
    overhangArea += geo.areas[t];
  }

  // 薄壁：表面取樣往內射線量對面距離
  const thin = measureThinWall(positions, geo, thinThreshold, thinSamples);

  const exceeds = geo.size.map((s, i) => s > printerSize[i]);

  return {
    geometry: {
      triangleCount: geo.triangleCount,
      size: geo.size, min: geo.min, max: geo.max,
      area: geo.area, volume: geo.volume, signedVolume: geo.signedVolume,
    },
    holes: {
      edgeCount: holeEdges.length,
      holeCount: holeEdges.length ? holeRoots.size : 0,
      segments: edgeSegments(holeEdges),
    },
    nonManifold: {
      edgeCount: nonManifoldEdges.length,
      segments: edgeSegments(nonManifoldEdges),
    },
    flipped: { triangleIndices: flipped, inward },
    components: { count: compMap.size, sizes: compSizes, triangleComponent },
    overhang: {
      area: overhangArea,
      ratio: geo.area ? overhangArea / geo.area : 0,
      triangleIndices: overhangTris,
      angle: overhangAngle,
    },
    thinWall: thin,
    sizeCheck: { printerSize, exceeds, oversize: exceeds.some(Boolean) },
    closed: holeEdges.length === 0,
  };
}

function measureThinWall(positions, geo, threshold, maxSamples) {
  const triCount = geo.triangleCount;
  if (!triCount || geo.area === 0) {
    return { minThickness: Infinity, sampled: 0, thinTriangleIndices: [], thinArea: 0, threshold };
  }
  const bvh = new TriangleBVH(positions);
  // 依面積比例決定性取樣（累積面積等距取點）
  const cumulative = new Float64Array(triCount);
  let acc = 0;
  for (let t = 0; t < triCount; t++) { acc += geo.areas[t]; cumulative[t] = acc; }
  const samples = Math.min(maxSamples, Math.max(200, triCount));
  const thinTris = new Set();
  let minThickness = Infinity;
  let measured = 0;
  let thinArea = 0;
  const triThickness = new Map();
  for (let s = 0; s < samples; s++) {
    const target = ((s + 0.5) / samples) * acc;
    let lo = 0, hi = triCount - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (cumulative[mid] < target) lo = mid + 1; else hi = mid;
    }
    const t = lo;
    const n = [geo.normals[t * 3], geo.normals[t * 3 + 1], geo.normals[t * 3 + 2]];
    if (n[0] === 0 && n[1] === 0 && n[2] === 0) continue;
    const origin = [
      geo.centroids[t * 3] - n[0] * 1e-4,
      geo.centroids[t * 3 + 1] - n[1] * 1e-4,
      geo.centroids[t * 3 + 2] - n[2] * 1e-4,
    ];
    const dist = bvh.raycast(origin, [-n[0], -n[1], -n[2]], 1e-4);
    if (!Number.isFinite(dist)) continue;
    measured++;
    if (dist < minThickness) minThickness = dist;
    if (!triThickness.has(t) || dist < triThickness.get(t)) triThickness.set(t, dist);
  }
  for (const [t, dist] of triThickness) {
    if (dist < threshold) {
      thinTris.add(t);
      thinArea += geo.areas[t];
    }
  }
  return {
    minThickness,
    sampled: measured,
    thinTriangleIndices: [...thinTris],
    thinArea,
    threshold,
  };
}

// 擺放方向候選：六軸向 + 面積最大的面法線（去重後取 12 個，近似凸包大面）。
export function orientationCandidates(positions) {
  const geo = computeGeometry(positions);
  const dirs = [
    [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
  ];
  const byArea = [...Array(geo.triangleCount).keys()]
    .sort((a, b) => geo.areas[b] - geo.areas[a]);
  for (const t of byArea) {
    if (dirs.length >= 18) break;
    const n = [geo.normals[t * 3], geo.normals[t * 3 + 1], geo.normals[t * 3 + 2]];
    if (n.every((v) => v === 0)) continue;
    const dup = dirs.some((d) => d[0] * n[0] + d[1] * n[1] + d[2] * n[2] > 0.985);
    if (!dup) dirs.push(n);
  }
  return dirs;
}

// down 是模型座標中「朝下」的單位向量。回傳該方向的懸空面積、高度、底面接觸面積。
export function evaluateOrientation(positions, down, overhangAngle = 45) {
  const geo = computeGeometry(positions);
  const cosLimit = Math.cos((overhangAngle * Math.PI) / 180);
  let minProj = Infinity, maxProj = -Infinity;
  const proj = new Float64Array(geo.triangleCount);
  for (let i = 0; i < positions.length; i += 3) {
    const p = positions[i] * down[0] + positions[i + 1] * down[1] + positions[i + 2] * down[2];
    if (p < minProj) minProj = p;
    if (p > maxProj) maxProj = p;
  }
  let overhangArea = 0;
  let contactArea = 0;
  const tol = Math.max(geo.diagonal * 1e-4, 1e-9);
  for (let t = 0; t < geo.triangleCount; t++) {
    const n = [geo.normals[t * 3], geo.normals[t * 3 + 1], geo.normals[t * 3 + 2]];
    const nd = n[0] * down[0] + n[1] * down[1] + n[2] * down[2];
    const cProj =
      geo.centroids[t * 3] * down[0] +
      geo.centroids[t * 3 + 1] * down[1] +
      geo.centroids[t * 3 + 2] * down[2];
    if (nd > cosLimit) {
      // 朝下面
      if (maxProj - cProj <= tol) contactArea += geo.areas[t];
      else overhangArea += geo.areas[t];
    }
    proj[t] = cProj;
  }
  return {
    down,
    overhangArea,
    height: maxProj - minProj,
    contactArea,
  };
}

export function rankOrientations(positions, overhangAngle = 45) {
  const ranked = orientationCandidates(positions)
    .map((down) => evaluateOrientation(positions, down, overhangAngle));
  ranked.sort((a, b) =>
    a.overhangArea - b.overhangArea ||
    a.height - b.height ||
    b.contactArea - a.contactArea);
  return ranked;
}

export const MATERIALS = {
  PLA: 1.24,
  PETG: 1.27,
  ABS: 1.04,
  TPU: 1.21,
};

// 材料估算（不含支撐材）：外殼體積 = min(模型體積, 表面積 × 外牆厚度)
export function estimateMaterial({ volume, area }, {
  density = 1.24,
  infill = 0.15,
  wallThickness = 1.2,
  filamentDiameter = 1.75,
} = {}) {
  const shellVolume = Math.min(volume, area * wallThickness);
  const usedVolume = shellVolume + (volume - shellVolume) * infill;
  const filamentArea = Math.PI * (filamentDiameter / 2) ** 2;
  return {
    shellVolume,
    usedVolume,
    grams: (usedVolume / 1000) * density,
    meters: usedVolume / filamentArea / 1000,
  };
}
