// A copy of Herdr 0.1.13's shipped `agents` mod (Apache License 2.0, see
// LICENSE in this folder), made the way `mod.clone` makes one: its sort menu
// opens this mod's own overlay. Changed from Herdr's version: only the
// working mark, which draws the projects tree's Claude glyphs in Claude's
// orange (status() below) instead of Herdr's spinner; a last "Sleeping"
// section with the Claudes agent-sleep put to sleep (sleeping-model.js); and,
// by projects-sidebar's rule (workspace-model.js), a row in Priority names
// its project, a row's tooltip is its task's note (the one the sidebar shows
// on the task's lane) and nothing else, and a right-click on a row opens its
// workspace's menu; and, in Priority, a section's rows of one project go
// together, and when they come from 2 or more worktrees they hang under a
// project row that folds (order-model.js). Herdr never updates this copy.

// Agents in grouped or priority views; parents take their most urgent sub-agent's place.
// A viewed done agent stays in Done until left.

import { View, div, image, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, openOverlay, closeOverlay, props, window, layout, home } from "herdr";
import { ASLEEP_KEY, clean, sleepingRows } from "./sleeping-model.js";
import { projectItems } from "./order-model.js";
import { REGISTRY_KEY, CACHE_KEY, NOTES_KEY, workspacesBySpace, workspaceMenuSpec, parseNotes, noteOf } from "./workspace-model.js";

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
const SECTION = { 4: "Needs you", 3: "Done", 2: "Working", 1: "Idle" };
const SECTION_STATUS = { 4: "blocked", 3: "done", 2: "working" };
// A row under a project row starts UNDER_PAD from the left (8 more than a row
// alone, so its tree line sits under the project's folder). Its icon is then 30
// further right than a row alone's: the 8, the line's cell (w 9, mr 4) and the
// row's gap (9). A sub-agent's row there has UNDER_SUBS of room after the
// project line's cell, which puts the sub-agent's own tree lines where they are
// under an agent alone: 31 right of the agent's icon (39 - 8), now at 8 + 30.
const UNDER_PAD = 16;
const UNDER_SUBS = 40;

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// The agent's icon from the app's program table: a one-color glyph or a picture.
function icon(p, size, color) {
  if (!p?.icon) return null;
  return p.tint ? svg(p.icon).size(size).flex_none().text_color(color) : image(p.icon).w(size).h(size).flex_none();
}

// One cell of a row's tree lines: "├" and "└" (a tick), "│" (a line passing by)
// or "" (blank), as a sub-agent's row and a row under a project row draw them.
function treeCell(t, l) {
  return div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
    .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
    .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6));
}

// A row under a project row: more padding on its left, then the tick of its tree
// line before everything else it has.
function hang(t, el, under) {
  return el.pl(UNDER_PAD).child(treeCell(t, under.last ? "└" : "├"));
}

// What follows a row's space name. Under a project row, its title when its worktree
// has other rows there (else they would read the same), otherwise nothing; not
// under one, its project's name, else `detail`.
function moreOf(under, project, detail, title) {
  return under ? (under.title ? title : null) : project ?? detail;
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

  // Looking at a done agent makes it idle; it stays with Done until you leave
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
  subRow(t, s, shown, compact, under = null) {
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
      .child(this.status(t, { status: st }, compact));
  }

  // compact: a ! for blocked where a header already says "Needs you".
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
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const paneList = panes();
    const spaceList = spaces();
    // Each space's workspace and project, as the sidebar has them. A row
    // names its project unless the space already reads the same ("main" says
    // nothing about which repo), and a right-click opens that workspace's
    // menu, the sidebar's own with only Sleep, Rename… and Delete…
    // (workspace-model.js AGENT_MENU; the main checkout's, Sleep alone).
    const where = workspacesBySpace({ registry: shared(REGISTRY_KEY), cache: shared(CACHE_KEY), spaces: spaceList, panes: paneList, home: home() });
    // The project a space is in (its path), else null. In Priority, a section's
    // rows of one project go together, and hang under a project row when they
    // are in 2 or more worktrees.
    const projectKey = (spaceId) => where.get(spaceId)?.project ?? null;
    // The space of a group's row: a Sleeping row's `space` is its name, its id `spaceId`.
    const spaceOf = (g, r) => (g.sleeping ? r.spaceId : r.space);
    // The worktree of a group's row, which is what tells rows apart in a project:
    // two spaces can be in one checkout (or one in a subfolder of it).
    const worktreeOf = (g, r) => where.get(spaceOf(g, r))?.path ?? spaceOf(g, r);
    const pinned = list.filter((a) => a.pinned);
    const rest = list.filter((a) => !a.pinned);

    // Fold or unfold what `id` names (a group, a project row or an agent).
    const toggleFold = (id, cx) => {
      this.folded.has(id) ? this.folded.delete(id) : this.folded.add(id);
      cx.notify();
    };

    // `under` ({ last, title }): the row hangs under a project row; `last` closes
    // its tree line, `title` says its worktree has other rows there (it adds its title).
    // `i`: the row's place in the rail's list.
    const withKids = (a, under = null, i = 0) => {
      const subs = collapsed ? [] : this.tree(all, a.address);
      const r = row(a, i, subs, under);
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority, under))];
    };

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
    // The Claudes agent-sleep put to sleep, for the last section (not in the rail).
    const sleeping = collapsed ? [] : sleepingRows({ value: shared(ASLEEP_KEY), terminals: all, panes: paneList, spaces: spaceList, agents: this.listed, tabLabels });
    // The project's name a row shows after its space's, unless the space reads the same.
    const projectOf = (spaceId, spaceName) => {
      const w = where.get(spaceId);
      return w && w.name !== spaceName ? w.name : null;
    };
    // A row's tooltip: the note of its space's task, as the sidebar shows it
    // on the task's lane, and nothing else; no note, no tooltip.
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
      // project row, the space's name is all there is, plus its title when the
      // worktree has other rows there (else they would read the same).
      const project = full ? projectOf(a.space, a.space_name) : null;
      const tabTitle = titleOf(a);
      const more = moreOf(under, project, detail.get(a.address), tabTitle);
      const tip = noteOfSpace(a.space);
      const name = full ? a.space_name || label(a) : tabTitle;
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
        .when(Boolean(tip), (el) => el.tooltip(tip))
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
        .when(this.hovered === a.address, el => el.child(pin))
        .when(this.hovered !== a.address && Boolean(when), el => el.child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - when))))
        .child(this.status(t, a, byPriority && !isPinned));
    };

    // A sleeping Claude's row, as an agent's in Priority: "space · project"
    // (else its title), how long it has slept, the moon where the agent's icon
    // goes. Opening its tab is what wakes it (agent-sleep), its whole
    // workspace if it slept with it; a right-click opens its workspace's menu.
    const sleepRow = (s, under = null) => {
      const more = moreOf(under, projectOf(s.spaceId, s.space), s.detail, s.detail);
      const tip = noteOfSpace(s.spaceId);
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
        .when(Boolean(tip), (el) => el.tooltip(tip))
        .on_mouse_down("right", openMenu(s.spaceId))
        .on_click(() => run("pane.focus", { pane: s.pane }))
        .when(Boolean(under), (el) => hang(t, el, under))
        .when(Boolean(s.icon), (el) => el.child(svg(s.icon).size(16).flex_none().text_color(t.dim)))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).max_w(s.space && more ? 120 : 200).truncate().text_color(t.muted).child(s.space || more || s.address))
          .when(Boolean(s.space && more), (el) => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${more}`))))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(duration(now - s.since)))
        // Where the agents' status mark goes, so the times line up.
        .child(div().size(7).mx(3).flex_none());
    };

    // Groups in list order: spaces (grouped) or priority sections. Agents of a
    // space are next to each other in agents(), so neighbours make a group.
    // Sleeping goes last in both, and always says how many.
    const groups = pinned.length ? [{ id: "pinned", label: "Pinned", status: null, members: pinned }] : [];
    for (const a of rest) {
      const r = rankOf(a) || RANK.idle;
      const id = byPriority ? `sec-${r}` : `sp-${a.space}`;
      if (groups.at(-1)?.id === id) groups.at(-1).members.push(a);
      else groups.push({ id, label: byPriority ? SECTION[r] : a.space_name || "", status: byPriority ? SECTION_STATUS[r] : null, members: [a] });
    }
    if (sleeping.length) groups.push({ id: "sleeping", label: "Sleeping", status: null, members: sleeping, sleeping: true });
    // What each group draws: its rows, in Priority with a project's rows together
    // and under a project row when they are in 2 or more worktrees (order-model.js).
    // The agents' order, which Herdr numbers and the rail lists, is what is drawn.
    for (const g of groups) {
      g.items = byPriority
        ? projectItems(g.members, (r) => projectKey(spaceOf(g, r)), (r) => worktreeOf(g, r))
        : g.members.map((row) => ({ kind: "row", row }));
    }
    list = groups.flatMap((g) => (g.sleeping ? [] : g.items.flatMap((item) => (item.kind === "row" ? [item.row] : item.rows.map((r) => r.row)))));
    setAgentOrder(list.map((a) => a.address));

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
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
        .on_click((_e, cx) => toggleFold(g.id, cx))
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.label))
        .when(byPriority || !open || g.sleeping === true, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };

    // A project's row, over its rows in a section: the folder, its name, how
    // many rows hang under it and the fold chevron; folded, the most urgent state of
    // those rows too (a Sleeping row has none). Its id is the section's and the
    // project's, so each section folds its own.
    const projectRow = (g, item, id) => {
      const open = !this.folded.has(id);
      const name = where.get(spaceOf(g, item.rows[0].row))?.name ?? "";
      const top = open || g.sleeping ? null : SECTION_STATUS[Math.max(...item.rows.map((x) => rankOf(x.row) || RANK.idle))] ?? "idle";
      return h_flex()
        .id(id)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => toggleFold(id, cx))
        .child(svg("mods/workspace-chrome/folder.svg").size(16).flex_none().text_color(t.muted))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).truncate().text_color(t.foreground).child(name))
          .child(div().flex_none().text_size(11).text_color(t.dim).child(String(item.rows.length))))
        .when(Boolean(top), (el) => el.child(this.status(t, { status: top }, g.id !== "pinned")))
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none().text_color(t.dim));
    };

    // A group's rows: a project's go under its project row, with the tree lines.
    const body = (g) => g.items.flatMap((item) => {
      const draw = (r, under = null) => (g.sleeping ? [sleepRow(r, under)] : withKids(r, under));
      if (item.kind === "row") return draw(item.row);
      const id = `prj-${g.id}-${item.project}`;
      if (this.folded.has(id)) return [projectRow(g, item, id)];
      return [projectRow(g, item, id), ...item.rows.flatMap((x) => draw(x.row, x))];
    });
    const rows = collapsed
      ? list.flatMap((a, i) => withKids(a, null, i))
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : body(g))]);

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
            .child(
              div()
                .id("ag-sort")
                .text_size(11)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay({ mod: "projects-agents", kind: "popup", width: 200, height: 140, props: { sortMenu: true } }))
                .tooltip(`Sort agents: ${sort.label}`)
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)),
            ),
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
