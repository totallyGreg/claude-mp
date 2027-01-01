// A fake OmniFocus database and the built ofoCore.js loaded over it, shared by the End of Day tests:
// the plug-in action calls it in process, and the CLI reaches it through a stand-in `osascript`.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const analyst = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'attache-analyst');
export const bundle = join(analyst, 'scripts', 'build', 'Attache.omnifocusjs', 'Resources');
export const DATE = '2026-12-20';
const at = (h, m, d = 20) => new Date(2026, 11, d, h, m);
const tags = (names = []) => names.map((name) => ({ name }));

const task = (id, name, o) => ({ id: { primaryKey: id }, name, taskStatus: o.drop ? 'Dropped' : 'Completed', completionDate: o.done ?? null, dropDate: o.drop ?? null,
  containingProject: o.project ? { name: o.project, id: { primaryKey: o.project }, tags: tags(o.ptags) } : null, project: null, tags: tags(o.tags), repetitionRule: null });
const project = (id, name, o) => ({ id: { primaryKey: id }, name, completionDate: o.done ?? null, dropDate: o.drop ?? null, parentFolder: null, tags: tags(o.tags) });

export const TASKS = [
  task('a1', 'Fix [the] "gate" & 50% 🚀', { project: 'Garden', done: at(9, 5) }),
  task('a2', 'Buy hinges', { project: 'Garden', done: at(9, 30) }),
  task('r1', 'Water plants', { project: 'Chores', done: at(7, 0), tags: ['Routine🔁'] }),
  task('r2', 'Stretch', { project: 'Morning', done: at(6, 0), ptags: ['Routine🔁'] }),
  task('i1', 'Reply to letter', { done: at(0, 0) }),
  task('y1', 'Yesterday', { done: at(23, 59, 19) }),
  task('t1', 'Tomorrow', { done: at(0, 0, 21) }),
  task('d1', 'Dropped one', { project: 'Garden', drop: at(12, 0) }),
];
export const PROJECTS = [project('p1', 'Shed', { done: at(18, 0) }), project('p2', 'Old idea', { drop: at(13, 0) })];

export function loadBundleCore(tasks = TASKS, projects = PROJECTS) {
  const src = readFileSync(join(bundle, 'ofoCore.js'), 'utf-8');
  const env = {
    PlugIn: { Library: class {} }, Version: class {}, app: {},
    flattenedTasks: { forEach: (f) => tasks.forEach(f) },
    flattenedProjects: { forEach: (f) => projects.forEach(f) },
    Task: { Status: { Completed: 'Completed', Dropped: 'Dropped' } },
    Project: { Status: {}, byIdentifier: () => null },
    tags: [{ id: { primaryKey: 'g' }, name: 'Routine🔁', status: 'Active', children: [], remainingTasks: [] }],
    Tag: { Status: { Active: 'Active', Dropped: 'Dropped' } },
  };
  return new Function(...Object.keys(env), 'return ' + src.slice(src.indexOf('(() => {')))(...Object.values(env));
}
