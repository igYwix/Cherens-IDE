// Back / forward through visited places (mouse buttons 4 and 5). No DOM: tested with node.

export function samePath(a, b) {
  return String(a).replace(/\\/g, '/').toLowerCase() === String(b).replace(/\\/g, '/').toLowerCase();
}

const same = (a, b) => !!a && !!b && samePath(a.path, b.path) && a.line === b.line;

/** A place: { path, line?, column? } (a designer tab has no line). */
export class NavHistory {
  constructor(limit = 100) { this.limit = limit; this.past = []; this.next = []; }

  /** The place being left by an ordinary jump. */
  record(place) {
    if (!place) return;
    this.next = [];
    if (!same(place, this.past[this.past.length - 1])) this.past.push(place);
    if (this.past.length > this.limit) this.past.shift();
  }

  /** The place to go to (dir -1 = back, 1 = forward), or null. Places usable() refuses (closed tabs) are dropped. */
  go(dir, current, usable = () => true) {
    const from = dir < 0 ? this.past : this.next, to = dir < 0 ? this.next : this.past;
    while (from.length) {
      const place = from.pop();
      if (same(place, current) || !usable(place)) continue;
      if (current) to.push(current);
      return place;
    }
    return null;
  }
}
