// stl-inspector — three.js 場景與輕量軌道控制（避免引入 OrbitControls 依賴）。

import * as THREE from "./vendor/three.module.min.js";

export class STLViewer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    container.append(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x161b22);

    this.camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 100000);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x334455, 1.1);
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, 2, 1.5);
    this.scene.add(hemi, key);

    this.grid = new THREE.GridHelper(100, 20, 0x3a4450, 0x232b34);
    this.scene.add(this.grid);

    this.mesh = null;
    this.spherical = { radius: 100, theta: Math.PI / 4, phi: Math.PI / 3 };
    this.target = new THREE.Vector3();
    this._bindControls();
    this._loop();
  }

  setMesh(positions) {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh.material.dispose();
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const scale = Math.max(size.x, size.y, size.z) || 1;

    geometry.translate(-center.x, -center.y, -center.z);
    this.mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: 0x7fb2ff, metalness: 0.1, roughness: 0.55, flatShading: true,
    }));
    this.scene.add(this.mesh);

    // 網格與相機距離隨模型尺寸調整
    this.scene.remove(this.grid);
    const gridDivisions = 20;
    const gridSize = Math.ceil(scale * 3 / 10) * 10;
    this.grid = new THREE.GridHelper(gridSize, gridDivisions, 0x3a4450, 0x232b34);
    this.grid.position.y = -size.y / 2 - scale * 0.02;
    this.scene.add(this.grid);

    this.target.set(0, 0, 0);
    this.spherical.radius = scale * 2.2;
    this.updateCamera();
  }

  reset() {
    this.spherical.theta = Math.PI / 4;
    this.spherical.phi = Math.PI / 3;
    this.updateCamera();
  }

  setWireframe(on) {
    if (this.mesh) this.mesh.material.wireframe = on;
  }

  _bindControls() {
    const el = this.renderer.domElement;
    let dragging = false;
    let panning = false;
    let lastX = 0;
    let lastY = 0;

    el.addEventListener("pointerdown", (e) => {
      dragging = true;
      panning = e.button === 2 || e.shiftKey;
      lastX = e.clientX;
      lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (panning) {
        const panScale = this.spherical.radius / 600;
        const right = new THREE.Vector3().setFromSphericalCoords(1, Math.PI / 2, this.spherical.theta + Math.PI / 2);
        this.target.addScaledVector(right, -dx * panScale);
        this.target.y += dy * panScale;
      } else {
        this.spherical.theta -= dx * 0.008;
        this.spherical.phi = Math.min(Math.PI - 0.05, Math.max(0.05, this.spherical.phi - dy * 0.008));
      }
      this.updateCamera();
    });
    el.addEventListener("pointerup", () => { dragging = false; panning = false; });
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.spherical.radius *= e.deltaY > 0 ? 1.1 : 0.9;
      this.updateCamera();
    }, { passive: false });
  }

  updateCamera() {
    this.camera.position.setFromSphericalCoords(this.spherical.radius, this.spherical.phi, this.spherical.theta);
    this.camera.position.add(this.target);
    this.camera.lookAt(this.target);
  }

  resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _loop() {
    requestAnimationFrame(() => this._loop());
    this.renderer.render(this.scene, this.camera);
  }
}
