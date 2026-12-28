/**
 * Selection Edits Library - PlugIn.Library
 *
 * A name or note the user is still typing isn't in the database yet, so an action that reads the
 * selection sees the old text. Clearing the selection ends the edit and saves it; the same items are
 * then selected again. (Technique from Ken Case's Help Me Plan plug-in.)
 *
 * Usage in plugin actions, before reading any selected item:
 *   this.plugIn.library("selectionEdits").save(selection);
 *
 * @version 1.0.0
 */
(() => {
    var lib = new PlugIn.Library(new Version("1.0"));
    /**
     * @param {*} selection - the Selection an action receives
     * @returns {boolean} whether the selection was cleared and restored
     */
    lib.save = function (selection) {
        const win = selection ? selection.window : null;
        // selectObjects only restores the main list: with nothing selected there, clearing could lose a sidebar selection.
        const nodes = win && win.content ? win.content.selectedNodes : null;
        if (!nodes || nodes.length === 0)
            return false;
        const items = selection.databaseObjects;
        try {
            win.selectObjects([]);
            win.selectObjects(items);
            return true;
        }
        catch (e) {
            console.error("Saving open edits failed: " + e); // the action still works, on the last saved text
            return false;
        }
    };
    return lib;
})();
