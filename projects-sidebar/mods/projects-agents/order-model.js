// The Agents list in Priority: no state sections. Below Pinned it is one list
// ordered by state (byState), the sleeping Claudes last, where a project with
// 2 or more rows hangs under one project folder (projectItems). Here too: what
// a row says in a folder and alone (moreOf), a folded folder's mark
// (folderRank) and the order Herdr numbers the agents in (drawnAgents). Pure,
// so this plugin's suite tests it without Herdr.

// Priority's order: the most urgent state first (`rankOf`), within a state the
// newest change (`sinceOf`), then the newest agent; the sleeping Claudes after
// every agent, in the order given. A new array.
export function byState(agents, sleeping, rankOf, sinceOf) {
  return [...[...agents].sort((x, y) => rankOf(y) - rankOf(x) || sinceOf(y) - sinceOf(x) || y.seq - x.seq), ...sleeping];
}

// What a list of Priority draws, from `rows` in byState's order: `{ kind:
// "row", row }` for a row alone, and `{ kind: "project", project, rows }` for a
// project with 2 or more rows, `project` being what projectOf gave. A project
// sits where its first row is and its rows keep their order; a row in no
// project (projectOf gives null) stays at its own place. Each of a project's
// `rows` is `{ row, last, title }`: `last` for its final row (it closes the
// tree line), `title` when the row's worktree has other rows there
// (`worktreeOf`: what tells two worktrees apart, the checkout, since two spaces
// can be in one), so each adds its title and they don't read the same. A new
// array; `rows` is left as it was.
export function projectItems(rows, projectOf, worktreeOf) {
  // Each project's rows, in the order of its first one; a row in none is its own.
  const runs = new Map();
  for (const row of rows) {
    const key = projectOf(row) ?? row;
    if (!runs.has(key)) runs.set(key, []);
    runs.get(key).push(row);
  }
  return [...runs].map(([project, run]) => {
    if (run.length === 1) return { kind: "row", row: run[0] };
    const trees = run.map(worktreeOf);
    return { kind: "project", project, rows: run.map((row, j) => ({ row, last: j === run.length - 1, title: trees.filter((w) => w === trees[j]).length > 1 })) };
  });
}

// What follows a row's space name. In a project folder (`under`, one of
// projectItems' rows): its title when its worktree has other rows there, else
// its task's note, else nothing. Alone (`under` null): its project's name, else
// `detail`.
export function moreOf(under, { note, title, project, detail }) {
  if (under) return (under.title && title) || note || null;
  return project ?? detail ?? null;
}

// The rank a folded project folder's mark shows: its most urgent agent's; null,
// and so no mark, when every row of it is in `asleep` (the sleeping rows).
export function folderRank(item, asleep, rankOf) {
  const ranks = item.rows.filter((x) => !asleep.has(x.row)).map((x) => rankOf(x.row));
  return ranks.length ? Math.max(...ranks) : null;
}

// The agents `items` draw, in drawn order: the order Herdr numbers them in and
// the rail lists. `asleep` holds the sleeping rows, which are no agent.
export function drawnAgents(items, asleep) {
  return items.flatMap((i) => (i.kind === "row" ? [i.row] : i.rows.map((r) => r.row))).filter((r) => !asleep.has(r));
}
