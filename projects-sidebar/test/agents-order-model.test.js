// The Agents list's Priority (projects-agents/order-model.js): no state
// sections. Below Pinned it is one list ordered by state (byState), sleeping
// Claudes last, where a project with 2 or more rows hangs under one project
// folder, placed by its most urgent row (projectItems); what a row says in a
// folder and alone (moreOf), a folded folder's mark (folderRank) and the
// order Herdr numbers the agents in (drawnAgents).
import { test } from "node:test";
import assert from "node:assert/strict";
import { byState, projectItems, moreOf, folderRank, drawnAgents } from "../mods/projects-agents/order-model.js";

// Ranks as main.js gives them: blocked 4, done 3, working 2, idle 1, unknown 0.
const BLOCKED = 4;
const DONE = 3;
const WORKING = 2;
const IDLE = 1;
// An agent's space is its own unless given: one space can hold several.
const agent = (name, project, rank, { space = name, since = 0, seq = 0 } = {}) => ({ name, project, rank, space, since, seq });
const sleeper = (name, project, space = name) => ({ name, project, space });
const rankOf = (r) => r.rank;
const sinceOf = (r) => r.since;
const projectOf = (r) => r.project;
const spaceOf = (r) => r.space;
const names = (rows) => rows.map((r) => r.name);
const ordered = (agents, sleeping = []) => byState(agents, sleeping, rankOf, sinceOf);
const listed = (agents, sleeping = []) => projectItems(ordered(agents, sleeping), projectOf, spaceOf);
// [name] is a lone row, [project, names…] a project folder with its rows.
const shape = (items) => items.map((i) => (i.kind === "row" ? [i.row.name] : [i.project, ...i.rows.map((r) => r.row.name)]));
// What a folder says of each row it holds: `last` closes its tree line,
// `title` says the row's worktree has other rows there.
const flags = (item) => item.rows.map((r) => [r.row.name, r.last, r.title]);

// ── The order by state ──────────────────────────────────────────────────────

test("byState: blocked, done, working, idle, then unknown, and the sleeping Claudes last", () => {
  const agents = [agent("idle", "A", IDLE), agent("unknown", "B", 0), agent("working", "C", WORKING), agent("done", "D", DONE), agent("blocked", "E", BLOCKED)];
  const sleeping = [sleeper("zz1", "F"), sleeper("zz2", "G")];
  assert.deepEqual(names(ordered(agents, sleeping)), ["blocked", "done", "working", "idle", "unknown", "zz1", "zz2"]);
});

test("byState: within a state the newest change goes first, then the newest agent; sleeping ones as given", () => {
  const agents = [
    agent("old", "A", IDLE, { since: 10, seq: 9 }),
    agent("first", "A", IDLE, { since: 20, seq: 1 }),
    agent("second", "A", IDLE, { since: 20, seq: 2 }),
  ];
  assert.deepEqual(names(ordered(agents, [sleeper("zz-new", "A"), sleeper("zz-old", "A")])), ["second", "first", "old", "zz-new", "zz-old"]);
});

test("byState: the lists given are left as they were", () => {
  const agents = [agent("idle", "A", IDLE), agent("done", "A", DONE)];
  const sleeping = [sleeper("zz", "A")];
  ordered(agents, sleeping);
  assert.deepEqual(names(agents), ["idle", "done"]);
  assert.deepEqual(names(sleeping), ["zz"]);
});

// ── One list of project folders ─────────────────────────────────────────────

test("S1: no state sections, so one project's rows in three states are one folder, placed by the most urgent", () => {
  const agents = [
    agent("a-idle", "A", IDLE),
    agent("b-working", "B", WORKING),
    agent("a-done", "A", DONE),
    agent("a-working", "A", WORKING),
  ];
  assert.deepEqual(shape(listed(agents)), [["A", "a-done", "a-working", "a-idle"], ["b-working"]]);
});

test("S2: a project's folder has its done row on top, then working, then idle, then sleeping", () => {
  const agents = [agent("idle", "A", IDLE), agent("working", "A", WORKING), agent("done", "A", DONE)];
  const [item, ...rest] = listed(agents, [sleeper("asleep", "A")]);
  assert.deepEqual(rest, []);
  assert.deepEqual(shape([item]), [["A", "done", "working", "idle", "asleep"]]);
  assert.deepEqual(item.rows.map((r) => r.last), [false, false, false, true]);
});

test("S3: three sleeping rows of one worktree are one folder, each flagged for its title", () => {
  const rows = ["one", "two", "three"].map((name) => sleeper(name, "action_board_mcp", "AX-3962"));
  const items = listed([], rows);
  assert.deepEqual(shape(items), [["action_board_mcp", "one", "two", "three"]]);
  assert.deepEqual(flags(items[0]), [["one", false, true], ["two", false, true], ["three", true, true]]);
});

test("S3: agents of one worktree, alone for their project, are one folder too", () => {
  const items = listed([agent("a1", "A", IDLE, { space: "s1" }), agent("x", "B", IDLE), agent("a2", "A", IDLE, { space: "s1" })]);
  assert.deepEqual(shape(items), [["A", "a1", "a2"], ["x"]]);
  assert.deepEqual(flags(items[0]), [["a1", false, true], ["a2", true, true]]);
});

test("a project with one row stays a lone row, at its state's place", () => {
  const items = listed([agent("main", "/p/herdr-plugins", IDLE), agent("a1", "A", WORKING), agent("a2", "A", WORKING)]);
  assert.deepEqual(shape(items), [["A", "a1", "a2"], ["main"]]);
  assert.equal(items[1].row.name, "main");
});

test("a project with one sleeping row stays a lone row", () => {
  assert.deepEqual(shape(listed([], [sleeper("zz", "A")])), [["zz"]]);
});

test("projects are placed by their most urgent row, and each keeps its own order", () => {
  const agents = [
    agent("a-idle", "A", IDLE),
    agent("b-idle", "B", IDLE),
    agent("c-working", "C", WORKING),
    agent("c-idle", "C", IDLE),
    agent("b-done", "B", DONE),
    agent("a-working", "A", WORKING),
  ];
  assert.deepEqual(shape(listed(agents)), [["B", "b-done", "b-idle"], ["C", "c-working", "c-idle"], ["A", "a-working", "a-idle"]]);
});

test("a blocked row is first, and its project's folder with it", () => {
  const items = listed([agent("main", "M", DONE), agent("a-idle", "A", IDLE), agent("a-blocked", "A", BLOCKED)]);
  assert.deepEqual(shape(items), [["A", "a-blocked", "a-idle"], ["main"]]);
});

test("a row in no project stays at its own place and gathers nothing", () => {
  const agents = [agent("x", null, DONE), agent("a1", "A", WORKING), agent("y", null, WORKING), agent("a2", "A", IDLE), agent("z", null, IDLE)];
  assert.deepEqual(shape(listed(agents, [sleeper("w", null)])), [["x"], ["A", "a1", "a2"], ["y"], ["z"], ["w"]]);
});

test("a folder's rows carry a title only where their worktree has other rows in it", () => {
  const rows = [agent("a1", "A", IDLE, { space: "s1" }), agent("a2", "A", IDLE, { space: "s2" }), agent("a3", "A", IDLE, { space: "s3" })];
  const worktree = { s1: "/w/one", s2: "/w/two", s3: "/w/one" };
  // Two spaces in one worktree: what counts is the checkout, not the space.
  const [item] = projectItems(rows, projectOf, (r) => worktree[r.space]);
  assert.deepEqual(flags(item), [["a1", false, true], ["a2", false, false], ["a3", true, true]]);
});

test("no rows, no items; the input list is left as it was", () => {
  assert.deepEqual(projectItems([], projectOf, spaceOf), []);
  const rows = [agent("a1", "A", IDLE), agent("b1", "B", IDLE), agent("a2", "A", IDLE)];
  const before = names(rows);
  projectItems(rows, projectOf, spaceOf);
  assert.deepEqual(names(rows), before);
});

// ── What a row says ─────────────────────────────────────────────────────────

const says = { note: "filtros del catálogo", title: "fix login", project: "backend-action", detail: "Claude Code" };

test("S4: in a folder a row says its task's note beside its name", () => {
  assert.equal(moreOf({ title: false }, says), "filtros del catálogo");
});

test("moreOf: in a folder, a row whose worktree has other rows there says its title", () => {
  assert.equal(moreOf({ title: true }, says), "fix login");
});

test("moreOf: in a folder, with no note and no title to tell apart, the name is all", () => {
  assert.equal(moreOf({ title: false }, { ...says, note: null }), null);
  assert.equal(moreOf({ title: true }, { ...says, note: null, title: null }), null);
});

test("moreOf: a shared worktree's row with no title says the note", () => {
  assert.equal(moreOf({ title: true }, { ...says, title: null }), "filtros del catálogo");
});

test("moreOf: a lone row says its project, else its detail, and never its note", () => {
  assert.equal(moreOf(null, says), "backend-action");
  assert.equal(moreOf(null, { ...says, project: null }), "Claude Code");
  assert.equal(moreOf(null, { ...says, project: null, detail: null }), null);
});

// ── A folded folder, and the agents' order ──────────────────────────────────

test("folderRank: the most urgent of a folder's agents, its sleeping rows apart", () => {
  const sleeping = [sleeper("zz", "A")];
  const [item] = listed([agent("a1", "A", IDLE), agent("a2", "A", BLOCKED), agent("a3", "A", WORKING)], sleeping);
  assert.equal(folderRank(item, new Set(sleeping), rankOf), BLOCKED);
  const [unknown] = listed([agent("u", "B", 0)], [sleeper("zz", "B")]);
  assert.equal(folderRank(unknown, new Set([unknown.rows[1].row]), rankOf), 0);
});

test("folderRank: none when every row of the folder sleeps", () => {
  const sleeping = [sleeper("one", "A"), sleeper("two", "A")];
  const [item] = listed([], sleeping);
  assert.equal(folderRank(item, new Set(sleeping), rankOf), null);
});

test("drawnAgents: the agents as drawn, folder rows together, sleeping ones left out", () => {
  const agents = [agent("a-done", "A", DONE), agent("b", "B", WORKING), agent("a-idle", "A", IDLE)];
  const sleeping = [sleeper("zz-b", "B"), sleeper("zz-c", "C")];
  const items = listed(agents, sleeping);
  assert.deepEqual(names(drawnAgents(items, new Set(sleeping))), ["a-done", "a-idle", "b"]);
  // The rail draws no sleeping rows: the agents keep the order they have with them.
  assert.deepEqual(names(drawnAgents(listed(agents), new Set())), ["a-done", "a-idle", "b"]);
});
