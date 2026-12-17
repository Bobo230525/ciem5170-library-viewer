// Site layer for the main viewer: boundary, ring road, gates with furniture, hoarding.
// Built from visualization/data/site_layout.json; plan (x, y) maps to world (x, height, -y)
// so the layer lines up with the glTF model.
import * as THREE from "three";

const COLORS = {
  boundary: 0xf2c14e,
  road: 0x64748b,
  building: 0x93c5fd,
  hoarding: 0xc3ccd6,
  hoardingEdge: 0x8b98a5,
  steel: 0x9aa7b4,
  concrete: 0xd6dde5,
  pier: 0xc9d2dc,
  gateLeaf: 0x9fb3c8,
  boom: 0xd9483b,
  bollard: 0xf0b429,
  room: 0xe8eef5,
  glass: 0x7fb3d5,
  water: 0x38bdf8,
  dark: 0x33415c,
};

/* ---------------------------------------------------------------- helpers */

function shapeFromRing(ring, holes = []) {
  const shape = new THREE.Shape(ring.map(([x, y]) => new THREE.Vector2(x, y)));
  holes.forEach((hole) => {
    shape.holes.push(new THREE.Path(hole.map(([x, y]) => new THREE.Vector2(x, y))));
  });
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function flatShape(ring, holes, color, opacity) {
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: opacity >= 1,
  });
  return new THREE.Mesh(shapeFromRing(ring, holes), material);
}

function ringLine(ring, color, y = 0.3) {
  const points = ring.map(([x, z]) => new THREE.Vector3(x, y, -z));
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  return new THREE.Line(geometry, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 }));
}

function mergeGeometries(geometries) {
  const prepared = geometries
    .filter(Boolean)
    .map((geometry) => {
      const g = geometry.index ? geometry.toNonIndexed() : geometry;
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) {
        g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
      }
      return g;
    });
  if (!prepared.length) return null;

  const total = prepared.reduce((sum, g) => sum + g.attributes.position.count, 0);
  const merged = new THREE.BufferGeometry();
  for (const name of ["position", "normal", "uv"]) {
    const size = name === "uv" ? 2 : 3;
    const array = new Float32Array(total * size);
    let offset = 0;
    for (const g of prepared) {
      array.set(g.attributes[name].array, offset);
      offset += g.attributes.position.count * size;
    }
    merged.setAttribute(name, new THREE.BufferAttribute(array, size));
  }
  prepared.forEach((g) => g.dispose());
  return merged;
}

function meshOf(geometries, material) {
  const geometry = mergeGeometries(geometries);
  return geometry ? new THREE.Mesh(geometry, material) : null;
}

function panelTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#c8d1da";
  ctx.fillRect(0, 0, 32, 32);
  ctx.fillStyle = "#b2bcc8";
  ctx.fillRect(0, 0, 6, 32);
  ctx.fillStyle = "#dde4ec";
  ctx.fillRect(6, 0, 3, 32);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

// geometry for a box that runs from plan point a to plan point b
function segmentGeometry(a, b, height, thickness, yBase, uvRepeat = 0) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return null;
  const geometry = new THREE.BoxGeometry(length, height, thickness);
  if (uvRepeat) {
    const uv = geometry.attributes.uv;
    for (let i = 0; i < uv.count; i += 1) uv.setX(i, uv.getX(i) * (length / uvRepeat));
    uv.needsUpdate = true;
  }
  const matrix = new THREE.Matrix4()
    .makeRotationY(Math.atan2(dy, dx))
    .setPosition((a[0] + b[0]) / 2, yBase + height / 2, -(a[1] + b[1]) / 2);
  geometry.applyMatrix4(matrix);
  return geometry;
}

function boxGeometry(w, h, d, x, y, z) {
  const geometry = new THREE.BoxGeometry(w, h, d);
  geometry.translate(x, y, z);
  return geometry;
}

function cylinderGeometry(radius, height, x, y, z, segments = 12) {
  const geometry = new THREE.CylinderGeometry(radius, radius, height, segments);
  geometry.translate(x, y, z);
  return geometry;
}

/* ---------------------------------------------------------------- building parts */

function addHoarding(group, payload, materials) {
  const hoarding = payload.hoarding;
  if (!hoarding?.runs?.length) return;

  const height = hoarding.height_m || 2.4;
  const thickness = 0.12;
  const panels = [];
  const edges = [];
  const posts = [];
  const bases = [];
  const piers = [];

  hoarding.runs.forEach((run) => {
    for (let i = 0; i < run.length - 1; i += 1) {
      panels.push(segmentGeometry(run[i], run[i + 1], height, thickness, 0, 0.5));
      edges.push(segmentGeometry(run[i], run[i + 1], 0.08, thickness + 0.05, height));
      bases.push(segmentGeometry(run[i], run[i + 1], 0.15, thickness + 0.18, -0.15));
    }
  });

  (hoarding.posts || []).forEach(([x, y]) => {
    posts.push(boxGeometry(0.14, height + 0.14, 0.14, x, (height + 0.14) / 2, -y));
    bases.push(boxGeometry(0.34, 0.08, 0.34, x, 0.04, -y));
  });

  (hoarding.piers || []).forEach(([x, y]) => {
    piers.push(boxGeometry(0.42, height + 0.3, 0.42, x, (height + 0.3) / 2, -y));
    edges.push(boxGeometry(0.58, 0.1, 0.58, x, height + 0.35, -y));
  });

  const parts = [
    meshOf(panels, materials.panel),
    meshOf(edges, materials.edge),
    meshOf(posts, materials.steel),
    meshOf(bases, materials.concrete),
    meshOf(piers, materials.pier),
  ];
  parts.filter(Boolean).forEach((mesh) => group.add(mesh));
}

function addGate(group, gate, materials) {
  const alongY = gate.edge === "west" || gate.edge === "east";
  const inward = gate.edge === "west" ? 1 : gate.edge === "east" ? -1 : 0;
  const half = gate.width / 2;
  const y0 = gate.y - half;
  const y1 = gate.y + half;
  const leafH = 2.15;

  // world position helper: (offset along the opening, offset inward from the line)
  const at = (alongPlan, inPlan) =>
    alongY ? [gate.x + inward * inPlan, alongPlan] : [alongPlan, gate.y + inward * inPlan];

  const leaves = [];
  const frames = [];
  const steel = [];
  const concrete = [];

  const leafW = half - 0.25;
  const planX = gate.x;

  // both leaves run along the opening line; one closed, one parked past the opening
  const closed = segmentGeometry([planX, y0 + 0.12], [planX, y0 + 0.12 + leafW], leafH, 0.07, 0);
  const second = segmentGeometry([planX, y1 - 0.12 - leafW], [planX, y1 - 0.12], leafH, 0.07, 0);
  [closed, second].forEach((leaf) => leaf && leaves.push(leaf));
  for (const [yA, yB] of [[y0 + 0.12, y0 + 0.12 + leafW], [y1 - 0.12 - leafW, y1 - 0.12]]) {
    [0.3, 1.05, 1.85].forEach((h) => {
      const rail = segmentGeometry([planX, yA], [planX, yB], 0.08, 0.13, h);
      if (rail) frames.push(rail);
    });
  }

  // piers at both ends of the vehicle opening
  for (const yEnd of [y0, y1]) {
    concrete.push(boxGeometry(0.42, 2.75, 0.42, planX, 1.375, -yEnd));
    steel.push(boxGeometry(0.56, 0.1, 0.56, planX, 2.8, -yEnd));
  }

  // boom barrier, spanning the opening at 0.95 m
  const [ox, oy] = at(gate.y, 1.25);
  steel.push(cylinderGeometry(0.17, 0.95, ox, 0.48, -oy));
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, gate.width - 0.5, 10), materials.boom);
  boom.rotation.x = Math.PI / 2;
  boom.position.set(ox, 0.95, -oy);
  group.add(boom);

  // pedestrian leaf
  const ped = segmentGeometry([planX, y1 + 0.95], [planX, y1 + 0.95 + (gate.pedestrian_m || 1.2)], 2.0, 0.06, 0);
  if (ped) leaves.push(ped);

  // bollards
  const count = Math.max(0, gate.bollards || 0);
  for (let i = 0; i < count; i += 1) {
    const t = count === 1 ? gate.y : y0 + 0.8 + (i * (gate.width - 1.6)) / (count - 1);
    const [sx, sy] = at(t, 1.6);
    steel.push(cylinderGeometry(0.12, 0.95, sx, 0.475, -sy));
  }

  const room = gate.guard_room;
  if (room) {
    const w = room.width_m || 3;
    const l = room.length_m || 3;
    group.add(new THREE.Mesh(new THREE.BoxGeometry(w, 2.55, l), materials.room)
      .translateX(room.x_m).translateY(1.275).translateZ(-room.y_m));
    group.add(new THREE.Mesh(new THREE.BoxGeometry(w + 0.4, 0.14, l + 0.4), materials.edge)
      .translateX(room.x_m).translateY(2.62).translateZ(-room.y_m));
    // glazing and door sit on the face that looks back at the gate
    const faceX = room.x_m + inward * (w / 2 + 0.02);
    group.add(new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.85, l * 0.62), materials.glass)
      .translateX(faceX).translateY(1.62).translateZ(-room.y_m));
    group.add(new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.95, 0.9), materials.dark)
      .translateX(faceX).translateY(0.98).translateZ(-(room.y_m + l * 0.32)));
  }

  const wash = gate.wheel_wash;
  if (wash) {
    const w = wash.width_m || 6;
    const l = wash.length_m || 3;
    group.add(new THREE.Mesh(new THREE.BoxGeometry(w, 0.1, l), materials.water)
      .translateX(wash.x_m).translateY(0.05).translateZ(-wash.y_m));
    for (let i = 0; i < 4; i += 1) {
      const offset = -l / 2 + (l / 4) * (i + 0.5);
      steel.push(boxGeometry(w - 0.5, 0.06, 0.1, wash.x_m, 0.12, -(wash.y_m + offset)));
    }
  }

  [
    meshOf(leaves, materials.gateLeaf),
    meshOf(frames, materials.steel),
    meshOf(steel, materials.steel),
    meshOf(concrete, materials.pier),
  ].filter(Boolean).forEach((mesh) => group.add(mesh));
}

/* ---------------------------------------------------------------- public api */

export function buildSiteLayer(scene, payload) {
  const group = new THREE.Group();
  group.name = "site-layer";

  const materials = {
    panel: new THREE.MeshBasicMaterial({ map: panelTexture(), side: THREE.DoubleSide }),
    edge: new THREE.MeshBasicMaterial({ color: COLORS.hoardingEdge, side: THREE.DoubleSide }),
    steel: new THREE.MeshBasicMaterial({ color: COLORS.steel, side: THREE.DoubleSide }),
    concrete: new THREE.MeshBasicMaterial({ color: COLORS.concrete, side: THREE.DoubleSide }),
    pier: new THREE.MeshBasicMaterial({ color: COLORS.pier, side: THREE.DoubleSide }),
    gateLeaf: new THREE.MeshBasicMaterial({ color: COLORS.gateLeaf, side: THREE.DoubleSide }),
    boom: new THREE.MeshBasicMaterial({ color: COLORS.boom }),
    room: new THREE.MeshBasicMaterial({ color: COLORS.room, side: THREE.DoubleSide }),
    glass: new THREE.MeshBasicMaterial({ color: COLORS.glass }),
    water: new THREE.MeshBasicMaterial({ color: COLORS.water, transparent: true, opacity: 0.6 }),
    dark: new THREE.MeshBasicMaterial({ color: COLORS.dark }),
  };

  const { boundary, road, building } = payload;
  if (boundary?.ring) {
    const fill = flatShape(boundary.ring, [], COLORS.boundary, 0.03);
    fill.position.y = 0.02;
    group.add(fill);
    group.add(ringLine(boundary.ring, COLORS.boundary));
  }
  if (road?.ring) {
    const surface = flatShape(road.ring, road.holes || [], COLORS.road, 0.6);
    surface.position.y = 0.05;
    group.add(surface);
  }
  if (building?.ring) {
    const footprint = flatShape(building.ring, [], COLORS.building, 0.16);
    footprint.position.y = 0.08;
    group.add(footprint);
  }

  (payload.gates || []).forEach((gate) => addGate(group, gate, materials));
  addHoarding(group, payload, materials);

  scene.add(group);
  group.traverse((node) => {
    if (node.isMesh || node.isLine) node.frustumCulled = false;
  });
  return group;
}

export function alignToModel(siteGroup, payload, modelRoot) {
  if (!payload?.building?.bbox || !modelRoot) return null;
  const bounds = new THREE.Box3().setFromObject(modelRoot);
  const size = bounds.getSize(new THREE.Vector3());
  const [x0, y0, x1, y1] = payload.building.bbox;
  const width = x1 - x0;
  const depth = y1 - y0;
  if (!width || !depth) return null;

  const scaleX = size.x / width;
  const scaleZ = size.z / depth;
  siteGroup.scale.set(scaleX, 1, scaleZ);

  const center = bounds.getCenter(new THREE.Vector3());
  siteGroup.position.set(
    center.x - ((x0 + x1) / 2) * scaleX,
    bounds.min.y,
    center.z + ((y0 + y1) / 2) * scaleZ,
  );
  siteGroup.updateMatrixWorld(true);
  return { scaleX, scaleZ };
}

export async function installSiteLayer(scene, modelRoot) {
  const response = await fetch("./data/site_layout.json", { cache: "no-store" });
  if (!response.ok) throw new Error(`site_layout.json ${response.status}`);
  const payload = await response.json();
  const group = buildSiteLayer(scene, payload);
  const alignment = alignToModel(group, payload, modelRoot);
  return { group, payload, alignment };
}
