# Handoff payload

Section guidance for the brief to a running agent (`orchestration.md` § Brief to a running agent).
Four required `##` sections in this order, then an optional Additional context. Domain agents may add
subsections under Additional context; the four names stay stable.

## Goal

One sentence with a scope. Good: "Finish the four open design questions for archivist v2 and write the
alpha.1 kickoff plan." Bad: "Help with archivist." or "Continue."

## Current state

5-15 bullets. Say what is done (with commits), what is in flight (and what is left), and what is blocked
(and why).

## Decisions made

The choices and especially the **rejected alternatives**, so the receiver doesn't reopen them:
"Markdown payload, not JSON: no consumer needs JSON yet."

## Next steps

Concrete, ordered, the first one executable as written.

## Additional context (optional)

Only what helps: commands that inspect state, file paths and URLs, open questions the receiver must
decide, setup the receiving agent type needs. A pane or a fresh session shares no context with you, so give
it the commands.

## Avoid

- Pasted transcripts. Link to files, commits and issues: a handoff is a summary, not a replay.
- Empty sections ("Additional context: none"). Leave the section out.
- Your own jargon, aliases or relative paths, unexplained.
- State filed under decisions, or the reverse.
- Secrets. The payload is a file or a clipboard entry that outlives the session.
