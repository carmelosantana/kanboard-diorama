# Changelog

## 1.1.1 — 2026-12-18

- A scene card in the gallery and the task box opens the Studio. It used to open the scene's raw JSON.

## 1.1.0 — 2026-12-11

- The Studio follows the user's theme, preset and auto mode instead of always being dark.
- A single scene no longer fills the page width.

## 1.0.0 — 2026-11-28

### Added

- Scenes view per project and a Scenes box on tasks, with four starter scenes.
- Studio: a sandboxed live preview (opaque-origin iframe, no network) running the scene API, a code
  editor with error marks in the gutter, autosave, undo and revision history with restore.
- Dice per group and for the whole scene, with group locks and Back; populate rocks, palms, orbs
  and monoliths.
- Still mode at 8, 32 or 128 samples, and PNG export to download, the project or the scene's task.
- GPU indicator with help for turning on hardware acceleration.
- The Diorama look: a tilt-shift pass on by default, tunable with `look({...})` or the Look sliders,
  and turned off with `look(false)` or the status-bar switch.
- Scene chat through AiConnector (feature `diorama.chat`), hidden when AiConnector is absent.
- Vendored Three.js 0.187.0, loaded buildless through rewritten blob-URL imports.
