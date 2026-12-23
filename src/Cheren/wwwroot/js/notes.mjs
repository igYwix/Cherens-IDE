// updates.md: the What's New text of each version. No DOM: tested with node.

const HEADINGS = { en: 'english', tr: 'türkçe' };

export function newer(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

/** [{ version, items: [text] }] in file order, in the language (English when a version lacks it). */
export function parseNotes(text, language) {
  const out = [];
  let version = null, list = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    let m;
    if ((m = /^##\s+v?(\d[\d.]*)$/.exec(line))) { version = { version: m[1], lists: {} }; list = null; out.push(version); }
    else if (!version) continue;
    else if ((m = /^###\s+(.+)$/.exec(line))) list = version.lists[m[1].toLowerCase()] = [];
    else if (list && (m = /^[-*]\s+(.+)$/.exec(line))) list.push(m[1]);
    else if (list?.length && line) list[list.length - 1] += ' ' + line;   // a wrapped item
  }
  return out.map(v => ({ version: v.version, items: v.lists[HEADINGS[language]] || v.lists.english || [] })).filter(v => v.items.length);
}

/** "a **b** `c`" as [{ text, kind: '' | 'b' | 'code' }]. */
export function inline(text) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).filter(Boolean).map(s =>
    s.startsWith('**') && s.length > 4 ? { text: s.slice(2, -2), kind: 'b' } : s.startsWith('`') && s.length > 2 ? { text: s.slice(1, -1), kind: 'code' } : { text: s, kind: '' });
}

/** The versions to show at start. last: the version that ran before (null on a first start or before What's New existed). */
export function unseen(notes, current, last, usedBefore) {
  if (last ? !newer(current, last) : !usedBefore) return [];
  return notes.filter(n => last ? newer(n.version, last) && !newer(n.version, current) : n.version === current);
}
