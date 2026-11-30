// pane-snap: snap pane dividers to 1/4, 1/3, 1/2, 2/3 and 3/4 while you drag them.
//
// An invisible mod, placed twice as floating blocks over the layout's tab block: one at the
// top-start corner (props {corner: "start"}), one at the bottom-end corner. Together their
// window positions give the pane area. The end copy watches window mouse moves: when a left
// press starts on a divider, it computes the divider's share from herdr-core's split tree,
// draws a line and a label at the nearest snap point while it is close enough, and on release
// moves the divider exactly there with panes.py --move. Holding Ctrl shows nothing and snaps
// nothing. The end copy also answers the palette's "Equalize panes" (pane-snap.equalize).
//
// Debug: when <data>/pane-snap/debug exists, drag events go to <data>/pane-snap/log.jsonl
// (<data> is $HERDR_MODS_DATA or ~/.local/share/herdr-mods).

import { View, div } from "gpui-kit";
import {
  exec, home, appHome, focused, shared, checking, watchFolder, readTextFile, writeTextFile,
  layout, settings, theme, props, notify, nextCommand,
} from "herdr";
import { t, initLang } from "./i18n.js";

const MOD = "pane-snap";
const DEFAULT_POINTS = ["1/4", "1/3", "1/2", "2/3", "3/4"];
const DEFAULT_THRESHOLD = 0.025; // share of the container, as in panes.py
const FLOAT_INSET = 12;          // Herdr puts floating blocks 12 px in from the edge
const RELEASE_DELAY = 220;       // ms after release before the exact move, so Herdr's own drag lands first

// Shared by the two copies (the module loads once): where the start corner is, in window px.
const corner = { start: null };

// ---------------------------------------------------------------- pure functions (tested)

// ["1/3", "0.5", "x"] -> [{ value: 0.333…, label: "1/3" }, { value: 0.5, label: "0.5" }], sorted.
export function parsePoints(list) {
  const out = [];
  for (const item of Array.isArray(list) ? list : []) {
    const s = String(item).trim();
    let v = NaN;
    const m = s.match(/^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
    if (m) v = Number(m[1]) / Number(m[2]);
    else if (s) v = Number(s);
    if (Number.isFinite(v) && v > 0 && v < 1 && !out.some((p) => Math.abs(p.value - v) < 1e-6)) out.push({ value: v, label: s.replace(/\s+/g, "") });
  }
  return out.sort((a, b) => a.value - b.value);
}

// Index of the snap point nearest to fraction, or -1 when none is within threshold.
export function nearestPoint(fraction, points, threshold) {
  let best = -1;
  points.forEach((p, i) => {
    const d = Math.abs(p.value - fraction);
    if (d <= threshold && (best < 0 || d < Math.abs(points[best].value - fraction))) best = i;
  });
  return best;
}

const weight = (n) => Number(n?.size?.weight ?? 1);

// Every divider of a split tree with its window position. area: {x, y, w, h}; gap: px between panes.
export function dividers(node, area, gap, path = [], out = []) {
  const kids = node?.children ?? [];
  if (!kids.length) return out;
  const horizontal = node.type === "row";
  const total = kids.reduce((n, c) => n + weight(c), 0);
  const length = (horizontal ? area.w : area.h) - (kids.length - 1) * gap;
  const start = horizontal ? area.x : area.y;
  let pos = start, acc = 0;
  kids.forEach((c, i) => {
    const size = (length * weight(c)) / total;
    const sub = horizontal ? { x: pos, y: area.y, w: size, h: area.h } : { x: area.x, y: pos, w: area.w, h: size };
    dividers(c, sub, gap, [...path, i], out);
    pos += size;
    acc += weight(c);
    if (i < kids.length - 1) {
      out.push({ path, index: i, horizontal, center: pos + gap / 2, fraction: acc / total, area, start, length, gap });
      pos += gap;
    }
  });
  return out;
}

// The divider under a window position, or undefined.
export function dividerAt(list, pos) {
  return list.find((d) => {
    const along = d.horizontal ? pos.x : pos.y;
    const across = d.horizontal ? pos.y : pos.x;
    const from = d.horizontal ? d.area.y : d.area.x;
    const size = d.horizontal ? d.area.h : d.area.w;
    return Math.abs(along - d.center) <= d.gap / 2 + 4 && across >= from && across <= from + size;
  });
}

// The divider's share of its container when its center is at window coordinate `center`.
export function fractionAt(d, center) {
  return (center - d.start - d.index * d.gap - d.gap / 2) / d.length;
}

// Window coordinate of the divider's center at share `fraction`.
export function centerAt(d, fraction) {
  return d.start + d.index * d.gap + d.gap / 2 + fraction * d.length;
}

// The first layout node showing the active tab.
export function tabBlock(node) {
  if (node?.content?.tab === "active") return node;
  for (const c of node?.children ?? []) {
    const b = tabBlock(c);
    if (b) return b;
  }
  return null;
}

// ---------------------------------------------------------------- the mod

export default class PaneSnap extends View {
  init(_props, cx) {
    this.isStart = props()?.corner === "start";
    this.script = `${appHome()}/mods/${MOD}/panes.py`;
    this.points = parsePoints(DEFAULT_POINTS);
    this.threshold = DEFAULT_THRESHOLD;
    this.enabled = true;
    this.demo = false;
    this.tree = null;          // herdr-core's document value (spaces, tabs, split trees)
    this.drag = undefined;     // undefined: press not looked at yet; null: not a divider; object: the divider
    this.candidate = null;     // { index: snap point index, px: line position }
    this.bounds = null;        // this copy's bounds in the window
    this.log = { on: false, path: null, lines: [], written: null };
    if (this.isStart || checking()) return;
    initLang(cx, MOD);

    cx.spawn(async (cx) => {
      let raw = null;
      try { raw = JSON.parse((await readTextFile(`${appHome()}/mods/${MOD}/mod.json`)) ?? "{}")?.settings ?? {}; } catch (_e) { raw = {}; }
      if (raw.enabled === false) this.enabled = false;
      const pts = parsePoints(raw.points ?? DEFAULT_POINTS);
      if (pts.length) this.points = pts;
      if (typeof raw.threshold === "number" && raw.threshold > 0 && raw.threshold < 0.25) this.threshold = raw.threshold;
      const env = (await exec("printenv", ["HERDR_MODS_DATA"]).catch(() => null))?.stdout?.trim();
      const data = `${env || `${home()}/.local/share/herdr-mods`}/${MOD}`;
      this.demo = (await readTextFile(`${data}/demo`).catch(() => null)) != null;
      if (this.demo) cx.notify();      // draw the demo line without waiting for a pointer move
      if ((await readTextFile(`${data}/debug`).catch(() => null)) != null) {
        this.log.on = true;
        this.log.path = `${data}/log.jsonl`;
        this.log.written = await readTextFile(this.log.path).catch(() => null);
        this.write({ event: "started", points: this.points.map((p) => p.label), threshold: this.threshold });
      }
    });

    const folder = `${home()}/.local/state/herdr-core/default`;
    const load = async () => {
      try { this.tree = JSON.parse(await readTextFile(`${folder}/docs.json`))["herdr-app"].value; } catch (_e) { /* half-written: keep the last one */ }
    };
    cx.spawn(async (_cx) => {
      await load();
      for (;;) {
        try { await watchFolder(folder); } catch (_e) { return; }
        await load();
      }
    });

    cx.spawn(async (cx) => {
      for (;;) {
        const c = await nextCommand();
        if (c === "equalize") this.equalize(cx);
      }
    });
  }

  write(event) {
    const log = this.log;
    if (!log.on) return;
    log.lines.push(JSON.stringify({ at: Date.now(), ...event }));
    if (log.lines.length > 400) log.lines.splice(0, 200);
    const text = log.lines.join("\n") + "\n";
    const expected = log.written;
    log.written = text;
    writeTextFile(log.path, text, expected).catch(() => { log.written = null; });
  }

  equalize(cx) {
    cx.spawn(async (_cx) => {
      let out = null;
      try {
        const r = await exec("python3", [this.script, "--json", ...(this.demo ? ["--demo"] : [])], { timeout: 60000 });
        out = JSON.parse(r.stdout.trim().split("\n").pop() || "null");
        if (!out) throw new Error((r.stderr || r.stdout).trim());
      } catch (e) {
        notify({ title: t("title"), body: t("failed", { detail: String(e?.message ?? e) }), level: "error" });
        return;
      }
      if (out.result === "equalized") return; // the panes moving is the answer
      const level = out.result === "not_split" ? "info" : "warning";
      notify({ title: t("title"), body: t(out.result, { detail: out.detail ?? "" }), level, timeout: 6000 });
    });
  }

  active() {
    return this.enabled && shared("pane-snap.enabled") !== false;
  }

  // The pane area (window px) and the dividers of the tab on screen.
  measure() {
    const end = this.bounds, start = corner.start;
    if (!end || !start || !this.tree) return null;
    const tab = focused()?.tab;
    if (!tab || String(tab).includes("/")) return null;
    let root = null;
    for (const s of this.tree.spaces ?? []) for (const tb of s.tabs ?? []) if (tb.id === tab) root = tb.root;
    if (!root) return null;
    const zoom = Number(settings()?.zoom ?? 1) || 1;
    const inset = FLOAT_INSET * zoom;
    const area = { x: start.x - inset, y: start.y - inset, w: end.x + end.width + inset - (start.x - inset), h: end.y + end.height + inset - (start.y - inset) };
    const gap = Number(tabBlock(layout())?.content?.pane?.gap ?? 0) * zoom;
    return { tab, area, list: dividers(root, area, gap) };
  }

  onMove(e, cx) {
    if (!this.bounds) this.write({ event: "first-move", end: e.bounds, start: corner.start });
    this.bounds = e.bounds;
    if (e.pressed_button !== "left") {
      if (this.drag !== undefined || this.candidate) { this.drag = undefined; this.candidate = null; cx.notify(); }
      return;
    }
    if (!this.active()) return;
    if (this.drag === undefined) {
      // First move of a press: is the pointer on a divider?
      const m = this.measure();
      const d = m ? dividerAt(m.list, e.position) : undefined;
      this.drag = d ? { ...d, tab: m.tab, offset: (d.horizontal ? e.position.x : e.position.y) - d.center } : null;
      this.write({ event: "press", at: e.position, area: m?.area,
        divider: d ? { path: d.path, index: d.index, horizontal: d.horizontal, center: d.center, fraction: d.fraction } : null,
        dividers: m?.list.map((x) => [x.horizontal ? "v" : "h", Math.round(x.center)]) });
    }
    const d = this.drag;
    if (!d) return;
    let candidate = null;
    if (!e.modifiers?.control) {
      const center = (d.horizontal ? e.position.x : e.position.y) - d.offset;
      const i = nearestPoint(fractionAt(d, center), this.points, this.threshold);
      if (i >= 0) candidate = { index: i, px: centerAt(d, this.points[i].value) };
    }
    if (candidate?.index !== this.candidate?.index) {
      this.candidate = candidate;
      this.write({ event: "candidate", candidate, ctrl: !!e.modifiers?.control, at: e.position });
      cx.notify();
    }
  }

  onRelease(e, cx) {
    const d = this.drag, c = this.candidate;
    if (d) this.write({ event: "release", candidate: c, ctrl: !!e.modifiers?.control, at: e.position });
    this.drag = undefined;
    this.candidate = null;
    if (d && c && !e.modifiers?.control && this.active()) {
      const args = ["--json", "--tab", d.tab, "--move", d.path.length ? d.path.join(".") : "-", String(d.index), String(this.points[c.index].value)];
      cx.timer.after(RELEASE_DELAY, (cx) => {
        cx.spawn(async (_cx) => {
          try {
            const r = await exec("python3", [this.script, ...args], { timeout: 20000 });
            this.write({ event: "moved", out: r.stdout.trim(), err: r.stderr.trim() });
          } catch (err) { this.write({ event: "move-failed", error: String(err?.message ?? err) }); }
        });
      });
    }
    cx.notify();
  }

  render(_cx) {
    const root = div().id(this.isStart ? "pane-snap-start" : "pane-snap-end");
    if (this.isStart) {
      // Only reports where it is.
      return root.on_window_mouse_move((e, _cx) => { corner.start = e.bounds; });
    }
    root.on_window_mouse_move((e, cx) => this.onMove(e, cx)).on_window_mouse_up("left", (e, cx) => this.onRelease(e, cx));
    const line = (x, y, w, h, label) => {
      const th = theme();
      const o = this.bounds ?? { x: 0, y: 0 };
      return root
        .child(div().absolute().left(x - o.x).top(y - o.y).w(w).h(h).rounded(2).bg(th.accent).opacity(0.85))
        .child(div().absolute().left(x - o.x + 8).top(y - o.y + (w > h ? -22 : 8)).px(6).h(18).flex().items_center().rounded(4)
          .bg(th.accent).text_color(th.background).text_size(11).font_semibold().child(label));
    };
    const d = this.drag, c = this.candidate;
    if (d && c) {
      const label = this.points[c.index].label;
      return d.horizontal ? line(c.px - 1.5, d.area.y, 3, d.area.h, label) : line(d.area.x, c.px - 1.5, d.area.w, 3, label);
    }
    if (this.demo && this.bounds && corner.start) {
      // Demo (for a screenshot): a fixed line at 1/2 across the pane area.
      const s = corner.start, b = this.bounds, inset = FLOAT_INSET * (Number(settings()?.zoom ?? 1) || 1);
      const x0 = s.x - inset, x1 = b.x + b.width + inset;
      return line(x0 + (x1 - x0) / 2 - 1.5, s.y - inset, 3, b.y + b.height + inset - (s.y - inset), `1/2 (${t("demo")})`);
    }
    return root;
  }
}
