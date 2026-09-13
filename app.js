import { parseSTL, computeMetrics } from "./stl-parser.js";
import { STLViewer } from "./viewer.js";

const $ = (id) => document.getElementById(id);
const dropzone = $("dropzone");
const fileInput = $("file-input");
const stage = $("stage");
const hud = $("hud");
const errorBox = $("error");

const viewer = new STLViewer(stage);
window.addEventListener("resize", () => viewer.resize());

dropzone.addEventListener("click", () => fileInput.click());
dropzone.addEventListener("dragover", (e) => { e.preventDefault(); dropzone.classList.add("over"); });
dropzone.addEventListener("dragleave", () => dropzone.classList.remove("over"));
dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  dropzone.classList.remove("over");
  const file = e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) readFile(file);
});
fileInput.addEventListener("change", () => {
  if (fileInput.files && fileInput.files[0]) readFile(fileInput.files[0]);
});
$("wire-toggle").addEventListener("change", (e) => viewer.setWireframe(e.target.checked));
$("reset-btn").addEventListener("click", () => viewer.reset());

function readFile(file) {
  errorBox.hidden = true;
  const reader = new FileReader();
  reader.onerror = () => showError("讀取檔案失敗，請再試一次。");
  reader.onload = () => {
    try {
      const positions = parseSTL(reader.result);
      if (positions.length === 0) return showError("解析不到任何三角形，請確認這是有效的 STL 檔。");
      const m = computeMetrics(positions);
      viewer.setMesh(positions);
      dropzone.hidden = true;
      stage.hidden = false;
      hud.hidden = false;
      viewer.resize();
      fillStats(m, file.name);
    } catch (err) {
      console.error(err);
      showError(`解析失敗：${err.message}`);
    }
  };
  reader.readAsArrayBuffer(file);
}

function fillStats(m, name) {
  $("m-size").textContent = `${fmt(m.size.x)} × ${fmt(m.size.y)} × ${fmt(m.size.z)}`;
  $("m-tris").textContent = m.triangleCount.toLocaleString();
  $("m-area").textContent = `${fmt(m.areaCm2)} cm²`;
  $("m-vol").textContent = `${fmt(m.volumeCm3)} cm³`;
  $("m-fil").textContent = `${fmt(m.filamentMeters)} m`;
  $("m-gram").textContent = `${fmt(m.filamentGrams)} g`;
  const title = document.createElement("div");
  title.className = "file-name";
  title.textContent = name;
  hud.prepend(title);
}

function fmt(n) {
  if (!Number.isFinite(n)) return "–";
  if (n >= 1000) return n.toLocaleString("zh-TW", { maximumFractionDigits: 0 });
  return n.toLocaleString("zh-TW", { maximumFractionDigits: 2 });
}

function showError(text) {
  errorBox.textContent = `⚠️ ${text}`;
  errorBox.hidden = false;
}
