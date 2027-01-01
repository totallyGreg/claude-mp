/**
 * End of Day: record a day in its daily note
 *
 * Asks for the day (today by default), reads it with ofoCore.dayRecord (the same record `ofo end-of-day`
 * reads) and opens an obsidian://quickadd link that runs the "End of Day" macro in the Notes vault.
 * The macro writes the note; run it as often as you like. It shows its own notice in Obsidian.
 *
 * Requirements:
 * - OmniFocus 4.8+
 * - Obsidian with QuickAdd and Templater, and the "End of Day" package imported (see integration-patterns.md)
 */

(() => {
    const VAULT = "Notes";

    const action = new PlugIn.Action(async function(selection, sender) {
        try {
            const form = new Form();
            form.addField(new Form.Field.Date("date", "Day", new Date()));
            let result;
            try {
                result = await form.show("End of Day", "Record");
            } catch (cancelled) {
                return;
            }
            if (!result) return;
            const day = result.values.date || new Date();
            const pad = n => String(n).padStart(2, "0");
            const date = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;

            const read = this.plugIn.library("ofoCore").dayRecord({ date, linkVault: VAULT });
            if (!read.success) throw new Error(read.error);
            const url = URL.fromString(read.link);
            if (!url) throw new Error("Could not build the Obsidian link");
            url.open();
        } catch (error) {
            console.error("End of Day error:", error);
            new Alert("End of Day Error", error.message).show();
        }
    });

    // Always available: no selection and no Foundation Models needed
    action.validate = function(selection, sender) {
        return true;
    };

    return action;
})();
