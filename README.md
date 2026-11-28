# Diorama

A Bryce-style 3D scene toy for Kanboard. Write a short scene script, roll the dice, populate the
landscape and export a still to a task. Every scene gets the Diorama look, a tilt-shift filter
that makes it read as a miniature; `look(false)` turns it off.

Requires Harbor 2.0.0. AiConnector 1.3.0 adds the scene chat; Diorama works fully without it.

Status: in development (Kanboard #7507). See `docs/` once the plugin lands.

## Troubleshooting

Browsers limit keepalive requests to 64 KiB. If a save's request body exceeds that limit,
Studio uses a regular request, which the browser may cancel on page exit. Desktop browsers
can warn you before leaving Studio with unsaved changes.

## License

MIT
