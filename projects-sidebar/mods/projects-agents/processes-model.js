// Each agent's background processes in the Agents list: which of ps's
// processes are the commands an agent's Claude runs, their names and ports,
// Matar, the header's filter and which agents were left open. Pure: ps, lsof
// and kill are reached only through an injected `exec(file, args) → { code,
// stdout, stderr }` (the shape of Herdr's exec), so this plugin's suite
// tests it without Herdr and without a process.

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

// pid → the ports the tree under it (of the same table) listens on, ascending.
function treePorts(table, listeners) {
  const children = new Map();
  for (const r of table) {
    if (!children.has(r.ppid)) children.set(r.ppid, []);
    children.get(r.ppid).push(r.pid);
  }
  return (root) => {
    // A Set's iteration reaches what is added while it runs, each pid once.
    const tree = new Set([root]);
    for (const pid of tree) for (const child of children.get(pid) ?? []) tree.add(child);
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

// ── Matar ───────────────────────────────────────────────────────────────────

// The second click must come within this.
export const CONFIRM_MS = 4000;
// How long a process has to end after TERM before KILL.
export const KILL_MS = 3000;

// Whether `asked` ({ key, at }, the first click) was on `p` a moment ago.
export const armed = (asked, p, now) => asked?.key === keyOf(p) && now - asked.at < CONFIRM_MS;

// TERM to the process's group, then KILL when any of it is still there KILL_MS
// later, its shell or a child that ignored TERM. It is signalled only while it
// is what was drawn (pid, parent, group and command line), and again only
// while a process seen in the group then is still in it: a pid can change
// hands.
// → "killed", "changed" (no longer that process: nothing signalled) or
// "failed".
export async function killProcess(p, { exec, wait }) {
  if (!(Number.isInteger(p.pid) && p.pid > 1)) return "failed";
  const same = (a, b) => a.pid === b.pid && a.pgid === b.pgid && a.command === b.command;
  const signal = async (name) => {
    try {
      return (await exec("/bin/kill", [`-${name}`, "--", `-${p.pid}`])).code === 0;
    } catch {
      return false;
    }
  };
  const before = await psTable(exec);
  if (!before) return "failed";
  if (!before.some((r) => same(r, { ...p, pgid: p.pid }) && r.ppid === p.ppid)) return "changed";
  const group = before.filter((r) => r.pgid === p.pid);
  // Whether any of the group is left, or null when ps can't be read.
  const left = async () => {
    const table = await psTable(exec);
    return table && table.some((r) => group.some((g) => same(r, g)));
  };
  // A kill that fails on a group that has just ended did its job.
  const ended = async () => ((await left()) === false ? "killed" : "failed");
  if (!(await signal("TERM"))) return ended();
  await wait(KILL_MS);
  const still = await left();
  if (still === null) return "failed";
  return !still || (await signal("KILL")) ? "killed" : ended();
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
