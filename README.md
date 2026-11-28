# Diorama

A Bryce-style 3D scene toy for Kanboard. Write a short scene script, roll the dice, populate the
landscape and export a still to a task. Every scene gets the Diorama look, a tilt-shift filter
that makes it read as a miniature; `look(false)` turns it off.

## Install

1. Install Harbor 2.0.0 or later. Diorama requires it.
2. Install Diorama from ModMenu, or unzip the release into `plugins/Diorama`.
3. Optional: install AiConnector 1.3.0 or later to add the scene chat. Diorama works fully without it.

Needs Kanboard 1.2.47 or later and PHP 8.4 or later. Scenes are stored in the `diorama_scenes` and
`diorama_revisions` tables, which the plugin creates on first load.

## Use

- **Scenes tab.** Each project gets a Scenes view: your scenes, a New scene button and four starter
  scenes (Random world, Island beach, Glass & chrome, Dusk dunes).
- **Task box.** A task's page lists its scenes and has a New scene for this task button.
- **Studio.** The editor on the left runs the script live. The inspector on the right holds the dice,
  populate buttons, parameters, the render mode and export.
- **Dice.** Roll everything, or roll one group (Sky, Terrain, Materials, Objects). Lock a group to keep
  it while you roll the rest. Back steps through earlier rolls.
- **Populate.** Adds rocks, palms, orbs or monoliths to the script.
- **Still mode.** Refines the image over 8, 32 or 128 samples.
- **Export PNG.** Downloads the image, or attaches it to the scene's project. A scene made from a
  task can attach the image to that task.
- **History.** Rolls, populates, chat changes and restores are each kept as a revision; edits are kept
  at most once every 30 seconds. Restore
  puts an older revision's code and parameters back.

## Scene API

A scene is plain JavaScript that calls these functions. `param()` and `choice()` make a slider or a
picker; give them a `group` (`sky`, `terrain`, `materials`, `objects`) so the dice can roll them.

<!-- api:start (generated from Assets/js/lib/api-manifest.json; node Test/js/api-reference.cjs --write) -->
| Call | What it does | Example |
| --- | --- | --- |
| `THREE` | Access the Three.js namespace. | `new THREE.Vector3(0, 1, 0)` |
| `param(name, min, max, value, {step, group})` | Declare a slider and return its saved or default number. | `param('height', 0, 10, 2, {group: 'terrain'})` |
| `choice(name, options, value, {group})` | Declare a selector and return its saved option or the default. | `choice('finish', ['glass', 'metal'], 'glass')` |
| `groundAt(x, z)` | Get the latest terrain height at a horizontal position, or zero before any terrain. | `groundAt(4, 2)` |
| `model({url, atlas, pos, rot, scale, shadow})` | Load a GLB asset through the Studio bridge, with an optional texture atlas. | `model({url: 'tree.glb', pos: [0, 0, 2]})` |
| `seed(value)` | Set the default seed for rand and scatter. | `seed(42)` |
| `rand(seed)` | Create a seeded generator of numbers in the interval [0, 1). | `const random = rand(42)` |
| `noise(x, y)` | Sample smooth seeded two-dimensional value noise. | `noise(0.25, 0.5)` |
| `animate(fn)` | Call fn with the elapsed time in seconds on each live frame. | `const ball = sphere(); animate(t => { ball.position.y = Math.sin(t); });` |
| `camera({pos, target, fov})` | Set the camera position, aim point and vertical field of view in degrees. | `camera({pos: [-5, 3, 8], target: [0, 0, 0], fov: 50})` |
| `look(false \| {focus, band, blur, saturation, contrast})` | Set the tilt-shift look. It is on by default with focus 0.5, band 0.25, blur 0.6, saturation 1.15, and contrast 1.05. Use look(false) to disable it. The last call wins. | `look({focus: 0.4, band: 0.3})` |
| `fog({color, density})` | Set exponential fog for the scene. | `fog({color: 'wheat', density: 0.015})` |
| `sky({elevation, azimuth, turbidity, rayleigh, clouds})` | Add a sky and set the sun direction from elevation and azimuth in degrees. | `sky({elevation: 12, clouds: 0.2})` |
| `sun({color, intensity, area})` | Add directional and hemisphere lights using the current sky direction. | `sun({intensity: 2, area: 30})` |
| `terrain({size, segments, height, low, high, blend})` | Build a heightfield from height(x, z), with colors blended by elevation. | `terrain({size: 80, height: (x, z) => noise(x / 8, z / 8) * 4})` |
| `water({level, color, distortion})` | Add a reflective water plane at the given level. | `water({level: -1, distortion: 2})` |
| `sphere({r, pos, rot, scale, shadow, material})` | Add a sphere with the given radius and material. | `sphere({r: 2, pos: [0, 2, 0], material: 'metal'})` |
| `box({size, pos, rot, scale, shadow, material})` | Add a box with width, height and depth. | `box({size: [2, 1, 3]})` |
| `torus({r, tube, pos, rot, scale, shadow, material})` | Add a torus knot with the given radius and tube radius. | `torus({r: 2, tube: 0.4})` |
| `rock({seed, detail, color, pos, rot, scale, shadow})` | Add a rock with seeded vertex displacement. | `rock({seed: 12, scale: [2, 1, 1]})` |
| `palm({height, lean, trunk, leaf, pos, rot, scale, shadow})` | Add a palm with a curved trunk and leaf canopy. | `palm({height: 5, pos: [4, 0, 1]})` |
| `scatter(count, [x0, z0, x1, z1], make, seed)` | Call make(x, z, random, index) at seeded positions inside a rectangle. | `scatter(12, [-10, -10, 10, 10], (x, z) => rock({pos: [x, groundAt(x, z), z]}))` |
<!-- api:end -->

## Sandbox

Scene code never runs in the Kanboard page. The preview is an iframe with `sandbox="allow-scripts"`,
loaded from its own URL with a restrictive Content Security Policy (`connect-src 'none'`), so it has an
opaque origin and no network. The page and the frame talk over `postMessage`, and both check the
sender window and a per-frame nonce.

Diorama is buildless. The frame loads the vendored Three.js build through blob URLs with rewritten
import specifiers; there is no import map and no bundler. In 1.0 the page fetches nothing for scenes, so
`model()` URLs are answered as unsupported. `docs/sandbox.md` has the details and the browser check.

## The Diorama look

Every scene renders through a tilt-shift pass: the band across the focus line stays sharp, the top and
bottom blur, and saturation and contrast get a small lift. It applies to the live view, still mode and
the exported PNG.

- The defaults are focus 0.5, band 0.25, blur 0.6, saturation 1.15 and contrast 1.05.
- `look({focus: 0.4, band: 0.3})` changes any of them; the last call wins.
- `look(false)` turns the look off.
- The **Diorama look** button in the status bar writes `look(false)` into the script, or takes it out
  again. The change goes on the undo stack.
- The Look sliders in the inspector set the same values. The dice never roll them.

## Chat with AiConnector

With AiConnector installed and a ready profile, Studio shows a Chat tab next to Code. Describe a change
("add a ring of rocks around the island") and the model answers with an edit to the script, which
Studio previews before applying it. Undo reverts it.

1. In AiConnector's settings, add a profile. A local Ollama model works; a model with structured
   output is best (the suite tunes against qwen3.5:9b).
2. For a provider on your LAN, add its host to Allowed hosts and tick the private-network box.
3. Optional: route the `diorama.chat` feature to a specific profile in AiConnector's routing table.

Chat respects AiConnector's quotas. Without AiConnector, or with no ready profile, the Chat tab is hidden
and every other feature works the same.

## Troubleshooting

**The GPU chip is red and says "Software rendering: GPU acceleration is off".** The browser is drawing
WebGL in software, which is slow. Click the chip for steps; in short:

- Chrome and Edge: in Settings, search for "acceleration" and turn on graphics acceleration.
- Firefox: in Settings → General → Performance, clear "Use recommended performance settings" and turn on
  hardware acceleration.
- Safari: acceleration is automatic; check for macOS updates.

Restart the browser and reopen Studio. "GPU unknown" means the browser did not name its renderer; the
scene still works.

**The preview shows "Preview error".** The script threw. The gutter marks the line and the log shows the
message; the last good scene stays on screen until the script runs again.

**A save did not finish when leaving Studio.** Browsers limit keepalive requests to 64 KiB. If a save's
request body exceeds that limit, Studio uses a regular request, which the browser may cancel on page
exit. Desktop browsers can warn you before leaving Studio with unsaved changes.

## License

MIT
