#!/usr/bin/env python3
"""panes.py: equalize, snap or move the dividers of the tab Herdr shows.

Herdr splits a pane in two, so three panes in a row end up 50/25/25. This tool reads the
tab's split tree and moves its dividers with Herdr's own `pane.resize` command, the way a
mouse drag would. It never writes the tree itself. Each move is measured afterwards and
the next one corrects it (closed loop), because `pane.resize` takes pixels and the tree
stores weights.

Actions (one at a time, default: equalize):
  (none)        give every pane of each row and column the same share
  --snap        move each divider to the nearest snap point when it is close enough
  --move P E F  move one divider (container path P, edge index E) to fraction F
  --check       change nothing, print each container's dividers

Limits: only the tab on screen (`pane.resize` refuses panes that are not shown) and only
spaces on this computer (another machine keeps its tree there). The tree is read from
herdr-core's document file, which is not a documented interface.

Python 3 standard library only.
"""
import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

DOCS = Path(os.environ.get("HERDR_CORE_DOCS")
            or Path.home() / ".local/state/herdr-core/default/docs.json")
TOLERANCE = 0.004        # accepted error of a divider, as a share of its container
MAX_ROUNDS = 6
FIRST_SCALE = 1000.0     # pixels per container share, a guess; corrected after the first move
DEFAULT_POINTS = ["1/4", "1/3", "1/2", "2/3", "3/4"]
DEFAULT_THRESHOLD = 0.025
MIN_GAP = 0.05           # two dividers never snap to (almost) the same point


# ---------------------------------------------------------------- pure functions

def parse_points(items):
    """"1/3", "0.5" -> sorted unique fractions strictly between 0 and 1."""
    out = set()
    for item in items:
        s = str(item).strip()
        if not s:
            continue
        try:
            if "/" in s:
                a, b = s.split("/", 1)
                v = float(a) / float(b)
            else:
                v = float(s)
        except (ValueError, ZeroDivisionError):
            continue
        if 0 < v < 1:
            out.add(round(v, 6))
    return sorted(out)


def weight(node):
    return float((node.get("size") or {}).get("weight", 1.0))


def fractions_of(container):
    """Where each divider sits, as a share of the container (0..1), left/top first."""
    w = [weight(c) for c in container["children"]]
    total, acc, out = sum(w), 0.0, []
    for x in w[:-1]:
        acc += x
        out.append(acc / total)
    return out


def target_equal(fractions):
    n = len(fractions) + 1
    return [(i + 1) / n for i in range(n - 1)]


def target_snap(fractions, points, threshold):
    """Nearest snap point for each divider; a divider stays put when it is farther than the
    threshold, or when it would land on (almost) the same point as its neighbour."""
    if not points:
        return list(fractions)
    target = []
    for c in fractions:
        near = min(points, key=lambda x: abs(x - c))
        target.append(near if abs(near - c) <= threshold else c)
    for i in range(1, len(target)):
        if target[i] - target[i - 1] < MIN_GAP:
            target[i], target[i - 1] = fractions[i], fractions[i - 1]
    return target


def target_move(index, fraction):
    def fn(fractions):
        t = list(fractions)
        if 0 <= index < len(t) and 0.03 < fraction < 0.97:
            t[index] = fraction
        return t
    return fn


def edge_leaf(node, last):
    """A pane of this subtree that touches the subtree's far (last) or near edge."""
    while node.get("children"):
        node = node["children"][-1 if last else 0]
    return node["id"]


def containers(node, path=()):
    """Every node with more than one child: (path, node), top-down."""
    if node.get("children"):
        if len(node["children"]) > 1:
            yield path, node
        for i, c in enumerate(node["children"]):
            yield from containers(c, path + (i,))


def node_at(root, path):
    for i in path:
        root = root["children"][i]
    return root


def spread(container):
    """Largest difference of a pane's share from an equal share."""
    w = [weight(c) for c in container["children"]]
    t = sum(w)
    return max(abs(x / t - 1 / len(w)) for x in w)


def find_tab(value, tab_id):
    for space in value.get("spaces", []):
        for tab in space.get("tabs", []):
            if tab.get("id") == tab_id:
                return tab.get("root")
    return None


# ---------------------------------------------------------------- where the tree lives

class Live:
    """The real app: the tree from herdr-core's document, moves through `herdr-app do`."""

    def app(self, *args):
        try:
            r = subprocess.run(["herdr-app", *args], capture_output=True, text=True, timeout=15)
        except (OSError, subprocess.TimeoutExpired) as e:
            return {"error": str(e)}
        try:
            return json.loads(r.stdout)
        except json.JSONDecodeError:
            return {"error": (r.stderr or r.stdout).strip()}

    def shown_tab(self):
        return self.app("status").get("tab")

    def read(self):
        d = json.loads(DOCS.read_text())["herdr-app"]
        return d["version"], d["value"]

    def resize(self, pane, direction, px):
        r = self.app("do", "pane.resize", json.dumps({"direction": direction, "pane": pane, "px": px}))
        return r.get("error")

    def wait_change(self, old, seconds=2.5):
        end = time.time() + seconds
        while time.time() < end:
            v, value = self.read()
            if v != old:
                return v, value
            time.sleep(0.08)
        return self.read()


class Demo(Live):
    """Invented tab, nothing read or run: three columns with dividers at 0.52 and 0.74, the
    right one split in two rows at 0.68. `pane.resize` is simulated with a fixed pixel size."""

    PX = {"row": 1600.0, "column": 900.0}

    def __init__(self):
        self.version = 1
        self.value = {"spaces": [{"id": "s1", "tabs": [{"id": "demo", "root": {
            "id": "n0", "type": "row", "children": [
                {"id": "p1", "size": {"weight": 2.08}},
                {"id": "p2", "size": {"weight": 0.88}},
                {"id": "n1", "type": "column", "size": {"weight": 1.04}, "children": [
                    {"id": "p3", "size": {"weight": 0.68}},
                    {"id": "p4", "size": {"weight": 0.32}}]}]}}]}]}

    def shown_tab(self):
        return "demo"

    def read(self):
        return self.version, json.loads(json.dumps(self.value))

    def wait_change(self, old, seconds=2.5):
        return self.read()

    def resize(self, pane, direction, px):
        root = self.value["spaces"][0]["tabs"][0]["root"]
        axis = "row" if direction in ("left", "right") else "column"
        forward = direction in ("right", "down")

        def path_to(node, path):
            if node.get("id") == pane:
                return path
            for i, c in enumerate(node.get("children") or []):
                p = path_to(c, path + [i])
                if p is not None:
                    return p
            return None

        path = path_to(root, [])
        if path is None:
            return "no such pane"
        for depth in range(len(path) - 1, -1, -1):
            cont = node_at(root, path[:depth])
            idx = path[depth]
            if cont.get("type") != axis:
                continue
            if forward and idx < len(cont["children"]) - 1:
                b = idx
            elif not forward and idx > 0:
                b = idx - 1
            else:
                continue
            kids = cont["children"]
            total = sum(weight(c) for c in kids)
            delta = px / self.PX[axis] * total * (1 if forward else -1)
            lo = 0.05 * total
            a, c = weight(kids[b]), weight(kids[b + 1])
            delta = max(lo - a, min(c - lo, delta))
            kids[b].setdefault("size", {})["weight"] = a + delta
            kids[b + 1].setdefault("size", {})["weight"] = c - delta
            self.version += 1
            return None
        return "no divider in that direction"


# ---------------------------------------------------------------- the closed loop

class Stop(Exception):
    def __init__(self, code, detail=""):
        super().__init__(code)
        self.code, self.detail = code, detail


def settle(src, tab, path, target_fn, verbose=False):
    """Move the dividers of one container to target_fn's fractions.
    Returns (moves, remaining error)."""
    first = None
    scale = FIRST_SCALE
    moves = 0
    for _ in range(MAX_ROUNDS):
        version, value = src.read()
        root = find_tab(value, tab)
        if root is None:
            raise Stop("tab_not_found")
        cont = node_at(root, path)
        if not cont.get("children") or len(cont["children"]) < 2:
            return moves, 0.0
        horizontal = cont.get("type") == "row"
        w = [weight(c) for c in cont["children"]]
        total, n = sum(w), len(w)
        now = fractions_of(cont)
        if first is None or len(first) != len(now):
            first = target_fn(now)          # fixed on the first read so it does not drift
        # Move the divider that is farthest off; one move touches only its two neighbours.
        best = None
        for i in range(n - 1):
            diff = (first[i] - now[i]) * total      # > 0: the divider must go right/down
            if best is None or abs(diff) > abs(best[1]):
                best = (i, diff)
        i, diff = best
        if abs(diff) / total <= TOLERANCE:
            return moves, abs(diff) / total
        px = max(1, round(abs(diff) / total * scale))
        if diff > 0:
            pane, direction = edge_leaf(cont["children"][i], True), ("right" if horizontal else "down")
        else:
            pane, direction = edge_leaf(cont["children"][i + 1], False), ("left" if horizontal else "up")
        err = src.resize(pane, direction, px)
        if err:
            raise Stop("resize_rejected", err)
        moves += 1
        _, value2 = src.wait_change(version)
        cont2 = node_at(find_tab(value2, tab), path)
        w2 = [weight(c) for c in cont2["children"]]
        moved = abs(sum(w2[: i + 1]) / sum(w2) - sum(w[: i + 1]) / total)
        if verbose:
            print(f"  container {list(path)}: divider {i} {direction} {px}px, moved {moved:.4f}", file=sys.stderr)
        if moved > 1e-5:
            scale = px / moved              # the real pixels per share
        else:
            break                           # a pane is at its minimum size
    _, value = src.read()
    last = fractions_of(node_at(find_tab(value, tab), path))
    if first is None or len(first) != len(last):
        return moves, 0.0
    return moves, max(abs(h - c) for h, c in zip(first, last))


def describe(root, paths):
    out = []
    for p in paths:
        c = node_at(root, p)
        out.append({"path": list(p), "type": c.get("type"), "parts": len(c["children"]),
                    "dividers": [round(x, 4) for x in fractions_of(c)], "spread": round(spread(c), 4)})
    return out


def run(a):
    src = Demo() if a.demo else Live()
    points = parse_points(a.points.split(",")) if a.points else parse_points(DEFAULT_POINTS)
    tab = a.tab or src.shown_tab()
    if not tab:
        raise Stop("no_tab")
    if "/" in tab:
        raise Stop("remote_tab")
    try:
        _, value = src.read()
    except (OSError, ValueError, KeyError) as e:
        raise Stop("docs_unreadable", str(e))
    root = find_tab(value, tab)
    if root is None:
        raise Stop("tab_not_found")
    paths = [p for p, c in containers(root)
             if not a.only or (c.get("type") == "row") == (a.only == "columns")]

    if a.check:
        return {"result": "checked" if paths else "not_split", "tab": tab, "containers": describe(root, paths)}
    if a.move:
        path = tuple(int(x) for x in a.move[0].split(".")) if a.move[0] not in ("-", "") else ()
        moves, left = settle(src, tab, path, target_move(int(a.move[1]), float(a.move[2])), a.verbose)
        return {"result": "moved" if left <= TOLERANCE * 3 else "partial", "moves": moves, "left": round(left, 4)}
    if not paths:
        return {"result": "not_split", "moves": 0}
    fn = (lambda f: target_snap(f, points, a.threshold)) if a.snap else target_equal
    moves, worst = 0, 0.0
    for p in paths:
        m, s = settle(src, tab, p, fn, a.verbose)
        moves += m
        worst = max(worst, s)
    if worst > TOLERANCE * 3:
        return {"result": "partial", "moves": moves, "left": round(worst, 4)}
    if a.snap:
        return {"result": "snapped" if moves else "nothing_to_snap", "moves": moves}
    return {"result": "equalized", "moves": moves}


HUMAN = {
    "equalized": "Equalized ({moves} moves).",
    "snapped": "Snapped ({moves} moves).",
    "nothing_to_snap": "No divider is close to a snap point.",
    "moved": "Moved ({moves} moves).",
    "partial": "Could not finish (remaining error {left:.1%}); a pane may be at its minimum size.",
    "not_split": "Nothing is split.",
    "no_tab": "No tab is shown (is herdr-app running?).",
    "remote_tab": "This tab is on another machine; only spaces on this computer are supported.",
    "tab_not_found": "The tab's split tree was not found.",
    "docs_unreadable": "Could not read herdr-core's document file: {detail}",
    "resize_rejected": "pane.resize was refused: {detail}",
}


def main():
    p = argparse.ArgumentParser(prog="panes.py", description="Equalize, snap or move the pane dividers of the shown Herdr tab.")
    p.add_argument("--tab", help="tab id (default: the tab on screen)")
    p.add_argument("--only", choices=["columns", "rows"], help="only side-by-side panes (columns) or only stacked ones (rows)")
    g = p.add_mutually_exclusive_group()
    g.add_argument("--snap", action="store_true", help="instead of equalizing: move each divider to a nearby snap point")
    g.add_argument("--move", nargs=3, metavar=("PATH", "EDGE", "FRACTION"),
                   help="move one divider: container path ('-' for the root, '1.0' for nested), divider index from 0, target 0..1")
    g.add_argument("--check", action="store_true", help="change nothing, print the dividers")
    p.add_argument("--points", help=f"snap points, comma separated (default {','.join(DEFAULT_POINTS)})")
    p.add_argument("--threshold", type=float, default=DEFAULT_THRESHOLD,
                   help=f"how close a divider must be to snap, as a share of its container (default {DEFAULT_THRESHOLD})")
    p.add_argument("--json", action="store_true", help="print one JSON object for the mod")
    p.add_argument("--demo", action="store_true", help="use an invented tab; read and run nothing")
    p.add_argument("--verbose", action="store_true", help="print every move to stderr")
    a = p.parse_args()
    try:
        out = run(a)
        code = 2 if out["result"] == "partial" else 0
    except Stop as e:
        out, code = {"result": e.code, "detail": e.detail}, 1
    if a.json:
        print(json.dumps(out))
    elif out["result"] in ("checked", "not_split") and "containers" in out:
        for c in out["containers"]:
            print(f"container {c['path']} ({c['type']}, {c['parts']} parts): dividers "
                  + " ".join(f"{x:.3f}" for x in c["dividers"]) + f"  spread from equal {c['spread']:.4f}")
        if not out["containers"]:
            print(HUMAN["not_split"])
    else:
        msg = HUMAN.get(out["result"], out["result"])
        print(msg.format(moves=out.get("moves", 0), left=out.get("left", 0), detail=out.get("detail", "")),
              file=sys.stderr if code == 1 else sys.stdout)
    sys.exit(code)


if __name__ == "__main__":
    main()
