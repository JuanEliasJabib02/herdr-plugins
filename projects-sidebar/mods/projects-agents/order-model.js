// The Agents list's order by project, for Priority. A project's worktrees go
// together within each of its sections (keepTogether), and a section draws a
// project whose rows in it come from two or more worktrees as one project row
// with its rows under it (projectItems). Pure, so the root suite tests it
// without Herdr.

// `items` with each row moved up behind the first row of its project in the
// same section: a section is a run of rows whose sectionOf is equal, and a
// row never leaves it. Rows of a project keep their order, and so do the
// projects (by their first row). A row whose projectOf is null stays where it
// is and gathers nothing. A new array; `items` is left as it was.
export function keepTogether(items, sectionOf, projectOf) {
  const out = [];
  const placed = new Set();
  for (let i = 0; i < items.length; i++) {
    if (placed.has(i)) continue;
    out.push(items[i]);
    const section = sectionOf(items[i]);
    const project = projectOf(items[i]);
    if (project == null) continue;
    for (let j = i + 1; j < items.length && sectionOf(items[j]) === section; j++) {
      if (!placed.has(j) && projectOf(items[j]) === project) {
        out.push(items[j]);
        placed.add(j);
      }
    }
  }
  return out;
}

// What one section draws, in keepTogether's order: `{ kind: "row", row }` for
// a row alone, and `{ kind: "project", project, rows }` for a project whose
// rows in the section come from two or more spaces (`spaceOf`, the worktrees),
// `project` being what projectOf gave. Each of its `rows` is `{ row, last,
// title }`: `last` for the project's final row (it closes the tree line),
// `title` when the row's space has other rows in the project (each adds its
// title, so they don't read the same). A project in one space only, however
// many agents it has there, and a row in no project stay lone rows, side by
// side. `rows` is the section's only (a project never gathers another
// section's). A new array; `rows` is left as it was.
export function projectItems(rows, projectOf, spaceOf) {
  const ordered = keepTogether(rows, () => 0, projectOf);
  const items = [];
  for (let i = 0; i < ordered.length; ) {
    const project = projectOf(ordered[i]);
    let end = i + 1;
    if (project != null) while (end < ordered.length && projectOf(ordered[end]) === project) end++;
    const run = ordered.slice(i, end);
    const spaces = run.map(spaceOf);
    if (new Set(spaces).size > 1) {
      items.push({ kind: "project", project, rows: run.map((row, j) => ({ row, last: j === run.length - 1, title: spaces.filter((s) => s === spaces[j]).length > 1 })) });
    } else {
      for (const row of run) items.push({ kind: "row", row });
    }
    i = end;
  }
  return items;
}
