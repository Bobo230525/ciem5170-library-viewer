import * as THREE from "three";
import { GLTFLoader } from "./vendor/loaders/GLTFLoader.js";
import { OrbitControls } from "./vendor/controls/OrbitControls.js";
import { installSiteLayer } from "./site_layer.js";

const COLORS = {
  source: 0x93a4b7,
  sourceWall: 0x7894ae,
  sourceSlab: 0x7f8c99,
  sourceEnvelope: 0x62d9ff,
  sourceOpening: 0xf2a65a,
  footing: 0xef5b5b,
  column: 0xff8c42,
  beam: 0xf6c453,
  slab: 0x18e0b8,
  structuralWall: 0x78d98b,
  assumed: 0xb88cff,
  proxy: 0xff43c8,
  selected: 0x66d9ff,
};

const state = {
  data: null,
  elementsById: new Map(),
  proxyIdToElement: new Map(),
  meshesById: new Map(),
  sourceGroup: null,
  proxyGroup: null,
  subdivisionGroup: null,
  siteGroup: null,
  siteVisible: false,
  costRates: null,
  selectedId: null,
  selectedMeshes: [],
  linkGroup: new THREE.Group(),
  view: "overlay",
  tableKey: "overview",
  tablePage: 0,
  tablePageSize: 100,
};

const stage = document.getElementById("viewer-stage");
const canvas = document.getElementById("scene-canvas");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xbfd8ef, 0x15202b, 2.1));
const keyLight = new THREE.DirectionalLight(0xffffff, 2.0);
keyLight.position.set(30, 45, 22);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0x7ea9d8, 1.1);
fillLight.position.set(-24, 12, -18);
scene.add(fillLight);
scene.add(new THREE.GridHelper(120, 60, 0x3d5267, 0x24313e));
scene.add(state.linkGroup);

const camera = new THREE.PerspectiveCamera(42, 1, 0.05, 5000);
camera.position.set(18, 16, 22);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.set(0, 0, 0);

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();

function formatNumber(value) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value !== "number") return String(value);
  return new Intl.NumberFormat("en", { maximumFractionDigits: 3 }).format(value);
}

function resizeRenderer() {
  const width = Math.max(1, stage.clientWidth);
  const height = Math.max(1, stage.clientHeight);
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
}

function renderLoop() {
  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(renderLoop);
}

function globalIdForObject(object) {
  let current = object;
  while (current) {
    if (current.userData?.global_id) return current.userData.global_id;
    current = current.parent;
  }
  return null;
}

function sourceColor(element) {
  if (structureSourceKey(element) === "assumed_wall_floor") {
    return state.view === "source" ? COLORS.sourceWall : COLORS.assumed;
  }
  const type = element?.ifc_class || "";
  if (type === "IfcWall" || type === "IfcWallStandardCase") return COLORS.sourceWall;
  if (type === "IfcSlab" || type === "IfcRoof") return COLORS.sourceSlab;
  if (["IfcWindow", "IfcCurtainWall", "IfcMember", "IfcPlate"].includes(type)) return COLORS.sourceEnvelope;
  if (type === "IfcDoor" || type === "IfcOpeningElement") return COLORS.sourceOpening;
  return COLORS.source;
}

function isFenestration(element) {
  return ["IfcDoor", "IfcWindow", "IfcCurtainWall"].includes(element?.ifc_class);
}

function isStructureElement(element) {
  const role = String(element?.schedule_role || "");
  return (
    role.startsWith("structure_")
    || Boolean(element?.element_role)
    || element?.source_type === "synthetic_proxy"
  );
}

function structureSourceKey(element) {
  if (element?.source_type === "synthetic_proxy" || element?.proxy_id) {
    return "synthetic_proxy";
  }
  if (
    element?.schedule_role === "structure_assumed_load_bearing_wall"
    || element?.source_type === "ifc_direct_role_assumed"
  ) {
    return "assumed_wall_floor";
  }
  const role = String(element?.schedule_role || "");
  if (role.startsWith("structure_") || Boolean(element?.element_role)) {
    return "existing_ifc";
  }
  return "not_structure";
}

function structureColor(element) {
  if (structureSourceKey(element) === "assumed_wall_floor") return COLORS.assumed;
  const role = String(element?.element_role || element?.schedule_role || "");
  const type = String(element?.ifc_class || "");
  if (role.includes("footing")) return COLORS.footing;
  if (role.includes("column")) return COLORS.column;
  if (role.includes("beam")) return COLORS.beam;
  if (role.includes("slab") || role.includes("floor") || role.includes("roof")) return COLORS.slab;
  if (role.includes("wall")) return COLORS.structuralWall;
  if (type === "IfcFooting" || type === "IfcPile") return COLORS.footing;
  if (type === "IfcColumn" || type === "IfcPilaster") return COLORS.column;
  if (type === "IfcBeam") return COLORS.beam;
  if (["IfcSlab", "IfcRoof"].includes(type)) return COLORS.slab;
  if (["IfcWall", "IfcWallStandardCase"].includes(type)) return COLORS.structuralWall;
  return COLORS.source;
}

function proxyColor(element) {
  return COLORS.proxy;
}

function structureEmissive(element, isProxy) {
  if (isProxy) return new THREE.Color(COLORS.proxy).multiplyScalar(0.22);
  if (structureSourceKey(element) === "assumed_wall_floor") {
    return new THREE.Color(COLORS.assumed).multiplyScalar(0.34);
  }
  return new THREE.Color(structureColor(element)).multiplyScalar(0.2);
}

function applyMeshAppearance(mesh, element, isProxy) {
  const materials = mesh.userData.originalMaterials || materialList(mesh);
  const structureOnly = state.view === "proxy" && !isProxy;
  const sourceOnly = state.view === "source" && !isProxy;
  const structureXray = state.view === "overlay" && (isProxy || isStructureElement(element));
  const showStructureRole = (
    !isProxy
    && state.view !== "source"
    && isStructureElement(element)
  );
  const showAssumedStructure = (
    structureSourceKey(element) === "assumed_wall_floor"
    && state.view !== "source"
  );
  const sourceOpacity = Number(document.getElementById("source-opacity").value) / 100;
  const isSlab = element?.ifc_class === "IfcSlab";
  const fenestration = isFenestration(element);
  const fenestrationOverlay = state.view === "overlay" && fenestration && !isProxy;
  for (const material of materials) {
    if (!material) continue;
    material.color = new THREE.Color(
      isProxy
        ? proxyColor(element)
        : showStructureRole
          ? structureColor(element)
          : sourceColor(element),
    );
    if (mesh.userData.subdivisionShade) {
      material.color.offsetHSL(0, 0, mesh.userData.subdivisionShade);
    }
    material.transparent = true;
    material.depthTest = !structureXray && !fenestrationOverlay;
    material.depthWrite = !structureXray && !fenestrationOverlay && (
      isProxy
      || sourceOnly
      || (isSlab && !structureOnly)
      || (!isSlab && structureOnly)
      || Boolean(showStructureRole)
    );
    material.opacity = isProxy
      ? state.view === "overlay" ? 0.88 : 0.96
      : showStructureRole
        ? state.view === "overlay" ? 0.84 : 1.0
        : structureOnly
          ? isSlab
            ? 0.46
            : 0.96
          : sourceOnly
            ? 0.98
            : fenestration
              ? Math.max(0.9, sourceOpacity)
              : isSlab
                ? Math.max(0.58, sourceOpacity)
                : sourceOpacity;
    if (material.emissive) {
      material.emissive = isProxy || showStructureRole
        ? structureEmissive(element, isProxy)
        : new THREE.Color(structureOnly ? 0x081f24 : 0x000000);
      material.emissiveIntensity = isProxy || showStructureRole ? 0.9 : 1.0;
    }
  }
  for (const child of mesh.children) {
    if (child.userData.assumedOutline) {
      child.visible = showAssumedStructure;
    }
    if (child.userData.slabOutline) {
      child.visible = state.view !== "source";
    }
    if (child.userData.subdivisionOutline) {
      child.visible = state.view !== "source";
      child.material.color = new THREE.Color(
        showStructureRole ? structureColor(element) : sourceColor(element),
      );
      child.material.opacity = showStructureRole ? 0.95 : 0.55;
    }
  }
}

function prepareMesh(mesh, element, isProxy) {
  mesh.userData.global_id = element?.element_id || globalIdForObject(mesh);
  mesh.userData.element = element;
  const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  mesh.userData.originalMaterials = [];
  for (const sourceMaterial of materials) {
    if (!sourceMaterial) continue;
    const material = sourceMaterial.clone();
    material.transparent = true;
    material.side = THREE.DoubleSide;
    material.roughness = 0.72;
    material.metalness = 0.04;
    mesh.userData.originalMaterials.push(material);
  }
  mesh.material = Array.isArray(mesh.material) ? mesh.userData.originalMaterials : mesh.userData.originalMaterials[0];
  applyMeshAppearance(mesh, element, isProxy);
  const sourceKey = structureSourceKey(element);
  mesh.renderOrder = isProxy || sourceKey === "synthetic_proxy"
    ? 5
    : sourceKey === "assumed_wall_floor"
      ? 4
      : isFenestration(element)
        ? 3
      : isStructureElement(element)
        ? 2
        : 1;
  if (!isProxy && element?.ifc_class === "IfcSlab") {
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry, 25),
      new THREE.LineBasicMaterial({
        color: 0x9effe8,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
        depthWrite: false,
      }),
    );
    outline.userData.slabOutline = true;
    outline.renderOrder = 6;
    mesh.add(outline);
  }
  if (!isProxy && structureSourceKey(element) === "assumed_wall_floor") {
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry, 20),
      new THREE.LineBasicMaterial({
        color: 0xf5edff,
        transparent: true,
        opacity: 1,
        depthTest: false,
        depthWrite: false,
      }),
    );
    outline.userData.assumedOutline = true;
    outline.renderOrder = 6;
    mesh.add(outline);
  }
  if (isProxy) {
    const outline = new THREE.LineSegments(
      new THREE.EdgesGeometry(mesh.geometry, 20),
      new THREE.LineBasicMaterial({
        color: 0xffd6f4,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
      }),
    );
    outline.userData.proxyOutline = true;
    outline.renderOrder = 3;
    mesh.add(outline);
  }
}

function registerMeshes(root, isProxy) {
  root.traverse((object) => {
    if (!object.isMesh) return;
    const globalId = globalIdForObject(object);
    if (!globalId) return;
    const element = state.elementsById.get(globalId);
    prepareMesh(object, element, isProxy);
    if (!state.meshesById.has(globalId)) state.meshesById.set(globalId, []);
    state.meshesById.get(globalId).push(object);
  });
}

function renderOrderForElement(element, isProxy) {
  const sourceKey = structureSourceKey(element);
  if (isProxy || sourceKey === "synthetic_proxy") return 5;
  if (sourceKey === "assumed_wall_floor") return 4;
  if (isFenestration(element)) return 3;
  if (isStructureElement(element)) return 2;
  return 1;
}

function pointInRingXZ(x, z, ring) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index++) {
    const [x1, z1] = ring[index];
    const [x2, z2] = ring[previous];
    if (
      (z1 > z) !== (z2 > z)
      && x < ((x2 - x1) * (z - z1)) / (z2 - z1 || Number.EPSILON) + x1
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function pointInSubdivisionPart(x, z, definition) {
  if (!pointInRingXZ(x, z, definition.rings[0])) return false;
  return !definition.rings.slice(1).some((hole) => pointInRingXZ(x, z, hole));
}

function prepareSubdivisionClipTriangles(definition) {
  const contour = definition.rings[0].map(([x, z]) => new THREE.Vector2(x, z));
  const holes = definition.rings.slice(1).map(
    (ring) => ring.map(([x, z]) => new THREE.Vector2(x, z)),
  );
  const points = [...contour, ...holes.flat()];
  try {
    return THREE.ShapeUtils.triangulateShape(contour, holes)
      .map((face) => face.map((index) => points[index]))
      .filter((face) => face.length === 3)
      .map((face) => {
        const signedArea = (
          (face[1].x - face[0].x) * (face[2].y - face[0].y)
          - (face[2].x - face[0].x) * (face[1].y - face[0].y)
        );
        return signedArea < 0 ? [face[0], face[2], face[1]] : face;
      });
  } catch (error) {
    return [];
  }
}

function clipTriangleToTriangle(subject, clip) {
  let output = subject.map((point) => ({ x: point.x, z: point.z }));
  for (let edge = 0; edge < 3 && output.length; edge += 1) {
    const a = clip[edge];
    const b = clip[(edge + 1) % 3];
    const input = output;
    output = [];
    const side = (point) => (b.x - a.x) * (point.z - a.z) - (b.y - a.y) * (point.x - a.x);
    for (let index = 0; index < input.length; index += 1) {
      const current = input[index];
      const previous = input[(index + input.length - 1) % input.length];
      const currentSide = side(current);
      const previousSide = side(previous);
      const currentInside = currentSide >= -1e-9;
      const previousInside = previousSide >= -1e-9;
      if (currentInside !== previousInside) {
        const denominator = previousSide - currentSide;
        const ratio = Math.abs(denominator) > 1e-12 ? previousSide / denominator : 0;
        output.push({
          x: previous.x + (current.x - previous.x) * ratio,
          z: previous.z + (current.z - previous.z) * ratio,
        });
      }
      if (currentInside) output.push(current);
    }
  }
  return output;
}

function appendClippedTriangle(target, polygon, sourceVertices) {
  if (polygon.length < 3) return;
  const [v0, v1, v2] = sourceVertices;
  const denominator = (
    (v1.z - v2.z) * (v0.x - v2.x)
    + (v2.x - v1.x) * (v0.z - v2.z)
  );
  if (Math.abs(denominator) < 1e-12) return;
  const point3d = (point) => {
    const weight0 = (
      (v1.z - v2.z) * (point.x - v2.x)
      + (v2.x - v1.x) * (point.z - v2.z)
    ) / denominator;
    const weight1 = (
      (v2.z - v0.z) * (point.x - v2.x)
      + (v0.x - v2.x) * (point.z - v2.z)
    ) / denominator;
    const weight2 = 1 - weight0 - weight1;
    return new THREE.Vector3(
      point.x,
      weight0 * v0.y + weight1 * v1.y + weight2 * v2.y,
      point.z,
    );
  };
  const first = point3d(polygon[0]);
  for (let index = 1; index < polygon.length - 1; index += 1) {
    const second = point3d(polygon[index]);
    const third = point3d(polygon[index + 1]);
    target.positions.push(
      first.x, first.y, first.z,
      second.x, second.y, second.z,
      third.x, third.y, third.z,
    );
  }
}

function createSubdivisionMeshes() {
  const group = new THREE.Group();
  let outsideParentVertexCount = 0;
  const definitionsByParent = new Map();
  for (const definition of state.data.subdivision_meshes || []) {
    const element = state.elementsById.get(definition.element_id);
    const parentId = definition.parent_element_id;
    if (!element || !parentId || !definition.rings?.[0]?.length) continue;
    const rings = definition.rings
      .map((ring) => {
        const points = ring.map(([x, y]) => [Number(x), -Number(y)]);
        if (
          points.length > 1
          && Math.hypot(
            points[0][0] - points[points.length - 1][0],
            points[0][1] - points[points.length - 1][1],
          ) < 1e-9
        ) {
          points.pop();
        }
        return points;
      })
      .filter((ring) => ring.length >= 3);
    if (!rings.length) continue;
    const outer = rings[0];
    const xs = outer.map(([x]) => x);
    const zs = outer.map(([, z]) => z);
    const prepared = {
      ...definition,
      element,
      rings,
      bounds: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)],
      positions: [],
    };
    prepared.clipTriangles = prepareSubdivisionClipTriangles(prepared);
    if (!definitionsByParent.has(parentId)) definitionsByParent.set(parentId, []);
    definitionsByParent.get(parentId).push(prepared);
  }
  if (!definitionsByParent.size || !state.sourceGroup) return group;

  state.sourceGroup.updateMatrixWorld(true);
  for (const [parentId, definitions] of definitionsByParent) {
    const sourceMeshes = (state.meshesById.get(parentId) || []).filter(
      (mesh) => !mesh.userData.subdivisionMesh,
    );
    if (!sourceMeshes.length) continue;
    const sourceBounds = new THREE.Box3();
    for (const sourceMesh of sourceMeshes) {
      sourceBounds.expandByObject(sourceMesh);
    }
    definitions.sourceBounds = sourceBounds;
    for (const sourceMesh of sourceMeshes) {
      const position = sourceMesh.geometry?.attributes?.position;
      if (!position) continue;
      const index = sourceMesh.geometry.index;
      const triangleCount = index ? index.count / 3 : position.count / 3;
      const vertex = new THREE.Vector3();
      for (let triangle = 0; triangle < triangleCount; triangle += 1) {
        const vertices = [];
        for (let corner = 0; corner < 3; corner += 1) {
          const vertexIndex = index
            ? index.getX(triangle * 3 + corner)
            : triangle * 3 + corner;
          vertex.fromBufferAttribute(position, vertexIndex).applyMatrix4(sourceMesh.matrixWorld);
          vertices.push(vertex.clone());
        }
        const centerX = (vertices[0].x + vertices[1].x + vertices[2].x) / 3;
        const centerZ = (vertices[0].z + vertices[1].z + vertices[2].z) / 3;
        const projectedArea = Math.abs(
          (vertices[1].x - vertices[0].x) * (vertices[2].z - vertices[0].z)
          - (vertices[2].x - vertices[0].x) * (vertices[1].z - vertices[0].z),
        ) / 2;
        if (projectedArea > 1e-9) {
          const subject = vertices.map((point) => ({ x: point.x, z: point.z }));
          for (const definition of definitions) {
            const triangleBounds = [
              Math.min(...vertices.map((point) => point.x)),
              Math.min(...vertices.map((point) => point.z)),
              Math.max(...vertices.map((point) => point.x)),
              Math.max(...vertices.map((point) => point.z)),
            ];
            if (
              triangleBounds[2] < definition.bounds[0] - 1e-6
              || triangleBounds[0] > definition.bounds[2] + 1e-6
              || triangleBounds[3] < definition.bounds[1] - 1e-6
              || triangleBounds[1] > definition.bounds[3] + 1e-6
            ) {
              continue;
            }
            for (const clipTriangle of definition.clipTriangles) {
              appendClippedTriangle(
                definition,
                clipTriangleToTriangle(subject, clipTriangle),
                vertices,
              );
            }
          }
        } else {
          const target = definitions.find(
            (definition) => (
              centerX >= definition.bounds[0] - 1e-6
              && centerZ >= definition.bounds[1] - 1e-6
              && centerX <= definition.bounds[2] + 1e-6
              && centerZ <= definition.bounds[3] + 1e-6
              && pointInSubdivisionPart(centerX, centerZ, definition)
            ),
          );
          if (target) {
            for (const point of vertices) {
              target.positions.push(point.x, point.y, point.z);
            }
          }
        }
      }
    }
  }

  for (const definitions of definitionsByParent.values()) {
    for (const definition of definitions) {
      if (definition.positions.length < 9) continue;
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(definition.positions, 3),
      );
      geometry.computeVertexNormals();
      const material = new THREE.MeshStandardMaterial({
        side: THREE.DoubleSide,
        roughness: 0.68,
        metalness: 0.03,
        transparent: true,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = `${definition.element_id}:part:${definition.mesh_id.split(":").pop()}`;
      mesh.userData.global_id = definition.element_id;
      mesh.userData.element = definition.element;
      mesh.userData.originalMaterials = [material];
      mesh.userData.subdivisionMesh = true;
      mesh.userData.subdivisionShade = (Number(definition.subdivision_index) || 0) % 2
        ? 0.035
        : -0.035;
      material.polygonOffset = true;
      material.polygonOffsetFactor = -1;
      material.polygonOffsetUnits = -1;
      mesh.renderOrder = renderOrderForElement(definition.element, false);
      applyMeshAppearance(mesh, definition.element, false);
      const position = geometry.attributes.position;
      const parentBounds = definitions.sourceBounds;
      for (let index = 0; index < position.count; index += 1) {
        const x = position.getX(index);
        const y = position.getY(index);
        const z = position.getZ(index);
        if (
          x < parentBounds.min.x - 1e-4
          || y < parentBounds.min.y - 1e-4
          || z < parentBounds.min.z - 1e-4
          || x > parentBounds.max.x + 1e-4
          || y > parentBounds.max.y + 1e-4
          || z > parentBounds.max.z + 1e-4
        ) {
          outsideParentVertexCount += 1;
        }
      }

      const outline = new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry, 32),
        new THREE.LineBasicMaterial({
          transparent: true,
          opacity: 0.65,
          depthTest: false,
          depthWrite: false,
        }),
      );
      outline.userData.subdivisionOutline = true;
      outline.renderOrder = 6;
      mesh.add(outline);

      group.add(mesh);
      if (!state.meshesById.has(definition.element_id)) {
        state.meshesById.set(definition.element_id, []);
      }
      state.meshesById.get(definition.element_id).push(mesh);
    }
    // Keep the source surface visible as the fidelity reference. Subdivision
    // meshes are clipped from its triangles and overlaid without inventing
    // extruded geometry beyond the source architecture.
  }
  canvas.dataset.subdivisionSurfaceSource = "source_triangles_clipped";
  canvas.dataset.subdivisionOutsideParentVertices = String(outsideParentVertexCount);
  return group;
}

async function loadModel(path, isProxy) {
  const loader = new GLTFLoader();
  return new Promise((resolve, reject) => {
    loader.load(
      path,
      (gltf) => {
        const root = gltf.scene;
        root.userData.modelSource = isProxy ? "proxy" : "source";
        registerMeshes(root, isProxy);
        resolve(root);
      },
      undefined,
      reject,
    );
  });
}

function filteredByScene(element) {
  if (!element) return false;
  if (state.view === "source") return true;
  const storey = document.getElementById("storey-filter").value;
  const ifcClass = document.getElementById("class-filter").value;
  const structureSource = document.getElementById("structure-source-filter").value;
  if (storey && element.storey_id !== storey) return false;
  if (ifcClass && element.ifc_class !== ifcClass) return false;
  if (structureSource) {
    const structural = isStructureElement(element);
    if (
      (state.view === "proxy" || structural)
      && structureSourceKey(element) !== structureSource
    ) {
      return false;
    }
  }
  return true;
}

function applyVisibility() {
  if (state.sourceGroup) {
    state.sourceGroup.visible = true;
    state.sourceGroup.traverse((object) => {
      if (object.isMesh) {
        const element = state.elementsById.get(globalIdForObject(object));
        object.visible = (
          filteredByScene(element)
          && element?.ifc_class !== "IfcOpeningElement"
          && (state.view !== "proxy" || isStructureElement(element))
        );
        applyMeshAppearance(object, element, false);
      }
    });
  }
  if (state.proxyGroup) {
    state.proxyGroup.visible = state.view !== "source";
    state.proxyGroup.traverse((object) => {
      if (object.isMesh) {
        const element = state.elementsById.get(globalIdForObject(object));
        object.visible = filteredByScene(element);
        applyMeshAppearance(object, element, true);
      }
    });
  }
  if (state.subdivisionGroup) {
    state.subdivisionGroup.visible = state.view !== "source";
    state.subdivisionGroup.traverse((object) => {
      if (object.isMesh) {
        const element = state.elementsById.get(globalIdForObject(object));
        object.visible = (
          filteredByScene(element)
          && (state.view !== "proxy" || isStructureElement(element))
        );
        applyMeshAppearance(object, element, false);
      }
    });
    canvas.dataset.subdivisionVisibleCount = String(
      state.subdivisionGroup.visible
        ? state.subdivisionGroup.children.filter((object) => object.isMesh && object.visible).length
        : 0,
    );
  }
  canvas.dataset.view = state.view;
  if (state.selectedId) drawConnectionLines(state.selectedId);
}

function fitView() {
  const box = new THREE.Box3();
  let hasBox = false;
  for (const group of [
    state.sourceGroup,
    state.proxyGroup,
    state.subdivisionGroup,
    state.siteGroup,
  ]) {
    if (!group || !group.visible) continue;
    group.traverse((object) => {
      if (object.isMesh && object.visible) {
        box.expandByObject(object);
        hasBox = true;
      }
    });
  }
  if (!hasBox) return;
  const center = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const radius = Math.max(size.x, size.y, size.z, 10);
  controls.target.copy(center);
  camera.position.set(center.x + radius * 1.15, center.y + radius * 0.8, center.z + radius * 1.15);
  camera.near = Math.max(0.02, radius / 1000);
  camera.far = radius * 100;
  camera.updateProjectionMatrix();
  controls.update();
}

function materialList(mesh) {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function resetMaterialHighlight(mesh) {
  const original = mesh.userData.originalMaterials || [];
  mesh.material = Array.isArray(mesh.material) ? original : original[0] || mesh.material;
}

function clearSelectionHighlight() {
  for (const mesh of state.selectedMeshes) {
    if (mesh) resetMaterialHighlight(mesh);
  }
  state.selectedMeshes = [];
}

function highlightMesh(mesh) {
  const materials = materialList(mesh);
  for (const material of materials) {
    if (!material) continue;
    material.color = new THREE.Color(COLORS.selected);
    material.opacity = Math.max(material.opacity || 0, 0.72);
    material.transparent = true;
    material.depthWrite = false;
    if (material.emissive) material.emissive = new THREE.Color(0x164f63);
  }
  state.selectedMeshes.push(mesh);
}

function meshCenter(mesh) {
  return new THREE.Box3().setFromObject(mesh).getCenter(new THREE.Vector3());
}

function clearLines() {
  for (const child of [...state.linkGroup.children]) {
    state.linkGroup.remove(child);
    child.geometry?.dispose();
    child.material?.dispose();
  }
}

function drawConnectionLines(globalId) {
  clearLines();
  const element = state.elementsById.get(globalId);
  if (!element) return;
  const selectedMeshes = state.meshesById.get(globalId) || [];
  if (!selectedMeshes.length) return;
  const start = meshCenter(selectedMeshes[0]);
  const relatedIds = new Set((element.support_ids || []).map((id) => state.proxyIdToElement.get(id) || id));
  for (const edge of state.data.relations || []) {
    if (edge.source_id === globalId) relatedIds.add(edge.target_id);
    if (edge.target_id === globalId) relatedIds.add(edge.source_id);
  }
  const points = [];
  for (const relatedId of [...relatedIds].slice(0, 40)) {
    const meshes = state.meshesById.get(relatedId);
    if (!meshes?.length) continue;
    points.push(start, meshCenter(meshes[0]));
  }
  if (!points.length) return;
  const geometry = new THREE.BufferGeometry().setFromPoints(points);
  const material = new THREE.LineBasicMaterial({
    color: 0x66d9ff,
    transparent: true,
    opacity: 0.88,
    depthTest: false,
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.renderOrder = 10;
  state.linkGroup.add(lines);
}

function selectElement(globalId, focus = false) {
  clearSelectionHighlight();
  state.selectedId = globalId;
  const element = state.elementsById.get(globalId);
  if (!element) return;
  const meshes = state.meshesById.get(globalId) || [];
  for (const mesh of meshes) highlightMesh(mesh);
  if (focus && meshes.length) {
    const center = meshCenter(meshes[0]);
    const distance = Math.max(camera.position.distanceTo(controls.target), 8);
    controls.target.copy(center);
    camera.position.copy(center).add(new THREE.Vector3(distance * 0.55, distance * 0.4, distance * 0.55));
    controls.update();
  }
  drawConnectionLines(globalId);
  renderInspector(element);
}

function renderInspector(element) {
  document.getElementById("selection-title").textContent =
    element.name || element.element_id || "Unnamed element";
  const details = [
    ["GlobalId", element.global_id || element.element_id],
    ["IFC class", element.ifc_class],
    ["Name", element.name],
    ["Storey", element.storey_name || element.storey_id],
    ["Schedule role", element.schedule_role],
    [
      "Structure provenance",
      structureSourceKey(element) === "synthetic_proxy"
        ? "Synthetic proxy geometry (not for design)"
        : structureSourceKey(element) === "assumed_wall_floor"
          ? "Structural proxy assumption: reused wall/floor geometry"
          : structureSourceKey(element) === "existing_ifc"
            ? "Reused from source IFC"
            : null,
    ],
    ["Planning scope", element.planning_scope],
    ["Quantity role", element.quantity_role],
    ["Source", element.source_type],
    ["Load bearing", element.load_bearing],
    ["Materials", element.material_names],
    ["Proxy role", element.element_role],
    ["Design status", element.design_status],
    ["BBox", element.bbox ? JSON.stringify(element.bbox) : null],
  ];
  const list = document.getElementById("selection-details");
  list.replaceChildren();
  for (const [label, value] of details) {
    if (value === null || value === undefined || value === "") continue;
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = typeof value === "object" ? JSON.stringify(value) : String(value);
    list.append(dt, dd);
  }
  const quantityRows = (state.data.quantities || []).filter((row) => row.element_id === (element.element_id || element.global_id));
  const relations = (state.data.relations || []).filter(
    (row) => row.source_id === element.element_id || row.target_id === element.element_id,
  );
  const related = document.getElementById("related-records");
  related.replaceChildren();
  const addRelatedButton = (title, id) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "related-item";
    button.textContent = title;
    button.addEventListener("click", () => selectElement(id, true));
    related.append(button);
  };
  for (const quantity of quantityRows.slice(0, 6)) {
    const item = document.createElement("div");
    item.className = "related-item";
    item.textContent = `${quantity.quantity_type}: ${formatNumber(quantity.value)} ${quantity.unit || ""}`;
    related.append(item);
  }
  for (const relation of relations.slice(0, 8)) {
    const relatedId = relation.source_id === element.element_id ? relation.target_id : relation.source_id;
    if (state.elementsById.has(relatedId)) {
      addRelatedButton(`${relation.relation_type}: ${relatedId}`, relatedId);
    }
  }
  for (const supportId of element.support_ids || []) {
    const relatedId = state.proxyIdToElement.get(supportId) || supportId;
    if (state.elementsById.has(relatedId) && relatedId !== element.element_id) {
      addRelatedButton(`Support: ${relatedId}`, relatedId);
    }
  }
  if (!related.children.length) related.textContent = "No related records.";
}

function handleCanvasClick(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const targets = [];
  for (const group of [state.sourceGroup, state.proxyGroup, state.subdivisionGroup]) {
    if (!group?.visible) continue;
    group.traverse((object) => {
      if (object.isMesh && object.visible) targets.push(object);
    });
  }
  const hit = raycaster.intersectObjects(targets, false)[0];
  if (hit?.object) selectElement(globalIdForObject(hit.object));
}

function setView(view) {
  clearSelectionHighlight();
  state.selectedId = null;
  clearLines();
  document.getElementById("selection-title").textContent = "No element selected";
  document.getElementById("selection-details").replaceChildren();
  document.getElementById("related-records").textContent = "Click a mesh or a table row.";
  state.view = view;
  document.querySelectorAll("[data-view]").forEach((button) => {
    const active = button.dataset.view === view;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  setMetrics();
  applyVisibility();
  fitView();
}

function buildOptions() {
  const storeySelect = document.getElementById("storey-filter");
  const classSelect = document.getElementById("class-filter");
  const storeys = new Map();
  const classes = new Set();
  for (const element of state.data.elements || []) {
    if (element.storey_id) storeys.set(element.storey_id, element.storey_name || element.storey_id);
    if (element.ifc_class) classes.add(element.ifc_class);
  }
  for (const [value, label] of [...storeys].sort((a, b) => String(a[1]).localeCompare(String(b[1])))) {
    storeySelect.add(new Option(label, value));
  }
  for (const value of [...classes].sort()) classSelect.add(new Option(value, value));
}

function setMetrics() {
  const summary = state.data.summary || {};
  const decision = state.data.structural_proxy?.decision || {};
  const structureCounts = { existing_ifc: 0, assumed_wall_floor: 0, synthetic_proxy: 0 };
  for (const element of state.data.elements || []) {
    const key = structureSourceKey(element);
    if (key in structureCounts) structureCounts[key] += 1;
  }
  const sourceLabels = {
    existing_ifc: "Existing IFC",
    assumed_wall_floor: "Wall/floor assumption",
    synthetic_proxy: "Synthetic proxy",
  };
  const splitPieceCount = (state.data.subdivision_meshes || []).length;
  const splitLabel = splitPieceCount > 0
    ? ` · ${formatNumber(splitPieceCount)} SPLIT RECORDS`
    : "";
  const reconciledSlabCount = Number(
    state.data.coordinate_reconciliation?.correction_count
    || (state.data.coordinate_reconciliation?.corrections || []).length
    || 0,
  );
  const coordinateLabel = reconciledSlabCount > 0
    ? ` · ${formatNumber(reconciledSlabCount)} SLABS COORDINATE-RECONCILED`
    : "";
  const sourceOnly = state.view === "source";
  const filterHelp = sourceOnly
    ? "Scene filters are disabled in Source only so the complete IFC model remains visible."
    : "";
  for (const id of ["storey-filter", "class-filter", "structure-source-filter"]) {
    const control = document.getElementById(id);
    control.disabled = sourceOnly;
    control.title = filterHelp;
  }
  const opacityControl = document.getElementById("source-opacity");
  opacityControl.disabled = sourceOnly;
  document.getElementById("opacity-value").textContent = sourceOnly
    ? "Solid"
    : `${opacityControl.value}%`;
  const sourceSelect = document.getElementById("structure-source-filter");
  for (const [key, label] of Object.entries(sourceLabels)) {
    const option = sourceSelect.querySelector(`option[value="${key}"]`);
    if (option) option.textContent = `${label} (${structureCounts[key]})`;
  }
  document.getElementById("metric-source").textContent = formatNumber(summary.source_element_count);
  document.getElementById("metric-existing-structure").textContent =
    formatNumber(structureCounts.existing_ifc);
  document.getElementById("metric-assumed-structure").textContent =
    formatNumber(structureCounts.assumed_wall_floor);
  document.getElementById("metric-proxy").textContent = formatNumber(summary.proxy_element_count);
  document.getElementById("metric-structure").textContent =
    String(decision.structural_system || decision.decision || "unavailable").replaceAll("_", " ");
  document.getElementById("metric-quantities").textContent = formatNumber(summary.quantity_count);
  document.getElementById("metric-relations").textContent = formatNumber(summary.relation_count);
  document.getElementById("metric-quality").textContent = formatNumber(summary.quality_issue_count);
  document.getElementById("source-label").textContent =
    `${state.data.source?.file_name || "IFC"} · ${state.data.source?.schema || ""}`;
  document.querySelectorAll("[data-structural-legend]").forEach((item) => {
    item.hidden = state.view === "source";
  });
  const badge = document.getElementById("structure-mode-badge");
  if (sourceOnly) {
    badge.textContent = `SOURCE ONLY — FULL IFC: ${formatNumber(summary.source_element_count)} ELEMENTS · NO STRUCTURAL ROLES APPLIED${coordinateLabel}`;
    badge.className = "structure-mode-badge";
  } else if (state.view === "overlay" && structureCounts.synthetic_proxy > 0) {
    badge.textContent = `OVERLAY: ${structureCounts.synthetic_proxy} SYNTHETIC PROXY STRUCTURE HIGHLIGHTED · SOURCE MODEL VISIBLE${splitLabel}`;
    badge.className = "structure-mode-badge proxy";
  } else if (state.view === "overlay" && structureCounts.assumed_wall_floor > 0) {
    badge.textContent = `OVERLAY: ${structureCounts.existing_ifc} EXISTING + ${structureCounts.assumed_wall_floor} ASSUMED STRUCTURE HIGHLIGHTED · SOURCE GEOMETRY ONLY${splitLabel}`;
    badge.className = "structure-mode-badge assumed";
  } else if (state.view === "overlay" && structureCounts.existing_ifc > 0) {
    badge.textContent = `OVERLAY: ${structureCounts.existing_ifc} EXISTING IFC STRUCTURE ELEMENTS HIGHLIGHTED · SOURCE MODEL VISIBLE${splitLabel}${coordinateLabel}`;
    badge.className = "structure-mode-badge existing";
  } else if (structureCounts.synthetic_proxy > 0 && structureCounts.existing_ifc > 0) {
    badge.textContent = `HYBRID: EXISTING IFC + SYNTHETIC PROXY${splitLabel}${coordinateLabel}`;
    badge.className = "structure-mode-badge proxy";
  } else if (structureCounts.synthetic_proxy > 0) {
    badge.textContent = `SYNTHETIC PROXY GENERATED${splitLabel}${coordinateLabel}`;
    badge.className = "structure-mode-badge proxy";
  } else if (structureCounts.assumed_wall_floor > 0) {
    badge.textContent = `WALL/FLOOR ASSUMPTION — SOURCE GEOMETRY ONLY${splitLabel}`;
    badge.className = "structure-mode-badge assumed";
  } else if (structureCounts.existing_ifc > 0) {
    badge.textContent = `EXISTING IFC STRUCTURE REUSED${splitLabel}${coordinateLabel}`;
    badge.className = "structure-mode-badge existing";
  } else {
    badge.textContent = decision.decision || "NO STRUCTURAL SYSTEM AVAILABLE";
    badge.className = "structure-mode-badge";
  }
}

function countBy(rows, key) {
  const counts = new Map();
  for (const row of rows) {
    const value = row[key] ?? "unavailable";
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

function renderBars(containerId, entries, limit = 12) {
  const container = document.getElementById(containerId);
  container.replaceChildren();
  const max = Math.max(1, ...entries.map(([, count]) => count));
  for (const [label, count] of entries.slice(0, limit)) {
    const row = document.createElement("div");
    row.className = "bar-row";
    const name = document.createElement("span");
    name.className = "bar-label";
    name.textContent = String(label);
    const track = document.createElement("div");
    track.className = "bar-track";
    const fill = document.createElement("div");
    fill.className = "bar-fill";
    fill.style.width = `${Math.max(1, (count / max) * 100)}%`;
    track.append(fill);
    const value = document.createElement("span");
    value.className = "bar-value";
    value.textContent = formatNumber(count);
    row.append(name, track, value);
    container.append(row);
  }
}

function renderOverview() {
  renderBars("availability-list", (state.data.data_availability || []).map((row) => [row.domain, row.count ?? 1]));
  renderBars("class-list", countBy(state.data.elements || [], "ifc_class"));
  const ifcCategoryCounts = new Map();
  for (const row of state.data.source_ifc_categories || []) {
    const key = row.data_category || "other";
    ifcCategoryCounts.set(key, (ifcCategoryCounts.get(key) || 0) + Number(row.entity_count || 0));
  }
  renderBars("ifc-category-list", [...ifcCategoryCounts.entries()].sort((a, b) => b[1] - a[1]));
  renderBars("quantity-list", countBy(state.data.quantities || [], "quantity_type"));
  renderBars("quality-list", countBy(state.data.quality_gaps || [], "status"));
}

function rowsForTable(key) {
  if (key === "materials") {
    return [
      ...(state.data.materials || []).map((row) => ({ ...row, record_group: "material_catalog" })),
      ...(state.data.element_materials || []).map((row) => ({ ...row, record_group: "element_material_link" })),
      ...(state.data.material_layers || []).map((row) => ({ ...row, record_group: "material_layer" })),
    ];
  }
  if (key === "quantities") return state.data.quantities || [];
  if (key === "geometry") return state.data.geometry || [];
  if (key === "relations") return state.data.relations || [];
  if (key === "wallroles") return state.data.wall_classification || [];
  if (key === "dependencies") return state.data.critical_dependencies || [];
  if (key === "memberdivision") return state.data.structural_subdivision?.checks || [];
  if (key === "categories") return state.data.source_ifc_categories || [];
  if (key === "spatial") {
    return [
      ...(state.data.storeys || []).map((row) => ({ record_group: "storey", ...row })),
      ...(state.data.spatial_hierarchy?.nodes || []).map((row) => ({ record_group: "hierarchy_node", ...row })),
      ...(state.data.spatial_hierarchy?.edges || []).map((row) => ({ record_group: "hierarchy_edge", ...row })),
    ];
  }
  if (key === "contacts") return state.data.contact_candidates || [];
  if (key === "quality") return state.data.quality_gaps || [];
  if (key === "dictionary") return state.data.field_dictionary || [];
  if (key === "assumptions") {
    return ["methods", "duration_rules", "quantity_assumptions", "resource_formulas"]
      .flatMap((group) => (state.data.assumptions?.[group] || []).map((row) => ({ group, ...row })));
  }
  return state.data.elements || [];
}

function columnsForRows(rows) {
  const preferred = {
    elements: [
      "element_id", "ifc_class", "name", "storey_name", "storey_id", "schedule_role",
      "structure_source", "source_type", "architectural_role", "load_bearing", "material_names", "element_role", "design_status",
    ],
    materials: [
      "record_group", "material_id", "name", "category", "grade", "grade_status",
      "element_id", "material_name", "layer_set_name", "layer_index", "thickness_m",
    ],
    quantities: ["element_id", "quantity_type", "value", "unit", "method", "source_type", "assumption_id"],
    wallroles: [
      "element_id", "name", "ifc_class", "storey_name", "wall_thickness_m",
      "wall_classification", "wall_role", "wall_role_source", "wall_role_confidence",
      "is_primary_structural_wall", "classification_basis",
    ],
    dependencies: [
      "dependency_id", "predecessor_name", "successor_name", "dependency_type",
      "dependency_category", "criticality_class", "is_critical", "is_immutable",
      "rule_id", "verification_status", "basis",
    ],
    memberdivision: [
      "component_type", "subdivision_rule_id", "parent_element_id", "parent_name",
      "parent_measure_type", "parent_measure_value", "child_count",
      "child_measure_sum", "max_child_measure", "max_allowed",
      "gap_measure", "overlap_measure", "seamless_coverage", "no_overlap",
      "measure_conserved", "volume_conserved", "child_sizes_within_limit",
      "status", "notes",
    ],
    categories: [
      "ifc_class", "data_category", "entity_count", "element_count", "product_count",
      "relationship_count", "property_definition_count", "geometry_capable_count",
      "extraction_usage", "example_names",
    ],
    geometry: [
      "element_id", "ifc_class", "geometry_available", "bbox", "bbox_center",
      "base_elevation_m", "top_elevation_m", "dimensions_xyz_m", "inspectable_geometry_uri",
    ],
    relations: ["relation_type", "source_id", "source_class", "target_id", "target_class", "declared_or_derived"],
    spatial: ["record_group", "storey_id", "node_id", "parent_id", "name", "elevation_m", "relation_type", "source_id", "target_id"],
    contacts: ["element_a_id", "element_b_id", "geometric_relation", "minimum_distance_m", "method", "review_status"],
    quality: ["issue_id", "category", "object_ids", "impact", "status", "proposed_action"],
    assumptions: ["group", "assumption_id", "name", "value", "unit", "source", "assumption_status"],
    dictionary: ["field", "type", "tables", "format", "missing_value_rule", "description", "source_rule"],
  };
  const available = new Set(rows.flatMap((row) => Object.keys(row)));
  if (document.getElementById("show-all-fields").checked) {
    return [...available].sort();
  }
  return (preferred[state.tableKey] || [...available]).filter((key) => available.has(key));
}

function valueText(value) {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function renderTable() {
  const panel = document.getElementById(`${state.tableKey}-panel`);
  if (!panel) return;
  const query = document.getElementById("table-search").value.trim().toLowerCase();
  let rows = rowsForTable(state.tableKey);
  if (query) {
    rows = rows.filter((row) => Object.values(row).some((value) => valueText(value).toLowerCase().includes(query)));
  }
  const columns = columnsForRows(rows);
  const pages = Math.max(1, Math.ceil(rows.length / state.tablePageSize));
  state.tablePage = Math.min(state.tablePage, pages - 1);
  const pageRows = rows.slice(state.tablePage * state.tablePageSize, (state.tablePage + 1) * state.tablePageSize);
  document.getElementById("table-count").textContent = `${rows.length} records · page ${state.tablePage + 1} / ${pages}`;
  panel.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No records.";
    panel.append(empty);
    return;
  }
  const wrap = document.createElement("div");
  wrap.className = "table-wrap";
  const table = document.createElement("table");
  const head = document.createElement("thead");
  const headerRow = document.createElement("tr");
  for (const column of columns) {
    const th = document.createElement("th");
    th.textContent = column;
    headerRow.append(th);
  }
  head.append(headerRow);
  const body = document.createElement("tbody");
  for (const row of pageRows) {
    const tr = document.createElement("tr");
    tr.addEventListener("click", () => selectElement(row.element_id || row.source_id || row.element_a_id, true));
    for (const column of columns) {
      const td = document.createElement("td");
      td.textContent = valueText(row[column]);
      if (["status", "impact"].includes(column)) td.className = `status-${String(row[column]).toLowerCase()}`;
      tr.append(td);
    }
    body.append(tr);
  }
  table.append(head, body);
  wrap.append(table);
  panel.append(wrap);
  if (pages > 1) {
    const pager = document.createElement("div");
    pager.className = "pager";
    const previous = document.createElement("button");
    previous.type = "button";
    previous.textContent = "Previous";
    previous.disabled = state.tablePage === 0;
    previous.addEventListener("click", () => { state.tablePage -= 1; renderTable(); });
    const next = document.createElement("button");
    next.type = "button";
    next.textContent = "Next";
    next.disabled = state.tablePage >= pages - 1;
    next.addEventListener("click", () => { state.tablePage += 1; renderTable(); });
    pager.append(previous, next);
    panel.append(pager);
  }
}

async function loadCostRates() {
  try {
    const response = await fetch("./data/cost_rates.json", { cache: "no-store" });
    if (!response.ok) return null;
    state.costRates = await response.json();
    renderCostRates();
    return state.costRates;
  } catch (error) {
    console.warn("cost rate catalogue not available:", error);
    return null;
  }
}

const money = (value) => (
  value === null || value === undefined
    ? "—"
    : Number(value).toLocaleString("en-HK", { maximumFractionDigits: 3 })
);

function costRow(table, cells, options = {}) {
  const tr = document.createElement("tr");
  const tag = options.header ? "th" : "td";
  cells.forEach((value, index) => {
    const cell = document.createElement(tag);
    cell.textContent = value;
    if (index >= 5) cell.style.textAlign = "right";
    tr.append(cell);
  });
  table.append(tr);
  return tr;
}

function renderCostRates() {
  const panel = document.getElementById("cost-panel");
  if (!panel) return;
  panel.replaceChildren();
  const catalog = state.costRates;
  if (!catalog) {
    panel.textContent = "Unit-rate catalogue not written for this package.";
    return;
  }
  const head = document.createElement("div");
  head.className = "overview-grid";
  const summary = (label, value, note) => {
    const card = document.createElement("section");
    const title = document.createElement("h2");
    const amount = document.createElement("p");
    const context = document.createElement("p");
    title.textContent = label;
    amount.className = "metric-value";
    amount.textContent = value;
    context.className = "subtle";
    context.textContent = note;
    card.append(title, amount, context);
    return card;
  };
  head.append(
    summary("Unit rates", formatNumber(catalog.rate_count), "Backend applies quantities"),
    summary("Currency", catalog.currency || "HKD", "No amount extensions"),
    summary("Price level", catalog.price_level || "—", catalog.catalog_type || ""),
    summary(
      "Project calculation",
      "None",
      "No totals, labour hours, preliminaries or contingency are calculated",
    ),
  );
  panel.append(head);

  const note = document.createElement("p");
  note.className = "subtle";
  note.style.padding = "10px 0";
  note.textContent =
    "This section is a unit-rate catalogue only. Quantities, amount extensions and project totals belong to Backend Team.";
  panel.append(note);

  const wrap = document.createElement("div");
  wrap.className = "table-wrap";
  const table = document.createElement("table");
  costRow(
    table,
    ["Rate ID", "Group", "Item", "Description", "Unit", "Rate", "Type", "Source", "Page", "Confidence"],
    { header: true },
  );
  for (const row of catalog.rates || []) {
    costRow(table, [
      row.rate_id,
      row.group,
      row.item,
      row.description,
      row.unit,
      `${row.currency || "HKD"} ${money(row.rate)}`,
      row.rate_type,
      row.source,
      row.source_page,
      row.confidence,
    ]);
  }
  wrap.append(table);
  panel.append(wrap);
}


function bindUi() {
  document.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => setView(button.dataset.view));
  });
  document.querySelectorAll("[data-tab]").forEach((button) => {
    button.addEventListener("click", () => {
      state.tableKey = button.dataset.tab;
      state.tablePage = 0;
      document.querySelectorAll("[data-tab]").forEach((item) => item.classList.toggle("active", item === button));
      document.querySelectorAll(".analysis-panel").forEach((panel) => {
        panel.hidden = panel.id !== `${state.tableKey}-panel`;
        panel.classList.toggle("active", !panel.hidden);
      });
      const tools = document.querySelector(".table-tools");
      if (tools) tools.style.display = state.tableKey === "cost" ? "none" : "";
      if (state.tableKey === "overview") renderOverview();
      else if (state.tableKey === "cost") renderCostRates();
      else renderTable();
    });
  });
  if (location.hash === "#cost") {
    document.querySelector('[data-tab="cost"]')?.click();
  }
  document.getElementById("storey-filter").addEventListener("change", applyVisibility);
  document.getElementById("class-filter").addEventListener("change", applyVisibility);
  document.getElementById("structure-source-filter").addEventListener("change", applyVisibility);
  document.getElementById("source-opacity").addEventListener("input", (event) => {
    document.getElementById("opacity-value").textContent = `${event.target.value}%`;
    state.sourceGroup?.traverse((object) => {
      if (!object.isMesh) return;
      const element = state.elementsById.get(globalIdForObject(object));
      applyMeshAppearance(object, element, false);
    });
  });
  document.getElementById("fit-view").addEventListener("click", fitView);
  document.getElementById("site-toggle")?.addEventListener("click", () => {
    if (!state.siteGroup) return;
    state.siteGroup.visible = !state.siteGroup.visible;
    state.siteVisible = state.siteGroup.visible;
    document.getElementById("site-toggle")?.setAttribute(
      "aria-pressed",
      state.siteGroup.visible ? "true" : "false",
    );
  });
  document.getElementById("table-search").addEventListener("input", () => {
    state.tablePage = 0;
    if (state.tableKey !== "overview") renderTable();
  });
  document.getElementById("show-all-fields").addEventListener("change", () => {
    state.tablePage = 0;
    if (state.tableKey !== "overview") renderTable();
  });
  canvas.addEventListener("click", handleCanvasClick);
  new ResizeObserver(() => {
    resizeRenderer();
  }).observe(stage);
}

async function initialize() {
  const dataVersion = Date.now();
  const response = await fetch(`./data/viewer_data.json?v=${dataVersion}`, { cache: "no-store" });
  state.data = await response.json();
  for (const element of state.data.elements || []) {
    state.elementsById.set(element.element_id, element);
    if (element.proxy_id) state.proxyIdToElement.set(element.proxy_id, element.element_id);
  }
  buildOptions();
  setMetrics();
  renderOverview();
  bindUi();
  resizeRenderer();

  const geometry = state.data.geometry_artifacts || {};
  const loader = new GLTFLoader();
  const loadOne = (path, isProxy) => {
    if (!path) return Promise.resolve(null);
    const versionedPath = `${path}${path.includes("?") ? "&" : "?"}v=${dataVersion}`;
    return new Promise((resolve, reject) => loader.load(versionedPath, (gltf) => {
      registerMeshes(gltf.scene, isProxy);
      scene.add(gltf.scene);
      resolve(gltf.scene);
    }, undefined, reject));
  };
  try {
    const [source, proxy] = await Promise.all([
      loadOne(geometry.source_model_glb, false),
      loadOne(geometry.structural_proxy_glb, true),
    ]);
    state.sourceGroup = source;
    state.proxyGroup = proxy;
    state.subdivisionGroup = createSubdivisionMeshes();
    scene.add(state.subdivisionGroup);
    canvas.dataset.subdivisionMeshCount = String(
      state.subdivisionGroup.children.filter((object) => object.isMesh).length,
    );
    try {
      const site = await installSiteLayer(scene, source);
      state.siteGroup = site.group;
      state.siteVisible = site.group.visible;
      const toggle = document.getElementById("site-toggle");
      if (toggle) {
        toggle.dataset.loaded = "true";
        toggle.setAttribute("aria-pressed", site.group.visible ? "true" : "false");
        toggle.title = `Site environment: ${site.payload.profile}, hoarding ${Math.round(
          site.payload.hoarding ? site.payload.hoarding.length_m : 0,
        )} m`;
      }
    } catch (error) {
      console.warn("site layer not available:", error);
      const toggle = document.getElementById("site-toggle");
      if (toggle) {
        toggle.disabled = true;
        toggle.setAttribute("aria-pressed", "false");
        toggle.title = "Site layer not available for this package";
      }
      const siteLink = document.querySelector(".site-link");
      if (siteLink) {
        siteLink.setAttribute("aria-disabled", "true");
        siteLink.style.pointerEvents = "none";
        siteLink.style.opacity = "0.45";
        siteLink.title = "Site layer not available for this package";
      }
    }
    applyVisibility();
    fitView();
    loadCostRates();
    document.getElementById("viewer-message").hidden = true;
  } catch (error) {
    document.getElementById("viewer-message").textContent = `Unable to load 3D geometry: ${error.message || error}`;
  }
}

initialize().catch((error) => {
  document.getElementById("viewer-message").textContent = `Unable to initialize viewer: ${error.message || error}`;
});

renderLoop();
