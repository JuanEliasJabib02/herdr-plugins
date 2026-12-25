// The background processes as the Agents list draws them (agent-processes
// S1–S5): projects-agents/main.js driven through a fake Herdr and fake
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
    export const v_flex = k("v_flex"), h_flex = k("h_flex");`,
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
  const w = { running: [...running], storage, width, visible, check, psGate, killCode, execs: [], order: null, overlays: [], shared: new Map(Object.entries(WORKSPACES)), every: [], after: [], slept: [], stopped: 0, notifies: 0, errors: [] };
  w.reads = () => w.execs.filter((c) => c.includes("ps")).length;
  w.kills = () => w.execs.filter((c) => c[0] === "/bin/kill").map((c) => c.slice(1));
  const cx = {
    notify: () => w.notifies++,
    stop_propagation: () => w.stopped++,
    spawn: (f) => {
      Promise.resolve().then(() => f(cx)).catch((e) => w.errors.push(e));
    },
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
    settings: () => ({}),
    shared: (k) => w.shared.get(k),
    setShared: (k, v) => w.shared.set(k, v),
    setAgentOrder: (order) => (w.order = order),
    openOverlay: (spec) => w.overlays.push(spec),
    closeOverlay: () => null,
    props: () => ({}),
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
      if (file === "lsof") return ok(LISTENING);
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
