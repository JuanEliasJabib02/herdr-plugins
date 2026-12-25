// The background processes as the Agents list draws them (agent-processes
// S1–S5, and S7's modal): projects-agents/main.js driven through a fake Herdr and fake
// gpui-kit modules (module.registerHooks, as keep-awake/test/popup.test.js
// does): what it reads, draws, keeps and signals. Drawing for real is
// `herdr-app check`'s and the live check's. Nothing here reaches a process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const HERDR = ["agents", "terminals", "panes", "focused", "spaces", "run", "theme", "shared", "setShared", "setAgentOrder", "openOverlay", "closeOverlay", "props", "window", "layout", "home", "exec", "checking", "settings"];
const FAKES = {
  herdr: HERDR.map((n) => `export const ${n} = (...a) => globalThis.__paFake.${n}(...a);`).join("\n"),
  "gpui-kit": `const k = (n) => (...a) => globalThis.__paFake.el(n, ...a);
    export const div = k("div"), svg = k("svg"), image = k("image");
    export class View {}`,
  "gpui-base": `const k = (n) => (...a) => globalThis.__paFake.el(n, ...a);
    export const v_flex = k("v_flex"), h_flex = k("h_flex");
    export const ScrollHandle = { new: () => globalThis.__paFake.scrollHandle() };`,
};
registerHooks({
  resolve: (spec, ctx, next) => (Object.hasOwn(FAKES, spec) ? { url: `fake:${spec}`, shortCircuit: true } : next(spec, ctx)),
  load: (url, ctx, next) => (url.startsWith("fake:") ? { format: "module", source: FAKES[url.slice(5)], shortCircuit: true } : next(url, ctx)),
});
const { default: Agents } = await import("../mods/projects-agents/main.js");

// An element: every builder call is recorded and returns it.
function el(kind, arg) {
  const rec = { kind, arg, kids: [], calls: {}, handlers: {} };
  const self = new Proxy(rec, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k === "symbol") return undefined;
      return (...args) => {
        t.calls[k] = args;
        if (k === "child") t.kids.push(args[0]);
        else if (k === "children") t.kids.push(...args[0]);
        else if (k === "when") return args[0] ? args[1](self) : self;
        else if (k === "hover") args[0](el("hover"));
        else if (k !== "on_mouse_down" && k.startsWith("on_")) t.handlers[k.slice(3)] = args[0];
        return self;
      };
    },
  });
  return self;
}

const find = (e, id) => {
  if (typeof e !== "object" || e === null) return null;
  if (e.calls.id?.[0] === id) return e;
  for (const k of e.kids) {
    const hit = find(k, id);
    if (hit) return hit;
  }
  return null;
};
const textOf = (e) => (typeof e === "string" ? e : typeof e === "object" && e !== null ? e.kids.map(textOf).filter(Boolean).join(" ") : "");
const flush = async () => {
  for (let i = 0; i < 25; i++) await new Promise(setImmediate);
};
const ok = (stdout) => ({ code: 0, stdout, stderr: "" });

const shell = (command) => `/bin/zsh -c source '/Users/demo/.claude/shell-snapshots/snapshot-zsh-ab12.sh' 2>/dev/null || true && eval '${command}' < /dev/null && pwd -P >| /tmp/claude-1a2b-cwd`;
const line = (pid, ppid, pgid, etime, command) => `${pid} ${ppid} ${pgid} ${etime} ${command}`;
const command = (pid, claude, etime, text) => line(pid, claude, pid, etime, shell(text));
// t1 runs two commands (npm's port is its grandchild's), t2 none, t3 one.
const RUNNING = [
  command(10, 100, "12:05", "npm run dev"),
  line(11, 10, 10, "12:05", "node npm"),
  line(12, 11, 10, "12:05", "node vite"),
  command(20, 100, "03:00", "pytest -x"),
  command(30, 300, "01:00:00", "tail -f app.log"),
];
const LISTENING = "p12\ncnode\nf1\nn*:8001\n";

// Three agents: AX-1 (t1) and AX-2 (t2) of the project app, under one folder
// in Priority, and solo (t3) of the project other.
const AGENTS = [["t1", "AX-1", "app", 100], ["t2", "AX-2", "app", 200], ["t3", "solo", "other", 300]];
const WORKSPACES = {
  "projects.v1": { groups: [{ projects: [{ path: "/code/app", name: "app" }, { path: "/code/other", name: "other" }] }] },
  "projects.cache.v1": Object.fromEntries(["app", "other"].map((p) => [`/code/${p}`, AGENTS.filter((a) => a[2] === p).map((a) => ({ path: `/ws/${p}/${a[1]}`, branch: a[1] }))])),
};
const ORDER = ["t3", "t2", "t1"];

// One world per copy: Herdr's live data and shared values, what the Mac runs
// (ps, lsof, kill) and a cx. `storage` is localStorage, which outlives a copy.
async function start({ running = RUNNING, storage = new Map(), width = 268, visible = true, check = false, psGate = null, killCode = 0 } = {}) {
  const w = { running: [...running], storage, width, visible, check, psGate, killCode, execs: [], order: null, overlays: [], closed: [], shared: new Map(Object.entries(WORKSPACES)), every: [], after: [], slept: [], tasks: [], stopped: 0, notifies: 0, errors: [] };
  // What the modal reads: the shell's stdout as lsof names it, what tail reads
  // there (null: it can't), the scroll area's position and the zoom.
  Object.assign(w, { props: {}, stdout: "p10\nf1\ntREG\nn/tmp/tasks/a.output\n", output: "línea 1\nlínea 2\n", tailGate: null, settings: {}, scroll: { y: 0, view: 300, content: 300, calls: [] } });
  w.tails = () => w.execs.filter((c) => c[0] === "tail").length;
  w.reads = () => w.execs.filter((c) => c.includes("ps")).length;
  w.kills = () => w.execs.filter((c) => c[0] === "/bin/kill").map((c) => c.slice(1));
  const cx = {
    notify: () => w.notifies++,
    stop_propagation: () => w.stopped++,
    spawn: (f, opts) => {
      w.tasks.push(opts);
      Promise.resolve().then(() => f(cx)).catch((e) => w.errors.push(e));
    },
    focus_handle: () => ({ focus: () => {} }),
    sleep: async (ms) => w.slept.push(ms),
    timer: { every: (ms, f) => w.every.push({ ms, f }), after: (ms, f) => w.after.push({ ms, f }) },
  };
  const globals = {
    el,
    agents: () => AGENTS.map(([address, space, , ], i) => ({ address, pane: `p-${address}`, space: `s-${address}`, space_name: space, tab: `tb-${address}`, status: "working", program: { name: "Claude Code" }, title: "", pinned: false, focused: false, seq: i })),
    terminals: () => AGENTS.map(([address, , , pid]) => ({ address, state: "live", foreground: { pid, name: "claude", argv: ["/x/claude"] } })),
    panes: () => AGENTS.map(([address, space, project]) => ({ pane: `p-${address}`, tab: `tb-${address}`, terminal: address, cwd: `/ws/${project}/${space}`, program: {} })),
    spaces: () => AGENTS.map(([address, space]) => ({ id: `s-${address}`, name: space, tabs: [{ id: `tb-${address}`, name: "1", named: false }] })),
    focused: () => null,
    run: () => null,
    theme: () => new Proxy({}, { get: (_t, k) => `#${String(k)}` }),
    settings: () => w.settings,
    scrollHandle: () => ({
      offset: () => ({ x: 0, y: w.scroll.y }),
      viewport_size: () => ({ width: 700, height: w.scroll.view }),
      content_size: () => ({ width: 700, height: w.scroll.content }),
      scroll_to_item: (i) => w.scroll.calls.push(i),
    }),
    shared: (k) => w.shared.get(k),
    setShared: (k, v) => w.shared.set(k, v),
    setAgentOrder: (order) => (w.order = order),
    openOverlay: (spec) => w.overlays.push(spec),
    closeOverlay: (id) => w.closed.push(id),
    props: () => w.props,
    window: () => ({ platform: "macos", visible: w.visible }),
    layout: () => ({ id: "sidebar", size: { px: w.width } }),
    home: () => "/Users/demo",
    checking: () => w.check,
    exec: async (file, args = []) => {
      w.execs.push([file, ...args]);
      if (args.includes("ps")) {
        await w.psGate;
        return ok(w.running.join("\n"));
      }
      if (args.includes("lsof")) return ok(w.stdout);
      if (file === "lsof") return ok(LISTENING);
      if (file === "tail") {
        await w.tailGate;
        return w.output === null ? { code: 1, stdout: "", stderr: "tail: no such file" } : ok(w.output);
      }
      if (file === "/bin/kill") {
        const pgid = args.at(-1).slice(1);
        if (w.killCode === 0) w.running = w.running.filter((l) => l.split(" ")[2] !== pgid);
        return { code: w.killCode, stdout: "", stderr: "" };
      }
      throw new Error(`unexpected exec: ${file}`);
    },
  };
  // Each call reaches this world, the one the copy was made in.
  globalThis.__paFake = globals;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, String(v)), removeItem: (k) => storage.delete(k) },
  });
  const view = new Agents();
  view.init(undefined, cx);
  await flush();
  w.tree = () => view.render(cx);
  w.find = (id) => find(w.tree(), id);
  w.ids = () => w.find("ag-list").kids.map((k) => k.calls.id?.[0]);
  w.click = async (id) => {
    const target = w.find(id);
    assert.ok(target, `${id} is drawn`);
    target.handlers.click({}, cx);
    await flush();
  };
  w.tick = async (ms) => {
    for (const t of w.every.filter((x) => x.ms === ms)) t.f(cx);
    await flush();
  };
  w.expire = () => {
    for (const t of w.after.splice(0)) t.f(cx);
  };
  // The copy the last openOverlay makes: the view again, given the props and
  // its overlay's id.
  w.modal = async () => {
    const given = { ...w.overlays.at(-1).props, overlay: "ov-1" };
    w.props = given;
    const copy = new Agents();
    copy.init(given, cx);
    await flush();
    const tree = () => copy.render(cx);
    const get = (id) => find(tree(), id);
    return {
      find: get,
      text: (id) => textOf(get(id)),
      click: async (id) => {
        const target = get(id);
        assert.ok(target, `${id} is drawn`);
        target.handlers.click({}, cx);
        await flush();
      },
      key: (key) => get("process-output").handlers.key_down({ key }, cx),
      lines: () => get("out-body").kids.map(textOf),
    };
  };
  return w;
}

const FOLDER = "prj-list-/code/app";

// ── What already worked, still working ──────────────────────────────────────

test("pinned: Priority's list draws the project folder over its rows, folds it, and numbers every agent", async () => {
  const w = await start();
  assert.deepEqual(w.ids().filter((id) => !id?.startsWith("proc")), ["ag-t3", FOLDER, "ag-t2", "ag-t1"]);
  assert.deepEqual(w.order, ORDER);
  await w.click(FOLDER);
  assert.deepEqual(w.ids(), ["ag-t3", FOLDER]);
  assert.deepEqual(w.order, ORDER);
  await w.click(FOLDER);
  assert.deepEqual(w.ids(), ["ag-t3", FOLDER, "ag-t2", "ag-t1"]);
});

test("pinned: the rail lists every agent and nothing else, and the header's sort button opens the sort menu", async () => {
  const rail = await start({ width: 76 });
  assert.deepEqual(rail.ids(), ["ag-t3", "ag-t2", "ag-t1"]);
  assert.equal(rail.find("procs-t1"), null);
  const w = await start();
  await w.click("ag-sort");
  assert.deepEqual(w.overlays.map((o) => [o.mod, o.props]), [["projects-agents", { sortMenu: true }]]);
});

// ── S1: the pill, and what it opens ─────────────────────────────────────────

test("S1: only an agent with something running has a pill with the number; a click opens each command, its time and port", async () => {
  const w = await start();
  assert.equal(textOf(w.find("procs-t1")), "2");
  assert.equal(w.find("procs-t2"), null, "nothing running, no pill");
  assert.equal(w.find("procbox-t1"), null, "closed until asked");
  await w.click("procs-t1");
  assert.equal(w.stopped, 1, "the click doesn't reach the row");
  assert.deepEqual(w.ids(), ["ag-t3", FOLDER, "ag-t2", "ag-t1", "procbox-t1"], "under its row");
  assert.equal(textOf(w.find("proc-10")), "npm run dev 12m · :8001 Matar");
  assert.equal(textOf(w.find("proc-20")), "pytest -x 3m Matar");
  assert.equal(w.find("cmd-10").calls.tooltip[0], "npm run dev");
  await w.click("procs-t1");
  assert.equal(w.find("procbox-t1"), null, "a second click closes it");
});

test("S1: it reads every 5 s, never two at once, and not with the window hidden, in the rail or in a check", async () => {
  const w = await start();
  assert.equal(w.reads(), 1, "once on start");
  await w.tick(5000);
  assert.equal(w.reads(), 2);
  w.visible = false;
  await w.tick(5000);
  w.visible = true;
  w.width = 76;
  await w.tick(5000);
  assert.equal(w.reads(), 2);
  assert.equal((await start({ check: true })).reads(), 0);
  let open;
  const slow = await start({ psGate: new Promise((r) => (open = r)) });
  await slow.tick(5000);
  assert.equal(slow.reads(), 1, "the first hasn't answered");
  open();
  await flush();
  await slow.tick(5000);
  assert.equal(slow.reads(), 2);
});

test("S1: it redraws only when what is drawn changed, and drops a pill when its commands end", async () => {
  const w = await start();
  const seen = w.notifies;
  await w.tick(5000);
  assert.equal(w.notifies, seen);
  w.running = w.running.filter((l) => !l.includes("tail -f"));
  await w.tick(5000);
  assert.equal(w.notifies, seen + 1);
  assert.equal(w.find("procs-t3"), null);
});

// ── S2: Matar ───────────────────────────────────────────────────────────────

test("S2: Matar asks before it kills, and goes back to Matar after 4 s", async () => {
  const w = await start({ storage: new Map([["procs.open", "[\"t1\"]"]]) });
  await w.click("kill-10");
  assert.equal(textOf(w.find("kill-10")), "¿Seguro? Matar");
  assert.equal(textOf(w.find("kill-20")), "Matar", "only that one asks");
  assert.deepEqual(w.kills(), []);
  assert.deepEqual(w.after.map((t) => t.ms), [4000]);
  w.expire();
  assert.equal(textOf(w.find("kill-10")), "Matar");
  assert.deepEqual(w.kills(), []);
});

test("S2: the second click kills that process's group, and the list is read again", async () => {
  const w = await start({ storage: new Map([["procs.open", "[\"t1\"]"]]) });
  await w.click("kill-10");
  const reads = w.reads();
  await w.click("kill-10");
  assert.deepEqual(w.errors, []);
  assert.deepEqual(w.kills(), [["-TERM", "--", "-10"]]);
  assert.deepEqual(w.slept, [3000]);
  assert.ok(w.reads() > reads + 1, "checked before the kill, then read again");
  assert.equal(w.find("proc-10"), null);
  assert.equal(textOf(w.find("procs-t1")), "1");
  assert.equal(w.stopped, 2, "neither click reaches a row");
});

test("S2: a kill that fails says so on the row", async () => {
  const w = await start({ storage: new Map([["procs.open", "[\"t1\"]"]]), killCode: 1 });
  await w.click("kill-10");
  await w.click("kill-10");
  assert.equal(textOf(w.find("proc-10")), "npm run dev 12m · :8001 · No se pudo Matar");
});

// ── S3: several worktrees at once ───────────────────────────────────────────

test("S3: each agent shows its own, several at once; a folded folder shows their sum and the header the total", async () => {
  const w = await start();
  await w.click("procs-t1");
  await w.click("procs-t3");
  assert.deepEqual(w.ids(), ["ag-t3", "procbox-t3", FOLDER, "ag-t2", "ag-t1", "procbox-t1"]);
  assert.equal(textOf(w.find("proc-30")), "tail -f app.log 1h Matar");
  await w.click(FOLDER);
  assert.equal(textOf(w.find("procs-prj-list-/code/app")), "2");
  assert.equal(textOf(w.find("procs-total")), "3", "folded ones count");
  assert.equal(w.find("procs-total").calls.tooltip[0], "3 procesos en 2 agentes · ver solo esos");
});

test("S3: with nothing running there is no total and no button beside it", async () => {
  const w = await start({ running: [] });
  assert.equal(w.find("procs-total"), null);
  assert.equal(w.find("procs-all"), null);
  assert.ok(w.find("ag-sort"));
});

test("S3: a click on the total leaves only the agents with something running, all open, and a second one the whole list", async () => {
  const w = await start();
  await w.click(FOLDER);
  await w.click("procs-total");
  assert.deepEqual(w.ids(), ["ag-t3", "procbox-t3", FOLDER, "ag-t1", "procbox-t1"], "the folder unfolded, t2 gone");
  assert.deepEqual(w.order, ORDER, "the order Herdr numbers keeps every agent");
  assert.match(textOf(w.find(FOLDER)), /^app 2/, "the folder still says how many rows are its");
  assert.equal(w.find("procs-total").calls.tooltip[0], "Ver todos los agentes");
  await w.click("procs-total");
  assert.deepEqual(w.ids(), ["ag-t3", "procbox-t3", FOLDER], "the folder is folded again, t3 still open");
});

test("S3: folding a folder under the filter leaves the filter, with that folder folded", async () => {
  const w = await start();
  await w.click("procs-total");
  await w.click(FOLDER);
  assert.deepEqual(w.ids(), ["ag-t3", "procbox-t3", FOLDER]);
  assert.equal(w.find("procs-total").calls.tooltip[0], "3 procesos en 2 agentes · ver solo esos");
});

test("S3: the filter turns itself off when nothing runs any more", async () => {
  const w = await start();
  await w.click("procs-total");
  w.running = [];
  await w.tick(5000);
  assert.deepEqual(w.ids(), ["ag-t3", FOLDER, "ag-t2", "ag-t1"]);
  w.running = [...RUNNING];
  await w.tick(5000);
  assert.ok(w.find("ag-t2"), "the filter stays off");
});

test("S3: grouped by space, the filter drops the spaces with nothing running", async () => {
  const w = await start();
  w.shared.set("agents.sort", "grouped");
  await w.click("procs-total");
  assert.deepEqual(w.ids(), ["sp-s-t1", "ag-t1", "procbox-t1", "sp-s-t3", "ag-t3", "procbox-t3"]);
});

// ── S4: minimize and maximize all ───────────────────────────────────────────

test("S4: the button beside the total closes all with any open, and opens all with none, unfolding their folders", async () => {
  const w = await start();
  await w.click("procs-t3");
  assert.equal(w.find("procs-all").calls.tooltip[0], "Minimizar todos los procesos");
  await w.click("procs-all");
  assert.equal(w.find("procbox-t3"), null);
  assert.equal(w.find("procbox-t1"), null);
  await w.click(FOLDER);
  assert.equal(w.find("procs-all").calls.tooltip[0], "Abrir todos los procesos");
  await w.click("procs-all");
  assert.deepEqual(w.ids(), ["ag-t3", "procbox-t3", FOLDER, "ag-t2", "ag-t1", "procbox-t1"]);
});

// ── S5: closed at first, remembered after ───────────────────────────────────

test("S5: they start closed, and what was left open is open again after a restart", async () => {
  const storage = new Map();
  const first = await start({ storage });
  assert.ok(first.find("procs-t1"), "running");
  assert.equal(first.find("procbox-t1"), null);
  await first.click("procs-t1");
  assert.equal(storage.get("procs.open"), "[\"t1\"]");
  const second = await start({ storage });
  assert.ok(second.find("procbox-t1"));
  assert.equal(second.find("procbox-t3"), null);
  await second.click("procs-t1");
  assert.equal((await start({ storage })).find("procbox-t1"), null);
});

// ── S7: a click on a process opens what it is printing ──────────────────────

const OPEN = () => new Map([["procs.open", "[\"t1\"]"]]);
const NOTES = "projects.notes.v1";

// The list with t1 open, and the modal of its `npm run dev`.
async function openOutput(over = {}, set = () => {}) {
  const w = await start({ storage: OPEN(), ...over });
  w.shared.set(NOTES, { "AX-1": "filtros del catálogo" });
  set(w);
  await w.click("proc-10");
  return { w, m: await w.modal() };
}

test("S7: a click on a process opens a dialog of this mod with it; Matar doesn't", async () => {
  const w = await start({ storage: OPEN() });
  await w.click("kill-10");
  assert.deepEqual(w.overlays, [], "Matar only asks");
  await w.click("proc-10");
  assert.equal(w.stopped, 2, "neither click reaches further");
  assert.equal(w.overlays.length, 1);
  const [spec] = w.overlays;
  assert.deepEqual([spec.mod, spec.kind, spec.width, spec.height, spec.modal], ["projects-agents", "dialog", 760, 520, undefined], "a click beside it closes it");
  const { agent, p } = spec.props.output;
  assert.deepEqual([agent, p.pid, p.name, p.ports], ["AX-1", 10, "npm run dev", [8001]]);
  assert.deepEqual(JSON.parse(JSON.stringify(spec.props)), spec.props, "plain data");
});

test("S7: the dialog is never larger than the window", async () => {
  globalThis.window = { viewport_size: () => ({ width: 700, height: 500 }) };
  try {
    const w = await start({ storage: OPEN() });
    await w.click("proc-10");
    assert.deepEqual([w.overlays[0].width, w.overlays[0].height], [652, 452]);
  } finally {
    delete globalThis.window;
  }
});

test("pinned: the sort menu's copy draws its two sorts and reads nothing", async () => {
  const w = await start();
  await w.click("ag-sort");
  const reads = w.reads();
  const menu = await w.modal();
  assert.ok(menu.find("sort-priority"));
  assert.ok(menu.find("sort-grouped"));
  assert.equal(w.reads(), reads);
});

test("S7: it says the agent, its note, the command, its time and port, and what it prints", async () => {
  const { w, m } = await openOutput();
  assert.deepEqual(w.errors, []);
  assert.match(m.text("out-head"), /AX-1 .*filtros del catálogo/);
  assert.equal(m.text("out-command"), "npm run dev");
  assert.equal(m.text("out-meta"), "12m · :8001");
  assert.equal(m.text("out-kill"), "Matar");
  assert.deepEqual(m.lines(), ["línea 1", "línea 2", ""], "and the room under the last one");
  assert.deepEqual(w.execs.filter((c) => c[0] === "tail"), [["tail", "-c", "65536", "/tmp/tasks/a.output"]]);
});

test("S7: a blank line keeps its height", async () => {
  const { m } = await openOutput({}, (w) => (w.output = "a\n\nb\n"));
  assert.deepEqual(m.lines(), ["a", " ", "b", ""]);
});

test("S7: the output is read every second, never two at once, and not while the window is hidden", async () => {
  const { w, m } = await openOutput();
  const before = w.tails();
  w.output = "línea 1\nlínea 2\nlínea 3\n";
  const seen = w.notifies;
  await w.tick(1000);
  assert.equal(w.tails(), before + 1);
  assert.equal(w.notifies, seen + 1);
  assert.equal(m.lines()[2], "línea 3");
  await w.tick(1000);
  assert.equal(w.notifies, seen + 1, "nothing new, nothing redrawn");
  w.visible = false;
  await w.tick(1000);
  assert.equal(w.tails(), before + 2);
  w.visible = true;
  let open;
  w.tailGate = new Promise((r) => (open = r));
  await w.tick(1000);
  await w.tick(1000);
  assert.equal(w.tails(), before + 3, "the first hasn't answered");
  open();
  await flush();
  await w.tick(1000);
  assert.equal(w.tails(), before + 4);
  assert.equal(w.execs.filter((c) => c.includes("ftn")).length, 1, "the output is looked up once");
});

test("S7: the view follows the end, unless the person scrolled up", async () => {
  const { w } = await openOutput();
  assert.deepEqual(w.scroll.calls, [2], "to the room under the last line");
  w.output = "a\nb\nc\n";
  w.scroll.content = 900;
  await w.tick(1000);
  assert.deepEqual(w.scroll.calls, [2], "scrolled up: left where it is");
  w.output = "a\nb\nc\nd\n";
  w.scroll.y = 600;
  await w.tick(1000);
  assert.deepEqual(w.scroll.calls, [2, 4]);
});

// An open modal at the end of 900 px of output, 300 of them shown.
async function following(output) {
  const open = await openOutput({}, (w) => (w.output = output));
  Object.assign(open.w.scroll, { content: 900, y: 600 });
  await open.w.tick(1000);
  open.w.scroll.calls.length = 0;
  return open;
}
const endShell = (w) => (w.running = w.running.filter((l) => !l.startsWith("10 ")));

test("S7: a zoom or a shorter window under the view doesn't stop it following", async () => {
  const { w } = await following("a\nb\n");
  // A zoom: the offset, kept in the screen's px, is now short of the end.
  w.settings = { zoom: 1.1 };
  Object.assign(w.scroll, { y: 545, view: 299.6, content: 940 });
  w.output = "a\nb\nc\n";
  await w.tick(1000);
  assert.deepEqual(w.scroll.calls, [3]);
  // A shorter window, with nothing new printed.
  w.scroll.view = 250;
  await w.tick(1000);
  assert.deepEqual(w.scroll.calls, [3, 3]);
});

test("S7: scrolled up, the text stays still as lines drop off its front; back at the end the newest show", async () => {
  const { w, m } = await following("a\nb\nc\n");
  w.scroll.y = 100;
  w.output = "b\nc\nd\n";
  await w.tick(1000);
  w.output = "c\nd\ne\n";
  await w.tick(1000);
  assert.deepEqual(m.lines(), ["a", "b", "c", ""]);
  // Its time still moves on.
  w.running = w.running.map((l) => (l.startsWith("10 ") ? l.replace("12:05", "13:05") : l));
  await w.tick(1000);
  assert.equal(m.text("out-meta"), "13m · :8001");
  assert.deepEqual(m.lines(), ["a", "b", "c", ""]);
  assert.deepEqual(w.scroll.calls, []);
  w.scroll.y = 600;
  await w.tick(1000);
  assert.deepEqual(m.lines(), ["c", "d", "e", ""]);
  assert.deepEqual(w.scroll.calls, [3]);
});

test("S7: one that ends while scrolled up keeps the text still until the person goes back to the end", async () => {
  const { w, m } = await following("a\nb\nc\n");
  w.scroll.y = 100;
  endShell(w);
  w.output = "b\nc\nadiós\n";
  await w.tick(1000);
  assert.match(m.text("out-head"), /Terminó/);
  assert.deepEqual(m.lines(), ["a", "b", "c", ""]);
  const [execs, notifies] = [w.execs.length, w.notifies];
  await w.tick(1000);
  assert.equal(w.notifies, notifies, "still, and nothing to redraw");
  w.scroll.y = 600;
  await w.tick(1000);
  assert.deepEqual(m.lines(), ["b", "c", "adiós", ""]);
  assert.equal(w.execs.length, execs, "no more reads");
});

test("S7: once its Claude has gone it keeps running and keeps Matar", async () => {
  const { w, m } = await openOutput();
  w.running = w.running.map((l) => (l.startsWith("10 100 ") ? l.replace("10 100 ", "10 1 ") : l));
  await w.tick(1000);
  assert.equal(m.text("out-kill"), "Matar");
  assert.doesNotMatch(m.text("out-head"), /Terminó/);
  await m.click("out-kill");
  await m.click("out-kill");
  assert.deepEqual(w.errors, []);
  assert.deepEqual(w.kills(), [["-TERM", "--", "-10"]]);
});

test("S7: when the process ends while the modal is open it says Terminó, keeps the output and stops reading", async () => {
  const { w, m } = await openOutput();
  w.running = w.running.filter((l) => !l.startsWith("10 "));
  w.output = "línea 1\nlínea 2\nadiós\n";
  const before = w.tails();
  await w.tick(1000);
  assert.equal(m.find("out-kill"), null);
  assert.match(m.text("out-head"), /Terminó/);
  assert.deepEqual(m.lines(), ["línea 1", "línea 2", "adiós", ""]);
  assert.equal(w.tails(), before + 1, "one last read");
  const execs = w.execs.length;
  await w.tick(1000);
  await w.tick(1000);
  assert.equal(w.execs.length, execs, "and nothing more");
});

test("S7: Matar in the modal asks and kills as the row's does, in a task closing it doesn't cut", async () => {
  const { w, m } = await openOutput();
  await m.click("out-kill");
  assert.equal(m.text("out-kill"), "¿Seguro? Matar");
  assert.deepEqual(w.kills(), []);
  assert.ok(w.after.some((t) => t.ms === 4000));
  w.expire();
  assert.equal(m.text("out-kill"), "Matar");
  await m.click("out-kill");
  w.tasks.length = 0;
  await m.click("out-kill");
  assert.deepEqual(w.errors, []);
  assert.deepEqual(w.kills(), [["-TERM", "--", "-10"]]);
  assert.deepEqual(w.slept, [3000]);
  assert.ok(w.tasks.some((o) => o && o.owner === null), "the kill's task has no owner");
  assert.match(m.text("out-head"), /Terminó/);
  assert.deepEqual(m.lines(), ["línea 1", "línea 2", ""]);
});

test("S7: a Matar that fails says No se pudo in the modal", async () => {
  const { m } = await openOutput({ killCode: 1 });
  await m.click("out-kill");
  await m.click("out-kill");
  assert.equal(m.text("out-meta"), "12m · :8001 · No se pudo");
  assert.equal(m.text("out-kill"), "Matar");
});

test("S7: nothing printed yet, and an output that can't be read, are said", async () => {
  const quiet = await openOutput({}, (w) => (w.output = ""));
  assert.equal(quiet.m.text("out-body"), "Todavía no ha impreso nada");
  const pipe = await openOutput({}, (w) => (w.stdout = "p10\nf1\ntPIPE\nn->0x1\n"));
  assert.equal(pipe.m.text("out-body"), "La salida de este proceso no se puede leer");
  assert.equal(pipe.w.tails(), 0);
  const gone = await openOutput({}, (w) => (w.output = null));
  assert.equal(gone.m.text("out-body"), "La salida de este proceso no se puede leer");
});

test("S7: Esc and its X close it", async () => {
  const { w, m } = await openOutput();
  m.key("a");
  assert.deepEqual(w.closed, []);
  m.key("escape");
  await m.click("out-close");
  assert.deepEqual(w.closed, ["ov-1", "ov-1"]);
});

test("S7: in a check the modal's copy runs nothing", async () => {
  const w = await start({ storage: OPEN() });
  await w.click("proc-10");
  w.check = true;
  const execs = w.execs.length;
  const m = await w.modal();
  assert.equal(w.execs.length, execs);
  assert.equal(m.text("out-command"), "npm run dev");
});
