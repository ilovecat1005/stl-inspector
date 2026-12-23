import { parseSTL } from "./stl-parser.js";
import { STLViewer } from "./viewer.js";
import { estimateMaterial, MATERIALS } from "./analysis/checks.js";
import { SAMPLES } from "./examples.js";

const $ = (id) => document.getElementById(id);
const viewer = new STLViewer($("stage"));
const worker = new Worker(new URL("./analysis/worker.js", import.meta.url), { type: "module" });

let originalPositions = null; // 檔案原始單位
let currentPositions = null;  // 公釐、目前方向
let currentName = "";
let report = null;
let orientations = [];
let requestId = 0;
let appliedOrientation = -1;

const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");
function applyTheme(dark) {
  document.body.dataset.theme = dark ? "dark" : "light";
  $("theme-toggle").textContent = dark ? "淺色" : "深色";
  viewer.setTheme(dark);
}
applyTheme(darkQuery.matches);
$("theme-toggle").addEventListener("click", () =>
  applyTheme(document.body.dataset.theme !== "dark"));

window.addEventListener("resize", () => viewer.resize());

// 範例按鈕
for (const sample of SAMPLES) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = sample.label;
  btn.addEventListener("click", () => loadPositions(sample.make(), sample.label, true));
  $("samples").append(btn);
}

// 拖放隨時可換檔
const dropzone = $("dropzone");
const fileInput = $("file-input");
dropzone.addEventListener("click", () => fileInput.click());
dropzone.addEventListener("keydown", (e) => {
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.click(); }
});
for (const target of [dropzone, $("stage")]) {
  target.addEventListener("dragover", (e) => { e.preventDefault(); dropzone.classList.add("over"); });
  target.addEventListener("dragleave", () => dropzone.classList.remove("over"));
  target.addEventListener("drop", (e) => {
    e.preventDefault();
    dropzone.classList.remove("over");
    const file = e.dataTransfer.files?.[0];
    if (file) readFile(file);
  });
}
fileInput.addEventListener("change", () => {
  if (fileInput.files?.[0]) readFile(fileInput.files[0]);
  fileInput.value = "";
});

function readFile(file) {
  hideError();
  file.arrayBuffer().then((buffer) => {
    try {
      const positions = parseSTL(buffer);
      loadPositions(positions, file.name, false);
    } catch (err) {
      showError(err.message);
    }
  }).catch(() => showError("讀取檔案失敗，請再試一次。"));
}

function loadPositions(positions, name, isSample) {
  hideError();
  originalPositions = positions;
  currentName = name;
  appliedOrientation = -1;
  const scale = isSample ? 1 : Number($("unit").value);
  currentPositions = scale === 1 ? positions.slice() : positions.map((v) => v * scale);
  $("file-name").textContent = name;
  viewer.setMesh(currentPositions, null);
  runAnalysis();
}

function options() {
  return {
    overhangAngle: Number($("overhang-angle").value) || 45,
    thinThreshold: Number($("thin-threshold").value) || 0.8,
    printerSize: [
      Number($("printer-x").value) || 256,
      Number($("printer-y").value) || 256,
      Number($("printer-z").value) || 256,
    ],
  };
}

function runAnalysis() {
  if (!currentPositions) return;
  const id = ++requestId;
  $("checklist").textContent = "檢查中…";
  const copy = currentPositions.slice();
  worker.postMessage({ id, positions: copy, options: options() }, [copy.buffer]);
}

worker.addEventListener("message", (event) => {
  const { id, ok, report: result, orientations: ranked, error } = event.data;
  if (id !== requestId) return;
  if (!ok) { showError(`檢查失敗：${error}`); return; }
  report = result;
  orientations = ranked;
  renderAll();
});

function faceColors() {
  const triCount = currentPositions.length / 9;
  const colors = new Float32Array(triCount * 9);
  const base = [0.56, 0.71, 0.85];
  const overhang = [0.91, 0.38, 0.16];
  const thin = [0.96, 0.78, 0.16];
  const flipped = [0.62, 0.35, 0.85];
  const overhangSet = new Set(report.overhang.triangleIndices);
  const thinSet = new Set(report.thinWall.thinTriangleIndices);
  const flippedSet = new Set(report.flipped.triangleIndices);
  const component = Number($("component").value);
  for (let t = 0; t < triCount; t++) {
    let color = base;
    if (overhangSet.has(t)) color = overhang;
    if (thinSet.has(t)) color = thin;
    if (flippedSet.has(t)) color = flipped;
    if (component >= 0 && report.components.triangleComponent[t] !== component) {
      color = [0.75, 0.75, 0.75];
    }
    for (let v = 0; v < 3; v++) colors.set(color, t * 9 + v * 3);
  }
  return colors;
}

function renderAll() {
  viewer.setMesh(currentPositions, faceColors());
  viewer.setEdgeHighlights(report.holes.segments, report.nonManifold.segments);
  renderMetrics();
  renderChecklist();
  renderOrientations();
  renderMaterial();
  syncComponentOptions();
}

function fmt(n, digits = 2) {
  if (!Number.isFinite(n)) return "–";
  return n.toLocaleString("zh-TW", { maximumFractionDigits: digits });
}

function renderMetrics() {
  const g = report.geometry;
  const items = [
    ["尺寸 X×Y×Z（mm）", g.size.map((s) => fmt(s, 1)).join(" × ")],
    ["三角面", g.triangleCount.toLocaleString()],
    ["表面積", `${fmt(g.area / 100)} cm²`],
    ["體積", `${fmt(g.volume / 1000)} cm³${report.closed ? "" : "（有破洞，僅供參考）"}`],
    ["分離零件", `${report.components.count} 個`],
    ["最小壁厚（取樣）", Number.isFinite(report.thinWall.minThickness)
      ? `${fmt(report.thinWall.minThickness)} mm` : "量不到"],
  ];
  $("metrics").innerHTML = items
    .map(([k, v]) => `<div class="metric"><span>${k}</span><b>${v}</b></div>`).join("");
}

function centroidOf(tri) {
  const o = tri * 9;
  return [0, 1, 2].map((k) =>
    (currentPositions[o + k] + currentPositions[o + 3 + k] + currentPositions[o + 6 + k]) / 3);
}

function renderChecklist() {
  const bad = [], warn = [], ok = [];
  const add = (list, text, focus) => list.push({ text, focus });
  if (report.holes.edgeCount) {
    add(bad, `破洞：${report.holes.holeCount} 處、${report.holes.edgeCount} 條破洞邊（紅線）`,
      report.holes.segments[0]?.slice(0, 3));
  } else add(ok, "沒有破洞，網格封閉");
  if (report.nonManifold.edgeCount) {
    add(bad, `非流形邊：${report.nonManifold.edgeCount} 條（橘線）`,
      report.nonManifold.segments[0]?.slice(0, 3));
  } else add(ok, "沒有非流形邊");
  if (report.flipped.triangleIndices.length) {
    add(bad, `法線方向錯誤：${report.flipped.triangleIndices.length} 個面（紫色）`,
      centroidOf(report.flipped.triangleIndices[0]));
  } else if (report.flipped.inward) {
    add(bad, "法線整體朝內（有號體積為負）");
  } else add(ok, "法線方向一致");
  if (report.sizeCheck.oversize) {
    const axes = ["X", "Y", "Z"].filter((_, i) => report.sizeCheck.exceeds[i]).join("、");
    add(bad, `尺寸超出列印機範圍：${axes} 軸（${report.geometry.size.map((s) => fmt(s, 1)).join(" × ")} mm）`);
  } else add(ok, "尺寸在列印機範圍內");
  if (report.overhang.area > 0) {
    add(warn, `懸空面積 ${fmt(report.overhang.area / 100)} cm²（占表面積 ${fmt(report.overhang.ratio * 100, 1)}%，橘紅面）`,
      centroidOf(report.overhang.triangleIndices[0]));
  } else add(ok, "沒有超過門檻的懸空面");
  if (report.thinWall.thinTriangleIndices.length) {
    add(warn, `薄壁：最小 ${fmt(report.thinWall.minThickness)} mm，低於 ${fmt(report.thinWall.threshold, 1)} mm 的取樣面 ${report.thinWall.thinTriangleIndices.length} 個（黃色）${report.closed ? "" : "；有破洞，量測可能不準"}`,
      centroidOf(report.thinWall.thinTriangleIndices[0]));
  } else add(ok, `薄壁檢查通過（最小取樣壁厚 ${fmt(report.thinWall.minThickness)} mm）`);
  if (report.components.count > 1) {
    add(warn, `分離零件 ${report.components.count} 個，可在下方逐一顯示`);
  }
  const group = (title, cls, items) => items.length ? `
    <div class="check-group ${cls}"><h3>${title}</h3>
    ${items.map((item, i) =>
      `<button type="button" class="check-item" data-group="${cls}" data-index="${i}">${item.text}</button>`).join("")}
    </div>` : "";
  $("checklist").innerHTML =
    group("需要修正", "bad", bad) + group("建議注意", "warn", warn) + group("沒有問題", "ok", ok);
  const groups = { bad, warn, ok };
  $("checklist").querySelectorAll(".check-item").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = groups[btn.dataset.group][Number(btn.dataset.index)];
      if (item.focus) viewer.focusOn(item.focus);
    });
  });
}

function dirLabel(down) {
  const names = ["+X", "-X", "+Y", "-Y", "+Z", "-Z"];
  const axis = down.findIndex((v, i) => Math.abs(v) > 0.99 && i >= 0);
  if (axis >= 0) return `${names[axis * 2 + (down[axis] < 0 ? 1 : 0)]} 朝下`;
  return `法線 (${down.map((v) => fmt(v)).join(", ")}) 朝下`;
}

function renderOrientations() {
  $("orientations").innerHTML = orientations.map((o, i) => `
    <button type="button" class="orient-item" data-index="${i}" aria-pressed="${i === appliedOrientation}">
      ${i + 1}. ${dirLabel(o.down)}<br>
      懸空 ${fmt(o.overhangArea / 100)} cm²・高度 ${fmt(o.height, 1)} mm・底面接觸 ${fmt(o.contactArea / 100)} cm²
      ${i === 0 ? "<br>推薦：懸空最少，其次高度低、接觸面大" : ""}
    </button>`).join("");
  $("orientations").querySelectorAll(".orient-item").forEach((btn) => {
    btn.addEventListener("click", () => applyOrientation(Number(btn.dataset.index)));
  });
}

// 把 down 方向轉到 -Z（朝下），更新模型並重新檢查
function applyOrientation(index) {
  const down = orientations[index].down;
  const target = [0, 0, -1];
  const axis = [
    down[1] * target[2] - down[2] * target[1],
    down[2] * target[0] - down[0] * target[2],
    down[0] * target[1] - down[1] * target[0],
  ];
  const axisLen = Math.hypot(...axis);
  const dot = down[0] * target[0] + down[1] * target[1] + down[2] * target[2];
  const rotated = new Float32Array(currentPositions.length);
  if (axisLen < 1e-9) {
    if (dot > 0) rotated.set(currentPositions);
    else {
      for (let i = 0; i < currentPositions.length; i += 3) {
        rotated[i] = currentPositions[i];
        rotated[i + 1] = -currentPositions[i + 1];
        rotated[i + 2] = -currentPositions[i + 2];
      }
    }
  } else {
    const [x, y, z] = axis.map((v) => v / axisLen);
    const angle = Math.acos(Math.min(1, Math.max(-1, dot)));
    const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
    const m = [
      t * x * x + c, t * x * y - s * z, t * x * z + s * y,
      t * x * y + s * z, t * y * y + c, t * y * z - s * x,
      t * x * z - s * y, t * y * z + s * x, t * z * z + c,
    ];
    for (let i = 0; i < currentPositions.length; i += 3) {
      const px = currentPositions[i], py = currentPositions[i + 1], pz = currentPositions[i + 2];
      rotated[i] = m[0] * px + m[1] * py + m[2] * pz;
      rotated[i + 1] = m[3] * px + m[4] * py + m[5] * pz;
      rotated[i + 2] = m[6] * px + m[7] * py + m[8] * pz;
    }
  }
  // 底面移到 z=0
  let minZ = Infinity;
  for (let i = 2; i < rotated.length; i += 3) minZ = Math.min(minZ, rotated[i]);
  for (let i = 2; i < rotated.length; i += 3) rotated[i] -= minZ;
  currentPositions = rotated;
  appliedOrientation = index;
  viewer.setMesh(currentPositions, null);
  runAnalysis();
}

function renderMaterial() {
  if (!report) return;
  const est = estimateMaterial(
    { volume: report.geometry.volume, area: report.geometry.area },
    {
      density: Number($("density").value) || 1.24,
      infill: (Number($("infill").value) || 0) / 100,
      wallThickness: Number($("wall").value) || 0,
      filamentDiameter: Number($("filament").value) || 1.75,
    });
  $("material-result").innerHTML = [
    ["估計用料體積", `${fmt(est.usedVolume / 1000)} cm³`],
    ["估計重量", `${fmt(est.grams, 1)} g`],
    ["線材長度", `${fmt(est.meters)} m`],
    ["說明", "估算，不含支撐材"],
  ].map(([k, v]) => `<div class="metric"><span>${k}</span><b>${v}</b></div>`).join("");
}

function syncComponentOptions() {
  const select = $("component");
  const current = select.value;
  select.innerHTML = `<option value="-1">全部</option>` +
    report.components.sizes.map((size, i) =>
      `<option value="${i}">零件 ${i + 1}（${size} 面）</option>`).join("");
  select.value = [...select.options].some((o) => o.value === current) ? current : "-1";
}

for (const id of ["printer-x", "printer-y", "printer-z", "overhang-angle", "thin-threshold"]) {
  $(id).addEventListener("change", runAnalysis);
}
$("unit").addEventListener("change", () => {
  if (!originalPositions) return;
  const scale = Number($("unit").value);
  currentPositions = originalPositions.map((v) => v * scale);
  appliedOrientation = -1;
  viewer.setMesh(currentPositions, null);
  runAnalysis();
});
$("component").addEventListener("change", () => {
  if (!report) return;
  viewer.setMesh(currentPositions, faceColors());
  viewer.setEdgeHighlights(report.holes.segments, report.nonManifold.segments);
});
$("material").addEventListener("change", () => {
  $("density").value = MATERIALS[$("material").value];
  renderMaterial();
});
for (const id of ["density", "infill", "wall", "filament"]) {
  $(id).addEventListener("change", renderMaterial);
}
$("wire-toggle").addEventListener("change", (e) => viewer.setWireframe(e.target.checked));
$("reset-btn").addEventListener("click", () => viewer.reset());

$("download-stl").addEventListener("click", () => {
  if (!currentPositions) return;
  const triCount = currentPositions.length / 9;
  const buffer = new ArrayBuffer(84 + triCount * 50);
  const view = new DataView(buffer);
  view.setUint32(80, triCount, true);
  for (let i = 0; i < triCount; i++) {
    const o = i * 9;
    const a = currentPositions.slice(o, o + 3);
    const b = currentPositions.slice(o + 3, o + 6);
    const c = currentPositions.slice(o + 6, o + 9);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(...n) || 1;
    n = n.map((x) => x / len);
    const base = 84 + i * 50;
    n.forEach((x, k) => view.setFloat32(base + k * 4, x, true));
    for (let k = 0; k < 9; k++) view.setFloat32(base + 12 + k * 4, currentPositions[o + k], true);
  }
  download(new Blob([buffer], { type: "model/stl" }), "oriented.stl");
});

$("save-png").addEventListener("click", () => {
  if (!report) return;
  const modelCanvas = viewer.snapshot();
  const canvas = document.createElement("canvas");
  canvas.width = 1440;
  canvas.height = 1000;
  const ctx = canvas.getContext("2d");
  const dark = document.body.dataset.theme === "dark";
  ctx.fillStyle = dark ? "#14171b" : "#efeadf";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = dark ? "#e8e4da" : "#23201a";
  ctx.font = "bold 34px sans-serif";
  ctx.fillText("3D 列印健檢報告", 40, 56);
  ctx.font = "22px monospace";
  ctx.fillText(currentName, 40, 92);
  ctx.drawImage(modelCanvas, 40, 120, 860, 820);
  const g = report.geometry;
  const lines = [
    `尺寸 ${g.size.map((s) => fmt(s, 1)).join(" × ")} mm`,
    `三角面 ${g.triangleCount.toLocaleString()}`,
    `表面積 ${fmt(g.area / 100)} cm²`,
    `體積 ${fmt(g.volume / 1000)} cm³`,
    `破洞 ${report.holes.holeCount} 處 / ${report.holes.edgeCount} 邊`,
    `非流形邊 ${report.nonManifold.edgeCount} 條`,
    `法線錯誤 ${report.flipped.triangleIndices.length} 面`,
    `分離零件 ${report.components.count} 個`,
    `懸空面積 ${fmt(report.overhang.area / 100)} cm²`,
    `最小壁厚 ${fmt(report.thinWall.minThickness)} mm`,
    `尺寸超限 ${report.sizeCheck.oversize ? "是" : "否"}`,
  ];
  lines.forEach((line, i) => ctx.fillText(line, 940, 170 + i * 44));
  canvas.toBlob((blob) => download(blob, "print-check.png"));
});

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showError(text) {
  $("error").textContent = `⚠️ ${text}`;
  $("error").hidden = false;
}
function hideError() { $("error").hidden = true; }

// 首次開啟載入有問題的範例，讓人立刻看到健檢在做什麼
loadPositions(SAMPLES[1].make(), SAMPLES[1].label, true);
