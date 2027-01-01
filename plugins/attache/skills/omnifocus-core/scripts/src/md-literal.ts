/**
 * A task or project name as literal markdown. Pure and import-free: build-quickadd.mjs puts the compiled
 * code into the "End of Day" macro, and ofo uses it for previews, the weekly note and summaries.
 */
const oneLine = (s: string): string => s.replace(/\s+/g, ' ').trim();

// What vault-write's linter reads as an inline code span / an HTML-like tag (kept in step with archivist's vault-write).
const CODE_SPAN = /(`+)(.+?)\1/g;
const MARKUP = new RegExp([
  String.raw`<\/?[A-Za-z][\w-]*(?:\s[^<>\x60]*)?\/?>`, // <METHOD>, <path>, <a href="x">: wrapped in backticks, the linter's own advice
  String.raw`\\|[*\[\]|<$]`,                            // backslash, emphasis, link/wikilink brackets, table pipe, stray <, math
  '`',                                                    // a lone backtick (code spans in the name are kept whole)
  String.raw`&(?=#?\w+;)`,                                // &amp; would render as &
  '~~|==|%%',                                             // strikethrough, highlight, comment
  String.raw`(?<![A-Za-z0-9_])#(?=[^\s#])`,               // #tag
  String.raw`(?<![A-Za-z0-9])_|_(?![A-Za-z0-9])`,         // emphasis underscore, not snake_case
].join('|'), 'g');

function escapeText(s: string): string {
  return s.replace(MARKUP, (m) => {
    if (m.length > 1 && m[0] === '<') return '`' + m + '`';
    if (m === '`') return '&#96;'; // a bare backtick would pair with a wrapped span in the linter's eyes
    return m.replace(/./g, '\\$&');
  });
}

/** A task/project name as literal markdown text (link text or a bold heading): code spans kept, everything else escaped. Deterministic, so a rerun renders the same bytes. */
export function mdLiteral(name: string): string {
  const s = oneLine(name);
  let out = '', at = 0;
  for (const m of s.matchAll(CODE_SPAN)) {
    const body = (m[2] as string).trim();
    if (body.startsWith('=') || body.startsWith('$=')) continue; // Dataview would run it: escaped as plain text
    out += escapeText(s.slice(at, m.index)) + m[0];
    at = (m.index as number) + m[0].length;
  }
  return out + escapeText(s.slice(at));
}
