// viewer.js — three.js 場景：模型、問題標示（邊線與面著色）、輕量軌道控制。
import * as THREE from "./vendor/three.module.min.js";

export class STLViewer {
  constructor(container) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100000);
    const hemi = new THREE.HemisphereLight(0xffffff, 0x445566, 1.15);
    const key = new THREE.DirectionalLight(0xffffff, 1.7);
    key.position.set(1, 2, 1.5);
    this.scene.add(hemi, key);
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.mesh = null;
    this.lines = [];
    this.center = new THREE.Vector3();
    this.spherical = { radius: 100, theta: Math.PI / 4, phi: Math.PI / 3 };
    this.target = new THREE.Vector3();
    container.append(this.renderer.domElement);
    this._bindControls();
    this.resize();
    this._loop();
  }

  setTheme(dark) {
    this.scene.background = new THREE.Color(dark ? 0x14181d : 0xe9e6dd);
  }

  setMesh(positions, colors) {
    this._clear();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions.slice(), 3));
    if (colors) geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    const box = geometry.boundingBox;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    this.center.copy(center);
    geometry.translate(-center.x, -center.y, -center.z);
    this.mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      vertexColors: Boolean(colors),
      color: colors ? 0xffffff : 0x8fb4d9,
      metalness: 0.08, roughness: 0.55, flatShading: true, side: THREE.DoubleSide,
    }));
    this.group.add(this.mesh);
    const scale = Math.max(size.x, size.y, size.z) || 1;
    const gridSize = Math.ceil((scale * 3) / 10) * 10;
    const grid = new THREE.GridHelper(gridSize, 20, 0x8a8578, 0xb8b2a4);
    grid.rotation.x = Math.PI / 2;
    grid.position.z = box.min.z - center.z - scale * 0.02;
    this.group.add(grid);
    this.group.rotation.x = -Math.PI / 2;
    this.target.set(0, 0, 0);
    this.spherical.radius = scale * 2.1;
    this.updateCamera();
  }

  setEdgeHighlights(holeSegments, nonManifoldSegments) {
    for (const line of this.lines) {
      this.group.remove(line);
      line.geometry.dispose();
      line.material.dispose();
    }
    this.lines = [];
    const add = (segments, color) => {
      if (!segments?.length) return;
      const arr = new Float32Array(segments.length * 6);
      segments.forEach((s, i) => {
        for (let v = 0; v < 2; v++) {
          arr[i * 6 + v * 3] = s[v * 3] - this.center.x;
          arr[i * 6 + v * 3 + 1] = s[v * 3 + 1] - this.center.y;
          arr[i * 6 + v * 3 + 2] = s[v * 3 + 2] - this.center.z;
        }
      });
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(arr, 3));
      const line = new THREE.LineSegments(
        geometry, new THREE.LineBasicMaterial({ color }));
      this.group.add(line);
      this.lines.push(line);
    };
    add(holeSegments, 0xd92626);
    add(nonManifoldSegments, 0xe07b00);
  }

  setWireframe(on) {
    if (this.mesh) this.mesh.material.wireframe = on;
  }

  focusOn(point) {
    if (!point) return;
    const local = new THREE.Vector3(
      point[0] - this.center.x, point[1] - this.center.y, point[2] - this.center.z);
    this.target.copy(local.applyEuler(new THREE.Euler(-Math.PI / 2, 0, 0)));
    this.updateCamera();
  }

  reset() {
    this.spherical.theta = Math.PI / 4;
    this.spherical.phi = Math.PI / 3;
    this.target.set(0, 0, 0);
    this.updateCamera();
  }

  snapshot() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement;
  }

  _clear() {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      child.geometry?.dispose();
      child.material?.dispose();
    }
    this.mesh = null;
    this.lines = [];
  }

  _bindControls() {
    const el = this.renderer.domElement;
    let dragging = false, panning = false, lastX = 0, lastY = 0;
    el.addEventListener("pointerdown", (e) => {
      dragging = true;
      panning = e.button === 2 || e.shiftKey;
      lastX = e.clientX; lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX, dy = e.clientY - lastY;
      lastX = e.clientX; lastY = e.clientY;
      if (panning) {
        const panScale = this.spherical.radius / 600;
        const right = new THREE.Vector3().setFromSphericalCoords(
          1, Math.PI / 2, this.spherical.theta + Math.PI / 2);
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
    this.camera.position.setFromSphericalCoords(
      this.spherical.radius, this.spherical.phi, this.spherical.theta);
    this.camera.position.add(this.target);
    this.camera.lookAt(this.target);
  }

  resize() {
    const w = this.container.clientWidth || 600;
    const h = this.container.clientHeight || 480;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _loop() {
    requestAnimationFrame(() => this._loop());
    this.renderer.render(this.scene, this.camera);
  }
}
