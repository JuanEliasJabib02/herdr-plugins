// A copy of Herdr 0.1.13's shipped `agents` mod (Apache License 2.0, see
// LICENSE in this folder), made the way `mod.clone` makes one: its sort menu
// opens this mod's own overlay. Changed from Herdr's version: only the
// working mark, which draws the projects tree's Claude glyphs in Claude's
// orange (status() below) instead of Herdr's spinner; the Claudes agent-sleep
// put to sleep are listed too (sleeping-model.js), in Grouped by space as a
// last "Sleeping" section; by projects-sidebar's rule (workspace-model.js), a
// row in Priority names its project, a row's tooltip is its task's note (the
// one the sidebar shows on the task's lane) and nothing else, and a
// right-click on a row opens its workspace's menu; and Priority has no state
// sections: below Pinned it is one list ordered by state, the sleeping Claudes
// last, where a project's 2 or more rows hang under a project folder that
// folds, each with its task's note beside its name (order-model.js). And each
// agent's background processes (processes-model.js): a pill with how many,
// which opens them under its row with a Matar button each, and in the header
// the total, which leaves only the agents with some, and a button that closes
// or opens them all. Herdr never updates this copy.

// Agents in grouped or priority views; parents take their most urgent sub-agent's place.
// A viewed done agent keeps done's place until left.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, home, exec, checking, settings } from "herdr";
import { ASLEEP_KEY, clean, sleepingRows } from "./sleeping-model.js";
import { byState, projectItems, moreOf, folderRank, drawnAgents } from "./order-model.js";
import { REGISTRY_KEY, CACHE_KEY, NOTES_KEY, workspacesBySpace, workspaceMenuSpec, parseNotes, noteOf } from "./workspace-model.js";
import { OPEN_KEY, CONFIRM_MS, claudePids, scanProcesses, killProcess, drawnKey, keyOf, armed, tip, parseOpen, toggleOpen, openAll, toggleAll, onlyBusy } from "./processes-model.js";

// The same marks as mods/projects/tree.js: Claude's own working glyphs, run
// natively by frames() (spin() stutters), in the fill of Herdr's claude.svg.
const WORKING_FRAMES = Object.freeze(["·", "✢", "✳", "✶", "✻", "✽", "✻", "✶", "✳", "✢"]);
const CLAUDE_ORANGE = "#D97757";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the rail (on macOS wide enough for the traffic lights), or back to the width it had.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px;
  if (!narrow()) setShared("sidebar.width", width);
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? (shared("sidebar.width") ?? 268) : window()?.platform === "macos" ? 76 : 44 });
}

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling = live && live !== prog && !/^[~/]|^[A-Za-z]:\\/.test(live) && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
const RANK = { blocked: 4, done: 3, working: 2, idle: 1 };
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};
const SORTS = [
  { id: "priority", label: "Priority", icon: "clock" },
  { id: "grouped", label: "Grouped by space", icon: "layers" },
];
const sortOf = () => SORTS.find((s) => s.id === shared("agents.sort")) ?? SORTS[0];
// The status a folded project folder's mark shows for a rank; idle for the rest.
const RANK_STATUS = { 4: "blocked", 3: "done", 2: "working" };
// A row under a project row starts UNDER_PAD from the left (8 more than a row
// alone, so its tree line sits under the project's folder). Its icon is then 30
// further right than a row alone's: the 8, the line's cell (w 9, mr 4) and the
// row's gap (9). A sub-agent's row there has UNDER_SUBS of room after the
// project line's cell, which puts the sub-agent's own tree lines where they are
// under an agent alone: 31 right of the agent's icon (39 - 8), now at 8 + 30.
const UNDER_PAD = 16;
const UNDER_SUBS = 40;
// An agent's process box starts where its name does; under a project row, past
// the project line's cell, where its icon does.
const PROC_PAD = 33;
const PROC_UNDER = 9;
// How often the processes are read.
const PROCS_MS = 5000;

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// How long a process has run, as the list says it.
const age = (p) => duration(p.seconds * 1000);
const counted = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// The pill with a number of processes: an agent's, a folded folder's sum, the
// header's total.
function procPill(t, id, n) {
  return h_flex().id(id).h(18).px(5).gap(4).flex_none().items_center().rounded(5).bg(t.border).text_size(11).font_medium().text_color(t.foreground)
    .child(svg("mods/workspace-chrome/terminal.svg").size(11).flex_none().text_color(t.ansi6))
    .child(String(n));
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// One cell of a row's tree lines: "├" and "└" (a tick), "│" (a line passing by)
// or "" (blank), as a sub-agent's row and a row under a project row draw them.
// `tall`: beside a process box, the line passes by the whole of it.
function treeCell(t, l, tall = false) {
  return div().w(9).mr(4).flex_none()
    .when(!tall, el => el.self_start().mt(-4).h(17))
    .when(tall, el => el.self_stretch())
    .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
    .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6));
}

// A row under a project row: more padding on its left, then the tick of its tree
// line before everything else it has.
function hang(t, el, under) {
  return el.pl(UNDER_PAD).child(treeCell(t, under.last ? "└" : "├"));
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.folded = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    this.pendingPins = JSON.parse(localStorage.getItem("pins") ?? "[]");
    if (!this.pendingPins.length) localStorage.removeItem("pins");
    this.migratingPins = new Set();
    cx.timer.every(30000, (cx) => cx.notify());
    // The processes: the last read (address → list), the agents left open,
    // the header's filter, and Matar's first click, runs and failures.
    this.procs = new Map();
    this.open = parseOpen(localStorage.getItem(OPEN_KEY));
    this.only = false;
    this.asked = null;
    this.killing = new Set();
    this.failed = new Set();
    this.reading = false;
    this.again = false;
    cx.timer.every(PROCS_MS, (cx) => this.readProcesses(cx));
    this.readProcesses(cx);
  }

  // One read at a time, and none while the window is hidden or the list is the
  // rail, which draws no processes. `after`: something just changed, so a
  // read in flight is followed by another.
  readProcesses(cx, after = false) {
    if (this.reading) {
      this.again ||= after;
      return;
    }
    if (checking() || window()?.visible === false || narrow()) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      try {
        const procs = await scanProcesses({ owners: claudePids(agents(), terminals()), exec, last: this.procs });
        if (!procs) return;
        const changed = drawnKey(procs, age) !== drawnKey(this.procs, age);
        this.procs = procs;
        if (changed) cx.notify();
      } finally {
        this.reading = false;
        if (this.again) {
          this.again = false;
          this.readProcesses(cx);
        }
      }
    });
  }

  setOpen(open, cx) {
    this.open = open;
    localStorage.setItem(OPEN_KEY, JSON.stringify(open));
    cx.notify();
  }

  // The first click asks ("¿Seguro?"), a second one in time kills.
  clickKill(p, cx) {
    const key = keyOf(p);
    if (this.killing.has(key)) return;
    if (!armed(this.asked, p, Date.now())) {
      const asked = { key, at: Date.now() };
      this.asked = asked;
      this.failed.delete(key);
      cx.timer.after(CONFIRM_MS, (cx) => {
        if (this.asked !== asked) return;
        this.asked = null;
        cx.notify();
      });
      cx.notify();
      return;
    }
    this.asked = null;
    this.killing.add(key);
    cx.spawn(async (cx) => {
      const outcome = await killProcess(p, { exec, wait: (ms) => cx.sleep(ms) });
      this.killing.delete(key);
      if (outcome === "failed") this.failed.add(key);
      cx.notify();
      this.readProcesses(cx, true);
    });
    cx.notify();
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  // Keep offline pins until their terminal returns, and keep each pending until
  // core echoes the label so a failed write doesn't erase the old pin.
  migratePins(all) {
    const listed = new Map(all.filter((t) => t.state === "live").map((t) => [t.address, t]));
    const pending = this.pendingPins.filter((address) => {
      const terminal = listed.get(address);
      if (!terminal) return true;
      if (terminal.labels?.["herdr.pinned"]) return false;
      if (!this.migratingPins.has(address)) {
        this.migratingPins.add(address);
        run("terminal.pin", { terminal: address, pinned: true });
      }
      return true;
    });
    if (pending.length === this.pendingPins.length) return;
    this.pendingPins = pending;
    if (pending.length) localStorage.setItem("pins", JSON.stringify(pending));
    else localStorage.removeItem("pins");
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  // Looking at a done agent makes it idle; it keeps done's place until you leave
  // it rather than drop away under you. Any other change moves it at once.
  hold(list) {
    const cur = list.find((a) => a.focused);
    const same = cur && cur.address === this.held?.address;
    // Arriving, or any change but done turning idle, sets what it was.
    if (!same || cur.status !== "idle") this.held = cur ? { address: cur.address, rank: RANK[cur.status] ?? 0 } : null;
  }

  rank(a) {
    const sawDone = a.address === this.held?.address && this.held.rank === RANK.done && a.status === "idle";
    return sawDone ? RANK.done : RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const on = sortOf().id;
    return v_flex()
      .w_full()
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(div().px(8).pt(4).pb(6).text_size(11).text_color(t.dim).child("Sort agents"))
      .children(SORTS.map((s) => h_flex()
        .id(`sort-${s.id}`)
        .h(31)
        .px(8)
        .gap(9)
        .rounded(7)
        .items_center()
        .text_color(t.foreground)
        .hover((el) => el.bg(t.hover))
        .on_click(() => {
          setShared("agents.sort", s.id);
          closeOverlay(props().overlay);
        })
        .child(svg(`mods/workspace-chrome/${s.icon}.svg`).size(14).flex_none().text_color(t.muted))
        .child(div().flex_1().child(s.label))
        .when(s.id === on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    return kids.flatMap((k, i) => {
      const last = i === kids.length - 1;
      return [
        { t: k, lines: [...lead, last ? "└" : "├"] },
        ...this.tree(all, k.address, [...lead, last ? "" : "│"]),
      ];
    });
  }

  // `under` ({ last }) when the row's agent is under a project row: `last` says
  // its tick closes the project's tree line, else the line keeps going past
  // the sub-agents.
  subRow(t, s, shown, under = null) {
    const k = s.t;
    const st = kidStatus(k, this.listed);
    const pic = icon(k.program, 14, t.foreground);
    const on = k.address === shown;
    return h_flex()
      .id(`sub-${k.address}`)
      .pl(under ? UNDER_PAD : 39)
      .pr(8)
      .rounded(8)
      .h(26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(12.5)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      .on_click(() => this.peek(k.address))
      // Under a project row: its line's column, then the room up to where the
      // agent's own sub-agent lines start.
      .when(Boolean(under), el => el.child(treeCell(t, under.last ? "" : "│")).child(div().w(UNDER_SUBS).flex_none()))
      .children(s.lines.map(l => treeCell(t, l)))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(div().flex_1().truncate().text_color(on ? t.foreground : t.muted).child(k.name || k.template || k.program?.name || k.address))
      .child(this.status(t, { status: st }));
  }

  // compact: a ! for blocked, in the rail and on a folded space's header.
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") {
      return div().size(12).mx(1).flex_none().flex().items_center().justify_center().text_size(12).text_color(CLAUDE_ORANGE)
        .frames(WORKING_FRAMES, 120).child(WORKING_FRAMES[0]);
    }
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(10.5).font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(10.5).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    // Idle: a ring; done: a dot.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    return div().size(7).mx(3).flex_none().rounded(4).bg(a.status === "done" ? color : t.dim + "00");
  }

  render(cx) {
    const t = theme();
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf();
    let list = agents();
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const all = terminals();
    this.migratePins(all);
    const shown = focused()?.agent;
    const now = Date.now();
    this.track(list, now);
    this.hold(list);
    const byPriority = sort.id === "priority";
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...this.tree(all, a.address).map((s) => RANK[kidStatus(s.t, this.listed)] ?? 0))]));
    const rankOf = (a) => urgency.get(a.address);
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const paneList = panes();
    const spaceList = spaces();
    // Each space's workspace and project, as the sidebar has them. A row
    // names its project unless the space already reads the same ("main" says
    // nothing about which repo), and a right-click opens that workspace's
    // menu, the sidebar's own with only Sleep, Rename… and Delete…
    // (workspace-model.js AGENT_MENU; the main checkout's, Sleep alone).
    const where = workspacesBySpace({ registry: shared(REGISTRY_KEY), cache: shared(CACHE_KEY), spaces: spaceList, panes: paneList, home: home() });

    // Fold or unfold what `id` names (a group, a project row or an agent).
    const toggleFold = (id, cx) => {
      this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id);
      cx.notify();
    };
    // The processes of a row's agent: a sleeping row has none.
    const procsOf = (r) => (r.asleep ? [] : this.procs.get(r.address) ?? []);
    const busy = (r) => procsOf(r).length > 0;
    const sumOf = (rows) => rows.reduce((n, r) => n + procsOf(r).length, 0);
    // A group or a project folder: under the header's filter all show unfolded,
    // and folding one leaves the filter.
    const folded = (id) => !this.only && this.folded.has(id);
    const foldOrLeave = (id, cx) => {
      if (!this.only) return toggleFold(id, cx);
      this.only = false;
      this.folded.add(id);
      cx.notify();
    };

    // `under` ({ last, title }): the row hangs under a project row; `last` closes
    // its tree line, `title` says its worktree has other rows there (it says its
    // title then, else its note).
    // `i`: the row's place in the rail's list.
    const withKids = (a, under = null, i = 0) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = [row(a, i, subs, under)];
      if (!collapsed && busy(a) && this.open.includes(a.address)) r.push(procBox(a, under));
      if (this.folded.has(a.address)) return r;
      return [...r, ...subs.map((s) => this.subRow(t, s, shown, under))];
    };

    // One process: its command (the whole of it in the tooltip), how long it
    // has run and its ports, and Matar.
    const mono = settings().font_family ?? "JetBrains Mono";
    const procRow = (p) => {
      const key = keyOf(p);
      const asking = armed(this.asked, p, now);
      const meta = [age(p), p.ports.map((port) => `:${port}`).join(" ")].filter(Boolean).join(" \u00b7 ");
      return h_flex()
        .id(`proc-${p.pid}`)
        .pl(10)
        .pr(4)
        .py(4)
        .gap(8)
        .items_center()
        .child(v_flex().id(`cmd-${p.pid}`).flex_1().min_w(0).tooltip(tip(p.name))
          .child(div().truncate().font_family(mono).text_size(12).text_color(t.foreground).child(p.name))
          .child(h_flex().gap(4).text_size(11).text_color(t.dim).child(meta)
            .when(this.failed.has(key), (el) => el.child(div().text_color(t.ansi9).child("\u00b7 No se pudo")))))
        .child(div()
          .id(`kill-${p.pid}`)
          .h(24)
          .px(8)
          .flex()
          .flex_none()
          .items_center()
          .rounded(6)
          .text_size(11)
          .font_medium()
          .cursor_pointer()
          .when(asking, (el) => el.bg(t.ansi9).text_color(t.canvas))
          .when(!asking, (el) => el.text_color(t.muted).hover((s) => s.bg(t.ansi9 + "26").text_color(t.ansi9)))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.clickKill(p, cx);
          })
          .child(this.killing.has(key) ? "Matando\u2026" : asking ? "\u00bfSeguro? Matar" : "Matar"));
    };
    // An open agent's processes, a box between its row and its sub-agents.
    // Under a project row the project's line passes by it unless the agent
    // closes that line.
    const procBox = (a, under) => h_flex()
      .id(`procbox-${a.address}`)
      .pl(under ? UNDER_PAD : PROC_PAD)
      .pr(8)
      .pb(4)
      .flex_none()
      .items_stretch()
      .when(Boolean(under), (el) => el.child(treeCell(t, under.last ? "" : "\u2502", true)).child(div().w(PROC_UNDER).flex_none()))
      .child(v_flex().flex_1().min_w(0).py(2).rounded(8).border(1).border_color(t.border).bg(t.canvas).children(procsOf(a).map(procRow)));

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.map((s) => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(11)
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          toggleFold(a.address, cx);
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    const leads = leadPanes(paneList);
    const tabLabels = new Map(spaceList.flatMap(s => s.tabs).map(tab => [tab.id, title(tab, leads.get(tab.id))]));
    // The Claudes agent-sleep put to sleep (not in the rail).
    const sleeping = collapsed ? [] : sleepingRows({ value: shared(ASLEEP_KEY), terminals: all, panes: paneList, spaces: spaceList, agents: this.listed, tabLabels });
    // The project a row is in (its path), or nothing. In Priority, a project's 2
    // or more rows hang under one project folder.
    const projectKeyOf = (r) => where.get(r.space)?.project;
    // The worktree of a row, which is what tells rows apart in a project: two
    // spaces can be in one checkout (or one in a subfolder of it).
    const worktreeOf = (r) => where.get(r.space)?.path ?? r.space;
    // The project's name a row shows after its space's, unless the space reads the same.
    const projectOf = (spaceId, spaceName) => {
      const w = where.get(spaceId);
      return w && w.name !== spaceName ? w.name : null;
    };
    // The note of a space's task, as the sidebar shows it on the task's lane: a
    // row's whole tooltip (no note, no tooltip), and what a row in a project
    // folder says after its name.
    const notes = parseNotes(shared(NOTES_KEY));
    const noteOfSpace = (spaceId) => noteOf(notes, where.get(spaceId)?.task);
    // Stopped either way: a right press would also reach on_click (its event carries no button).
    const openMenu = (spaceId) => (_e, cx) => {
      cx.stop_propagation();
      const spec = workspaceMenuSpec(where.get(spaceId));
      if (spec) openOverlay(spec);
    };
    const labels = new Map(list.map(a => [a.address, tabLabels.get(a.tab) ?? (a.title || a.program?.name || "")]));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    // What a row reads under a space header: its tab's name or the agent's own
    // title, else the program's name for an automatic tab number.
    const titleOf = (a) => detail.get(a.address) ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));

    const row = (a, i, subs = [], under = null) => {
      const pic = icon(a.program, 16, t.foreground);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      if (collapsed) {
        return h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .px(8)
          .flex_none()
          .items_center()
          .gap(4)
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .tooltip(isPinned ? "Unpin" : "Pin to the top")
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13));
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, pinned) the row names its space.
      const full = byPriority || isPinned;
      // There the project goes after the space, in the title's place. Under a
      // project row, its task's note goes there, or its title when the worktree
      // has other rows there (else they would read the same).
      const project = full ? projectOf(a.space, a.space_name) : null;
      const note = noteOfSpace(a.space);
      const more = moreOf(under, { note, project, detail: detail.get(a.address) });
      const name = full ? a.space_name || label(a) : titleOf(a);
      return h_flex()
        .id(`ag-${a.address}`)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(a.focused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .when(Boolean(note), (el) => el.tooltip(note))
        .on_mouse_down("right", openMenu(a.space))
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .when(Boolean(under), (el) => hang(t, el, under))
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            toggleFold(a.address, cx);
          })).child(pic)))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).max_w(full && more ? 120 : 200).truncate().text_color(idle ? t.muted : t.foreground).child(name))
          .when(full && Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`))))
        .when(Boolean(machine), el => el.child(div().text_size(10).text_color(t.dim).child(machine)))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(busy(a), el => el.child(procPill(t, `procs-${a.address}`, procsOf(a).length)
          .cursor_pointer()
          .hover((s) => s.bg(t.input))
          .tooltip(counted(procsOf(a).length, "proceso", "procesos"))
          .on_click((_e, cx) => {
            cx.stop_propagation();
            this.setOpen(toggleOpen(this.open, a.address), cx);
          })))
        .when(this.hovered === a.address, el => el.child(pin))
        .when(this.hovered !== a.address && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
        .child(this.status(t, a));
    };

    // A sleeping Claude's row, as an agent's in Priority: "space · project"
    // (else its title; in a project folder, its note or title), how long it has
    // slept, the moon where the agent's icon goes. Opening its tab is what
    // wakes it (agent-sleep), its whole workspace if it slept with it; a
    // right-click opens its workspace's menu.
    const sleepRow = (s, under = null) => {
      const note = noteOfSpace(s.space);
      const more = moreOf(under, { note, project: projectOf(s.space, s.space_name), detail: s.detail });
      return h_flex()
        .id(`zz-${s.address}`)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .cursor_pointer()
        .hover((st) => st.bg(t.hover))
        .when(Boolean(note), (el) => el.tooltip(note))
        .on_mouse_down("right", openMenu(s.space))
        .on_click(() => run("pane.focus", { pane: s.pane }))
        .when(Boolean(under), (el) => hang(t, el, under))
        .when(Boolean(s.icon), (el) => el.child(svg(s.icon).size(16).flex_none().text_color(t.dim)))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).max_w(s.space_name && more ? 120 : 200).truncate().text_color(t.muted).child(s.space_name || more || s.address))
          .when(Boolean(s.space_name && more), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`))))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - s.since)))
        // Where the agents' status mark goes, so the times line up.
        .child(div().size(7).mx(3).flex_none());
    };

    // Priority: the most urgent state first, the sleeping Claudes last. Grouped
    // by space: agents() as it comes, so a space's agents are side by side.
    const order = byPriority ? byState(list, sleeping, rankOf, (a) => this.since(a)) : list;
    const pinned = order.filter((a) => a.pinned);
    const rest = order.filter((a) => !a.pinned);
    // Groups in list order, Pinned first. Then, in Priority, one list with no
    // header (label null); grouped by space, one per space (neighbours make a
    // group) and Sleeping last, which always says how many.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", members: pinned }] : [];
    if (byPriority) {
      groups.push({ id: "list", label: null, members: rest });
    } else {
      for (const a of rest) {
        const id = `sp-${a.space}`;
        if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
        else groups.push({ id, label: a.space_name || "", members: [a] });
      }
      if (sleeping.length) groups.push({ id: "sleeping", label: "Sleeping", members: sleeping, sleeping: true });
    }
    // What each group draws: its rows, in Priority with a project's 2 or more
    // rows under one project folder (order-model.js). The agents' order, which
    // Herdr numbers and the rail lists, is what is drawn.
    for (const g of groups) {
      g.items = byPriority
        ? projectItems(g.members, projectKeyOf, worktreeOf)
        : g.members.map((row) => ({ kind: "row", row }));
    }
    list = drawnAgents(groups.flatMap((g) => g.items));
    setAgentOrder(list.map((a) => a.address));

    // The agents with processes and their total. The filter only hides what is
    // drawn, and turns itself off when nothing runs.
    const running = list.filter(busy);
    const total = sumOf(running);
    const addresses = running.map((a) => a.address);
    const anyOpen = addresses.some((address) => this.open.includes(address));
    if (!total) this.only = false;
    const drawn = this.only ? groups.map((g) => ({ ...g, items: onlyBusy(g.items, busy) })).filter((g) => g.items.length) : groups;
    const rowsOf = (item) => (item.kind === "row" ? [item.row] : item.rows.map((x) => x.row));

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !folded(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(11)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => foldOrLeave(g.id, cx))
        .child(div().truncate().text_color(t.dim).child(g.label))
        .when(byPriority || !open || g.sleeping === true, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };

    // A project's row, over its rows: the folder, its name, how many rows hang
    // under it and the fold chevron; folded, the most urgent state of its agents
    // too (none when every row sleeps). A project has one fold; its element's id
    // has the group's too, since Pinned can hold a folder of the same project.
    const foldId = (item) => `prj-${item.project}`;
    // Open all: whatever folds an agent with processes away unfolds too.
    const unfoldBusy = () => {
      for (const g of groups) {
        for (const item of g.items) {
          if (!rowsOf(item).some(busy)) continue;
          this.folded.delete(g.id);
          if (item.kind === "project") this.folded.delete(foldId(item));
        }
      }
    };
    const projectRow = (g, item) => {
      const open = !folded(foldId(item));
      const sum = open ? 0 : sumOf(rowsOf(item));
      const name = where.get(item.rows[0].row.space)?.name ?? "";
      const rank = open ? null : folderRank(item, rankOf);
      const top = rank === null ? null : RANK_STATUS[rank] ?? "idle";
      return h_flex()
        .id(`prj-${g.id}-${item.project}`)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => foldOrLeave(foldId(item), cx))
        .child(svg("mods/workspace-chrome/folder.svg").size(16).flex_none().text_color(t.muted))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).truncate().text_color(t.foreground).child(name))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(String(item.size ?? item.rows.length))))
        .when(sum > 0, (el) => el.child(procPill(t, `procs-prj-${g.id}-${item.project}`, sum)))
        .when(Boolean(top), (el) => el.child(this.status(t, { status: top })))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim));
    };

    // A group's rows: a project's go under its project row, with the tree lines.
    const body = (g) => g.items.flatMap((item) => {
      const draw = (r, under = null) => (r.asleep ? [sleepRow(r, under)] : withKids(r, under));
      if (item.kind === "row") return draw(item.row);
      return [projectRow(g, item), ...(folded(foldId(item)) ? [] : item.rows.flatMap((x) => draw(x.row, x)))];
    });
    const rows = collapsed
      ? list.flatMap((a, i) => withKids(a, null, i))
      : drawn.flatMap((g) => (g.label === null ? body(g) : [header(g), ...(folded(g.id) ? [] : body(g))]));

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(13)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().text_size(11.5).font_medium().text_color(t.dim).child("Agents"))
            .child(h_flex().gap(8).items_center()
              // Only when something runs: the total, which filters, and the
              // button that closes or opens every agent's processes.
              .when(total > 0, (el) => el
                .child(procPill(t, "procs-total", total)
                  .h(20)
                  .when(this.only, (pill) => pill.bg(t.input))
                  .cursor_pointer()
                  .hover((s) => s.bg(t.input))
                  .tooltip(this.only ? "Ver todos los agentes" : `${counted(total, "proceso", "procesos")} en ${counted(running.length, "agente", "agentes")} \u00b7 ver solo esos`)
                  .on_click((_e, cx) => {
                    this.only = !this.only;
                    if (this.only) this.setOpen(openAll(this.open, addresses), cx);
                    cx.notify();
                  }))
                .child(div()
                  .id("procs-all")
                  .w(22)
                  .h(20)
                  .flex()
                  .items_center()
                  .justify_center()
                  .rounded(5)
                  .text_color(t.dim)
                  .cursor_pointer()
                  .hover((s) => s.bg(t.hover).text_color(t.foreground))
                  .tooltip(anyOpen ? "Minimizar todos los procesos" : "Abrir todos los procesos")
                  .on_click((_e, cx) => {
                    if (!anyOpen) unfoldBusy();
                    this.setOpen(toggleAll(this.open, addresses), cx);
                  })
                  .child(svg(`mods/projects-agents/icons/${anyOpen ? "collapse" : "expand"}-all.svg`).size(14))))
              .child(
                div()
                  .id("ag-sort")
                  .text_size(11)
                  .text_color(t.dim)
                  .hover((s) => s.text_color(t.foreground))
                  .on_click(() => openOverlay({ mod: "projects-agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }))
                  .tooltip(`Sort agents: ${sort.label}`)
                  .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
              )),
        ),
      )
      .when(list.length === 0 && sleeping.length === 0 && !collapsed, (el) =>
        el.child(div().px(12).text_size(12).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(13)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
