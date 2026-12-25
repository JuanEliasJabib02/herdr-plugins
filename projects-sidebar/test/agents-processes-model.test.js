// Each agent's background processes in the Agents list
// (projects-agents/processes-model.js, agent-processes D1–D8): which of ps's
// processes are an agent's commands, their names and ports, the kill, and
// what was left open. exec is injected: nothing here reaches a real process.
// The mod can't import another mod's files, so its copies (lsof's read,
// which foreground is Claude) are held to the originals here.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PS_ARGV, LSOF_ARGV, OPEN_KEY, OPEN_MAX, CONFIRM_MS, KILL_MS,
  parseLsofListen, claudePids, etimeSeconds, parsePs, commandName, processesOf, scanProcesses, killProcess,
  keyOf, armed, drawnKey, tip, parseOpen, toggleOpen, openAll, toggleAll, onlyBusy,
} from "../mods/projects-agents/processes-model.js";
import { LSOF_ARGV as SPOTLIGHT_LSOF_ARGV, parseLsofListen as spotlightParse } from "../../spotlight/mods/spotlight/ports.js";
import { isClaudeForeground } from "../../agent-sleep/mods/agent-sleep/rules.js";

// ── What ps says ────────────────────────────────────────────────────────────

// A real line of `ps -Awwo pid=,ppid=,pgid=,etime=,command=` (2026-12-25, the
// home folder renamed): a background command of Claude 47850.
const REAL = "67658 47850 67658       07:10 /bin/zsh -c source '/Users/demo/Library/Application Support/Orca Dev/claude-profiles/ff450523-7ae7-4716-988d-6f4605f82cba/home/shell-snapshots/snapshot-zsh-rizjooilqrnu.sh' 2>/dev/null || true && \\builtin setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL NO_BRACE_CCL NO_MAGIC_EQUAL_SUBST NO_RC_QUOTES NO_EQUALS 2>/dev/null || true && { \\builtin unalias -- 'which'; \\builtin unset -f -- 'which'; } >/dev/null 2>&1 || true && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && { { \\builtin test -x /Users/demo/.config/herdr-app/claude-accounts-profiles/ff450523-7ae7-4716-988d-6f4605f82cba/home/rm-guard/88f89c432c2401347da220e2b30c3b9e/rm && PATH=\"/bin:${PATH-}\" /Users/demo/.config/herdr-app/claude-accounts-profiles/ff450523-7ae7-4716-988d-6f4605f82cba/home/rm-guard/88f89c432c2401347da220e2b30c3b9e/rm -f >/dev/null && \\builtin test -x /bin/sh && \\builtin export PATH=/Users/demo/.config/herdr-app/claude-accounts-profiles/ff450523-7ae7-4716-988d-6f4605f82cba/home/rm-guard/88f89c432c2401347da220e2b30c3b9e\"${PATH:+:$PATH}\" && \\builtin shopt -s checkhash; } 2>/dev/null || :; } && eval 'cd /tmp && tail -f /dev/null | cat; echo \"it'\"'\"'s done\"' < /dev/null && pwd -P >| /tmp/claude-339c-cwd";
// Its children, and Claude's other ones: none has a shell snapshot.
const OTHERS = [
  "67672 67658 67658       07:10 tail -f /dev/null",
  "67673 67658 67658       07:10 cat",
  "47943 47850 47850       15:15 /opt/homebrew/bin/engram mcp --tools=agent",
  "47944 47850 47850       15:15 npm exec chrome-devtools-mcp@latest --userDataDir=/Users/demo/.config/spaces/arrecife/chrome",
  "94632 47850 47850       01:17 caffeinate -i -t 300",
  "48800 47850 48800       14:53 /bin/sh -c exec 3<&0; \"$@\" & watcher=$!; wait $watcher sh /opt/homebrew/bin/git -c core.quotePath=false",
  "47858 47850 47850       15:15 <defunct>",
];

// The line Claude Code writes around a command, `word` being eval's argument.
const shell = (word, redirect = " < /dev/null") =>
  `/bin/zsh -c source '/Users/demo/.claude/shell-snapshots/snapshot-zsh-ab12.sh' 2>/dev/null || true && \\builtin setopt NO_EXTENDED_GLOB && eval ${word}${redirect} && pwd -P >| /tmp/claude-1a2b-cwd`;
const quoted = (command) => `'${command.replaceAll("'", `'"'"'`)}'`;
const line = (pid, ppid, pgid, etime, command) => `${String(pid).padStart(5)} ${String(ppid).padStart(5)} ${String(pgid).padStart(5)} ${etime.padStart(11)} ${command}`;
const cmd = (pid, claude, etime, command) => line(pid, claude, pid, etime, shell(quoted(command)));

test("S1: a background command of an agent's Claude is its process; its children, MCP servers and the rest aren't", () => {
  const byAgent = processesOf(parsePs([REAL, ...OTHERS].join("\n")), new Map([[47850, "t13v"]]));
  assert.deepEqual([...byAgent.keys()], ["t13v"]);
  const [p, ...rest] = byAgent.get("t13v");
  assert.deepEqual(rest, []);
  assert.deepEqual({ pid: p.pid, ppid: p.ppid, seconds: p.seconds, ports: p.ports }, { pid: 67658, ppid: 47850, seconds: 430, ports: [] });
  assert.equal(p.name, "tail -f /dev/null | cat; echo \"it's done\"", "the cd is dropped and the quote un-quoted");
  assert.equal(p.command, REAL.slice(REAL.indexOf("/bin/zsh")), "the whole line, what the kill compares");
});

test("S1: another agent's command is its own, another Claude's is nobody's, and a shell that doesn't lead its group isn't one", () => {
  const table = parsePs([
    cmd(10, 100, "05:00", "npm run dev"),
    cmd(20, 200, "05:00", "pytest -x"),
    cmd(30, 300, "05:00", "sleep 1000"),
    line(40, 100, 100, "05:00", shell(quoted("hook"))),
  ].join("\n"));
  const byAgent = processesOf(table, new Map([[100, "t1"], [200, "t2"]]));
  assert.deepEqual([...byAgent].map(([a, list]) => [a, list.map((p) => p.name)]), [["t1", ["npm run dev"]], ["t2", ["pytest -x"]]]);
});

test("S1: a command under 10 s old isn't shown, and an agent's are listed oldest first", () => {
  const table = parsePs([cmd(10, 100, "00:09", "git status"), cmd(20, 100, "00:10", "newer"), cmd(30, 100, "1:00:00", "older")].join("\n"));
  assert.deepEqual(processesOf(table, new Map([[100, "t1"]])).get("t1").map((p) => p.name), ["older", "newer"]);
  assert.equal(processesOf(parsePs(cmd(10, 100, "00:09", "git status")), new Map([[100, "t1"]])).size, 0);
});

test("S1: how long it has run, from etime in every form", () => {
  assert.equal(etimeSeconds("05:03"), 303);
  assert.equal(etimeSeconds("1:02:03"), 3723);
  assert.equal(etimeSeconds("01:02:03"), 3723);
  assert.equal(etimeSeconds("2-00:54:32"), 2 * 86400 + 54 * 60 + 32);
  assert.equal(etimeSeconds("02-01:03:24"), 2 * 86400 + 3600 + 3 * 60 + 24);
  for (const bad of ["", "-", "12", "a:b", undefined]) assert.equal(etimeSeconds(bad), null, String(bad));
});

test("S1: a command's name is eval's quoted word, whatever quotes it and whatever redirect follows", () => {
  const cases = [
    [shell(quoted("npm run test -- --watch")), "npm run test -- --watch"],
    [shell(quoted("echo 'a b' 'c'"), " \\< /dev/null"), "echo 'a b' 'c'"],
    [shell(quoted("sleep 30"), ""), "sleep 30"],
    [shell("sleep\\ 30"), "sleep 30"],
    [shell("ls"), "ls"],
    [shell("\"echo \\\"hi\\\" \\$HOME\""), "echo \"hi\" $HOME"],
    // ps writes a newline as \012 and a tab as \011.
    [shell(quoted("for i in 1 2; do\\012\\011sleep 5\\012done")), "for i in 1 2; do sleep 5 done"],
    [shell(quoted("cd /repos/app && uvicorn main:app --port 8001")), "uvicorn main:app --port 8001"],
    [shell(quoted("cd \"/Users/demo/My Repo\" && npm start")), "npm start"],
    [shell(quoted("cd '/Users/demo/My Repo' &&\\012npm start")), "npm start"],
    [shell(quoted("cd /a && cd b && make")), "cd b && make"],
    [shell(quoted("cd /repos/app")), "cd /repos/app"],
    [shell(quoted("cdk deploy && echo ok")), "cdk deploy && echo ok"],
    [shell(quoted("echo eval 'x'")), "echo eval 'x'"],
  ];
  for (const [command, name] of cases) assert.equal(commandName(command), name, command);
});

test("S1: a line it can't read keeps its process, named \"comando\"", () => {
  const broken = [
    "/bin/zsh -c source '/Users/demo/.claude/shell-snapshots/snapshot-zsh-ab12.sh' && eval 'unterminated",
    "/bin/zsh -c source '/Users/demo/.claude/shell-snapshots/snapshot-zsh-ab12.sh' && run",
    shell("''"),
  ];
  for (const command of broken) assert.equal(commandName(command), "comando", command);
  assert.equal(processesOf(parsePs(line(10, 100, 10, "05:00", broken[0])), new Map([[100, "t1"]])).get("t1")[0].name, "comando");
});

test("S1: the tooltip is the whole command up to 400 characters", () => {
  assert.equal(tip("npm start"), "npm start");
  assert.equal(tip("x".repeat(400)), "x".repeat(400));
  assert.equal(tip("x".repeat(401)), `${"x".repeat(399)}…`);
});

// ── Whose Claude is which (D2) ──────────────────────────────────────────────

const FOREGROUNDS = [
  { pid: 11, name: "claude", argv: ["/Users/demo/.local/bin/claude"] },
  { pid: 12, name: "claude.exe" },
  // The native installer's: the OS names it after its version.
  { pid: 13, name: "2.1.326", argv: ["/Users/demo/.local/bin/claude", "--resume"] },
  { pid: 14, name: "zsh", argv: ["/bin/zsh", "-l"] },
  { pid: 15, name: "node", argv: ["node", "/x/claude-helper"] },
  { pid: 16, name: "claudette", argv: ["claudette"] },
  null,
];

test("S1: an agent's Claude is its terminal's foreground, by name or argv, as agent-sleep reads it", () => {
  for (const foreground of FOREGROUNDS) {
    const got = claudePids([{ address: "t1" }], [{ address: "t1", foreground }]);
    assert.deepEqual([...got], isClaudeForeground(foreground) ? [[foreground.pid, "t1"]] : [], JSON.stringify(foreground));
  }
});

test("S1: no processes for a terminal that isn't a listed agent's, is on another machine, or says no pid", () => {
  const claude = (pid) => ({ pid, name: "claude" });
  const agents = [{ address: "t1" }, { address: "vps/t2" }, { address: "t3" }, { address: "t4" }];
  const terminals = [
    { address: "t1", foreground: claude(21) },
    { address: "vps/t2", foreground: claude(22) },
    { address: "t3" },
    { address: "t4", foreground: { name: "claude" } },
    { address: "t9", foreground: claude(29) },
  ];
  assert.deepEqual([...claudePids(agents, terminals)], [[21, "t1"]]);
});

// ── Ports (D3) ──────────────────────────────────────────────────────────────

// An exec that answers ps with `ps` (text, or a function of the call) and
// lsof with `lsof`, and records every call.
function fakeExec({ ps = "", lsof = "", lsofCode = lsof ? 0 : 1, psCode = 0, kill = () => ({ code: 0, stdout: "", stderr: "" }) } = {}) {
  const calls = [];
  const exec = async (file, args) => {
    calls.push([file, ...args]);
    if (file === PS_ARGV[0]) return { code: psCode, stdout: typeof ps === "function" ? ps() : ps, stderr: "" };
    if (file === LSOF_ARGV[0]) return { code: lsofCode, stdout: lsof, stderr: "" };
    if (file === "/bin/kill") return kill(args);
    throw new Error(`unexpected exec: ${file}`);
  };
  return { exec, calls };
}
const listener = (pid, ...ports) => [`p${pid}`, "cnode", ...ports.flatMap((p, i) => [`f${i}`, `n*:${p}`])].join("\n");

test("S1: ps is asked for the whole list in UTF-8, so a command keeps its accents", () => {
  assert.deepEqual(PS_ARGV, ["/usr/bin/env", "LC_ALL=en_US.UTF-8", "ps", "-Awwo", "pid=,ppid=,pgid=,etime=,command="]);
});

test("S1: a port held by a grandchild is its command's, and a stranger's isn't anyone's", async () => {
  const ps = [
    cmd(10, 100, "05:00", "npm run dev"),
    line(11, 10, 10, "05:00", "npm run dev"),
    line(12, 11, 10, "05:00", "node vite"),
    cmd(20, 100, "04:00", "sleep 1000"),
    line(90, 1, 90, "05:00", "postgres"),
  ].join("\n");
  const { exec, calls } = fakeExec({ ps, lsof: [listener(12, 8001, 5173), listener(12, 8001), listener(90, 5432)].join("\n") });
  const byAgent = await scanProcesses({ owners: new Map([[100, "t1"]]), exec });
  assert.deepEqual(byAgent.get("t1").map((p) => [p.name, p.ports]), [["npm run dev", [5173, 8001]], ["sleep 1000", []]]);
  assert.deepEqual(calls, [PS_ARGV, LSOF_ARGV]);
});

test("S1: without a process, lsof isn't run; without a Claude, ps isn't either", async () => {
  const quiet = fakeExec({ ps: cmd(10, 100, "00:02", "ls") });
  assert.equal((await scanProcesses({ owners: new Map([[100, "t1"]]), exec: quiet.exec })).size, 0);
  assert.deepEqual(quiet.calls, [PS_ARGV]);
  const none = fakeExec();
  assert.equal((await scanProcesses({ owners: new Map(), exec: none.exec })).size, 0);
  assert.deepEqual(none.calls, []);
});

test("S1: a failed ps read says nothing (the last one is kept); a failed lsof keeps the last ports", async () => {
  const owners = new Map([[100, "t1"]]);
  const ps = cmd(10, 100, "05:00", "npm run dev");
  assert.equal(await scanProcesses({ owners, exec: fakeExec({ ps, psCode: 1 }).exec }), null);
  assert.equal(await scanProcesses({ owners, exec: async () => { throw new Error("timeout"); } }), null);
  const last = await scanProcesses({ owners, exec: fakeExec({ ps, lsof: listener(10, 3000) }).exec });
  const next = await scanProcesses({ owners, exec: fakeExec({ ps, lsofCode: 2 }).exec, last });
  assert.deepEqual(next.get("t1")[0].ports, [3000]);
  const silent = await scanProcesses({ owners, exec: fakeExec({ ps }).exec, last });
  assert.deepEqual(silent.get("t1")[0].ports, [], "lsof exits 1 when nothing listens: no ports");
});

test("S1: lsof is read as spotlight reads it (a copy, held to it)", () => {
  assert.deepEqual(LSOF_ARGV, SPOTLIGHT_LSOF_ARGV);
  assert.equal(parseLsofListen.toString(), spotlightParse.toString());
});

test("S1: what is drawn changes with a process, its name, its time as shown or its ports, not with the seconds", () => {
  const age = (p) => `${Math.floor(p.seconds / 60)}m`;
  const p = (over) => ({ pid: 10, name: "npm run dev", seconds: 300, ports: [3000], ...over });
  const key = (over) => drawnKey(new Map([["t1", [p(over)]]]), age);
  assert.equal(key({ seconds: 305 }), key({}));
  for (const over of [{ seconds: 360 }, { ports: [] }, { name: "x" }, { pid: 11 }]) assert.notEqual(key(over), key({}), JSON.stringify(over));
  assert.notEqual(drawnKey(new Map(), age), key({}));
});

// ── Matar (D4) ──────────────────────────────────────────────────────────────

const LINE = shell(quoted("npm run dev"));
const PROC = { pid: 10, ppid: 100, command: LINE, name: "npm run dev" };
const alive = line(10, 100, 10, "05:00", LINE);

test("S2: the second click must be on the same process within 4 s", () => {
  const asked = { key: keyOf(PROC), at: 1000 };
  assert.equal(CONFIRM_MS, 4000);
  assert.equal(armed(asked, PROC, 1000), true);
  assert.equal(armed(asked, PROC, 4999), true);
  assert.equal(armed(asked, PROC, 5000), false);
  assert.equal(armed(asked, { ...PROC, pid: 11 }, 1500), false);
  assert.equal(armed(asked, { ...PROC, command: "another" }, 1500), false, "the pid changed hands");
  assert.equal(armed(null, PROC, 1500), false);
});

// Runs killProcess against a ps that reads each of `reads` in turn (the last
// one again after that) → what it answered, the signals sent and the waits.
async function kill(reads, { proc = PROC, ...over } = {}) {
  let i = 0;
  const { exec, calls } = fakeExec({ ps: () => reads[Math.min(i++, reads.length - 1)], ...over });
  const waits = [];
  const outcome = await killProcess(proc, { exec, wait: async (ms) => waits.push(ms) });
  return { outcome, signals: calls.filter((c) => c[0] === "/bin/kill").map((c) => c.slice(1)), waits };
}
const gone = line(999, 1, 999, "05:00", "other");
const TERM = (pgid) => ["-TERM", "--", `-${pgid}`];
const KILL = (pgid) => ["-KILL", "--", `-${pgid}`];

test("S2: it is TERMed as a group, and left at that when it is gone 3 s later", async () => {
  assert.equal(KILL_MS, 3000);
  assert.deepEqual(await kill([alive, gone]), { outcome: "killed", signals: [["-TERM", "--", "-10"]], waits: [3000] });
});

test("S2: still there 3 s later, it is KILLed", async () => {
  assert.deepEqual(await kill([alive]), { outcome: "killed", signals: [["-TERM", "--", "-10"], ["-KILL", "--", "-10"]], waits: [3000] });
});

test("S2: its shell ended but a child ignored TERM: the group is KILLed; one that isn't the child any more is not", async () => {
  const child = line(11, 10, 10, "05:00", "stubborn");
  const orphan = line(11, 1, 10, "05:03", "stubborn");
  assert.deepEqual((await kill([`${alive}\n${child}`, orphan])).signals, [["-TERM", "--", "-10"], ["-KILL", "--", "-10"]]);
  assert.deepEqual((await kill([`${alive}\n${child}`, line(11, 1, 11, "00:01", "someone else")])).signals, [["-TERM", "--", "-10"]]);
});

test("S2: a kill is refused when the pid changed hands: nothing is signalled", async () => {
  const others = [
    gone,
    line(10, 55, 10, "05:00", LINE),
    line(10, 100, 100, "05:00", LINE),
    line(10, 100, 10, "05:00", shell(quoted("rm -rf build"))),
  ];
  for (const now of others) assert.deepEqual(await kill([now]), { outcome: "changed", signals: [], waits: [] }, now);
  const moved = line(10, 100, 100, "00:01", "someone else");
  assert.deepEqual((await kill([alive, moved])).signals, [TERM(10)], "nor KILLed when the pid left the group after TERM");
});

test("S2: once its Claude has gone its parent is 1: still the process drawn", async () => {
  assert.deepEqual(await kill([line(10, 1, 10, "05:00", LINE), gone]), { outcome: "killed", signals: [TERM(10)], waits: [3000] });
});

test("S2: a group counts whatever its processes are called now, and with what was forked since TERM", async () => {
  const retitled = line(10, 100, 10, "05:03", "retitled");
  assert.deepEqual((await kill([alive, retitled])).signals, [TERM(10), KILL(10)]);
  const child = line(11, 10, 10, "05:00", "node");
  const zombie = line(11, 1, 10, "05:03", "<defunct>");
  const late = line(12, 1, 10, "00:01", "forked late");
  assert.deepEqual((await kill([`${alive}\n${child}`, `${zombie}\n${late}`])).signals, [TERM(10), KILL(10)]);
});

test("S2: a group with nothing but zombies left has ended", async () => {
  const zombie = line(10, 100, 10, "05:03", "<defunct>");
  assert.deepEqual(await kill([alive, zombie]), { outcome: "killed", signals: [TERM(10)], waits: [3000] });
});

// The shell's `timeout` leads a group of its own (20, a child in it), and so
// does a grandchild of that (30). 31 joined claude's group; 40 is another of
// claude's commands, 50 nobody's.
const CLAUDE = line(100, 1, 90, "01:00:00", "claude");
const TREE = [
  CLAUDE,
  alive,
  line(20, 10, 20, "05:00", "timeout 600 server"),
  line(21, 20, 20, "05:00", "server"),
  line(30, 21, 30, "05:00", "detached"),
  line(31, 10, 90, "05:00", "in claude's group"),
  line(40, 100, 40, "05:00", "another command"),
  line(50, 1, 50, "05:00", "a stranger"),
].join("\n");

test("S2: every group led by one of the shell's descendants is signalled with its own, TERM then KILL, and no other", async () => {
  assert.deepEqual(await kill([TREE]), { outcome: "killed", signals: [TERM(10), TERM(20), TERM(30), KILL(10), KILL(20), KILL(30)], waits: [3000] });
});

test("S2: what is left in a descendant's group is left: only it is KILLed, and a KILL it refuses fails", async () => {
  const left = line(21, 1, 20, "05:03", "server");
  assert.deepEqual(await kill([TREE, left]), { outcome: "killed", signals: [TERM(10), TERM(20), TERM(30), KILL(20)], waits: [3000] });
  const refuse = (args) => (args[0] === "-KILL" ? { code: 1 } : { code: 0 });
  assert.equal((await kill([TREE, left], { kill: refuse })).outcome, "failed");
});

test("S2: a shell that changed hands takes its descendants' groups out of reach too", async () => {
  const other = TREE.replace(alive, line(10, 55, 10, "05:00", LINE));
  assert.deepEqual(await kill([other]), { outcome: "changed", signals: [], waits: [] });
});

test("S2: a pid that isn't above 1 is never signalled", async () => {
  for (const pid of [1, 0, -5, NaN, undefined]) {
    const r = await kill([line(1, 100, 1, "05:00", LINE)], { proc: { ...PROC, pid } });
    assert.deepEqual([r.outcome, r.signals], ["failed", []], String(pid));
  }
});

test("S2: it fails when ps can't be read or kill refuses and the process is still there; one that had just ended is killed", async () => {
  const refuse = () => ({ code: 1, stdout: "", stderr: "kill: Operation not permitted" });
  assert.deepEqual((await kill([alive], { psCode: 1 })).signals, []);
  assert.equal((await kill([alive], { psCode: 1 })).outcome, "failed");
  assert.equal((await kill([alive], { kill: refuse })).outcome, "failed");
  assert.equal((await kill([alive, gone], { kill: refuse })).outcome, "killed");
  assert.equal((await kill([alive], { kill: (args) => (args[0] === "-KILL" ? refuse() : { code: 0 }) })).outcome, "failed");
  assert.equal((await kill([alive], { kill: () => { throw new Error("spawn"); } })).outcome, "failed");
});

// ── The filter, and what is open ────────────────────────────────────────────

const row = (name) => ({ kind: "row", row: { address: name } });
const folder = (project, ...names) => ({ kind: "project", project, rows: names.map((n, i) => ({ row: { address: n }, last: i === names.length - 1, title: false })) });

test("S3: the filter leaves the rows and folders with processes, each tree line closing on what is drawn", () => {
  const items = [row("a"), folder("P", "b", "c", "d"), row("e"), folder("Q", "f", "g")];
  const busy = (r) => ["b", "c", "e"].includes(r.address);
  assert.deepEqual(onlyBusy(items, busy), [
    { kind: "project", project: "P", size: 3, rows: [{ row: { address: "b" }, last: false, title: false }, { row: { address: "c" }, last: true, title: false }] },
    row("e"),
  ]);
  assert.equal(items[1].rows.length, 3, "the items given are left as they were");
});

test("S4: with any agent's open, the button closes all; with none, it opens all", () => {
  assert.deepEqual(toggleAll(["t1"], ["t1", "t2"]), []);
  assert.deepEqual(toggleAll(["t1", "t9"], ["t1", "t2"]), []);
  assert.deepEqual(toggleAll([], ["t1", "t2"]), ["t1", "t2"]);
  // One left open whose processes ended counts as closed, and is kept.
  assert.deepEqual(toggleAll(["t9"], ["t1", "t2"]), ["t9", "t1", "t2"]);
});

test("S3: turning the filter on opens all, keeping what was open", () => {
  assert.deepEqual(openAll(["t9", "t1"], ["t1", "t2"]), ["t9", "t1", "t2"]);
});

test("S5: everything starts closed; what was left open is read back, and anything unreadable counts as empty", () => {
  assert.equal(OPEN_KEY, "procs.open");
  for (const text of [null, undefined, "", "{", "{}", "3", "\"t1\"", "null"]) assert.deepEqual(parseOpen(text), [], String(text));
  assert.deepEqual(parseOpen("[\"t1\",5,null,\"t2\"]"), ["t1", "t2"]);
});

test("S5: a click opens and closes an agent's; the list keeps the last 200", () => {
  assert.deepEqual(toggleOpen([], "t1"), ["t1"]);
  assert.deepEqual(toggleOpen(["t1", "t2"], "t1"), ["t2"]);
  assert.equal(OPEN_MAX, 200);
  const many = Array.from({ length: 200 }, (_, i) => `t${i}`);
  assert.deepEqual(toggleOpen(many, "new"), [...many.slice(1), "new"]);
  assert.equal(openAll(many, ["a", "b"]).length, 200);
  assert.equal(parseOpen(JSON.stringify([...many, "x"])).length, 200);
  assert.equal(parseOpen(JSON.stringify([...many, "x"])).at(-1), "x");
});
