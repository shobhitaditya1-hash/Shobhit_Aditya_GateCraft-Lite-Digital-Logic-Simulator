(function () {
  "use strict";

  const GRID_COLUMNS = 24;
  const GRID_ROWS = 14;
  const NODE_WIDTH = 3;
  const NODE_HEIGHT = 2;
  const CELL = 40;
  const PIN_RADIUS = 5;
  const PIN_HIT_RADIUS = 10;
  const MIN_SPEED = 1;
  const MAX_SPEED = 30;
  const DEFAULT_SPEED = 4;
  const STORAGE_KEY = "digital-logic-workbench.circuit.v1";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const FORMAT = "digital-logic-circuit";
  const VERSION = 1;

  const toBit = (condition) => (condition ? 1 : 0);

  const COMPONENTS = {
    AND: { label: "AND", inputs: 2, outputs: 1, evaluate: (i) => [toBit(i[0] === 1 && i[1] === 1)] },
    OR: { label: "OR", inputs: 2, outputs: 1, evaluate: (i) => [toBit(i[0] === 1 || i[1] === 1)] },
    XOR: { label: "XOR", inputs: 2, outputs: 1, evaluate: (i) => [toBit(i[0] !== i[1])] },
    NOT: { label: "NOT", inputs: 1, outputs: 1, evaluate: (i) => [toBit(i[0] !== 1)] },
    TOGGLE: { label: "Toggle", inputs: 0, outputs: 1, evaluate: (_, node) => [node.state ?? 0] },
    LED: { label: "LED", inputs: 1, outputs: 0, evaluate: () => [] },
  };

  const COMPONENT_TYPES = Object.keys(COMPONENTS);

  function isComponentType(value) {
    return COMPONENT_TYPES.includes(value);
  }

  function pinKey(node, pin) {
    return `${node}:${pin}`;
  }

  function pinCount(type, side) {
    return side === "input" ? COMPONENTS[type].inputs : COMPONENTS[type].outputs;
  }

  function pinOffsetY(index, count) {
    return ((index + 1) / (count + 1)) * NODE_HEIGHT;
  }

  function footprintFits(nodes, x, y, ignoreId) {
    if (x < 0 || y < 0 || x + NODE_WIDTH > GRID_COLUMNS || y + NODE_HEIGHT > GRID_ROWS) {
      return false;
    }
    return nodes.every(
      (node) =>
        node.id === ignoreId ||
        node.x + NODE_WIDTH <= x ||
        x + NODE_WIDTH <= node.x ||
        node.y + NODE_HEIGHT <= y ||
        y + NODE_HEIGHT <= node.y,
    );
  }

  function createId(prefix, taken) {
    let id;
    do {
      id = `${prefix}${Math.random().toString(36).slice(2, 8)}`;
    } while (taken.has(id));
    return id;
  }

  function emptyCircuit() {
    return { nodes: [], wires: [] };
  }

  function addNode(circuit, type, x, y) {
    const id = createId("n", new Set(circuit.nodes.map((node) => node.id)));
    const node = type === "TOGGLE" ? { id, type, x, y, state: 0 } : { id, type, x, y };
    return { ...circuit, nodes: [...circuit.nodes, node] };
  }

  function moveNode(circuit, id, x, y) {
    return {
      ...circuit,
      nodes: circuit.nodes.map((node) => (node.id === id ? { ...node, x, y } : node)),
    };
  }

  function toggleNode(circuit, id) {
    return {
      ...circuit,
      nodes: circuit.nodes.map((node) => {
        if (node.id !== id || node.type !== "TOGGLE") return node;
        const state = node.state === 1 ? 0 : 1;
        return { ...node, state };
      }),
    };
  }

  function removeNode(circuit, id) {
    return {
      nodes: circuit.nodes.filter((node) => node.id !== id),
      wires: circuit.wires.filter((wire) => wire.from.node !== id && wire.to.node !== id),
    };
  }

  function removeWire(circuit, id) {
    return { ...circuit, wires: circuit.wires.filter((wire) => wire.id !== id) };
  }

  function connect(circuit, from, to) {
    const wire = {
      id: createId("w", new Set(circuit.wires.map((existing) => existing.id))),
      from,
      to,
    };
    const kept = circuit.wires.filter(
      (existing) => !(existing.to.node === to.node && existing.to.pin === to.pin),
    );
    return { ...circuit, wires: [...kept, wire] };
  }

  function buildSourceMap(circuit) {
    return new Map(circuit.wires.map((wire) => [pinKey(wire.to.node, wire.to.pin), wire.from]));
  }

  function readPin(state, ref) {
    const bits = state[ref.node];
    return (bits && bits[ref.pin]) ?? 0;
  }

  function createSimulationState(circuit, previous = {}) {
    const state = {};
    for (const node of circuit.nodes) {
      if (node.type === "TOGGLE") {
        state[node.id] = [node.state ?? 0];
      } else {
        const outputs = COMPONENTS[node.type].outputs;
        state[node.id] = previous[node.id] ?? Array.from({ length: outputs }, () => 0);
      }
    }
    return state;
  }

  // Reads only from `current` and writes only to a fresh `next` object, so a feedback
  // loop sees last tick's value instead of recursing. Each tick is one gate delay.
  function tick(circuit, current) {
    const sources = buildSourceMap(circuit);
    const next = {};
    for (const node of circuit.nodes) {
      const definition = COMPONENTS[node.type];
      const inputs = [];
      for (let pin = 0; pin < definition.inputs; pin++) {
        const source = sources.get(pinKey(node.id, pin));
        inputs.push(source ? readPin(current, source) : 0);
      }
      next[node.id] = definition.evaluate(inputs, node);
    }
    return next;
  }

  // Ticks until the state stops changing so edits show their result immediately. Oscillators
  // never settle, so the tick cap bounds the work.
  function settle(circuit, current, maxTicks = 64) {
    let state = current;
    for (let i = 0; i < maxTicks; i++) {
      const next = tick(circuit, state);
      if (JSON.stringify(next) === JSON.stringify(state)) return state;
      state = next;
    }
    return state;
  }

  function serializeCircuit(circuit) {
    return JSON.stringify(
      {
        format: FORMAT,
        version: VERSION,
        grid: { columns: GRID_COLUMNS, rows: GRID_ROWS },
        nodes: circuit.nodes,
        wires: circuit.wires,
      },
      null,
      2,
    );
  }

  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  function isInteger(value) {
    return typeof value === "number" && Number.isInteger(value);
  }

  function parseNodes(raw) {
    const nodes = [];
    for (const entry of raw) {
      if (!isRecord(entry) || typeof entry.id !== "string" || !isComponentType(entry.type)) {
        throw new Error("A component in the file is malformed.");
      }
      const id = entry.id;
      const type = entry.type;
      const x = entry.x;
      const y = entry.y;
      if (!isInteger(x) || !isInteger(y)) {
        throw new Error("A component in the file is malformed.");
      }
      if (nodes.some((node) => node.id === id)) {
        throw new Error("Two components share the same id.");
      }
      if (!footprintFits(nodes, x, y)) {
        throw new Error("A component is outside the grid or overlaps another component.");
      }
      const node =
        type === "TOGGLE" ? { id, type, x, y, state: entry.state === 1 ? 1 : 0 } : { id, type, x, y };
      nodes.push(node);
    }
    return nodes;
  }

  function parsePinRef(value, nodes, side) {
    if (!isRecord(value) || typeof value.node !== "string" || !isInteger(value.pin)) {
      throw new Error("A wire endpoint is malformed.");
    }
    const nodeId = value.node;
    const pin = value.pin;
    const node = nodes.find((candidate) => candidate.id === nodeId);
    if (!node) {
      throw new Error("A wire refers to a component that does not exist.");
    }
    if (pin < 0 || pin >= pinCount(node.type, side)) {
      throw new Error("A wire refers to a pin that does not exist.");
    }
    return { node: nodeId, pin };
  }

  function parseWires(raw, nodes) {
    const wires = [];
    const connectedInputs = new Set();
    for (const entry of raw) {
      if (!isRecord(entry) || typeof entry.id !== "string") {
        throw new Error("A wire in the file is malformed.");
      }
      const id = entry.id;
      if (wires.some((wire) => wire.id === id)) {
        throw new Error("Two wires share the same id.");
      }
      const from = parsePinRef(entry.from, nodes, "output");
      const to = parsePinRef(entry.to, nodes, "input");
      const key = pinKey(to.node, to.pin);
      if (connectedInputs.has(key)) {
        throw new Error("An input pin has more than one wire.");
      }
      connectedInputs.add(key);
      wires.push({ id, from, to });
    }
    return wires;
  }

  function parseCircuit(text) {
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("The file is not valid JSON.");
    }
    if (!isRecord(data) || data.format !== FORMAT || data.version !== VERSION) {
      throw new Error("The file is not a digital logic circuit.");
    }
    if (!Array.isArray(data.nodes) || !Array.isArray(data.wires)) {
      throw new Error("The circuit file is missing its nodes or wires.");
    }
    const nodes = parseNodes(data.nodes);
    const wires = parseWires(data.wires, nodes);
    return { nodes, wires };
  }

  const wire = (id, fromNode, fromPin, toNode, toPin) => ({
    id,
    from: { node: fromNode, pin: fromPin },
    to: { node: toNode, pin: toPin },
  });

  const PRESETS = [
    {
      id: "half-adder",
      label: "Half Adder",
      circuit: {
        nodes: [
          { id: "a", type: "TOGGLE", x: 1, y: 2, state: 0 },
          { id: "b", type: "TOGGLE", x: 1, y: 8, state: 0 },
          { id: "xor", type: "XOR", x: 8, y: 2 },
          { id: "and", type: "AND", x: 8, y: 8 },
          { id: "sum", type: "LED", x: 16, y: 2 },
          { id: "carry", type: "LED", x: 16, y: 8 },
        ],
        wires: [
          wire("w1", "a", 0, "xor", 0),
          wire("w2", "b", 0, "xor", 1),
          wire("w3", "a", 0, "and", 0),
          wire("w4", "b", 0, "and", 1),
          wire("w5", "xor", 0, "sum", 0),
          wire("w6", "and", 0, "carry", 0),
        ],
      },
    },
    {
      id: "sr-latch",
      label: "SR-Latch",
      // S starts HIGH: with both inputs LOW and no asymmetry, the two gates flip in lockstep forever.
      circuit: {
        nodes: [
          { id: "r", type: "TOGGLE", x: 1, y: 2, state: 0 },
          { id: "s", type: "TOGGLE", x: 1, y: 8, state: 1 },
          { id: "orQ", type: "OR", x: 7, y: 2 },
          { id: "notQ", type: "NOT", x: 12, y: 2 },
          { id: "orQBar", type: "OR", x: 7, y: 8 },
          { id: "notQBar", type: "NOT", x: 12, y: 8 },
          { id: "ledQ", type: "LED", x: 17, y: 2 },
          { id: "ledQBar", type: "LED", x: 17, y: 8 },
        ],
        wires: [
          wire("w1", "r", 0, "orQ", 0),
          wire("w2", "s", 0, "orQBar", 0),
          wire("w3", "orQ", 0, "notQ", 0),
          wire("w4", "orQBar", 0, "notQBar", 0),
          wire("w5", "notQ", 0, "ledQ", 0),
          wire("w6", "notQ", 0, "orQBar", 1),
          wire("w7", "notQBar", 0, "ledQBar", 0),
          wire("w8", "notQBar", 0, "orQ", 1),
        ],
      },
    },
    {
      id: "ring-oscillator",
      label: "Ring Oscillator",
      circuit: {
        nodes: [
          { id: "inv", type: "NOT", x: 8, y: 5 },
          { id: "led", type: "LED", x: 14, y: 5 },
        ],
        wires: [wire("w1", "inv", 0, "inv", 0), wire("w2", "inv", 0, "led", 0)],
      },
    },
  ];

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function svgEl(tag, attributes, text) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function cls(...names) {
    return names.filter(Boolean).join(" ");
  }

  function button(label, onClick, className = "cw-button") {
    const node = el("button", className, label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function pinPoint(node, side, index) {
    const count = pinCount(node.type, side);
    return {
      x: (node.x + (side === "output" ? NODE_WIDTH : 0)) * CELL,
      y: (node.y + pinOffsetY(index, count)) * CELL,
      top: node.y * CELL,
    };
  }

  function wirePath(from, to, lane) {
    if (to.x > from.x) {
      const midX = (from.x + to.x) / 2;
      return `M ${from.x} ${from.y} H ${midX} V ${to.y} H ${to.x}`;
    }
    // Backward wires loop above both parts; each one gets its own lane so loops don't overlap.
    const loopY = Math.min(from.top, to.top) - 14 - lane * 8;
    const outX = from.x + 16 + lane * 6;
    const inX = to.x - 16 - lane * 6;
    return `M ${from.x} ${from.y} H ${outX} V ${loopY} H ${inX} V ${to.y} H ${to.x}`;
  }

  function loadSavedCircuit() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw === null) return { circuit: emptyCircuit() };
      return { circuit: parseCircuit(raw) };
    } catch {
      return {
        circuit: emptyCircuit(),
        error: "The autosaved circuit could not be read, so the board starts empty.",
      };
    }
  }

  function isTextEntry(target) {
    if (!(target instanceof HTMLElement)) return false;
    return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
  }

  function mountCircuitWorkbench(host) {
    const restored = loadSavedCircuit();
    let circuit = restored.circuit;
    let sim = createSimulationState(circuit);
    let selection = null;
    let pending = null;
    let armed = null;
    let drag = null;
    let running = false;
    let speed = DEFAULT_SPEED;
    let timer;
    let tickCount = 0;
    let message = restored.error ?? "";

    const isSelected = (kind, id) =>
      selection !== null && selection.kind === kind && selection.id === id;

    const boardPoint = (clientX, clientY) => {
      const rect = board.getBoundingClientRect();
      return { x: clientX - rect.left, y: clientY - rect.top };
    };

    const cellAt = (point) => ({
      col: Math.floor(point.x / CELL),
      row: Math.floor(point.y / CELL),
    });

    const confirmReplace = () =>
      circuit.nodes.length === 0 || window.confirm("Replace the current board? The current circuit will be lost.");

    function saveCircuit(next) {
      try {
        localStorage.setItem(STORAGE_KEY, serializeCircuit(next));
      } catch {
        message = "Autosave failed; browser storage may be full.";
      }
    }

    function modeHint() {
      if (pending) return "Wiring: click an input pin to connect, or press Esc to cancel.";
      if (armed) return `Click an empty spot on the board to place ${COMPONENTS[armed].label}.`;
      return "Drag parts from the palette. Click an output pin, then an input pin, to wire. Click a Toggle to flip it. Select an item and press Delete to remove it.";
    }

    function updateControls() {
      playButton.textContent = running ? "Pause" : "Play";
      playButton.setAttribute("aria-pressed", String(running));
      speedReadout.textContent = `${speed} ticks/s`;
      tickReadout.textContent = `Tick ${tickCount}`;
      deleteButton.disabled = selection === null;
      for (const [type, item] of paletteButtons) item.classList.toggle("is-armed", armed === type);
      board.classList.toggle("is-placing", armed !== null);
      status.textContent = message || modeHint();
    }

    function renderPin(node, side, index, count, bit) {
      const x = side === "output" ? NODE_WIDTH * CELL : 0;
      const y = pinOffsetY(index, count) * CELL;
      const isArmed =
        side === "output" && pending !== null && pending.from.node === node.id && pending.from.pin === index;
      const hit = svgEl("circle", {
        class: "cw-pin-hit",
        cx: x,
        cy: y,
        r: PIN_HIT_RADIUS,
        "data-node": node.id,
        "data-side": side,
        "data-index": index,
      });
      const dot = svgEl("circle", {
        class: cls("cw-pin", bit === 1 ? "is-high" : "is-low", isArmed && "is-armed"),
        cx: x,
        cy: y,
        r: PIN_RADIUS,
      });
      return [hit, dot];
    }

    function renderNode(node, sources) {
      const definition = COMPONENTS[node.type];
      const width = NODE_WIDTH * CELL;
      const height = NODE_HEIGHT * CELL;
      const inputBit = (pin) => {
        const source = sources.get(pinKey(node.id, pin));
        return source ? readPin(sim, source) : 0;
      };
      const group = svgEl("g", {
        class: cls("cw-node", isSelected("node", node.id) && "is-selected"),
        "data-node": node.id,
        transform: `translate(${node.x * CELL} ${node.y * CELL})`,
      });
      group.append(svgEl("rect", { class: "cw-main", width, height, rx: 8 }));

      if (node.type === "TOGGLE") {
        const bit = node.state ?? 0;
        group.append(svgEl("text", { class: "cw-caption", x: width / 2, y: 16 }, "INPUT"));
        group.append(
          svgEl(
            "text",
            { class: cls("cw-value", bit === 1 && "is-high"), x: width / 2, y: height / 2 + 6 },
            bit === 1 ? "HIGH" : "LOW",
          ),
        );
      } else if (node.type === "LED") {
        const bit = inputBit(0);
        group.append(svgEl("text", { class: "cw-caption", x: width / 2, y: 16 }, "LED"));
        group.append(
          svgEl("circle", {
            class: cls("cw-lamp", bit === 1 && "is-high"),
            cx: width / 2,
            cy: 40,
            r: 12,
          }),
        );
        group.append(
          svgEl(
            "text",
            { class: cls("cw-state", bit === 1 && "is-high"), x: width / 2, y: height - 8 },
            bit === 1 ? "HIGH" : "LOW",
          ),
        );
      } else {
        group.append(svgEl("text", { class: "cw-label", x: width / 2, y: height / 2 }, definition.label));
      }

      for (let pin = 0; pin < definition.inputs; pin++) {
        group.append(...renderPin(node, "input", pin, definition.inputs, inputBit(pin)));
      }
      const outputs = sim[node.id] ?? [];
      for (let pin = 0; pin < definition.outputs; pin++) {
        group.append(...renderPin(node, "output", pin, definition.outputs, outputs[pin] ?? 0));
      }
      return group;
    }

    function renderWire(wire, from, to, lane) {
      const bit = readPin(sim, wire.from);
      const path = wirePath(from, to, lane);
      const group = svgEl("g", {
        class: cls("cw-wire", bit === 1 ? "is-high" : "is-low", isSelected("wire", wire.id) && "is-selected"),
      });
      group.append(svgEl("path", { class: "cw-wire-hit", d: path, "data-wire": wire.id }));
      group.append(svgEl("path", { class: "cw-wire-line", d: path }));
      return group;
    }

    function render() {
      const byId = new Map(circuit.nodes.map((node) => [node.id, node]));
      const sources = buildSourceMap(circuit);
      const children = [];

      let lane = 0;
      for (const wire of circuit.wires) {
        const from = byId.get(wire.from.node);
        const to = byId.get(wire.to.node);
        if (!from || !to) continue;
        const start = pinPoint(from, "output", wire.from.pin);
        const end = pinPoint(to, "input", wire.to.pin);
        const isBackward = end.x <= start.x;
        children.push(renderWire(wire, start, end, isBackward ? lane++ : 0));
      }

      if (pending) {
        const source = byId.get(pending.from.node);
        if (source) {
          const start = pinPoint(source, "output", pending.from.pin);
          children.push(
            svgEl("line", { class: "cw-pending", x1: start.x, y1: start.y, x2: pending.x, y2: pending.y }),
          );
        }
      }

      for (const node of circuit.nodes) children.push(renderNode(node, sources));

      board.replaceChildren(...children);
      updateControls();
    }

    function apply(next, persist = true) {
      circuit = next;
      sim = settle(next, createSimulationState(next, sim));
      pending = null;
      if (persist) saveCircuit(circuit);
      render();
    }

    function replaceBoard(next, label) {
      selection = null;
      armed = null;
      tickCount = 0;
      message = label;
      sim = createSimulationState(next);
      apply(next);
    }

    function stepOnce() {
      sim = tick(circuit, sim);
      tickCount += 1;
      render();
    }

    function startTimer() {
      window.clearInterval(timer);
      timer = window.setInterval(stepOnce, 1000 / speed);
    }

    function setRunning(next) {
      running = next;
      if (running) {
        startTimer();
      } else {
        window.clearInterval(timer);
        timer = undefined;
      }
      render();
    }

    function placeAt(type, clientX, clientY) {
      const point = boardPoint(clientX, clientY);
      const col = clamp(Math.floor(point.x / CELL) - 1, 0, GRID_COLUMNS - NODE_WIDTH);
      const row = clamp(Math.floor(point.y / CELL) - 1, 0, GRID_ROWS - NODE_HEIGHT);
      if (!footprintFits(circuit.nodes, col, row)) {
        message = "No free room there. Pick an empty area.";
        render();
        return false;
      }
      armed = null;
      message = "";
      apply(addNode(circuit, type, col, row));
      return true;
    }

    function armPart(type) {
      armed = armed === type ? null : type;
      pending = null;
      message = "";
      render();
    }

    function deleteSelection() {
      if (!selection) return;
      const next =
        selection.kind === "node" ? removeNode(circuit, selection.id) : removeWire(circuit, selection.id);
      selection = null;
      message = "";
      apply(next);
    }

    function clearBoard() {
      if (!confirmReplace()) return;
      replaceBoard(emptyCircuit(), "Board cleared.");
    }

    function loadPreset(preset) {
      if (!confirmReplace()) return;
      replaceBoard(preset.circuit, `Loaded ${preset.label}. Press Play or Step to simulate.`);
    }

    function exportCircuit() {
      const blob = new Blob([serializeCircuit(circuit)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "circuit.json";
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      message = "Exported circuit.json.";
      render();
    }

    async function importFile() {
      const file = importInput.files && importInput.files[0];
      importInput.value = "";
      if (!file) return;
      try {
        const next = parseCircuit(await file.text());
        if (!confirmReplace()) return;
        replaceBoard(next, `Imported ${file.name}.`);
      } catch (error) {
        message = error instanceof Error ? error.message : "Could not import that file.";
        render();
      }
    }

    function handlePin(pinEl, point) {
      const side = pinEl.dataset.side;
      const ref = { node: pinEl.dataset.node ?? "", pin: Number(pinEl.dataset.index) };
      message = "";
      if (side === "output") {
        pending = { from: ref, x: point.x, y: point.y };
        render();
      } else if (pending) {
        const next = connect(circuit, pending.from, ref);
        message = "Wire connected.";
        apply(next);
      } else {
        message = "Start a wire from an output pin on the right edge of a part.";
        render();
      }
    }

    function updateDrag(point) {
      if (!drag) return;
      const current = circuit.nodes.find((node) => node.id === drag.nodeId);
      if (!current) return;
      const cell = cellAt(point);
      const x = drag.originX + cell.col - drag.startCol;
      const y = drag.originY + cell.row - drag.startRow;
      if ((x !== current.x || y !== current.y) && footprintFits(circuit.nodes, x, y, current.id)) {
        drag.moved = true;
        circuit = moveNode(circuit, current.id, x, y);
      }
    }

    function endDrag(allowToggle) {
      if (!drag) return;
      const finished = drag;
      drag = null;
      if (finished.moved) {
        saveCircuit(circuit);
        render();
        return;
      }
      const node = circuit.nodes.find((candidate) => candidate.id === finished.nodeId);
      if (allowToggle && node && node.type === "TOGGLE") {
        apply(toggleNode(circuit, node.id));
        return;
      }
      render();
    }

    function onPointerDown(event) {
      if (event.button !== 0) return;
      message = "";
      const target = event.target;

      const pinEl = target.closest("[data-side]");
      if (pinEl) {
        event.preventDefault();
        handlePin(pinEl, boardPoint(event.clientX, event.clientY));
        return;
      }

      const nodeEl = target.closest("[data-node]");
      if (nodeEl) {
        const nodeId = nodeEl.dataset.node ?? "";
        const current = circuit.nodes.find((node) => node.id === nodeId);
        if (!current) return;
        const cell = cellAt(boardPoint(event.clientX, event.clientY));
        selection = { kind: "node", id: nodeId };
        pending = null;
        drag = {
          nodeId,
          startCol: cell.col,
          startRow: cell.row,
          originX: current.x,
          originY: current.y,
          moved: false,
        };
        board.setPointerCapture(event.pointerId);
        render();
        return;
      }

      const wireEl = target.closest("[data-wire]");
      if (wireEl) {
        selection = { kind: "wire", id: wireEl.dataset.wire ?? "" };
        pending = null;
        render();
        return;
      }

      if (armed) {
        placeAt(armed, event.clientX, event.clientY);
        return;
      }
      selection = null;
      pending = null;
      render();
    }

    function onPointerMove(event) {
      const point = boardPoint(event.clientX, event.clientY);
      if (pending) pending = { ...pending, x: point.x, y: point.y };
      if (drag) updateDrag(point);
      if (pending || drag) render();
    }

    function onPointerUp(event) {
      if (board.hasPointerCapture(event.pointerId)) board.releasePointerCapture(event.pointerId);
      endDrag(true);
    }

    function onKeyDown(event) {
      if (isTextEntry(event.target)) return;
      if (event.key === "Escape") {
        pending = null;
        armed = null;
        selection = null;
        message = "";
        render();
      } else if ((event.key === "Delete" || event.key === "Backspace") && selection) {
        event.preventDefault();
        deleteSelection();
      }
    }

    const playButton = button("Play", () => setRunning(!running), "cw-button cw-primary");
    const stepButton = button("Step", () => {
      setRunning(false);
      stepOnce();
    });
    const speedInput = document.createElement("input");
    speedInput.type = "range";
    speedInput.min = String(MIN_SPEED);
    speedInput.max = String(MAX_SPEED);
    speedInput.step = "1";
    speedInput.value = String(speed);
    speedInput.setAttribute("aria-label", "Tick speed");
    speedInput.addEventListener("input", () => {
      speed = Number(speedInput.value);
      if (running) startTimer();
      updateControls();
    });
    const speedReadout = el("span", "cw-readout");
    const tickReadout = el("span", "cw-readout");
    const deleteButton = button("Delete selected", deleteSelection);
    const clearButton = button("Clear", clearBoard);
    const exportButton = button("Export JSON", exportCircuit);
    const importInput = document.createElement("input");
    importInput.type = "file";
    importInput.accept = ".json,application/json";
    importInput.hidden = true;
    importInput.addEventListener("change", () => void importFile());
    const importButton = button("Import JSON", () => importInput.click());
    const presetButtons = PRESETS.map((preset) => button(`Load ${preset.label}`, () => loadPreset(preset)));

    const paletteButtons = new Map();
    const palette = el("aside", "cw-palette");
    palette.append(el("h2", "cw-heading", "Parts"));
    for (const type of COMPONENT_TYPES) {
      const item = button(COMPONENTS[type].label, () => armPart(type), "cw-part");
      item.draggable = true;
      item.dataset.type = type;
      item.addEventListener("dragstart", (event) => {
        if (event.dataTransfer) {
          event.dataTransfer.setData("text/plain", type);
          event.dataTransfer.effectAllowed = "copy";
        }
      });
      paletteButtons.set(type, item);
      palette.append(item);
    }
    palette.append(
      el(
        "p",
        "cw-help",
        "Click a part, then the board, or drag it on. Wires run from a right-edge output pin to a left-edge input pin.",
      ),
    );

    const board = svgEl("svg", {
      class: "cw-board",
      width: GRID_COLUMNS * CELL,
      height: GRID_ROWS * CELL,
      viewBox: `0 0 ${GRID_COLUMNS * CELL} ${GRID_ROWS * CELL}`,
      role: "application",
      "aria-label": "Circuit board",
    });

    const status = el("div", "cw-status");
    status.setAttribute("role", "status");

    const group = (...nodes) => {
      const wrapper = el("div", "cw-group");
      wrapper.append(...nodes);
      return wrapper;
    };

    const speedField = el("label", "cw-field");
    speedField.append(el("span", undefined, "Speed"), speedInput, speedReadout);

    const toolbar = el("header", "cw-toolbar");
    toolbar.append(
      group(playButton, stepButton, tickReadout),
      group(speedField),
      group(deleteButton, clearButton),
      group(importButton, exportButton),
      group(...presetButtons),
    );

    const body = el("div", "cw-body");
    const boardWrap = el("div", "cw-board-wrap");
    boardWrap.append(board);
    body.append(palette, boardWrap);

    const root = el("div", "circuit-workbench");
    root.append(toolbar, body, status, importInput);
    host.replaceChildren(root);

    board.addEventListener("pointerdown", onPointerDown);
    board.addEventListener("pointermove", onPointerMove);
    board.addEventListener("pointerup", onPointerUp);
    board.addEventListener("pointercancel", () => endDrag(false));
    board.addEventListener("dragover", (event) => {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    });
    board.addEventListener("drop", (event) => {
      event.preventDefault();
      const type = event.dataTransfer ? event.dataTransfer.getData("text/plain") : "";
      if (isComponentType(type)) placeAt(type, event.clientX, event.clientY);
    });
    document.addEventListener("keydown", onKeyDown);

    render();

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("keydown", onKeyDown);
      host.replaceChildren();
    };
  }

  mountCircuitWorkbench(document.getElementById("app"));
})();
