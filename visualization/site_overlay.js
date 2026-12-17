// Standalone site page: same component builder the main viewer uses (site_layer.js),
// plus an optional building mesh for context.
import * as THREE from "three";
import { OrbitControls } from "./vendor/controls/OrbitControls.js";
import { GLTFLoader } from "./vendor/loaders/GLTFLoader.js";
import { buildSiteLayer, alignToModel } from "./site_layer.js";

const canvas = document.getElementById("scene");
const statusEl = document.getElementById("status");
const legendEl = document.getElementById("legend");

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b1220);

const camera = new THREE.PerspectiveCamera(45, 1, 1, 6000);
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.maxPolarAngle = Math.PI * 0.49;

scene.add(new THREE.HemisphereLight(0xffffff, 0x334155, 1.6));
scene.add(new THREE.AmbientLight(0xffffff, 0.55));
const sun = new THREE.DirectionalLight(0xffffff, 2.0);
sun.position.set(160, 320, 200);
scene.add(sun);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(1600, 1600),
  new THREE.MeshBasicMaterial({ color: 0x0d1526 }),
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.05;
scene.add(ground);

let siteGroup = null;
let modelGroup = null;
let fitBox = null;

function fit(box) {
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const d = Math.max(size.x, size.z) || 100;
  camera.position.set(center.x + d * 0.55, center.y + d * 0.62, center.z + d * 0.8);
  camera.lookAt(center);
  camera.near = 0.5;
  camera.far = d * 12;
  camera.updateProjectionMatrix();
  controls.target.copy(center);
  controls.update();
}

function resize() {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (canvas.width !== w || canvas.height !== h) {
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
}

function animate() {
  requestAnimationFrame(animate);
  resize();
  controls.update();
  renderer.render(scene, camera);
}

function legend(rows) {
  legendEl.innerHTML = rows
    .map(([color, text]) => `<span><i style="background:${color}"></i>${text}</span>`)
    .join("");
}

document.querySelectorAll("[data-layer]").forEach((input) => {
  input.addEventListener("change", () => {
    const on = input.checked;
    if (input.dataset.layer === "site" && siteGroup) siteGroup.visible = on;
    if (input.dataset.layer === "model" && modelGroup) modelGroup.visible = on;
  });
});

async function main() {
  const payload = await (await fetch("./data/site_layout.json", { cache: "no-store" })).json();

  siteGroup = buildSiteLayer(scene, payload);

  try {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync("../geometry/source_model.glb");
    modelGroup = gltf.scene;
    modelGroup.traverse((node) => {
      if (node.isMesh) {
        node.material = new THREE.MeshStandardMaterial({
          color: 0xe8eef5,
          emissive: 0x4a5a6e,
          emissiveIntensity: 0.55,
          roughness: 0.9,
          metalness: 0.0,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.38,
        });
      }
    });
    scene.add(modelGroup);
    alignToModel(siteGroup, payload, modelGroup);
    document.getElementById("model-status").textContent = "building mesh aligned to the footprint";
  } catch (error) {
    console.warn("building mesh not available:", error);
    document.getElementById("model-status").textContent = "building mesh unavailable (site only)";
    if (payload.building && payload.building.bbox) {
      const b = payload.building.bbox;
      const shape = new THREE.Shape([
        new THREE.Vector2(b[0], b[1]),
        new THREE.Vector2(b[2], b[1]),
        new THREE.Vector2(b[2], b[3]),
        new THREE.Vector2(b[0], b[3]),
      ]);
      const geom = new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2).scale(1, 1, -1);
      const slab = new THREE.Mesh(
        geom,
        new THREE.MeshBasicMaterial({ color: 0x93c5fd, transparent: true, opacity: 0.25 }),
      );
      slab.position.y = 0.12;
      scene.add(slab);
    }
  }

  fitBox = new THREE.Box3().setFromObject(siteGroup);
  fit(fitBox);
  document.getElementById("fit").addEventListener("click", () => fit(fitBox));

  const h = payload.hoarding || {};
  statusEl.textContent = `${payload.profile || ""} · validation ${payload.validation || "-"}`;
  legend([
    ["#f2c14e", `site boundary · ${Math.round(payload.boundary.area_m2).toLocaleString()} m²`],
    ["#64748b", `ring road · ${payload.road.width_m} m`],
    ["#93c5fd", `building · ${Math.round(payload.building.area_m2).toLocaleString()} m²`],
    ["#f97316", "gate · 8 m"],
    ["#c3ccd6", `hoarding · ${Math.round(h.length_m || 0)} m`],
  ]);
  document.body.dataset.ready = "1";
  animate();
}

main().catch((error) => {
  statusEl.textContent = `failed: ${error.message}`;
  console.error(error);
});
