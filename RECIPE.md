# Pane snap

Drag the divider between two panes and, when it comes close to a quarter, a third, a half,
two thirds or three quarters of its row or column, a thin accent line with a label ("1/3")
shows where it will land. Let go and the divider moves exactly there. Hold Ctrl while
dragging to place it freely. "Equalize panes" in the command palette gives every pane of
each row and column of the shown tab the same share.

![Pane snap](preview.png)

## What you see

- Nothing while no divider is dragged: the mod draws no panel, no button, no frame content.
- While a divider is dragged and its position is within the snap distance (default 2.5% of
  its row or column) of a snap point: a 3px line in the theme's `accent` color at 85%
  opacity, rounded 2px, across the whole height of the row (vertical divider) or the whole
  width of the column (horizontal divider), at the exact point the divider will snap to.
  Next to it, a label 18px high, 6px side padding, rounded 4px, `accent` background,
  `background` text, 11px semibold: the point as written in the settings ("1/2", "2/3").
  For a vertical line the label sits 8px right and 8px down from the line's top; for a
  horizontal line 8px right of its left end and 22px above it.
- When the pointer moves out of the snap distance, the line disappears; it reappears at the
  next point that comes in range.
- Demo (when `~/.local/share/herdr-mods/pane-snap/demo` exists): a fixed line at the middle
  of the pane area labelled "1/2 (demo)", once the pointer has moved over the window.

## How it behaves

- Agent statuses: not used; the mod looks the same whatever the agents do.
- Left press on a divider, then move: the snap line follows as described above. The
  divider itself is dragged by Herdr as usual; the mod only watches.
- Release with a line shown: about 220ms later the divider is moved exactly onto the point
  (`panes.py --move`), in a few small `pane.resize` steps that are measured and corrected.
- Release with Ctrl held, or with no line shown: the divider stays where Herdr dropped it.
- Ctrl held during the drag: no line at all.
- Command palette, "Equalize panes": every row and column of the shown tab gets equal shares
  (three side-by-side panes: 1/3 each; nested splits are equalized inside their own row or
  column). Success shows nothing but the panes moving; a tab with one pane shows an info
  toast; failures (a remote tab, a pane at its minimum size, a refused resize) show a
  warning toast with the reason.
- Settings (`mod.json` → `settings`, editable with the Better Config mod):
  - `language`: `auto` (Turkish when `LANG` starts with `tr`, else English), `en`, `tr`;
  - `enabled` (default `true`): `false` turns the snapping off; equalize still works;
  - `points` (default `["1/4","1/3","1/2","2/3","3/4"]`): fractions or decimals;
  - `threshold` (default `0.025`): the snap distance as a share of the row or column.
  Saving `mod.json` reloads the mod with the new values.
- `shared("pane-snap.enabled") === false` (set by another mod, e.g. the optional tab-bar
  button below) also turns the snapping off until it is set back.

## Built from

Files in `mods/pane-snap/`:

- `main.js`: the view. Two copies of it run as floating blocks over the layout's tab block
  (the node whose `content` is `{"tab": "active"}`), because the pane area's window position
  is not exposed to mods: each copy reads its own position from window mouse events
  (`on_window_mouse_move` → `e.bounds`), and Herdr places floating blocks 12px in from the
  node's edge (times `settings().zoom`). The copy with `props.corner = "start"` sits at the
  top-start corner and only stores its bounds in a module-level object shared with the other
  copy. The other copy (bottom-end) does the work:
  - reads herdr-core's document `~/.local/state/herdr-core/default/docs.json`
    (`["herdr-app"].value.spaces[].tabs[].root`, the split tree with `type` `row`/`column`,
    `children` and `size.weight`), reloading it on every `watchFolder` change of that folder;
  - on the first move of a left press (`e.pressed_button === "left"`), lays the tree of
    `focused().tab` out over the pane area (gap between panes from the tab block's
    `content.pane.gap`, times zoom; 0 when unset) and checks whether the pointer is within
    `gap/2 + 4` px of a divider;
  - while dragging, converts the pointer to the divider's share and picks the nearest snap
    point within the threshold; draws the line as absolutely positioned children of its own
    (zero-size) root, offset by its own bounds;
  - `on_window_mouse_up("left")`: when a point was shown and Ctrl is not held,
    `cx.timer.after(220, …)` then `exec("python3", [panes.py, "--json", "--tab", tab, "--move", path, index, fraction])`;
  - `nextCommand()` = `"equalize"` → `exec("python3", [panes.py, "--json"])`, toast on anything
    but `equalized`.
  - Herdr functions used: `exec`, `readTextFile`, `writeTextFile` (debug log only),
    `watchFolder`, `focused`, `layout`, `settings`, `shared`, `theme`, `props`, `notify`,
    `nextCommand`, `checking`, `appHome`, `home`.
- `panes.py` (Python 3 standard library): `--check` (print dividers), default equalize,
  `--snap`, `--move PATH EDGE FRACTION`, `--only columns|rows`, `--tab`, `--points`,
  `--threshold`, `--json`, `--demo` (an invented tab with a simulated `pane.resize`),
  `--verbose`. It finds the shown tab with `herdr-app status`, reads the tree from the same
  `docs.json`, and moves one divider at a time with `herdr-app do pane.resize
  {direction, pane, px}`: the pane is the leaf of the subtree touching that divider, the
  direction is the way the divider must go, px is the share times a pixels-per-share scale
  that is re-measured after each move (first guess 1000). It waits for the document version
  to change, stops when every divider is within 0.004 of its target, after 6 rounds, or when a
  move did nothing (a pane at its minimum size). JSON results: `checked`, `equalized`,
  `snapped`, `nothing_to_snap`, `moved`, `partial`, `not_split`, `no_tab`, `remote_tab`,
  `tab_not_found`, `docs_unreadable`, `resize_rejected`.
- `i18n.js`: `t`, `initLang`, `lang`; English and Turkish.
- `mod.json`: `place: "none"`, the palette entry `{ "title": "Equalize panes", "command": "pane-snap.equalize" }`,
  `settings.language`. `mod.schema.json` describes the settings.
- `equalize.svg`: a 24px stroke icon (a frame with two vertical lines) for the optional button.

The two floating entries go into a personal layout (clone one first:
`herdr-app do layout.clone '{"name":"main","as":"my-layout"}'`), on the node that shows the
tab. In a clone of `main` that is the block with `"id": "main"`; add to it:

```json
"floating": [
  { "id": "pane-snap-start", "content": { "mod": "pane-snap", "props": { "corner": "start" } }, "edge": "top", "align": "start" },
  { "id": "pane-snap-end", "content": { "mod": "pane-snap" }, "edge": "bottom", "align": "end" }
]
```

Optional, not shipped: a tab-bar button in a clone of the `tabs` mod
(`herdr-app do mod.clone '{"name":"tabs","as":"my-tabs"}'`, then point the layout's tab bar
at it) showing `svg("mods/pane-snap/equalize.svg")`; click runs
`exec("python3", [`${appHome()}/mods/pane-snap/panes.py`])`, right-click toggles
`setShared("pane-snap.enabled", shared("pane-snap.enabled") === false)`.

Debug: create the empty file `~/.local/share/herdr-mods/pane-snap/debug` (or under
`$HERDR_MODS_DATA/pane-snap/`) and reload the mod; press, candidate, release and move events
then go to `log.jsonl` next to it (the last 200–400 lines). Delete `debug` to stop.

## Watch out

- **Real dragging was verified on an earlier build, not on this one.** The same logic ran
  under real divider drags (presses matched to dividers, previews, snaps on release); this
  rewrite was re-checked only with simulated drags (`pane.resize`) and the demo line, because the
  author's desktop (Wayland) cannot inject pointer events. If the line is missing or off, turn on
  the debug log (above) and compare `press` positions with the listed `edges`.
- The tree comes from herdr-core's internal document file, which is not a documented
  interface; if its shape changes, both the snapping and `panes.py` stop working. All
  changes go through `pane.resize`; the file is never written.
- `pane.resize` refuses panes that are not on screen, so only the shown tab can be changed;
  tabs of spaces on another machine are refused (`remote_tab`), their tree lives there.
- Both floating copies are required for snapping; without the start copy nothing is drawn.
  The palette's "Equalize panes" needs the end copy (a mod command reaches shown copies
  only). On a stock layout without these entries, run `panes.py` by hand.
- The pane area is derived from the two copies: anything else floating in the same corners
  shifts them and breaks the measurement. Before the pointer has moved over the window once,
  the positions are unknown and nothing is drawn.
- With a gap missing from the tab block, 0 is assumed; if Herdr then uses a different
  default spacing, divider hit-testing may be a few px off.
- Two dividers never snap to points closer than 0.05 apart in `--snap`.

## Done when

- `herdr-app check mods/pane-snap` passes.
- `python3 mods/pane-snap/panes.py --demo --check` prints a row with dividers 0.520 0.740
  and a column with 0.680; `--demo` equalizes them; `--demo --snap --json` prints
  `{"result": "snapped", ...}`.
- On a tab split into three side-by-side panes, "Equalize panes" in the palette leaves
  `panes.py --check` showing dividers at 0.333 and 0.667.
- Dragging a divider near the middle of its row shows the "1/2" line; releasing leaves
  `panes.py --check` at 0.500; the same drag with Ctrl held leaves it where it was dropped.
