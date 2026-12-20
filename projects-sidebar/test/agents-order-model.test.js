// The Agents list's order by project (projects-agents/order-model.js).
// Priority keeps a project's worktrees together within each section: a row
// moves up behind the first one of its project in the same section, and never
// leaves its section (keepTogether). projectItems then turns one section's
// rows into what the list draws: a lone row, or a project with its rows when
// that section holds rows of the project from two or more spaces (worktrees).
import { test } from "node:test";
import assert from "node:assert/strict";
import { keepTogether, projectItems } from "../mods/projects-agents/order-model.js";

// A row's space is its own unless given: one space can hold several agents.
const row = (name, section, project, space = name) => ({ name, section, project, space });
const sectionOf = (r) => r.section;
const projectOf = (r) => r.project;
const spaceOf = (r) => r.space;
const names = (rows) => rows.map((r) => r.name);

test("a project's rows in a section go together, behind the first one", () => {
  const idle = [
    row("14-e2e", "idle", "/p/ai-speed-v3"),
    row("AX-4162", "idle", "/p/backend-action"),
    row("vista", "idle", "/p/herdr-plugins"),
    row("main", "idle", "/p/expenses-logs"),
    row("AX-3455", "idle", "/p/backend-action"),
  ];
  assert.deepEqual(names(keepTogether(idle, sectionOf, projectOf)), ["14-e2e", "AX-4162", "AX-3455", "vista", "main"]);
});

test("a row never leaves its section", () => {
  const rows = [
    row("AX-4162", "working", "/p/backend-action"),
    row("remove-caps", "working", "/p/expenses-logs"),
    row("main", "idle", "/p/expenses-logs"),
    row("AX-3455", "idle", "/p/backend-action"),
  ];
  assert.deepEqual(names(keepTogether(rows, sectionOf, projectOf)), ["AX-4162", "remove-caps", "main", "AX-3455"]);
});

test("rows of one project keep their order, and the rest theirs", () => {
  const rows = [
    row("a1", "idle", "A"),
    row("b1", "idle", "B"),
    row("a2", "idle", "A"),
    row("b2", "idle", "B"),
    row("a3", "idle", "A"),
  ];
  assert.deepEqual(names(keepTogether(rows, sectionOf, projectOf)), ["a1", "a2", "a3", "b1", "b2"]);
});

test("a row in no project stays where it is and gathers nothing", () => {
  const rows = [
    row("x", "idle", null),
    row("a1", "idle", "A"),
    row("y", "idle", null),
    row("a2", "idle", "A"),
  ];
  assert.deepEqual(names(keepTogether(rows, sectionOf, projectOf)), ["x", "a1", "a2", "y"]);
});

test("the input list is left as it was", () => {
  const rows = [row("a1", "idle", "A"), row("b1", "idle", "B"), row("a2", "idle", "A")];
  const before = names(rows);
  keepTogether(rows, sectionOf, projectOf);
  assert.deepEqual(names(rows), before);
});

// The display items of one section: [name] is a lone row, [project, names…] a
// project with its rows (each { row, last, title }).
const shape = (items) => items.map((i) => (i.kind === "row" ? [i.row.name] : [i.project, ...i.rows.map((r) => r.row.name)]));
const idleRows = () => [
  row("14-e2e", "idle", "/p/ai-speed-v3"),
  row("AX-4162", "idle", "/p/backend-action"),
  row("vista", "idle", "/p/herdr-plugins"),
  row("main", "idle", "/p/expenses-logs"),
  row("AX-3455", "idle", "/p/backend-action"),
];

test("items: AX-4162 and AX-3455, with vista and main between them, come out as one project with both rows", () => {
  assert.deepEqual(shape(projectItems(idleRows(), projectOf, spaceOf)), [
    ["14-e2e"],
    ["/p/backend-action", "AX-4162", "AX-3455"],
    ["vista"],
    ["main"],
  ]);
});

test("items: a project with one row in the section stays a lone row", () => {
  const items = projectItems([row("vista", "idle", "/p/herdr-plugins"), row("main", "idle", "/p/expenses-logs")], projectOf, spaceOf);
  assert.deepEqual(shape(items), [["vista"], ["main"]]);
  assert.equal(items[0].row.name, "vista");
});

test("items: a project never gathers the rows of another section", () => {
  const all = [
    row("AX-4162", "working", "/p/backend-action"),
    row("AX-3455", "idle", "/p/backend-action"),
    row("AX-4094", "idle", "/p/backend-action"),
  ];
  const ordered = keepTogether(all, sectionOf, projectOf);
  const section = (name) => ordered.filter((r) => r.section === name);
  // Working holds one row of the project: a lone row. Idle holds two: a project.
  assert.deepEqual(shape(projectItems(section("working"), projectOf, spaceOf)), [["AX-4162"]]);
  assert.deepEqual(shape(projectItems(section("idle"), projectOf, spaceOf)), [["/p/backend-action", "AX-3455", "AX-4094"]]);
});

test("items: rows in no project stay lone, even side by side", () => {
  const rows = [row("x", "idle", null), row("y", "idle", null), row("a1", "idle", "A"), row("a2", "idle", "A")];
  assert.deepEqual(shape(projectItems(rows, projectOf, spaceOf)), [["x"], ["y"], ["A", "a1", "a2"]]);
});

test("items: a project sits where its first row is, and each keeps its own order", () => {
  const rows = [row("a1", "idle", "A"), row("b1", "idle", "B"), row("a2", "idle", "A"), row("b2", "idle", "B"), row("a3", "idle", "A")];
  assert.deepEqual(shape(projectItems(rows, projectOf, spaceOf)), [["A", "a1", "a2", "a3"], ["B", "b1", "b2"]]);
});

test("items: drawn in the order keepTogether gives, so the keys and the rail follow what is shown", () => {
  const rows = idleRows();
  const drawn = projectItems(rows, projectOf, spaceOf).flatMap((i) => (i.kind === "row" ? [i.row] : i.rows.map((r) => r.row)));
  assert.deepEqual(names(drawn), names(keepTogether(rows, sectionOf, projectOf)));
});

test("items: sleeping rows group the same way, by their space's project", () => {
  const PROJECT = { s1: "/p/backend-action", s2: "/p/backend-action", s3: "/p/expenses-logs" };
  const sleeper = (name, spaceId) => ({ name, spaceId });
  const sleeping = [sleeper("AX-4094", "s1"), sleeper("main", "s3"), sleeper("scratch", "s9"), sleeper("AX-4162", "s2")];
  assert.deepEqual(shape(projectItems(sleeping, (s) => PROJECT[s.spaceId] ?? null, (s) => s.spaceId)), [
    ["/p/backend-action", "AX-4094", "AX-4162"],
    ["main"],
    ["scratch"],
  ]);
});

test("items: two agents in one worktree, alone for their project, stay two lone rows, side by side", () => {
  const rows = [row("a1", "idle", "A", "s1"), row("x", "idle", "B"), row("a2", "idle", "A", "s1"), row("a3", "idle", "A", "s1")];
  assert.deepEqual(shape(projectItems(rows, projectOf, spaceOf)), [["a1"], ["a2"], ["a3"], ["x"]]);
});

test("items: two worktrees, one with two agents, are one project with all three rows", () => {
  const rows = [row("a1", "idle", "A", "s1"), row("x", "idle", "B"), row("a2", "idle", "A", "s2"), row("a3", "idle", "A", "s1")];
  assert.deepEqual(shape(projectItems(rows, projectOf, spaceOf)), [["A", "a1", "a2", "a3"], ["x"]]);
});

// What a project's row says of each row it holds: `last` closes the project's
// tree line, `title` says its space has other rows there, so each adds its
// title and they don't read the same.
const flags = (item) => item.rows.map((r) => [r.row.name, r.last, r.title]);

test("items: each row of a project says whether it is the last and whether its space has other rows there", () => {
  const rows = [row("a1", "idle", "A", "s1"), row("a2", "idle", "A", "s2"), row("a3", "idle", "A", "s1")];
  const [item] = projectItems(rows, projectOf, spaceOf);
  assert.deepEqual(flags(item), [["a1", false, true], ["a2", false, false], ["a3", true, true]]);
});

test("items: in a project of one row per worktree, none has a title and only the last closes the line", () => {
  const rows = [row("a1", "idle", "A"), row("a2", "idle", "A"), row("a3", "idle", "A")];
  const [item] = projectItems(rows, projectOf, spaceOf);
  assert.deepEqual(flags(item), [["a1", false, false], ["a2", false, false], ["a3", true, false]]);
});

test("items: each project's rows get their own flags", () => {
  const rows = [row("a1", "idle", "A", "s1"), row("a2", "idle", "A", "s2"), row("b1", "idle", "B", "s3"), row("a3", "idle", "A", "s1"), row("b2", "idle", "B", "s4")];
  assert.deepEqual(projectItems(rows, projectOf, spaceOf).map(flags), [
    [["a1", false, true], ["a2", false, false], ["a3", true, true]],
    [["b1", false, false], ["b2", true, false]],
  ]);
});

// Two spaces can sit in one worktree (or one in a subfolder of it): what
// counts is the worktree, so the key given is the checkout, not the space.
const inTree = (name, project, space, worktree) => ({ name, section: "idle", project, space, worktree });
const worktreeOf = (r) => r.worktree;

test("items: two spaces in one worktree, alone for their project, stay lone rows", () => {
  const rows = [inTree("a1", "A", "s1", "/w/one"), inTree("a2", "A", "s2", "/w/one")];
  assert.deepEqual(shape(projectItems(rows, projectOf, worktreeOf)), [["a1"], ["a2"]]);
});

test("items: inside a project, two spaces of one worktree both carry a title", () => {
  const rows = [inTree("a1", "A", "s1", "/w/one"), inTree("a2", "A", "s2", "/w/one"), inTree("a3", "A", "s3", "/w/two")];
  const [item] = projectItems(rows, projectOf, worktreeOf);
  assert.deepEqual(flags(item), [["a1", false, true], ["a2", false, true], ["a3", true, false]]);
});

test("items: sleeping Claudes of one worktree, alone for their project, stay lone rows", () => {
  const sleeper = (name, spaceId) => ({ name, spaceId });
  const sleeping = [sleeper("one", "s1"), sleeper("two", "s1")];
  assert.deepEqual(shape(projectItems(sleeping, () => "/p/backend-action", (s) => s.spaceId)), [["one"], ["two"]]);
});

test("items: no rows, no items; the input list is left as it was", () => {
  assert.deepEqual(projectItems([], projectOf, spaceOf), []);
  const rows = idleRows();
  const before = names(rows);
  projectItems(rows, projectOf, spaceOf);
  assert.deepEqual(names(rows), before);
});
