// stl-inspector — STL 解析與量測（純函式，方便測試）。
// 支援 binary 與 ASCII STL，回傳三角形頂點陣列與幾何統計。

export function isBinarySTL(buffer) {
  if (buffer.byteLength < 84) return false;
  const view = new DataView(buffer);
  const count = view.getUint32(80, true);
  // 長度大於等於計算值就視為二進位，尾端多餘 bytes 忽略。
  // 不能只用開頭 solid 判斷：有些二進位檔標頭也以 solid 開頭。
  return count > 0 && 84 + count * 50 <= buffer.byteLength;
}

// 回傳 Float32Array：每個三角形 9 個數字（3 頂點 × xyz）。
export function parseSTL(buffer) {
  if (!buffer || buffer.byteLength === 0) {
    throw new Error("檔案是空的，請確認這是有效的 STL 檔。");
  }
  if (isBinarySTL(buffer)) return parseBinary(buffer);
  if (buffer.byteLength >= 84) {
    const view = new DataView(buffer);
    const count = view.getUint32(80, true);
    if (count > 0 && 84 + count * 50 > buffer.byteLength) {
      const ascii = tryParseASCII(buffer);
      if (ascii) return ascii;
      throw new Error(`檔案不完整：標頭說有 ${count} 個三角形，但檔案長度不夠。`);
    }
    if (count === 0) {
      const ascii = tryParseASCII(buffer);
      if (ascii) return ascii;
      throw new Error("這個 STL 檔裡沒有任何三角形。");
    }
  }
  const ascii = tryParseASCII(buffer);
  if (ascii) return ascii;
  throw new Error("解析不到任何三角形，請確認這是有效的 STL 檔。");
}

function parseBinary(buffer) {
  const view = new DataView(buffer);
  const count = view.getUint32(80, true);
  const positions = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) {
    const base = 84 + i * 50 + 12; // 跳過 80 byte 標頭與 12 byte 法向量
    for (let v = 0; v < 9; v++) {
      const value = view.getFloat32(base + v * 4, true);
      if (!Number.isFinite(value)) {
        throw new Error(`第 ${i + 1} 個三角形有無效座標（NaN 或無限大），檔案可能已損壞。`);
      }
      positions[i * 9 + v] = value;
    }
  }
  return positions;
}

function tryParseASCII(buffer) {
  const text = new TextDecoder().decode(buffer);
  if (!/facet|vertex/.test(text)) return null;
  const vertices = [];
  const re = /vertex\s+([^\s]+)\s+([^\s]+)\s+([^\s]+)/g;
  for (const m of text.matchAll(re)) {
    const x = parseFloat(m[1]), y = parseFloat(m[2]), z = parseFloat(m[3]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new Error("ASCII STL 裡有無效座標（NaN 或無限大），檔案可能已損壞。");
    }
    vertices.push(x, y, z);
  }
  if (vertices.length === 0 || vertices.length % 9 !== 0) return null;
  return new Float32Array(vertices);
}

export function computeMetrics(positions) {
  const triCount = positions.length / 9;
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  let area = 0;
  let volume = 0;

  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i], ay = positions[i + 1], az = positions[i + 2];
    const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5];
    const cx = positions[i + 6], cy = positions[i + 7], cz = positions[i + 8];
    for (const [x, y, z] of [[ax, ay, az], [bx, by, bz], [cx, cy, cz]]) {
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
    }
    // 表面積：0.5 |AB × AC|
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    area += 0.5 * Math.hypot(nx, ny, nz);
    // 體積：四面體有號體積 (A · (B × C)) / 6，封閉網格加總後取絕對值
    volume += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
  }

  volume = Math.abs(volume);

  // 以 1.75mm PLA 線材、100% 填充估計：截面積 π(1.75/2)² ≈ 2.405 mm²，密度 1.24 g/cm³
  const filamentArea = Math.PI * (1.75 / 2) ** 2;
  const volumeCm3 = volume / 1000;
  return {
    triangleCount: triCount,
    size: { x: max[0] - min[0], y: max[1] - min[1], z: max[2] - min[2] },
    areaCm2: area / 100,
    volumeCm3,
    filamentMeters: volume / filamentArea / 1000,
    filamentGrams: volumeCm3 * 1.24,
  };
}
