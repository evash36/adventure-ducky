# 🦆 Adventure Ducky

A browser platformer where a duck jumps, ducks and warps its way to the finish.
No build step, no dependencies, no server required — just HTML, CSS and Canvas.

## Play

Open `index.html` in any modern browser, or play the hosted version via GitHub Pages.

> Note: some browsers block `localStorage` on `file://`, so the **Best Score** may
> not persist when opening the file directly. Any hosted copy stores it fine.

## Controls

| Action | Keys |
| --- | --- |
| Jump | `Space`, `↑`, `W`, or click / tap the canvas |
| Duck / enter a warp pipe | `↓` or `S` |
| Pause | `P` |

On-screen **▲ Jump** and **▼ Down** buttons work on desktop and touch devices.

## Gameplay

- **Three levels**, one minute each, getting faster: Pond Park → Windy Marsh → Rocky Rapids.
- **Obstacles**: cacti, tall rocks, waddling monsters, and birds you have to duck under.
- **Gaps** in the ground — some filled with pink water. Jump them or fall in.
- **Gems** to collect for points.
- **Warp pipes**: press `↓` at a pipe to drop into a bonus land full of gems, then
  return to the exact spot you left in the main world.
- **A big star** and a score bonus for finishing each level.
- Lives are currently **infinite** — set `INFINITE_LIVES = false` in `script.js`
  to restore the finite countdown and the Game Over screen.

## Files

| File | Purpose |
| --- | --- |
| `index.html` | Markup, HUD and overlay screens |
| `style.css` | Layout, HUD, overlays, star animation |
| `script.js` | Game loop, physics, spawning, rendering |
| `serve.py` | Optional local no-cache dev server (not needed to play) |

## Local development

Any static server works. The bundled one sends no-cache headers so edits show up
on a plain refresh:

```bash
python3 serve.py 8934
```

Then open <http://localhost:8934>.

## Tweaking

Useful constants at the top of `script.js`:

| Constant | Effect |
| --- | --- |
| `LEVEL_SECONDS` | Length of each level (default `60`) |
| `PIPE_AT_SECONDS` | When the warp pipe appears (default `7`) |
| `INFINITE_LIVES` / `STARTING_LIVES` | Life handling |
| `GAP_EASIEST` / `GAP_HARDEST` | Gap width as a fraction of what's clearable |
| `COYOTE_TIME` | Grace period to still jump after leaving a ledge |
| `JUMP_VELOCITY` / `GRAVITY` | Jump feel |
