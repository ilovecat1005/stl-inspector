// analysis/worker.js — 在 Web Worker 執行健檢，畫面不卡住。
import { analyzeMesh, rankOrientations } from "./checks.js";

self.addEventListener("message", (event) => {
  const { id, positions, options } = event.data;
  try {
    const report = analyzeMesh(positions, options);
    const orientations = rankOrientations(positions, options?.overhangAngle ?? 45).slice(0, 3);
    self.postMessage({ id, ok: true, report, orientations });
  } catch (err) {
    self.postMessage({ id, ok: false, error: err.message });
  }
});
