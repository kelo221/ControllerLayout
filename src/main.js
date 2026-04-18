import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { CONTROL_CONFIG, VIEW_PRESETS } from "./controllerConfig.js";
import { OverlayUI } from "./overlay.js";
import { exportState, importState, loadState, saveState } from "./storage.js";
import "./style.css";

const canvas = document.querySelector("#app");
const uiRoot = document.querySelector("#ui");
const modelUrl = new URL("../models/PS4.glb", import.meta.url).href;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
  38,
  window.innerWidth / window.innerHeight,
  0.1,
  100,
);

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
});
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.03;

const controllerRoot = new THREE.Group();
scene.add(controllerRoot);

const ambient = new THREE.AmbientLight(0xffffff, 1.45);
scene.add(ambient);

const keyLight = new THREE.DirectionalLight(0xffffff, 2.5);
keyLight.position.set(4.6, 6.2, 5.8);
scene.add(keyLight);

const rimLight = new THREE.DirectionalLight(0x7ff5ff, 1.3);
rimLight.position.set(-4.8, 2.6, -4.5);
scene.add(rimLight);

const bounceLight = new THREE.DirectionalLight(0xfff1dc, 0.8);
bounceLight.position.set(0, -2.5, 3.4);
scene.add(bounceLight);

const shadowPlane = new THREE.Mesh(
  new THREE.PlaneGeometry(1, 1),
  new THREE.MeshBasicMaterial({
    map: createShadowTexture(),
    transparent: true,
    depthWrite: false,
    opacity: 0.88,
  }),
);
shadowPlane.rotation.x = -Math.PI / 2;
scene.add(shadowPlane);

const state = loadState();

const appState = {
  activeView: state.activeView,
  activeControlId: null,
  mappings: { ...state.mappings },
};

const overlay = new OverlayUI({
  root: uiRoot,
  controls: CONTROL_CONFIG,
  onSelect: (controlId) => setActiveControl(controlId),
  onSave: (controlId, value) => saveMapping(controlId, value),
  onClear: (controlId) => clearMapping(controlId),
  onViewChange: (view) => setActiveView(view),
  onExport: () => exportMappings(),
  onImport: (file) => importMappings(file),
  onClearAll: () => clearAllMappings(),
});

overlay.setState(appState);

const loader = new GLTFLoader();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const currentView = createFallbackView(appState.activeView);
const targetView = createFallbackView(appState.activeView);

let controllerModel = null;
let controlHandles = [];
let activeClickableMeshes = [];

const tempBox = new THREE.Box3();
const tempUnion = new THREE.Box3();
const tempScreenVector = new THREE.Vector3();

loader.load(
  modelUrl,
  (gltf) => {
    controllerModel = gltf.scene;
    controllerRoot.add(controllerModel);
    normalizeModel(controllerModel);
    controlHandles = createControlHandles(controllerModel);
    activeClickableMeshes = getClickableMeshesForView(appState.activeView);
    syncShadowPlane();
    applyViewPreset(appState.activeView, true);
    overlay.showMessage("Controller loaded.", "info");
  },
  undefined,
  (error) => {
    console.error("Failed to load PS4.glb", error);
    overlay.showMessage("The controller model failed to load.", "error");
  },
);

canvas.addEventListener("click", onCanvasClick);
canvas.addEventListener("pointermove", onPointerMove);
window.addEventListener("resize", onWindowResize);

animate();

function createShadowTexture() {
  const shadowCanvas = document.createElement("canvas");
  shadowCanvas.width = 256;
  shadowCanvas.height = 256;

  const context = shadowCanvas.getContext("2d");
  const gradient = context.createRadialGradient(128, 128, 18, 128, 128, 124);
  gradient.addColorStop(0, "rgba(0, 0, 0, 0.34)");
  gradient.addColorStop(0.48, "rgba(0, 0, 0, 0.12)");
  gradient.addColorStop(1, "rgba(0, 0, 0, 0)");

  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 256);

  const texture = new THREE.CanvasTexture(shadowCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function normalizeModel(model) {
  const bounds = new THREE.Box3().setFromObject(model);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const maxDimension = Math.max(size.x, size.y, size.z);
  const scale = maxDimension > 0 ? 2.55 / maxDimension : 1;

  model.position.sub(center);
  model.scale.setScalar(scale);

  model.traverse((child) => {
    if (!child.isMesh) {
      return;
    }

    if (child.material) {
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      for (const material of materials) {
        if ("envMapIntensity" in material) {
          material.envMapIntensity = 0.35;
        }
      }
    }
  });
}

function createFallbackView(view) {
  return {
    cameraPosition: new THREE.Vector3(...VIEW_PRESETS[view].cameraPosition),
    target: new THREE.Vector3(...VIEW_PRESETS[view].target),
    rotationY: VIEW_PRESETS[view].modelRotationY,
  };
}

function applyViewPreset(view, immediate = false) {
  const nextView = controllerModel ? getFittedView(view) : createFallbackView(view);

  targetView.cameraPosition.copy(nextView.cameraPosition);
  targetView.target.copy(nextView.target);
  targetView.rotationY = nextView.rotationY;

  if (immediate) {
    currentView.cameraPosition.copy(nextView.cameraPosition);
    currentView.target.copy(nextView.target);
    currentView.rotationY = nextView.rotationY;
  }
}

function getFittedView(view) {
  const preset = VIEW_PRESETS[view];
  const originalRotation = controllerRoot.rotation.y;

  controllerRoot.rotation.y = preset.modelRotationY;
  controllerRoot.updateWorldMatrix(true, true);

  const bounds = new THREE.Box3().setFromObject(controllerRoot);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());

  controllerRoot.rotation.y = originalRotation;
  controllerRoot.updateWorldMatrix(true, true);

  const verticalFov = THREE.MathUtils.degToRad(camera.fov);
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * camera.aspect);
  const distanceForHeight = (size.y * 0.5) / Math.tan(verticalFov / 2);
  const distanceForWidth = (size.x * 0.5) / Math.tan(horizontalFov / 2);
  const distance = Math.max(distanceForHeight, distanceForWidth) + size.z * 1.15;

  const target = center.clone();
  target.y -= size.y * 0.03;

  return {
    cameraPosition: target.clone().add(new THREE.Vector3(0, 0, distance)),
    target,
    rotationY: preset.modelRotationY,
  };
}

function createControlHandles(model) {
  const nameMap = new Map();
  const warned = new Set();

  model.traverse((child) => {
    if (!child.name) {
      return;
    }

    if (!nameMap.has(child.name)) {
      nameMap.set(child.name, []);
    }

    nameMap.get(child.name).push(child);
  });

  return CONTROL_CONFIG.map((control) => {
    const objects = [];
    const clickableMeshes = [];

    for (const nodeName of control.nodeNames) {
      const matches = nameMap.get(nodeName) ?? [];

      if (matches.length === 0 && !warned.has(nodeName)) {
        warned.add(nodeName);
        console.warn(`Missing GLB node "${nodeName}" for control "${control.id}".`);
      }

      for (const match of matches) {
        objects.push(match);
        match.traverse((child) => {
          if (child.isMesh) {
            child.userData.controlId = control.id;
            clickableMeshes.push(child);
          }
        });
      }
    }

    return {
      ...control,
      objects: uniqueObjects(objects),
      clickableMeshes: uniqueObjects(clickableMeshes),
    };
  });
}

function uniqueObjects(objects) {
  return [...new Set(objects)];
}

function getClickableMeshesForView(view) {
  return controlHandles
    .filter((control) => control.view === view)
    .flatMap((control) => control.clickableMeshes);
}

function syncShadowPlane() {
  if (!controllerModel) {
    return;
  }

  controllerRoot.updateWorldMatrix(true, true);
  const bounds = new THREE.Box3().setFromObject(controllerRoot);
  const size = bounds.getSize(new THREE.Vector3());

  shadowPlane.position.set(0, bounds.min.y + 0.03, 0.1);
  shadowPlane.scale.set(size.x * 1.1, size.z * 1.6, 1);
}

function setActiveControl(controlId) {
  if (controlId && !CONTROL_CONFIG.some((control) => control.id === controlId)) {
    return;
  }

  if (controlId) {
    const control = CONTROL_CONFIG.find((item) => item.id === controlId);
    if (control.view !== appState.activeView) {
      return;
    }
  }

  appState.activeControlId = controlId;
  overlay.setState(appState);
}

function setActiveView(view) {
  if (!VIEW_PRESETS[view] || appState.activeView === view) {
    return;
  }

  appState.activeView = view;
  appState.activeControlId = null;
  activeClickableMeshes = getClickableMeshesForView(view);
  applyViewPreset(view);

  persistState();
  overlay.setState(appState);
}

function saveMapping(controlId, value) {
  appState.mappings[controlId] = value.trim();
  appState.activeControlId = null;
  persistState();
  overlay.setState(appState);
}

function clearMapping(controlId) {
  appState.mappings[controlId] = "";
  appState.activeControlId = null;
  persistState();
  overlay.setState(appState);
}

function clearAllMappings() {
  const confirmed = window.confirm("Clear every saved mapping?");
  if (!confirmed) {
    return;
  }

  for (const control of CONTROL_CONFIG) {
    appState.mappings[control.id] = "";
  }

  appState.activeControlId = null;
  persistState();
  overlay.setState(appState);
  overlay.showMessage("All mappings cleared.", "info");
}

function exportMappings() {
  const contents = exportState({
    activeView: appState.activeView,
    mappings: appState.mappings,
  });

  const blob = new Blob([contents], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "controller-layout.json";
  link.click();
  URL.revokeObjectURL(url);

  overlay.showMessage("Controller mappings exported.", "info");
}

async function importMappings(file) {
  try {
    const nextState = importState(
      await file.text(),
      {
        activeView: appState.activeView,
        mappings: appState.mappings,
      },
    );

    appState.activeView = nextState.activeView;
    appState.activeControlId = null;
    appState.mappings = { ...nextState.mappings };

    activeClickableMeshes = getClickableMeshesForView(appState.activeView);
    applyViewPreset(appState.activeView, true);
    overlay.setState(appState);
    overlay.showMessage("Controller mappings imported.", "info");
  } catch (error) {
    overlay.showMessage(error.message, "error");
  }
}

function persistState() {
  const nextState = saveState({
    activeView: appState.activeView,
    mappings: appState.mappings,
  });

  appState.mappings = { ...nextState.mappings };
}

function onCanvasClick(event) {
  if (!controllerModel || activeClickableMeshes.length === 0) {
    return;
  }

  updatePointer(event);
  raycaster.setFromCamera(pointer, camera);

  const hit = raycaster.intersectObjects(activeClickableMeshes, false)[0];
  if (!hit) {
    setActiveControl(null);
    return;
  }

  setActiveControl(hit.object.userData.controlId ?? null);
}

function onPointerMove(event) {
  if (!controllerModel || activeClickableMeshes.length === 0) {
    canvas.style.cursor = "default";
    return;
  }

  updatePointer(event);
  raycaster.setFromCamera(pointer, camera);

  const hovered = raycaster.intersectObjects(activeClickableMeshes, false)[0];
  canvas.style.cursor = hovered ? "pointer" : "default";
}

function updatePointer(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
}

function onWindowResize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  if (controllerModel) {
    applyViewPreset(appState.activeView, true);
  }
}

function updateViewState() {
  currentView.cameraPosition.lerp(targetView.cameraPosition, 0.09);
  currentView.target.lerp(targetView.target, 0.09);
  currentView.rotationY = lerpAngle(currentView.rotationY, targetView.rotationY, 0.09);

  camera.position.copy(currentView.cameraPosition);
  camera.lookAt(currentView.target);

  controllerRoot.rotation.y = currentView.rotationY;
  controllerRoot.updateWorldMatrix(true, true);
}

function lerpAngle(from, to, alpha) {
  const fullTurn = Math.PI * 2;
  const delta = ((((to - from) % fullTurn) + fullTurn + Math.PI) % fullTurn) - Math.PI;
  return from + delta * alpha;
}

function buildLayoutMap() {
  const layouts = new Map();

  if (!controllerModel) {
    return layouts;
  }

  for (const control of controlHandles) {
    if (control.view !== appState.activeView) {
      continue;
    }

    const anchor = getControlAnchor(control);
    if (!anchor) {
      continue;
    }

    tempScreenVector.copy(anchor).project(camera);

    if (tempScreenVector.z < -1 || tempScreenVector.z > 1) {
      continue;
    }

    layouts.set(control.id, {
      anchorX: clamp(((tempScreenVector.x + 1) * 0.5) * window.innerWidth, -120, window.innerWidth + 120),
      anchorY: clamp(((1 - tempScreenVector.y) * 0.5) * window.innerHeight, -120, window.innerHeight + 120),
    });
  }

  return layouts;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function getControlAnchor(control) {
  let hasBounds = false;
  tempUnion.makeEmpty();

  for (const object of control.objects) {
    tempBox.setFromObject(object);
    if (tempBox.isEmpty()) {
      continue;
    }

    if (!hasBounds) {
      tempUnion.copy(tempBox);
      hasBounds = true;
    } else {
      tempUnion.union(tempBox);
    }
  }

  if (!hasBounds) {
    return null;
  }

  return tempUnion.getCenter(new THREE.Vector3());
}

function animate() {
  requestAnimationFrame(animate);

  updateViewState();

  if (controllerModel) {
    overlay.updateLayouts(buildLayoutMap(), appState.activeView);
  }

  renderer.render(scene, camera);
}
