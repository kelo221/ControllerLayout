function createCallout(control, onSelect, onSave, onClear, onCancel) {
  const element = document.createElement("article");
  element.className = "callout";
  element.hidden = true;

  const summary = document.createElement("button");
  summary.className = "callout-summary";
  summary.type = "button";
  summary.addEventListener("click", () => onSelect(control.id));

  const label = document.createElement("span");
  label.className = "callout-label";
  label.textContent = control.label;

  const value = document.createElement("span");
  value.className = "callout-value";

  summary.append(label, value);

  const editor = document.createElement("div");
  editor.className = "callout-editor";

  const title = document.createElement("div");
  title.className = "callout-editor-title";
  title.textContent = control.label;

  const textarea = document.createElement("textarea");
  textarea.name = `${control.id}-mapping`;
  textarea.placeholder = "Describe the action for this control...";

  const actions = document.createElement("div");
  actions.className = "callout-actions";

  const cancelButton = document.createElement("button");
  cancelButton.className = "callout-action";
  cancelButton.type = "button";
  cancelButton.textContent = "Cancel";
  cancelButton.addEventListener("click", onCancel);

  const clearButton = document.createElement("button");
  clearButton.className = "callout-action callout-action--danger";
  clearButton.type = "button";
  clearButton.textContent = "Clear";
  clearButton.addEventListener("click", () => onClear(control.id));

  const saveButton = document.createElement("button");
  saveButton.className = "callout-action callout-action--primary";
  saveButton.type = "button";
  saveButton.textContent = "Save";
  saveButton.addEventListener("click", () => onSave(control.id, textarea.value));

  actions.append(cancelButton, clearButton, saveButton);
  editor.append(title, textarea, actions);
  element.append(summary, editor);

  const line = document.createElementNS("http://www.w3.org/2000/svg", "path");

  return {
    control,
    element,
    value,
    textarea,
    line,
  };
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function getPositionForSide(side, width, height, anchorX, anchorY, offsetX, offsetY) {
  const targetX = anchorX + offsetX;
  const targetY = anchorY + offsetY;

  switch (side) {
    case "left":
      return { left: targetX - width, top: targetY - height / 2 };
    case "top":
      return { left: targetX - width / 2, top: targetY - height };
    case "bottom":
      return { left: targetX - width / 2, top: targetY };
    case "right":
    default:
      return { left: targetX, top: targetY - height / 2 };
  }
}

function getLineEndForSide(side, left, top, width, height) {
  switch (side) {
    case "left":
      return { x: left + width, y: top + height / 2 };
    case "top":
      return { x: left + width / 2, y: top + height };
    case "bottom":
      return { x: left + width / 2, y: top };
    case "right":
    default:
      return { x: left, y: top + height / 2 };
  }
}

function distributeVertically(entries, minTop, maxTop, spacing) {
  if (entries.length === 0) {
    return;
  }

  entries.sort((left, right) => left.desiredTop - right.desiredTop);

  let cursor = minTop;
  for (const entry of entries) {
    entry.top = clamp(entry.desiredTop, cursor, maxTop);
    cursor = entry.top + entry.height + spacing;
  }

  const overflow = cursor - spacing - maxTop;
  if (overflow <= 0) {
    return;
  }

  cursor = maxTop;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    const minAllowedTop = index > 0 ? entries[index - 1].top + entries[index - 1].height + spacing : minTop;
    entry.top = Math.max(minAllowedTop, cursor - entry.height);
    cursor = entry.top - spacing;
  }
}

function distributeHorizontally(entries, minLeft, maxLeft, spacing) {
  if (entries.length === 0) {
    return;
  }

  entries.sort((left, right) => left.desiredLeft - right.desiredLeft);

  let cursor = minLeft;
  for (const entry of entries) {
    entry.left = clamp(entry.desiredLeft, cursor, maxLeft);
    cursor = entry.left + entry.width + spacing;
  }

  const overflow = cursor - spacing - maxLeft;
  if (overflow <= 0) {
    return;
  }

  cursor = maxLeft;
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    const minAllowedLeft = index > 0 ? entries[index - 1].left + entries[index - 1].width + spacing : minLeft;
    entry.left = Math.max(minAllowedLeft, cursor - entry.width);
    cursor = entry.left - spacing;
  }
}

export class OverlayUI {
  constructor({
    root,
    controls,
    onSelect,
    onSave,
    onClear,
    onViewChange,
    onExport,
    onImport,
    onClearAll,
  }) {
    this.root = root;
    this.calloutsRoot = root.querySelector("#callouts");
    this.linesRoot = root.querySelector("#leader-lines");
    this.messageBanner = root.querySelector("#message-banner");
    this.frontButton = root.querySelector("#front-view-button");
    this.backButton = root.querySelector("#back-view-button");
    this.exportButton = root.querySelector("#export-button");
    this.importButton = root.querySelector("#import-button");
    this.clearAllButton = root.querySelector("#clear-all-button");
    this.importInput = root.querySelector("#import-input");
    this.toolbar = root.querySelector(".toolbar");
    this.callouts = new Map();
    this.activeControlId = null;
    this.messageTimer = null;

    this.frontButton.addEventListener("click", () => onViewChange("front"));
    this.backButton.addEventListener("click", () => onViewChange("back"));
    this.exportButton.addEventListener("click", onExport);
    this.importButton.addEventListener("click", () => this.importInput.click());
    this.clearAllButton.addEventListener("click", onClearAll);
    this.importInput.addEventListener("change", async (event) => {
      const [file] = event.target.files;
      if (file) {
        await onImport(file);
      }

      this.importInput.value = "";
    });

    for (const control of controls) {
      const callout = createCallout(
        control,
        onSelect,
        onSave,
        onClear,
        () => onSelect(null),
      );

      this.calloutsRoot.append(callout.element);
      this.linesRoot.append(callout.line);
      this.callouts.set(control.id, callout);
    }
  }

  setState({ activeView, activeControlId, mappings }) {
    if (activeControlId !== this.activeControlId && activeControlId) {
      const active = this.callouts.get(activeControlId);
      if (active) {
        active.textarea.value = mappings[activeControlId] ?? "";
      }
    }

    this.activeControlId = activeControlId;

    this.frontButton.classList.toggle("is-active", activeView === "front");
    this.backButton.classList.toggle("is-active", activeView === "back");

    for (const [controlId, callout] of this.callouts) {
      const currentValue = mappings[controlId] ?? "";
      callout.value.textContent = currentValue || "Add mapping";
      callout.value.classList.toggle("is-empty", !currentValue);
      callout.element.classList.toggle("is-active", controlId === activeControlId);

      if (controlId !== activeControlId) {
        callout.textarea.value = currentValue;
      }
    }
  }

  updateLayouts(layouts, activeView) {
    const width = this.root.clientWidth;
    const height = this.root.clientHeight;
    const toolbarBottom = this.toolbar.getBoundingClientRect().bottom + 12;
    const horizontalPadding = 14;
    const bottomPadding = 14;
    const sideSpacing = 16;
    const visibleEntries = [];

    for (const [controlId, callout] of this.callouts) {
      const layout = layouts.get(controlId);
      const visible = Boolean(layout) && callout.control.view === activeView;

      callout.element.hidden = !visible;
      callout.line.style.display = visible ? "block" : "none";

      if (!visible) {
        continue;
      }

      const calloutWidth = callout.element.offsetWidth;
      const calloutHeight = callout.element.offsetHeight;

      const rawPosition = getPositionForSide(
        callout.control.calloutSide,
        calloutWidth,
        calloutHeight,
        layout.anchorX,
        layout.anchorY,
        callout.control.offset.x,
        callout.control.offset.y,
      );

      const left = clamp(rawPosition.left, horizontalPadding, width - calloutWidth - horizontalPadding);
      const top = clamp(rawPosition.top, toolbarBottom, height - calloutHeight - bottomPadding);
      visibleEntries.push({
        callout,
        layout,
        width: calloutWidth,
        height: calloutHeight,
        desiredLeft: left,
        desiredTop: top,
        left,
        top,
      });
    }

    const leftEntries = visibleEntries.filter((entry) => entry.callout.control.calloutSide === "left");
    const rightEntries = visibleEntries.filter((entry) => entry.callout.control.calloutSide === "right");
    const topEntries = visibleEntries.filter((entry) => entry.callout.control.calloutSide === "top");
    const bottomEntries = visibleEntries.filter((entry) => entry.callout.control.calloutSide === "bottom");

    distributeVertically(leftEntries, toolbarBottom, height - bottomPadding, sideSpacing);
    distributeVertically(rightEntries, toolbarBottom, height - bottomPadding, sideSpacing);
    distributeHorizontally(topEntries, horizontalPadding, width - horizontalPadding, sideSpacing);
    distributeHorizontally(bottomEntries, horizontalPadding, width - horizontalPadding, sideSpacing);

    for (const entry of visibleEntries) {
      const lineEnd = getLineEndForSide(
        entry.callout.control.calloutSide,
        entry.left,
        entry.top,
        entry.width,
        entry.height,
      );

      entry.callout.element.style.transform = `translate(${entry.left}px, ${entry.top}px)`;
      entry.callout.line.setAttribute(
        "d",
        `M ${entry.layout.anchorX.toFixed(1)} ${entry.layout.anchorY.toFixed(1)} L ${lineEnd.x.toFixed(1)} ${lineEnd.y.toFixed(1)}`,
      );
    }
  }

  showMessage(message, tone = "info") {
    clearTimeout(this.messageTimer);
    this.messageBanner.textContent = message;
    this.messageBanner.dataset.tone = tone;
    this.messageBanner.classList.add("is-visible");

    this.messageTimer = window.setTimeout(() => {
      this.messageBanner.classList.remove("is-visible");
    }, 2800);
  }
}
