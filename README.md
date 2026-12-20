# Digital Logic Workbench

An interactive digital logic simulator that runs entirely in the browser. Drag AND / OR / XOR / NOT gates, toggle switches and LEDs onto a grid, wire them together, and watch signals propagate with a **feedback-safe tick engine**. Built with vanilla HTML, CSS and JavaScript. No frameworks, no build step, no dependencies.

![Digital Logic Workbench live demo: half adder with both inputs HIGH](./logic_live_demo.png)

## Vercel Link
https://shobhitadityagatecraft-lite-digital-lac.vercel.app/

## Features

- Parts palette: AND, OR, XOR, NOT, Toggle (input switch) and LED. Click a part and then the board, or drag it on.
- Click an output pin, then an input pin, to draw a wire. One output can fan out to many inputs. Each input accepts exactly one wire.
- Tick-based simulation: **Play / Pause**, single **Step**, and a speed slider from 1 to 30 ticks per second.
- Built-in presets: **Half Adder**, **SR-Latch** and **Ring Oscillator**.
- **Export JSON / Import JSON** with full validation of the file.
- Autosaves the circuit to `localStorage` and restores it on reload.
- Drag to move parts (collision-checked on the grid), select and press Delete to remove a part or a wire, Esc to cancel a half-drawn wire.

## Project structure

```
index.html   page shell: mounts the app into <div id="app">
styles.css   dark theme, layout, pin / wire / LED colours
app.js       everything else (engine + UI), wrapped in one IIFE
```

## How the code works

`app.js` is organised in three layers, from pure logic at the top to DOM code at the bottom.

### 1. Component model

```js
const COMPONENTS = {
  AND:    { inputs: 2, outputs: 1, evaluate: (i) => [toBit(i[0] === 1 && i[1] === 1)] },
  OR:     { inputs: 2, outputs: 1, evaluate: ... },
  XOR:    { inputs: 2, outputs: 1, evaluate: ... },
  NOT:    { inputs: 1, outputs: 1, evaluate: ... },
  TOGGLE: { inputs: 0, outputs: 1, evaluate: (_, node) => [node.state ?? 0] },
  LED:    { inputs: 1, outputs: 0, evaluate: () => [] },
};
```

Every part is described by its pin counts and a pure `evaluate(inputs, node)` function that returns an array of output bits. Adding a new gate (NAND, NOR, ...) means adding one entry here; the engine, renderer and validator pick it up automatically.

### 2. Circuit data model

A circuit is plain, immutable-style data:

```js
{
  nodes: [{ id, type, x, y, state? }],               // x, y are grid cells; state only for TOGGLE
  wires: [{ id, from: {node, pin}, to: {node, pin} }] // from = output pin, to = input pin
}
```

Helpers such as `addNode`, `moveNode`, `toggleNode`, `removeNode`, `removeWire` and `connect` never mutate their input. They return a new circuit object. `connect` also drops any existing wire into the same input pin, which enforces "one wire per input".

### 3. Simulation engine (double-buffered)

Signal values live in a separate object, `sim`, keyed by node id: `sim[nodeId] = [outputBit, ...]`. A wire stores no value of its own. Its value is simply "whatever its source output pin holds in `sim`", read through `readPin(sim, ref)`.

```js
function tick(circuit, current) {
  const sources = buildSourceMap(circuit);   // "nodeId:pin" -> source output pin
  const next = {};                           // second buffer
  for (const node of circuit.nodes) {
    const inputs = [];
    for (let pin = 0; pin < definition.inputs; pin++) {
      const source = sources.get(pinKey(node.id, pin));
      inputs.push(source ? readPin(current, source) : 0);   // unconnected input = LOW
    }
    next[node.id] = definition.evaluate(inputs, node);
  }
  return next;
}
```

`tick` reads only from `current` and writes only to a brand-new `next`. This is what makes feedback loops safe: a loop sees the **previous** tick's value instead of recursing, and every tick is exactly **one gate delay**. `stepOnce()` in the UI calls `sim = tick(circuit, sim)`.

### 4. Rendering and interaction

`mountCircuitWorkbench(host)` holds the UI state in closure variables (`circuit`, `sim`, `selection`, `pending`, `armed`, `drag`, `running`, `speed`, `tickCount`, `message`) and draws the board as SVG:

- `render()` rebuilds the SVG children from `circuit` + `sim` on every change (`board.replaceChildren(...)`).
- `renderNode` and `renderPin` colour pins by the current bit. `renderWire` colours each wire by its source pin's bit.
- `wirePath` draws right-angle wires. Backward wires (feedback) loop above both parts and each gets its own lane so loops do not overlap.
- `apply(next)` is the single funnel for every edit. It swaps in the new circuit, rebuilds `sim`, clears any pending wire, autosaves and re-renders.
- Pointer handling (`onPointerDown`, `updateDrag`, `endDrag`) distinguishes pin clicks (wiring), part drags (moving) and clicks on a toggle (flip).

### 5. Persistence and validation

`serializeCircuit` writes `{ format: "digital-logic-circuit", version: 1, grid, nodes, wires }`. `parseCircuit` (used by both Import and the autosave loader) rejects malformed JSON, wrong format or version, unknown component types, non-integer positions, parts outside the grid or overlapping, duplicate node or wire ids, wires to missing nodes or pins, and more than one wire into an input pin.

---

> Note: the question names the engine function `stepSimulation`. In this codebase that function is called **`tick(circuit, current)`**, driven by `stepOnce()`. The walkthrough below uses the real names.

### Question 01: Two ticks of an SR-Latch, and what breaks without a second buffer

**The preset** (`PRESETS` entry `"sr-latch"`) starts with toggle `r = 0` and toggle `s = 1`, and these wires:

| Wire | From | To |
|---|---|---|
| w1 | `r` | `orQ` pin 0 |
| w2 | `s` | `orQBar` pin 0 |
| w3 | `orQ` | `notQ` |
| w4 | `orQBar` | `notQBar` |
| w5 | `notQ` | `ledQ` |
| w6 | `notQ` | `orQBar` pin 1 (cross-coupling) |
| w7 | `notQBar` | `ledQBar` |
| w8 | `notQBar` | `orQ` pin 1 (cross-coupling) |

So `orQ = OR(r, notQBar)`, `notQ = NOT(orQ)`, `orQBar = OR(s, notQ)`, `notQBar = NOT(orQBar)`. The LEDs show `notQ` (Q) and `notQBar` (Q-bar).

**Tick 0** (`createSimulationState`): toggles read their `node.state`, every other output starts at 0.

`current = { r:[0], s:[1], orQ:[0], notQ:[0], orQBar:[0], notQBar:[0] }`

**Tick 1**: `next = tick(circuit, current)`. Every input comes from `current`:

| Node | Inputs read from `current` | `next[node.id]` |
|---|---|---|
| `r` | (toggle) | `[0]` |
| `s` | (toggle) | `[1]` |
| `orQ` | `r=0`, `notQBar=0` | `[0]` |
| `notQ` | `orQ=0` | `[1]` |
| `orQBar` | `s=1`, `notQ=0` | `[1]` |
| `notQBar` | `orQBar=0` | `[1]` |

`sim = { r:[0], s:[1], orQ:[0], notQ:[1], orQBar:[1], notQBar:[1] }`. Both LEDs are HIGH. This is a legitimate one-tick transient, because `notQBar` has not yet seen `orQBar` change.

**Tick 2**: now `current` is the tick-1 result:

| Node | Inputs read from `current` | `next[node.id]` |
|---|---|---|
| `orQ` | `r=0`, `notQBar=1` | `[1]` |
| `notQ` | `orQ=0` | `[1]` |
| `orQBar` | `s=1`, `notQ=1` | `[1]` |
| `notQBar` | `orQBar=1` | `[0]` |

`sim = { r:[0], s:[1], orQ:[1], notQ:[1], orQBar:[1], notQBar:[0] }`. Q is HIGH and Q-bar has dropped to LOW. Running the real engine further, the latch shows a small glitch at tick 3 (`notQ` dips to 0) and settles at tick 4 into `Q = 1, Q-bar = 0`, where it stays even after the inputs are held steady. That held state is the latch's memory.

**What would break if wire values were updated directly instead of using a second buffer?**

If `tick` wrote into `current` while looping (`current[node.id] = definition.evaluate(...)`), each node would read values that earlier nodes had **already updated in the same tick**. I ran that variant against the real engine to confirm what happens:

1. **Results would depend on the order of `circuit.nodes`.** The same circuit gives different tick-by-tick behaviour when the array order differs. With the preset's order the latch jumps straight to `Q=1, Q-bar=0` at tick 1. With the node array reversed, tick 1 gives `orQ=1, notQ=1, orQBar=1, notQBar=1` and it takes until tick 3 to settle. Array order changes whenever you delete and re-add a part or import a file, so identical wiring would behave differently.
2. **"One tick = one gate delay" would no longer hold.** A signal could ripple through several gates inside one tick, and the transient the engine shows legitimately (both LEDs HIGH at tick 1) would vanish.
3. **Real feedback behaviour would be hidden.** The preset's own comment explains that with S and R both LOW the two halves "flip in lockstep forever". With the double buffer that is exactly what you see (the outputs oscillate with period 4). With in-place updates the loop would instead freeze at an arbitrary state chosen by array order, so the simulator would quietly stop reproducing the hardware race it is meant to demonstrate.
4. **Single-node loops still look fine, which makes the bug easy to miss.** The Ring Oscillator (a NOT feeding itself) would still toggle every tick, so a quick test could pass while multi-gate loops are wrong.

### Question 02: Deleting a gate with 3 wires, and ID clashes after import

**Deleting a gate that has 3 wires attached.** Pressing Delete (or the Delete selected button) calls `deleteSelection()`:

1. `removeNode(circuit, id)` returns a new circuit where
   - the node is filtered out of `nodes`, and
   - **every** wire with `wire.from.node === id` or `wire.to.node === id` is filtered out of `wires`. All 3 attached wires go in one pass, whether they were inputs or outputs of that gate. No wire can be left pointing at a missing node.
2. `selection = null` and `message = ""` clear the selection highlight and any status text.
3. `apply(next)` then does the rest:
   - `circuit = next` replaces the model.
   - `sim = createSimulationState(next, sim)` rebuilds the signal table from the surviving nodes only. The deleted node's entry disappears, and survivors keep their previous output bits.
   - `pending = null` cancels any half-drawn wire (including one that started at the deleted gate).
   - `saveCircuit(circuit)` writes the new circuit to `localStorage` so a reload does not bring the gate back.
   - `render()` runs `board.replaceChildren(...)`, so the gate's SVG group, its pins and all 3 wire paths vanish from the screen. `renderWire` also skips any wire whose endpoint node is missing. Wire lanes are recomputed, and `updateControls()` disables the Delete button because nothing is selected.

**Effect on the rest of the circuit:** `buildSourceMap` is rebuilt from `circuit.wires` on every tick and render, so there is no stale lookup. Any input pin that lost its wire now reads as unconnected, which `tick` treats as `0` (LOW). Downstream gates go LOW on the next tick, and if the simulation is running the timer simply keeps going and uses the updated `circuit`.

**Not reset on delete:** `tickCount` and `armed` (a part armed from the palette) are left as they were. Only loading a preset, clearing, or importing resets the tick counter.

**Avoiding ID clashes after importing a saved JSON file.**

- **Imported files are checked before they touch the board.** `parseNodes` throws "Two components share the same id." and `parseWires` throws "Two wires share the same id." if the file contains duplicates. `parsePinRef` also rejects wires that point to nodes or pins that do not exist.
- **Import replaces the board, it does not merge.** `importFile()` calls `parseCircuit`, then `replaceBoard(next, ...)`. After an import, `circuit.nodes` contains exactly the file's ids, with no mixing of two id sets.
- **New ids are generated against the ids that already exist.** When you place a new gate, `addNode` calls `createId("n", new Set(circuit.nodes.map((node) => node.id)))`. `createId` loops (`do { id = prefix + random } while (taken.has(id))`) until it produces an id that is not in the `taken` set. Because the imported ids are already in `circuit.nodes`, a new gate can never reuse one. Wires get the same protection in `connect`, which calls `createId("w", ...)` against the existing wire ids.

Guaranteeing uniqueness at creation time matters because node ids are the keys of `sim`, `next` and the `"nodeId:pin"` source map. A duplicate id would silently make two gates share one output slot.

---

## License

MIT (or choose your own).
