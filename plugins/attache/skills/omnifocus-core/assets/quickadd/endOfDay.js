// End of Day: record a day in its daily note. A QuickAdd macro user script (Obsidian).
// Edit the source in the attache plugin, not the copy in the vault; the layout is yours in "Closed Today".
//
// Variables, from any trigger (the OmniFocus link or `ofo end-of-day --write`):
//   record   JSON of the day's facts {date, closed: [{time, project, task, id}], wins, <counts>}
//   macro    the macro version the sender needs
//   summary  (optional) a Summary callout; without it the note's callout is left as it is
//   journal  (optional) the day journal's name in the Journals plugin
// It owns only the properties below, "### Closed today" and, when a summary is sent, the Summary callout.
// Everything else in the note is yours. Nothing here goes through vault-write, so the protection is this file:
// it refuses a record that could do more than record, escapes every name, and reads the note back.
const TEMPLATE = "900 📐Templates/910 File Templates/918 Snippet Templates/Closed Today.md";
const JOURNALS_CONFIG = ".obsidian/plugins/journals/data.json";
const SECTION = "## 🌒 Evening Wind Down";
const OURS = "### Closed today";
const LISTS = ["wins", "projects_completed"];
const COUNTS = ["completed_count", "dropped_count", "projects_dropped_count"];
const CALLOUT = /^>\s*\[!ai\][+-]?\s*Summary/i;

const isLine = (s) => typeof s === "string" && !/[\r\n\u2028\u2029]/.test(s);

function check(record, summary, moment) {
  const bad = (what) => { throw new Error(`not a day record: ${what}`); };
  if (!record || !/^\d{4}-\d{2}-\d{2}$/.test(record.date) || !moment(record.date, "YYYY-MM-DD", true).isValid()) bad("date must be a day, YYYY-MM-DD");
  for (const k of LISTS) if (k in record && !(Array.isArray(record[k]) && record[k].every(isLine))) bad(`${k} must be a list of lines`);
  for (const k of COUNTS) if (k in record && !(Number.isInteger(record[k]) && record[k] >= 0)) bad(`${k} must be a count`);
  if (!Array.isArray(record.closed)) bad("closed must be a list");
  for (const c of record.closed) {
    if (!/^\d\d:\d\d$/.test(c.time) || !/^[A-Za-z0-9_.-]+$/.test(c.id) || !isLine(c.project) || !isLine(c.task)) bad(`task ${JSON.stringify(c.id)}`);
  }
  if (summary !== undefined) {
    const lines = String(summary).split("\n");
    // a callout only, and nothing in it that runs when the note is shown
    if (!CALLOUT.test(lines[0]) || !lines.every((l) => l.startsWith(">")) || /```|~~~|`\s*\$?=/.test(summary)) bad("summary must be a Summary callout without code");
  }
}

// --- the note's text (pure) ---

function fencedLines(lines) {
  let f = null;
  return lines.map((l) => {
    const m = /^\s*(```|~~~)/.exec(l);
    const inside = f !== null || !!m;
    if (m) f = f === null ? m[1] : f === m[1] ? null : f;
    return inside;
  });
}

// The Evening Wind Down section as [start, end), start -1 when the note has none.
function section(lines) {
  const fenced = fencedLines(lines);
  const start = lines.findIndex((l, i) => !fenced[i] && l.trimEnd() === SECTION);
  let end = start + 1;
  while (end < lines.length && (fenced[end] || !/^#{1,2}\s/.test(lines[end]))) end++;
  return { start, end, fenced };
}

// Put `block` (starting with OURS) where the old one was, else last in the section, else at the end of the note.
// A heading owns what follows it, so a new block goes below anything already in the section, never above it.
function replaceBlock(text, block) {
  const lines = text.split("\n");
  const { start, end, fenced } = section(lines);
  const body = block.split("\n");
  if (start < 0) return `${text.trimEnd()}\n\n${SECTION}\n\n${block}\n`;
  const at = lines.findIndex((l, i) => i > start && i < end && !fenced[i] && l.trimEnd() === OURS);
  if (at >= 0) {
    let to = at + 1;
    while (to < lines.length && (fenced[to] || !/^(#{1,3}\s|---\s*$)/.test(lines[to]))) to++;
    lines.splice(at, to - at, ...body, "");
  } else {
    let to = end; // back over the blank lines and the rule that close the section
    while (to > start + 1 && /^(---)?\s*$/.test(lines[to - 1])) to--;
    let next = to;
    while (next < lines.length && !lines[next].trim()) next++;
    lines.splice(to, next - to, "", ...body, "");
  }
  return lines.join("\n");
}

// Replace the section's Summary callout, or add one first in the section (which replaceBlock has made sure of).
function replaceCallout(text, callout) {
  const lines = text.split("\n");
  const { start, end, fenced } = section(lines);
  const body = callout.split("\n");
  const at = lines.findIndex((l, i) => i > start && i < end && !fenced[i] && CALLOUT.test(l));
  if (at >= 0) {
    let to = at + 1;
    while (to < lines.length && lines[to].startsWith(">")) to++;
    lines.splice(at, to - at, ...body);
  } else {
    let to = start + 1;
    while (to < end && !lines[to].trim()) to++;
    lines.splice(start + 1, to - start - 1, "", ...body, "");
  }
  return lines.join("\n");
}

// --- Obsidian ---

// The daily journal from the Journals plugin's config: where its notes live, their template and fields.
async function dayJournal(app, name) {
  if (!(await app.vault.adapter.exists(JOURNALS_CONFIG))) throw new Error(`no Journals config (${JOURNALS_CONFIG}): enable the Journals plugin`);
  const all = Object.values(JSON.parse(await app.vault.adapter.read(JOURNALS_CONFIG)).journals || {});
  const j = all.find((x) => x && x.name === name && x.write?.type === "day");
  if (!j) throw new Error(`the Journals config has no day journal "${name}" (pass the journal variable)`);
  if (!j.folder || !j.nameTemplate || !j.dateFormat || !j.templates?.[0] || !j.frontmatter?.dateField) throw new Error(`the journal "${name}" has no folder, name, date format, date field or template`);
  return j;
}

const journalVars = (j, date, moment) => (text) =>
  text.replace(/\{\{(date|start_date|end_date|journal_name)(?::([^{}]*))?\}\}/g, (_m, v, fmt) =>
    v === "journal_name" ? j.name : moment(date, "YYYY-MM-DD", true).format(fmt || (v === "date" ? j.dateFormat : "YYYY-MM-DD")));

// The layout is the user's to edit, so it is not in the package (an import overwrites): made once, when missing.
async function createBlockTemplate(app) {
  const dir = TEMPLATE.slice(0, TEMPLATE.lastIndexOf("/"));
  if (!app.vault.getAbstractFileByPath(dir)) await app.vault.createFolder(dir);
  return app.vault.create(TEMPLATE, DEFAULT_TEMPLATE);
}

// A missing note is made as Journals would: its template through Templater, then the journal's fields and variables.
async function createNote(app, templater, j, date, render, path) {
  const template = app.vault.getAbstractFileByPath(j.templates[0]);
  if (!template) throw new Error(`no daily note template at ${j.templates[0]}`);
  const dir = path.slice(0, path.lastIndexOf("/"));
  if (!app.vault.getAbstractFileByPath(dir)) await app.vault.createFolder(dir);
  const name = path.slice(dir.length + 1, -".md".length);
  const file = await templater.create_new_note_from_template(template, app.vault.getAbstractFileByPath(dir), name, false);
  if (!file) throw new Error(`Templater did not create ${path}`);
  await app.vault.process(file, render);
  await app.fileManager.processFrontMatter(file, (fm) => {
    const f = j.frontmatter;
    fm.journal = j.name;
    fm[f.dateField] = date;
    if (f.addStartDate) fm[f.startDateField] = date;
    if (f.addEndDate) fm[f.endDateField] = date;
  });
  return file;
}

async function run({ app, obsidian, variables: vars }) {
  const need = Number(vars.macro || 1);
  if (need > VERSION) throw new Error(`this macro is version ${VERSION} and the sender needs version ${need}: import the newer End of Day package`);
  const record = typeof vars.record === "string" ? JSON.parse(vars.record) : vars.record;
  const summary = vars.summary || undefined;
  check(record, summary, obsidian.moment);

  const templater = app.plugins.plugins["templater-obsidian"]?.templater;
  if (!templater) throw new Error("Templater is not enabled");
  const blockTemplate = app.vault.getAbstractFileByPath(TEMPLATE) || (await createBlockTemplate(app));
  const journal = await dayJournal(app, vars.journal || DEFAULT_JOURNAL);
  const render = journalVars(journal, record.date, obsidian.moment);
  const path = `${render(journal.folder)}/${render(journal.nameTemplate)}.md`;
  const existed = app.vault.getAbstractFileByPath(path);
  const file = existed || (await createNote(app, templater, journal, record.date, render, path));

  const config = templater.create_running_config(blockTemplate, file, 4);
  // the template gets names that are already literal markdown
  config.record = { ...record, closed: record.closed.map((c) => ({ ...c, project: mdLiteral(c.project), task: mdLiteral(c.task) })) };
  const block = (await templater.parse_template(config, await app.vault.read(blockTemplate))).trim();
  const [head, ...rest] = block.split("\n");
  if (head !== OURS || rest.some((l) => /^(#{1,3}\s|---\s*$)/.test(l))) {
    throw new Error(`the Closed Today template must start with "${OURS}" and make no level 1-3 headings or --- lines`);
  }

  const write = (text) => (summary ? replaceCallout(replaceBlock(text, block), summary) : replaceBlock(text, block));
  const before = await app.vault.read(file);
  if (write(before) !== before) await app.vault.process(file, write);

  const props = [...LISTS, ...COUNTS].filter((k) => k in record);
  const differing = (text) => {
    const yaml = /^---\n([\s\S]*?)\n---(\n|$)/.exec(text);
    const now = (yaml && obsidian.parseYaml(yaml[1])) || {};
    return props.filter((k) => JSON.stringify(now[k]) !== JSON.stringify(record[k]));
  };
  const changed = differing(await app.vault.read(file));
  if (changed.length) await app.fileManager.processFrontMatter(file, (fm) => { for (const k of changed) fm[k] = record[k]; });

  const after = await app.vault.read(file);
  if (write(after) !== after || differing(after).length) throw new Error(`${path} does not show the record after writing it`);
  const done = existed && after === before ? "already up to date" : `${record.closed.length} tasks recorded`;
  new obsidian.Notice(`End of day ${record.date}: ${done}`);
}

module.exports = async (params) => {
  try {
    await run(params);
  } catch (e) {
    new params.obsidian.Notice(`End of Day failed: ${e.message}`, 0);
    throw e;
  }
};
