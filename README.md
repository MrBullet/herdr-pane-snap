# pane-snap

A Herdr mod: while you drag a pane divider, a line shows where it will snap (1/4, 1/3, 1/2,
2/3, 3/4 of its row or column) and on release the divider moves exactly there. Hold Ctrl to
place it freely. The palette entry "Equalize panes" gives every pane of the shown tab an
equal share. Messages in English or Turkish (`settings.language`).

## Install

Ask an agent in Herdr:

> Read ~/.config/herdr-app/AGENTS.md, then add this mod: https://github.com/MrBullet/herdr-pane-snap

Or by hand:

1. Copy `mods/pane-snap/` to `~/.config/herdr-app/mods/`.
2. Add the two floating entries from `RECIPE.md` ("Built from") to the tab block of a
   personal layout (clone one first: `herdr-app do layout.clone '{"name":"main","as":"my-layout"}'`).
3. `herdr-app check ~/.config/herdr-app/mods/pane-snap`

Or hand `RECIPE.md` to an agent and let it build and add it.

Without step 2 the mod is not running; `python3 ~/.config/herdr-app/mods/pane-snap/panes.py`
still equalizes the shown tab from a terminal (`--help` for snap and check).

## Requirements

- Herdr desktop app with herdr-core, on Linux (other systems untested); `python3`.
- Works on tabs of spaces on this computer only.
- Reads herdr-core's internal document file (`~/.local/state/herdr-core/default/docs.json`),
  which is undocumented and may change.
- The mouse-drag part has not been tried with a real mouse yet; see "Watch out" in
  `RECIPE.md` and the debug log described there.

## What it runs

`exec("python3", [panes.py, ...])`, which calls `herdr-app status` and `herdr-app do pane.resize`.
No network. It reads the herdr-core document file above and, with the debug switch on,
writes `~/.local/share/herdr-mods/pane-snap/log.jsonl`.
