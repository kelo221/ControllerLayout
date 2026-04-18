import { CONTROL_CONFIG } from "./controllerConfig.js";

export const STORAGE_KEY = "controller-layout:mapping:v1";
export const STATE_VERSION = 1;

const DEFAULT_VIEW = "front";
const CONTROL_IDS = CONTROL_CONFIG.map((control) => control.id);
const UNITY_GAMEPAD_PREFIX = "<Gamepad>/";

const GAMEPAD_CONTROL_PATHS = [
  { controlId: "r2", match: /^<Gamepad>\/rightTrigger(?:\/.*)?$/i },
  { controlId: "l2", match: /^<Gamepad>\/leftTrigger(?:\/.*)?$/i },
  { controlId: "r1", match: /^<Gamepad>\/rightShoulder(?:\/.*)?$/i },
  { controlId: "l1", match: /^<Gamepad>\/leftShoulder(?:\/.*)?$/i },
  { controlId: "triangle", match: /^<Gamepad>\/buttonNorth(?:\/.*)?$/i },
  { controlId: "circle", match: /^<Gamepad>\/buttonEast(?:\/.*)?$/i },
  { controlId: "cross", match: /^<Gamepad>\/buttonSouth(?:\/.*)?$/i },
  { controlId: "square", match: /^<Gamepad>\/buttonWest(?:\/.*)?$/i },
  { controlId: "dpadUp", match: /^<Gamepad>\/dpad\/up$/i },
  { controlId: "dpadRight", match: /^<Gamepad>\/dpad\/right$/i },
  { controlId: "dpadDown", match: /^<Gamepad>\/dpad\/down$/i },
  { controlId: "dpadLeft", match: /^<Gamepad>\/dpad\/left$/i },
  { controlId: "leftStick", match: /^<Gamepad>\/leftStick(?:\/.*)?$/i },
  { controlId: "leftStick", match: /^<Gamepad>\/leftStickPress(?:\/.*)?$/i },
  { controlId: "rightStick", match: /^<Gamepad>\/rightStick(?:\/.*)?$/i },
  { controlId: "rightStick", match: /^<Gamepad>\/rightStickPress(?:\/.*)?$/i },
  { controlId: "options", match: /^<Gamepad>\/(?:start|startButton)(?:\/.*)?$/i },
  { controlId: "share", match: /^<Gamepad>\/(?:select|selectButton)(?:\/.*)?$/i },
];

function createEmptyMappings() {
  return Object.fromEntries(CONTROL_IDS.map((id) => [id, ""]));
}

export function createInitialState() {
  return {
    version: STATE_VERSION,
    activeView: DEFAULT_VIEW,
    mappings: createEmptyMappings(),
    updatedAt: new Date().toISOString(),
  };
}

export function sanitizeState(input) {
  const next = createInitialState();
  const mappings =
    input && typeof input === "object" && input.mappings && typeof input.mappings === "object"
      ? input.mappings
      : {};

  for (const controlId of CONTROL_IDS) {
    if (typeof mappings[controlId] === "string") {
      next.mappings[controlId] = mappings[controlId];
    }
  }

  if (input && input.activeView === "back") {
    next.activeView = "back";
  }

  if (input && typeof input.updatedAt === "string") {
    next.updatedAt = input.updatedAt;
  }

  return next;
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return createInitialState();
    }

    return sanitizeState(JSON.parse(raw));
  } catch (error) {
    console.warn("Failed to load saved controller mappings.", error);
    return createInitialState();
  }
}

export function saveState(state) {
  const sanitized = sanitizeState(state);
  sanitized.updatedAt = new Date().toISOString();

  localStorage.setItem(STORAGE_KEY, JSON.stringify(sanitized));
  return sanitized;
}

export function exportState(state) {
  return JSON.stringify(saveState(state), null, 2);
}

export function importState(text, currentState) {
  let parsed;

  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error("The selected file is not valid JSON.");
  }

  if (isAppStateFile(parsed)) {
    const merged = sanitizeState({
      activeView:
        parsed.activeView === "front" || parsed.activeView === "back"
          ? parsed.activeView
          : currentState.activeView,
      mappings: {
        ...currentState.mappings,
        ...parsed.mappings,
      },
    });

    return saveState(merged);
  }

  if (isUnityInputActionsFile(parsed)) {
    return saveState(importUnityInputActions(parsed, currentState));
  }

  throw new Error("This file does not match the expected controller layout format.");
}

function isAppStateFile(parsed) {
  return Boolean(parsed) && parsed.version === STATE_VERSION && typeof parsed.mappings === "object";
}

function isUnityInputActionsFile(parsed) {
  return Boolean(parsed) && Array.isArray(parsed.maps);
}

function importUnityInputActions(parsed, currentState) {
  const nextState = sanitizeState({
    activeView: currentState.activeView,
    mappings: currentState.mappings,
  });

  const perControlMap = new Map();

  for (const map of parsed.maps) {
    if (!Array.isArray(map.bindings)) {
      continue;
    }

    for (const binding of map.bindings) {
      if (typeof binding.path !== "string" || !binding.path.startsWith(UNITY_GAMEPAD_PREFIX)) {
        continue;
      }

      const controlId = getControlIdForGamepadPath(binding.path);
      if (!controlId) {
        continue;
      }

      const actionName = typeof binding.action === "string" ? binding.action.trim() : "";
      if (!actionName) {
        continue;
      }

      if (!perControlMap.has(controlId)) {
        perControlMap.set(controlId, new Map());
      }

      const mapName = typeof map.name === "string" && map.name.trim() ? map.name.trim() : "Default";
      const perMapActions = perControlMap.get(controlId);

      if (!perMapActions.has(mapName)) {
        perMapActions.set(mapName, new Set());
      }

      perMapActions.get(mapName).add(actionName);
    }
  }

  if (perControlMap.size === 0) {
    throw new Error("No supported gamepad bindings were found in this Unity Input Actions file.");
  }

  for (const controlId of CONTROL_IDS) {
    const perMapActions = perControlMap.get(controlId);
    if (!perMapActions) {
      continue;
    }

    const lines = [];
    for (const [mapName, actionNames] of perMapActions) {
      const actions = [...actionNames].sort((left, right) => left.localeCompare(right));
      lines.push(`${mapName}: ${actions.join(", ")}`);
    }

    nextState.mappings[controlId] = lines.join("\n");
  }

  return nextState;
}

function getControlIdForGamepadPath(path) {
  for (const matcher of GAMEPAD_CONTROL_PATHS) {
    if (matcher.match.test(path)) {
      return matcher.controlId;
    }
  }

  return null;
}
