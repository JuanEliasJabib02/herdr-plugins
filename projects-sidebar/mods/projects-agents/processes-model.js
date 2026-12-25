// Each agent's background processes in the Agents list: which of ps's
// processes are the commands an agent's Claude runs, their names and ports,
// what each is printing (the modal a click opens), Matar, the header's filter
// and which agents were left open. Pure: ps, lsof, tail and kill are reached
// only through an injected `exec(file, args) → { code, stdout, stderr }` (the
// shape of Herdr's exec), so this plugin's suite tests it without Herdr and
// without a process.

// The whole machine's processes, one line each. Herdr's exec takes no env, so
// the locale rides in the argv: without a UTF-8 one, ps writes "é" as M-CM-).
export const PS_ARGV = ["/usr/bin/env", "LC_ALL=en_US.UTF-8", "ps", "-Awwo", "pid=,ppid=,pgid=,etime=,command="];

// ── lsof, as spotlight reads it ─────────────────────────────────────────────
// A mod can't import another mod's files: LSOF_ARGV and parseLsofListen are
// copies of spotlight/mods/spotlight/ports.js, held to it by a test.

// Every TCP listener on the machine, one field per line: `p<pid>`,
// `c<command>`, then `f<fd>` + `n<address:port>` per socket.
export const LSOF_ARGV = ["lsof", "-nP", "-iTCP", "-sTCP:LISTEN", "-F", "pcn"];

// `lsof -F pcn` output → [{ pid, command, port }], one entry per pid and
// port (an IPv4 and an IPv6 socket on one port fold into one), in the order
// lsof listed them. Names without a numeric port are skipped.
export function parseLsofListen(text) {
  const out = [];
  const seen = new Set();
  let pid = null;
  let command = "";
  for (const line of String(text ?? "").split("\n")) {
    const field = line[0];
    const value = line.slice(1).trim();
    if (field === "p") {
      pid = Number.parseInt(value, 10);
      command = "";
      if (!Number.isInteger(pid)) pid = null;
    } else if (field === "c") {
      command = value;
    } else if (field === "n" && pid !== null) {
      const m = /:(\d+)$/.exec(value);
      if (!m) continue;
      const port = Number(m[1]);
      const key = `${pid}:${port}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ pid, command, port });
    }
  }
  return out;
}

// ── Whose Claude is which ───────────────────────────────────────────────────

// Claude by the foreground's name or, since the native installer's process is
// named after its version, by argv[0] (agent-sleep's rules.js, held to it by
// a test).
const isClaude = (f) =>
  f?.name === "claude" || f?.name === "claude.exe" || /(^|[\\/])claude(\.(exe|cmd|bat|ps1))?$/i.test(f?.argv?.[0] ?? "");

// Claude's pid → the agent's address, for the agents of this machine (an
// address with a `/` is another's). `foreground` isn't promised by
// herdr.d.ts: an agent without it has no processes.
export function claudePids(agents, terminals) {
  const listed = new Set(agents.map((a) => a.address).filter((address) => !address.includes("/")));
  const out = new Map();
  for (const t of terminals) {
    const f = t?.foreground;
    if (listed.has(t?.address) && isClaude(f) && Number.isInteger(f.pid) && f.pid > 1) out.set(f.pid, t.address);
  }
  return out;
}

// ── ps ──────────────────────────────────────────────────────────────────────

// ps's elapsed time, [[dd-]hh:]mm:ss, in seconds; null when it isn't one.
export function etimeSeconds(etime) {
  const m = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime ?? "");
  if (!m) return null;
  const [days, hours, minutes, seconds] = m.slice(1).map((n) => Number(n ?? 0));
  return ((days * 24 + hours) * 60 + minutes) * 60 + seconds;
}

export function parsePs(text) {
  const out = [];
  for (const line of String(text ?? "").split("\n")) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line);
    const seconds = m && etimeSeconds(m[4]);
    if (!m || seconds === null) continue;
    out.push({ pid: Number(m[1]), ppid: Number(m[2]), pgid: Number(m[3]), seconds, command: m[5] });
  }
  return out;
}

// The process table, or null when ps can't be read.
async function psTable(exec) {
  let r;
  try {
    r = await exec(PS_ARGV[0], PS_ARGV.slice(1));
  } catch {
    return null;
  }
  return r?.code === 0 ? parsePs(r.stdout) : null;
}

// ── A command's name ────────────────────────────────────────────────────────

// The shell word of `text` that starts at `from` (spaces before it skipped),
// its quotes and backslashes undone: { word, end }, or null when there is
// none or a quote never closes.
function shellWord(text, from) {
  let i = from;
  while (text[i] === " ") i++;
  const start = i;
  let word = "";
  while (i < text.length && !/[\s<>|&;()]/.test(text[i])) {
    const quote = text[i];
    if (quote === "'") {
      const end = text.indexOf("'", i + 1);
      if (end < 0) return null;
      word += text.slice(i + 1, end);
      i = end + 1;
    } else if (quote === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) {
        if (text[i] === "\\" && '"\\$`'.includes(text[i + 1])) i++;
        word += text[i];
      }
      if (i >= text.length) return null;
      i++;
    } else {
      if (quote === "\\") i++;
      word += text[i] ?? "";
      i++;
    }
  }
  return i > start ? { word, end: i } : null;
}

const SNAPSHOTS = "/shell-snapshots/";
const UNREADABLE = "comando";

// What the agent asked to run, on one line: the word after the first `eval`
// that follows the shell snapshot (the redirect after it varies), without the
// `cd <dir> && ` in front of it.
export function commandName(line) {
  // ps writes a command line's tabs and newlines as \011, \012 and \015.
  const text = line.replace(/\\01[125]/g, "\n");
  const rest = text.slice(text.indexOf(SNAPSHOTS));
  const at = /\seval /.exec(rest);
  let command = (at && shellWord(rest, at.index + at[0].length)?.word) || "";
  command = command.trim();
  if (command.startsWith("cd ")) {
    const dir = shellWord(command, 3);
    const then = dir && /^\s*&&\s*/.exec(command.slice(dir.end));
    const after = then ? command.slice(dir.end + then[0].length) : "";
    if (after) command = after;
  }
  return command.replace(/\s+/g, " ").trim() || UNREADABLE;
}

// What the row's tooltip says: the whole command, up to 400 characters.
export const tip = (name) => (name.length > 400 ? `${name.slice(0, 399)}…` : name);

// How long, as the list says it: "<1m", "12m", "3h", "2d".
export function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

// How long a process has run, and the line under its command: that and its ports.
export const age = (p) => duration(p.seconds * 1000);
export const metaOf = (p) => [age(p), p.ports.map((port) => `:${port}`).join(" ")].filter(Boolean).join(" \u00b7 ");

// ── An agent's processes ────────────────────────────────────────────────────

// A command under this age isn't shown: the agent's quick ones would flicker.
const MIN_SECONDS = 10;

export const keyOf = (p) => `${p.pid} ${p.command}`;

// Claude Code runs each command as a shell that reads its shell snapshot and
// leads a process group of its own; its MCP servers and the rest don't.
const isCommand = (r) => r.pgid === r.pid && r.command.includes(SNAPSHOTS);

// address → its processes, the oldest first, from ps's table and claudePids.
export function processesOf(table, owners) {
  const out = new Map();
  for (const r of table) {
    const address = owners.get(r.ppid);
    if (address === undefined || !isCommand(r) || r.seconds < MIN_SECONDS) continue;
    if (!out.has(address)) out.set(address, []);
    out.get(address).push({ pid: r.pid, ppid: r.ppid, command: r.command, name: commandName(r.command), seconds: r.seconds, ports: [] });
  }
  for (const list of out.values()) list.sort((a, b) => b.seconds - a.seconds || a.pid - b.pid);
  return out;
}

// pid → it and every process under it, by the parents of one table.
function treeOf(table) {
  const children = new Map();
  for (const r of table) {
    if (!children.has(r.ppid)) children.set(r.ppid, []);
    children.get(r.ppid).push(r.pid);
  }
  return (root) => {
    // A Set's iteration reaches what is added while it runs, each pid once.
    const tree = new Set([root]);
    for (const pid of tree) for (const child of children.get(pid) ?? []) tree.add(child);
    return tree;
  };
}

// pid → the ports the tree under it listens on, ascending.
function treePorts(table, listeners) {
  const under = treeOf(table);
  return (root) => {
    const tree = under(root);
    return [...new Set(listeners.filter((l) => tree.has(l.pid)).map((l) => l.port))].sort((a, b) => a - b);
  };
}

// Every listener, or null when lsof can't say. It exits 1 when there are none.
async function listening(exec) {
  let r;
  try {
    r = await exec(LSOF_ARGV[0], LSOF_ARGV.slice(1));
  } catch {
    return null;
  }
  return r?.code === 0 || r?.code === 1 ? parseLsofListen(r.stdout) : null;
}

// One read of the whole list: processesOf with their ports, or null when ps
// can't be read (the last read stands). lsof runs only when there is a
// process; when it can't say, each keeps the ports `last` had.
export async function scanProcesses({ owners, exec, last = new Map() }) {
  if (!owners.size) return new Map();
  const table = await psTable(exec);
  if (!table) return null;
  const found = processesOf(table, owners);
  if (!found.size) return found;
  const listeners = await listening(exec);
  const portsOf = listeners && treePorts(table, listeners);
  const before = new Map([...last.values()].flat().map((p) => [keyOf(p), p.ports]));
  for (const p of [...found.values()].flat()) p.ports = portsOf ? portsOf(p.pid) : before.get(keyOf(p)) ?? [];
  return found;
}

// What the list draws of a read, `age` being how it says a process's time:
// two reads with the same key look the same.
export const drawnKey = (processes, age) =>
  JSON.stringify([...processes].sort(([a], [b]) => a.localeCompare(b)).map(([address, list]) => [address, list.map((p) => [p.pid, p.name, age(p), p.ports])]));

// ── What a process prints ───────────────────────────────────────────────────

// The command's shell writes its stdout and stderr to a file of Claude Code's
// own. Only lsof says which: never the command's text. In UTF-8, or it writes
// a path's "é" as \xc3\xa9.
export const outputArgv = (pid) => ["/usr/bin/env", "LC_ALL=en_US.UTF-8", "lsof", "-a", "-p", String(pid), "-d", "1", "-F", "ftn"];

// `lsof -F ftn` output → the path of fd 1 when it is a regular file, else null.
export function parseOutputFile(text) {
  let fd = null;
  let type = null;
  for (const line of String(text ?? "").split("\n")) {
    const value = line.slice(1);
    if (line[0] === "f") {
      fd = value;
      type = null;
    } else if (line[0] === "t") type = value;
    else if (line[0] === "n" && fd === "1" && type === "REG") return value;
  }
  return null;
}

// That path, null when there is none to read, undefined when lsof can't be
// asked. It exits 1 when it finds nothing.
async function outputPath(pid, exec) {
  const [file, ...args] = outputArgv(pid);
  let r;
  try {
    r = await exec(file, args);
  } catch {
    return undefined;
  }
  return r?.code === 0 || r?.code === 1 ? parseOutputFile(r.stdout) : undefined;
}

// How much of the end of the file is read, and how many of its lines are shown.
export const TAIL_BYTES = 65536;
export const OUTPUT_LINES = 1000;

// Terminal escape sequences: CSI; OSC and the other strings, up to their
// terminator (never past their line); and the rest, ESC with its final byte.
const ESCAPES = /\x1b(?:\[[0-?]*[ -\/]*[@-~]?|[\]PX^_][^\x07\x1b\n]*(?:\x07|\x1b\\)?|[ -\/]*[0-~])?/g;
// Every control character but tab, newline and carriage return.
const CONTROLS = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g;

const bytes = (text) => {
  let n = 0;
  for (const c of text) {
    const code = c.codePointAt(0);
    n += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return n;
};

// Tabs as the spaces to the next column of 8.
const untab = (line) => line.split("\t").reduce((out, part) => `${out}${" ".repeat(8 - (out.length % 8))}${part}`);

// What tail read → the lines to show. A read that filled TAIL_BYTES was cut:
// the partial line it starts with goes, unless it is all there is.
export function cleanOutput(text) {
  let all = String(text ?? "");
  if (bytes(all) >= TAIL_BYTES) {
    const end = all.indexOf("\n");
    if (end >= 0 && end < all.length - 1) all = all.slice(end + 1);
  }
  const lines = all
    .replace(ESCAPES, "")
    .replace(CONTROLS, "")
    .split("\n")
    // A line rewritten with \r shows its last text.
    .map((line) => untab(line.split("\r").filter(Boolean).at(-1) ?? ""));
  while (lines.length && !lines.at(-1)) lines.pop();
  return lines.slice(-OUTPUT_LINES);
}

// The end of the file as lines, or null when it can't be read.
async function readOutput(path, exec) {
  let r;
  try {
    r = await exec("tail", ["-c", String(TAIL_BYTES), path]);
  } catch {
    return null;
  }
  return r?.code === 0 ? cleanOutput(r.stdout) : null;
}

// What the open modal knows of a process: `path` is undefined until lsof
// answers and null when there is no file to read; `lines` null until read.
export const newOutput = (p) => ({ p, path: undefined, lines: null, ended: false, unreadable: false });

// The shell drawn, still running in `table`: its pid, leading its group, its
// command line. Its parent isn't part of that: it is 1 once its Claude is gone.
const running = (table, p) => table.find((r) => r.pid === p.pid && r.pgid === p.pid && r.command === p.command);

// One read of the modal: whether `seen.p` is still running, with its time and,
// when asked, its ports, where its output is (looked up once, and only while it
// is running) and the end of it, read after ps so an ended process's last read
// has all it printed. A ps that can't be read leaves `seen` as it was.
export async function followOutput(seen, { exec, ports }) {
  const table = await psTable(exec);
  if (!table) return seen;
  const now = running(table, seen.p);
  const listeners = now && ports ? await listening(exec) : null;
  const p = now ? { ...seen.p, seconds: now.seconds, ports: listeners ? treePorts(table, listeners)(now.pid) : seen.p.ports } : seen.p;
  let { path, lines } = seen;
  if (path === undefined) path = now ? await outputPath(p.pid, exec) : null;
  if (path) lines = (await readOutput(path, exec)) ?? lines;
  return { p, path, lines, ended: !now, unreadable: path === null || (Boolean(path) && lines === null) };
}

// Whether a scroll area (a ScrollHandle) shows the end of its content, as of
// its last layout.
export const atEnd = (scroll) => scroll.offset().y + scroll.viewport_size().height >= scroll.content_size().height - 1;

// Whether the view still follows the end, after `was` ({ on, layout } of the
// last read). The person stops it by scrolling up: off the end with the zoom
// and the height as they were. Off the end with either changed, the window
// moved under the view (a zoom keeps the offset in the screen's px), and it
// keeps what it had.
export function following(was, scroll, zoom) {
  const layout = `${zoom} ${scroll.viewport_size().height}`;
  return { layout, on: atEnd(scroll) || (layout !== was.layout && was.on) };
}

// The modal's size at zoom 1: about 760 x 520, never larger than the window
// (`viewport`, in zoomed px; null when unknown) less the margin around a dialog.
const MODAL = { width: 760, height: 520 };
const AROUND = 48;

export function modalSize(viewport, zoom) {
  const fit = (side) => (viewport?.[side] > 0 ? Math.min(MODAL[side], Math.floor(viewport[side] / zoom) - AROUND) : MODAL[side]);
  return { width: fit("width"), height: fit("height") };
}

// ── Matar ───────────────────────────────────────────────────────────────────

// The second click must come within this.
export const CONFIRM_MS = 4000;
// How long a process has to end after TERM before KILL.
export const KILL_MS = 3000;

// Whether `asked` ({ key, at }, the first click) was on `p` a moment ago.
export const armed = (asked, p, now) => asked?.key === keyOf(p) && now - asked.at < CONFIRM_MS;

// What ps says of a process that has ended and nobody has waited for yet: it
// takes no signal.
const ZOMBIE = "<defunct>";

// TERM to the process's group and to every group led by a descendant of its
// shell (a `timeout`, a detached child), then KILL to each still there KILL_MS
// later. They are signalled only while the shell is what was drawn (pid,
// group, command line, and its parent the drawn one or 1). A group is still
// there while a process first seen in it is (so its number is nobody else's),
// and then all of it counts, whatever it is called now or was forked since.
// → "killed", "changed" (no longer that process: nothing signalled) or
// "failed".
export async function killProcess(p, { exec, wait }) {
  if (!(Number.isInteger(p.pid) && p.pid > 1)) return "failed";
  const before = await psTable(exec);
  if (!before) return "failed";
  const shell = running(before, p);
  if (!shell || (shell.ppid !== p.ppid && shell.ppid !== 1)) return "changed";
  // The shell's group first. Claude's own is led by none of these.
  const groups = [...treeOf(before)(p.pid)]
    .filter((pid) => pid > 1 && before.some((r) => r.pid === pid && r.pgid === pid))
    .map((pgid) => ({ pgid, members: new Set(before.filter((r) => r.pgid === pgid).map((r) => r.pid)) }));
  const signal = async (name, { pgid }) => {
    try {
      return (await exec("/bin/kill", [`-${name}`, "--", `-${pgid}`])).code === 0;
    } catch {
      return false;
    }
  };
  // The groups still there, or null when ps can't be read.
  const left = async () => {
    const table = await psTable(exec);
    return table && groups.filter(({ pgid, members }) => {
      const now = table.filter((r) => r.pgid === pgid);
      return now.some((r) => members.has(r.pid)) && now.some((r) => r.command !== ZOMBIE);
    });
  };
  // A kill that fails on a group that has just ended did its job.
  const ended = async () => ((await left())?.length === 0 ? "killed" : "failed");
  let sent = false;
  for (const group of groups) sent = (await signal("TERM", group)) || sent;
  if (!sent) return ended();
  await wait(KILL_MS);
  const still = await left();
  if (!still) return "failed";
  let refused = false;
  for (const group of still) refused = !(await signal("KILL", group)) || refused;
  return refused ? ended() : "killed";
}

// Matar on screen, for the row and the modal: the first click asks, the asked
// one, and the kills running and failed.
export const killState = () => ({ asked: null, killing: new Set(), failed: new Set() });

export const killLabel = (kills, p, now) => (kills.killing.has(keyOf(p)) ? "Matando\u2026" : armed(kills.asked, p, now) ? "\u00bfSeguro? Matar" : "Matar");

// The first click asks, a second one in time kills; `done` runs once the kill
// has. The kill is a task no view owns: closing the modal would otherwise cut
// it off between TERM and KILL.
export function clickKill(kills, p, { exec, cx, done = () => {} }) {
  const key = keyOf(p);
  if (kills.killing.has(key)) return;
  if (!armed(kills.asked, p, Date.now())) {
    const asked = { key, at: Date.now() };
    kills.asked = asked;
    kills.failed.delete(key);
    cx.timer.after(CONFIRM_MS, (cx) => {
      if (kills.asked !== asked) return;
      kills.asked = null;
      cx.notify();
    });
    cx.notify();
    return;
  }
  kills.asked = null;
  kills.killing.add(key);
  let settle;
  const settled = new Promise((resolve) => {
    settle = resolve;
  });
  cx.spawn(async (bg) => {
    settle(await killProcess(p, { exec, wait: (ms) => bg.sleep(ms) }).catch(() => "failed"));
  }, { owner: null });
  // Redraws once the outcome is in; goes with the view.
  cx.spawn(async (cx) => {
    const outcome = await settled;
    kills.killing.delete(key);
    if (outcome === "failed") kills.failed.add(key);
    cx.notify();
    done(cx);
  });
  cx.notify();
}

// ── The filter, and what is open ────────────────────────────────────────────

// The header's filter: of projectItems' items (order-model.js), the rows that
// are `busy` and the folders holding one, each tree line closing on the last
// row drawn. A folder's `size` is how many rows are its, drawn or not.
export function onlyBusy(items, busy) {
  return items.flatMap((item) => {
    if (item.kind === "row") return busy(item.row) ? [item] : [];
    const rows = item.rows.filter((x) => busy(x.row));
    if (!rows.length) return [];
    return [{ ...item, size: item.rows.length, rows: rows.map((x, i) => ({ ...x, last: i === rows.length - 1 })) }];
  });
}

// The addresses left open, kept in localStorage across restarts.
export const OPEN_KEY = "procs.open";
export const OPEN_MAX = 200;

export function parseOpen(text) {
  try {
    const value = JSON.parse(text);
    return Array.isArray(value) ? value.filter((x) => typeof x === "string").slice(-OPEN_MAX) : [];
  } catch {
    return [];
  }
}

export const openAll = (open, addresses) => [...open.filter((x) => !addresses.includes(x)), ...addresses].slice(-OPEN_MAX);

export const toggleOpen = (open, address) => (open.includes(address) ? open.filter((x) => x !== address) : openAll(open, [address]));

// The button beside the total: with any of `addresses` open all close, with
// none all open.
export const toggleAll = (open, addresses) => (addresses.some((a) => open.includes(a)) ? [] : openAll(open, addresses));
