<%*
/* The layout of "### Closed today", written by the "End of Day" macro. Edit it as you like: keep that
   first heading, and make no other level 1-3 headings and no --- lines. Names arrive already escaped. */
const day = tp.config.record;
const groups = new Map();
for (const c of day.closed) groups.set(c.project, [...(groups.get(c.project) || []), c]);
-%>
### Closed today
<%* if (!day.closed.length) { -%>
none
<%* } -%>
<%* for (const [project, items] of [...groups].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) { -%>
**<% project %> (<% items.length %>)**
<%* for (const c of items) { -%>
- <% c.time %> · [<% c.task %>](omnifocus:///task/<% c.id %>)
<%* } -%>

<%* } -%>
