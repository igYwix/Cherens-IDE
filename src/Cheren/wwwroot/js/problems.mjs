// Selecting and copying in the Problems list. No DOM: tested with node.

export const problemKey = p => [p.severity, p.id, p.file, p.line, p.column, p.control, p.message].join('|');

/** The new selection. keys: the list in order; mode: 'one' | 'toggle' | 'range' (from the anchor). */
export function pick(keys, selected, anchor, key, mode) {
  if (mode === 'toggle') {
    const next = new Set(selected);
    if (!next.delete(key)) next.add(key);
    return next;
  }
  const a = keys.indexOf(anchor), b = keys.indexOf(key);
  if (mode === 'range' && a >= 0) return new Set(keys.slice(Math.min(a, b), Math.max(a, b) + 1));
  return new Set([key]);
}

/** One line, as the compiler writes it. */
export const problemText = p => `${p.file}(${p.line || 1},${p.column || 1}): ${p.severity} ${p.id}: ${p.message}`;
