// What a process is printing (agent-processes S7, D9–D10), the model's side:
// where its output is (lsof's answer), what of it is shown, one read of the
// open modal and its size. exec is injected: nothing here reaches a process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PS_ARGV, LSOF_ARGV, TAIL_BYTES, OUTPUT_LINES, outputArgv, parseOutputFile, cleanOutput, newOutput, followOutput, atEnd, following, modalSize } from "../mods/projects-agents/processes-model.js";

// What `lsof -a -p 85386 -d 1 -F ftn` said of a running command's shell
// (2026-12-25, the home folder renamed).
const PATH = "/private/tmp/claude-502/-Users-demo-Software-herdr-plugins/09a0286e-b5e4-4c26-8112-fbf5d98f290f/tasks/bu5peu9uo.output";
const FILE = `p85386\nf1\ntREG\nn${PATH}\n`;

// ── Where the output is (D9) ────────────────────────────────────────────────

test("S7: lsof is asked for the shell's stdout alone, in UTF-8 so a path keeps its accents", () => {
  assert.deepEqual(outputArgv(85386), ["/usr/bin/env", "LC_ALL=en_US.UTF-8", "lsof", "-a", "-p", "85386", "-d", "1", "-F", "ftn"]);
});

test("S7: the path is stdout's when it is a regular file, and only then", () => {
  assert.equal(parseOutputFile(FILE), PATH);
  assert.equal(parseOutputFile("p10\nf1\ntREG\nn/tmp/a b/é.output\n"), "/tmp/a b/é.output");
});

test("S7: a stdout that isn't a regular file, or no answer at all, is no path", () => {
  for (const text of [
    "p10\nf1\ntCHR\nn/dev/null\n",
    "p10\nf1\ntPIPE\nn->0x9f1c\n",
    "p10\nf1\ntunix\nn->(none)\n",
    "p10\nf2\ntREG\nn/tmp/stderr.log\n",
    "p10\nf1\ntCHR\nn/dev/ttys001\nf2\ntREG\nn/tmp/stderr.log\n",
    "",
    undefined,
  ]) assert.equal(parseOutputFile(text), null, JSON.stringify(text));
});

// ── What of it is shown (D10) ───────────────────────────────────────────────

test("S7: a whole read keeps its first line; a cut one drops the partial line it starts with", () => {
  assert.equal(TAIL_BYTES, 65536);
  assert.deepEqual(cleanOutput("first\nsecond\n"), ["first", "second"]);
  // What tail gave of a longer file: TAIL_BYTES of it, starting mid-line.
  const cut = `rtial\n${"x".repeat(TAIL_BYTES - 11)}\nend\n`;
  assert.equal(cut.length, TAIL_BYTES);
  assert.deepEqual(cleanOutput(cut).map((l) => l.slice(0, 3)), ["xxx", "end"]);
});

test("S7: the cut is measured in bytes, and a cut read that is one long line is kept", () => {
  // Two bytes each: 32768 of them are a full read.
  assert.deepEqual(cleanOutput(`x\n${"é".repeat(TAIL_BYTES / 2)}\n`).map((l) => l.length), [TAIL_BYTES / 2]);
  assert.deepEqual(cleanOutput(`${"x".repeat(TAIL_BYTES - 1)}\n`).map((l) => l.length), [TAIL_BYTES - 1]);
});

test("S7: ANSI escapes and control characters are stripped, accents and emoji kept", () => {
  const cases = [
    ["\x1b[32m✓\x1b[0m listo \x1b[1;38;5;208mya\x1b[m", "✓ listo ya"],
    ["\x1b[2K\x1b[1Gcargando\x1b[?25h", "cargando"],
    ["\x1b]0;título\x07hola \x1b]8;;http://x\x1b\\enlace\x1b]8;;\x1b\\", "hola enlace"],
    ["\x1b(Bplain\x1b7\x1b=\x1bM", "plain"],
    ["a\x07b\x00c\x08d\x0ce\x7ff\x9bg", "abcdefg"],
    ["half an escape at the end \x1b[3", "half an escape at the end "],
    ["\x1b]0;never closed\nnext", "\nnext"],
    ["canción 🚀", "canción 🚀"],
  ];
  for (const [raw, shown] of cases) assert.deepEqual(cleanOutput(raw), shown.split("\n"), JSON.stringify(raw));
});

test("S7: of a line rewritten with \\r only its last text stays", () => {
  assert.deepEqual(cleanOutput("10%\r50%\r100%\ndone\n"), ["100%", "done"]);
  assert.deepEqual(cleanOutput("a\r\nb\r\n"), ["a", "b"]);
  assert.deepEqual(cleanOutput("building 50%\r"), ["building 50%"]);
  assert.deepEqual(cleanOutput("building 50%\r\x1b[K"), ["building 50%"]);
});

test("S7: tabs keep their columns, blank lines inside stay and those at the end go", () => {
  assert.deepEqual(cleanOutput("a\tb\n12345678\tc\n\nd\n\n\n"), ["a       b", "12345678        c", "", "d"]);
  for (const nothing of ["", "\n", "\n\n", "\x1b[2J", undefined]) assert.deepEqual(cleanOutput(nothing), [], JSON.stringify(nothing));
});

test("S7: only the last lines are kept", () => {
  assert.equal(OUTPUT_LINES, 1000);
  const lines = cleanOutput(Array.from({ length: 1500 }, (_, i) => `l${i}`).join("\n"));
  assert.equal(lines.length, 1000);
  assert.deepEqual([lines[0], lines.at(-1)], ["l500", "l1499"]);
});

test("S7: the view is at the end unless the person scrolled up", () => {
  const scroll = (y, view, content) => ({ offset: () => ({ x: 0, y }), viewport_size: () => ({ width: 1, height: view }), content_size: () => ({ width: 1, height: content }) });
  assert.equal(atEnd(scroll(0, 0, 0)), true, "before the first frame");
  assert.equal(atEnd(scroll(0, 300, 300)), true, "it all fits");
  assert.equal(atEnd(scroll(600, 300, 900)), true);
  assert.equal(atEnd(scroll(599.4, 300, 900)), true, "a rounding's worth short");
  assert.equal(atEnd(scroll(500, 300, 900)), false);
  assert.equal(atEnd(scroll(0, 300, 900)), false);
});

test("S7: scrolling up stops the follow; a zoom or a shorter window under the view doesn't", () => {
  const at = (y, view, content) => ({ offset: () => ({ x: 0, y }), viewport_size: () => ({ width: 1, height: view }), content_size: () => ({ width: 1, height: content }) });
  const was = following(following({ on: true }, at(0, 0, 0), 1), at(600, 300, 900), 1);
  assert.equal(was.on, true);
  // Off the end with the zoom and the height as they were: the person scrolled.
  assert.equal(following(was, at(500, 300, 900), 1).on, false);
  assert.equal(following(was, at(545, 300, 940), 1.1).on, true);
  assert.equal(following(was, at(600, 250, 900), 1).on, true);
  // Once scrolled up, a change of window doesn't start it again; the end does.
  const up = following(was, at(100, 300, 900), 1);
  assert.equal(following(up, at(90, 250, 940), 1.1).on, false);
  assert.equal(following(up, at(600, 300, 900), 1).on, true);
});

test("S7: the modal is 760 x 520, and smaller in a window that is", () => {
  assert.deepEqual(modalSize(null, 1), { width: 760, height: 520 });
  assert.deepEqual(modalSize({ width: 1600, height: 1000 }, 1), { width: 760, height: 520 });
  assert.deepEqual(modalSize({ width: 700, height: 500 }, 1), { width: 652, height: 452 });
  // Window px are zoomed; an overlay's size is at zoom 1.
  assert.deepEqual(modalSize({ width: 1200, height: 800 }, 2), { width: 552, height: 352 });
});

// ── One read of the open modal ──────────────────────────────────────────────

const shell = (command) => `/bin/zsh -c source '/Users/demo/.claude/shell-snapshots/snapshot-zsh-ab12.sh' 2>/dev/null || true && eval '${command}' < /dev/null && pwd -P >| /tmp/claude-1a2b-cwd`;
const LINE = shell("npm run dev");
const PROC = { pid: 10, ppid: 100, command: LINE, name: "npm run dev", seconds: 300, ports: [3000] };
const alive = `10 100 10 05:07 ${LINE}`;

// An exec whose ps, lsof (of the output, and of the listeners) and tail
// answer with what `w` holds now.
function world(over = {}) {
  const w = { ps: alive, lookup: FILE, tail: "hello\n", listeners: "p10\ncnode\nf1\nn*:8001\n", psCode: 0, tailCode: 0, calls: [], ...over };
  w.ran = (name) => w.calls.filter((c) => c.includes(name)).length;
  w.exec = async (file, args) => {
    w.calls.push([file, ...args]);
    if (args.includes("ps")) return { code: w.psCode, stdout: w.ps, stderr: "" };
    if (args.includes("lsof")) {
      if (w.lookup instanceof Error) throw w.lookup;
      return { code: w.lookup ? 0 : 1, stdout: w.lookup, stderr: "" };
    }
    if (file === "lsof") return { code: 0, stdout: w.listeners, stderr: "" };
    if (file === "tail") return { code: w.tailCode, stdout: w.tail, stderr: "" };
    throw new Error(`unexpected exec: ${file}`);
  };
  w.follow = (seen, ports = false) => followOutput(seen, { exec: w.exec, ports });
  return w;
}

test("S7: the first read checks the process, looks its output up and reads its end", async () => {
  const w = world();
  const seen = await w.follow(newOutput(PROC));
  assert.deepEqual(w.calls, [PS_ARGV, outputArgv(10), ["tail", "-c", "65536", PATH]]);
  assert.deepEqual([seen.path, seen.lines, seen.ended, seen.unreadable], [PATH, ["hello"], false, false]);
  assert.equal(seen.p.seconds, 307, "its time, as ps says it now");
  assert.deepEqual(seen.p.ports, [3000], "the ports the list had");
});

test("S7: the output is looked up once, and the ports again only when asked", async () => {
  const w = world();
  let seen = await w.follow(newOutput(PROC));
  w.tail = "hello\nworld\n";
  seen = await w.follow(seen);
  assert.deepEqual([w.ran("-d"), w.ran(LSOF_ARGV[2]), seen.lines], [1, 0, ["hello", "world"]]);
  seen = await w.follow(seen, true);
  assert.deepEqual([w.ran("-d"), w.ran(LSOF_ARGV[2]), seen.p.ports], [1, 1, [8001]]);
});

test("S7: a process that ends keeps its output, read one last time after it ended", async () => {
  const w = world();
  let seen = await w.follow(newOutput(PROC));
  w.ps = "999 1 999 05:00 other";
  w.tail = "hello\nbye\n";
  w.calls.length = 0;
  seen = await w.follow(seen);
  assert.deepEqual([seen.ended, seen.lines, seen.unreadable], [true, ["hello", "bye"], false]);
  assert.deepEqual(w.calls, [PS_ARGV, ["tail", "-c", "65536", PATH]], "ps first, so the last read has all it printed");
});

test("S7: it has ended when its pid is another process's now, by the check Matar makes", async () => {
  for (const ps of [`10 100 100 05:07 ${LINE}`, `10 100 10 05:07 ${shell("rm -rf build")}`]) {
    const w = world({ ps });
    const seen = await w.follow(newOutput(PROC));
    assert.equal(seen.ended, true, ps);
    assert.equal(w.ran("lsof"), 0, "a stranger's output is never looked up");
    assert.deepEqual([seen.path, seen.unreadable], [null, true], "it ended before its output was found");
  }
});

test("S7: once its Claude has gone it is still running: its parent is not asked", async () => {
  const w = world({ ps: `10 1 10 05:07 ${LINE}` });
  const seen = await w.follow(newOutput(PROC));
  assert.deepEqual([seen.ended, seen.lines, seen.p.seconds], [false, ["hello"], 307]);
});

test("S7: an output that isn't a regular file is unreadable, and nothing is read", async () => {
  for (const lookup of ["p10\nf1\ntCHR\nn/dev/null\n", ""]) {
    const w = world({ lookup });
    const seen = await w.follow(await w.follow(newOutput(PROC)));
    assert.deepEqual([seen.path, seen.unreadable, w.ran("tail"), w.ran("-d")], [null, true, 0, 1]);
  }
});

test("S7: a file that can't be read is unreadable; one that stops reading keeps what it had", async () => {
  const w = world({ tailCode: 1 });
  let seen = await w.follow(newOutput(PROC));
  assert.deepEqual([seen.lines, seen.unreadable], [null, true]);
  w.tailCode = 0;
  seen = await w.follow(seen);
  assert.deepEqual([seen.lines, seen.unreadable], [["hello"], false]);
  w.tailCode = 1;
  seen = await w.follow(seen);
  assert.deepEqual([seen.lines, seen.unreadable], [["hello"], false]);
});

test("S7: a ps that can't be read changes nothing, and an lsof that can't be asked is asked again", async () => {
  const blind = world({ psCode: 1 });
  const first = newOutput(PROC);
  assert.equal(await blind.follow(first), first);
  assert.equal(blind.ran("tail"), 0);
  const w = world({ lookup: new Error("timeout") });
  let seen = await w.follow(newOutput(PROC));
  assert.deepEqual([seen.path, seen.lines, seen.unreadable, seen.ended], [undefined, null, false, false]);
  w.lookup = FILE;
  seen = await w.follow(seen);
  assert.deepEqual([seen.path, seen.lines], [PATH, ["hello"]]);
});
