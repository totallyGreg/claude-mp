/**
 * Weekly Review: record the week's numbers in the weekly note
 *
 * A plug-in cannot run shell commands, so this opens the Shortcut "Attache Weekly Review" (made by
 * `ofo trigger install`), which runs ~/.local/bin/attache-trigger weekly-review: the same
 * `ofo weekly-review ... --write` Claude's /ofo-weekly-review runs, so the note is identical whoever starts it.
 * No form and no preview: the command is idempotent and refuses on drift. The x-callback form
 * brings OmniFocus back to the front when the Shortcut finishes; its notification carries the result.
 *
 * Requirements:
 * - OmniFocus 4.8+
 * - The Shortcut "Attache Weekly Review" (run `ofo trigger install` once)
 */

(() => {
    const SHORTCUT = "Attache Weekly Review";

    const action = new PlugIn.Action(async function(selection, sender) {
        try {
            // A bare "omnifocus:///" makes OmniFocus alert "Invalid URL"; returnUrl always gives a path.
            const back = encodeURIComponent(this.plugIn.library("returnUrl").forWindow());
            const url = URL.fromString(
                "shortcuts://x-callback-url/run-shortcut?name=" + encodeURIComponent(SHORTCUT) +
                "&x-success=" + back + "&x-error=" + back
            );
            if (!url) throw new Error("Could not build the Shortcuts URL");
            url.open();
        } catch (error) {
            console.error("Weekly Review: record the week's numbers in the weekly note error:", error);
            const errorAlert = new Alert("Weekly Review Error",
                error.message + "\n\nThe Shortcut \"" + SHORTCUT + "\" must exist: run `ofo trigger install` once.");
            errorAlert.show();
        }
    });

    // Always available: no selection and no Foundation Models needed
    action.validate = function(selection, sender) {
        return true;
    };

    return action;
})();
