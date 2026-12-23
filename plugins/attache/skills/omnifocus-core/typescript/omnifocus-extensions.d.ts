// What the app-generated declarations (references/installed/omnifocus.d.ts, from `ofo api`) lack.
// Keep this file minimal: re-run `mise run attache:of-reference`, then delete any entry below the app now declares.

// The app declares flattenedTasks, inbox, app, ... only as members of Database/Application, not as the bare
// globals that Omni Automation provides to a plug-in. ofoCore and the Attache libraries use them bare.
// (`tags` and `library` are covered by ofo-core-ambient.d.ts.)

/** All tasks in the database, flattened */
declare const flattenedTasks: TaskArray;

/** All projects in the database, flattened */
declare const flattenedProjects: ProjectArray;

/** All folders in the database, flattened */
declare const flattenedFolders: FolderArray;

/** All tags in the database, flattened */
declare const flattenedTags: TagArray;

/** Top-level folders */
declare const folders: FolderArray;

/** The inbox */
declare const inbox: Inbox;

/** The current application */
declare const app: Application;

/** The shared Console (the app declares it only as Application.console). The tsconfigs set
 *  "types": [], so @types/node cannot supply it: the build must not depend on what node_modules holds. */
declare const console: Console;

// FileSaver.defaultFileName: settable in OmniFocus (exportUtils.ts uses it) but absent from the app's
// FileSaver declaration (which lists message, nameLabel, prompt, types only).
declare interface FileSaver {
    /** Default filename for the save dialog */
    defaultFileName: string;
}
