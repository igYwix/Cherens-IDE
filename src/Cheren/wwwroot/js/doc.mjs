// The form document being designed: schema object + undo/redo + canonical serialization.
// No DOM here: tests run it with `node --test tests/web`.

export const FORM = 'Form';   // pseudo id of the form itself

const KEYWORDS = new Set(('abstract as base bool break byte case catch char checked class const continue decimal default delegate do double ' +
  'else enum event explicit extern false finally fixed float for foreach goto if implicit in int interface internal is lock long namespace ' +
  'new null object operator out override params private protected public readonly ref return sbyte sealed short sizeof stackalloc static ' +
  'string struct switch this throw true try typeof uint ulong unchecked unsafe ushort using virtual void volatile while').split(' '));

export function isIdentifier(s) {
  return typeof s === 'string' && /^[\p{L}_][\p{L}\p{Nd}_]*$/u.test(s) && !KEYWORDS.has(s) && s !== FORM;
}

/** JSON with // and /* *\/ comments (what hand-written schemas may contain). */
export function parseJsonc(text) {
  let out = '', i = 0, hadComments = false;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      hadComments = true;
      while (i < n && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      hadComments = true;
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? n : end + 2;
    } else {
      out += c;
      i++;
    }
  }
  return { value: JSON.parse(out.replace(/^\uFEFF/, '')), hadComments };
}

// ------------------------------------------------------------------ canonical format

const FORM_ORDER = ['$schema', 'form', 'userControl', 'title', 'width', 'height', 'minWidth', 'minHeight', 'resizable', 'theme', 'accent', 'style', 'events'];
const HEAD = ['id', 'type', 'x', 'y', 'width', 'height', 'anchor', 'text'];
const TAIL = ['tooltip', 'className', 'style', 'states', 'animations', 'events'];

function ordered(obj, head, tail, skip) {
  const keys = Object.keys(obj).filter(k => !skip.includes(k));
  const mid = keys.filter(k => !head.includes(k) && !tail.includes(k));
  return [...head.filter(k => k in obj), ...mid, ...tail.filter(k => k in obj && !head.includes(k))];
}

export function compact(v) {
  if (Array.isArray(v)) return v.length ? '[ ' + v.map(compact).join(', ') + ' ]' : '[]';
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    return keys.length ? '{ ' + keys.map(k => JSON.stringify(k) + ': ' + compact(v[k])).join(', ') + ' }' : '{}';
  }
  return JSON.stringify(v);
}

function controlText(def, indent) {
  const keys = ordered(def, HEAD, TAIL, ['children']);
  const head = keys.map(k => JSON.stringify(k) + ': ' + compact(def[k])).join(', ');
  const kids = Array.isArray(def.children) ? def.children : null;
  if (!kids) return indent + '{ ' + head + ' }';
  if (!kids.length) return indent + '{ ' + head + ', "children": [] }';
  return indent + '{ ' + head + ', "children": [\n' +
    kids.map(k => controlText(k, indent + '  ')).join(',\n') + '\n' + indent + '] }';
}

/** One control per line, children indented under their panel. Small diffs, readable by hand. */
export function serialize(schema) {
  const lines = [];
  const keys = ordered(schema, FORM_ORDER, [], ['controls']);
  for (const k of keys) lines.push('  ' + JSON.stringify(k) + ': ' + compact(schema[k]));
  const controls = Array.isArray(schema.controls) ? schema.controls : [];
  lines.push(controls.length
    ? '  "controls": [\n' + controls.map(c => controlText(c, '    ')).join(',\n') + '\n  ]'
    : '  "controls": []');
  return '{\n' + lines.join(',\n') + '\n}\n';
}

// ------------------------------------------------------------------ document

const ID_STEMS = { Button: 'button', TextBox: 'textBox', Label: 'label', CheckBox: 'checkBox', Panel: 'panel' };

export class FormDocument {
  /**
   * @param {string} text  *.pui.json contents
   * @param {string} path  file path (for saving)
   */
  constructor(text, path = '') {
    const { value, hadComments } = parseJsonc(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('The schema must be a JSON object');
    if (!Array.isArray(value.controls)) value.controls = [];
    this.schema = value;
    this.path = path;
    this.hadComments = hadComments;
    this.history = [];          // { label, before, after, key, at }
    this.future = [];
    this.saved = JSON.stringify(value);
    this.version = 0;
    this._tx = null;
    this._listeners = new Set();
    // Which control may contain which (the IDE sets this from the SDK catalog).
    this.rules = { canContain: (parentType, childType) => parentType === FORM || parentType === 'Panel' };
  }

  /** May a control of childType go into parent (a def, or the schema for the form)? */
  canContain(parent, childType) {
    return this.rules.canContain(parent === this.schema ? FORM : parent.type, childType);
  }

  // ---------------------------------------------------------------- events

  onChange(fn) { this._listeners.add(fn); return () => this._listeners.delete(fn); }

  _emit(kind, detail) {
    this.version++;
    for (const fn of this._listeners) fn({ kind, ...detail });
  }

  // ---------------------------------------------------------------- queries

  get formClass() { return this.schema.form || this.schema.userControl || ''; }

  /** A user control's schema ("userControl"), not a form's. */
  get isUserControl() { return !this.schema.form && !!this.schema.userControl; }

  get dirty() { return JSON.stringify(this.schema) !== this.saved; }

  /** Control by id (FORM = the schema itself). */
  get(id) {
    if (id === FORM || id == null) return this.schema;
    return this.all().find(e => e.def.id === id)?.def || null;
  }

  /** Parent definition: the panel, or the schema for top-level controls; undefined if not found. */
  parentOf(id) {
    return this.all().find(e => e.def.id === id)?.parent;
  }

  /** Flat list, document order: { def, parent, depth, index }. */
  all() {
    const out = [];
    const walk = (list, parent, depth) => list.forEach((def, index) => {
      if (!def || typeof def !== 'object') return;
      out.push({ def, parent, depth, index });
      if (Array.isArray(def.children)) walk(def.children, def, depth + 1);
    });
    walk(this.schema.controls || [], this.schema, 0);
    return out;
  }

  childrenOf(parent) {
    if (parent === this.schema) return this.schema.controls;
    if (!Array.isArray(parent.children)) parent.children = [];
    return parent.children;
  }

  ids() { return new Set(this.all().map(e => e.def.id)); }

  /** button1, button2... (WinForms style) */
  uniqueId(type, taken = this.ids()) {
    const stem = ID_STEMS[type] || type.charAt(0).toLowerCase() + type.slice(1);
    for (let i = 1; ; i++) if (!taken.has(stem + i)) return stem + i;
  }

  handlers() {
    const names = [];
    const collect = ev => { for (const k in ev || {}) { const h = ev[k]; names.push(typeof h === 'string' ? h : h?.handler); } };
    collect(this.schema.events);
    for (const { def } of this.all()) collect(def.events);
    return names.filter(Boolean);
  }

  // ---------------------------------------------------------------- transactions

  /**
   * Groups changes into one undo step. `key` merges with the previous step when it has the same
   * key and is under 1 s old (typing in the inspector).
   */
  begin(label, key = null) {
    if (this._tx) return false;
    this._tx = { label, key, before: JSON.stringify(this.schema) };
    return true;
  }

  commit() {
    const tx = this._tx;
    if (!tx) return;
    this._tx = null;
    const after = JSON.stringify(this.schema);
    if (after === tx.before) return;
    const last = this.history[this.history.length - 1];
    const now = Date.now();
    if (tx.key && last && last.key === tx.key && now - last.at < 1000) {
      last.after = after;
      last.at = now;
    } else {
      this.history.push({ label: tx.label, before: tx.before, after, key: tx.key, at: now });
      if (this.history.length > 500) this.history.shift();
    }
    this.future = [];
    this._emit('commit', { label: tx.label });
  }

  /** Abandons the open transaction (Esc during a drag). */
  rollback() {
    const tx = this._tx;
    if (!tx) return;
    this._tx = null;
    this.schema = JSON.parse(tx.before);
    this._emit('reset', {});
  }

  get inTransaction() { return !!this._tx; }

  _run(label, fn, key) {
    const own = this.begin(label, key);
    try {
      const r = fn();
      return r;
    } finally {
      if (own) this.commit();
    }
  }

  get canUndo() { return this.history.length > 0 && !this._tx; }
  get canRedo() { return this.future.length > 0 && !this._tx; }
  get undoLabel() { return this.history[this.history.length - 1]?.label || ''; }
  get redoLabel() { return this.future[this.future.length - 1]?.label || ''; }

  undo() {
    if (!this.canUndo) return false;
    const step = this.history.pop();
    this.future.push(step);
    this.schema = JSON.parse(step.before);
    this._emit('reset', { undo: step.label });
    return true;
  }

  redo() {
    if (!this.canRedo) return false;
    const step = this.future.pop();
    this.history.push({ ...step, key: null });
    this.schema = JSON.parse(step.after);
    this._emit('reset', { redo: step.label });
    return true;
  }

  /** The state a save writes; pass it to markSaved, so edits made while the file was being written stay unsaved. */
  snapshot() { return JSON.stringify(this.schema); }

  markSaved(state = this.snapshot()) { this.saved = state; this._emit('saved', {}); }

  serialize() { return serialize(this.schema); }

  /** The file changed outside the IDE: take its text as one undoable step. */
  replaceText(text, label = 'external') {
    const { value } = parseJsonc(text);
    if (!Array.isArray(value.controls)) value.controls = [];
    this._run(label, () => { this.schema = value; });
    this.saved = JSON.stringify(this.schema);
    this._emit('reset', {});
  }

  // ---------------------------------------------------------------- edits

  /** Sets (or with undefined/null, removes) properties. Numbers are rounded to whole pixels for x/y/w/h. */
  setProps(id, patch, label = 'props', key = null) {
    return this._run(label, () => {
      const def = this.get(id);
      if (!def) throw new Error('No control ' + id);
      for (const k in patch) {
        if (k === 'id' || k === 'type' || k === 'children') throw new Error('Use rename/add/move for ' + k);
        let v = patch[k];
        if (['x', 'y', 'width', 'height'].includes(k) && typeof v === 'number') v = Math.round(v);
        if (v === undefined || v === null) delete def[k];
        else def[k] = v;
      }
      this._emit('props', { ids: [id], keys: Object.keys(patch) });
    }, key);
  }

  /** Many controls at once (drag of a selection): { id: patch }. */
  setMany(patches, label = 'move') {
    return this._run(label, () => {
      for (const id in patches) {
        const def = this.get(id);
        if (!def) continue;
        for (const k in patches[id]) {
          let v = patches[id][k];
          if (typeof v === 'number') v = Math.round(v);
          if (v === undefined || v === null) delete def[k]; else def[k] = v;
        }
      }
      this._emit('props', { ids: Object.keys(patches) });
    });
  }

  /** Adds a control (id made unique if taken). Returns its id. */
  add(def, parentId = null, index = -1) {
    return this._run('add', () => {
      const parent = parentId == null || parentId === FORM ? this.schema : this.get(parentId);
      if (!parent) throw new Error('No parent ' + parentId);
      if (!this.canContain(parent, def.type)) throw new Error((parent === this.schema ? 'The form' : parent.type) + ' cannot contain a ' + def.type);
      const taken = this.ids();
      const copy = structuredClone(def);
      const fix = d => {
        if (!isIdentifier(d.id) || taken.has(d.id)) d.id = this.uniqueId(d.type, taken);
        taken.add(d.id);
        (d.children || []).forEach(fix);
      };
      fix(copy);
      const list = this.childrenOf(parent);
      list.splice(index < 0 || index > list.length ? list.length : index, 0, copy);
      this._emit('structure', { ids: [copy.id] });
      return copy.id;
    });
  }

  remove(ids) {
    const set = new Set(Array.isArray(ids) ? ids : [ids]);
    return this._run('remove', () => {
      const prune = list => {
        for (let i = list.length - 1; i >= 0; i--) {
          if (set.has(list[i].id)) list.splice(i, 1);
          else if (Array.isArray(list[i].children)) prune(list[i].children);
        }
      };
      prune(this.schema.controls);
      this._emit('structure', { ids: [...set] });
    });
  }

  /** Moves a control to another parent (or another index). Positions are the caller's job. */
  move(id, parentId, index = -1) {
    return this._run('reparent', () => {
      const entry = this.all().find(e => e.def.id === id);
      if (!entry) throw new Error('No control ' + id);
      const target = parentId == null || parentId === FORM ? this.schema : this.get(parentId);
      if (!target) throw new Error('No parent ' + parentId);
      if (!this.canContain(target, entry.def.type)) throw new Error((target === this.schema ? 'The form' : target.type) + ' cannot contain a ' + entry.def.type);
      for (let p = target; p && p !== this.schema; p = this.parentOf(p.id))
        if (p === entry.def) throw new Error('A panel cannot go inside itself');
      const from = this.childrenOf(entry.parent);
      from.splice(from.indexOf(entry.def), 1);
      if (entry.parent !== this.schema && !entry.parent.children.length) delete entry.parent.children;
      const to = this.childrenOf(target);
      to.splice(index < 0 || index > to.length ? to.length : index, 0, entry.def);
      this._emit('structure', { ids: [id] });
    });
  }

  /** Renames a control. Its events keep their handler names (the C# methods do not move). */
  rename(oldId, newId) {
    if (oldId === newId) return;
    if (!isIdentifier(newId)) throw Object.assign(new Error('invalid'), { code: 'errors.badIdentifier', args: [newId] });
    if (this.ids().has(newId)) throw Object.assign(new Error('taken'), { code: 'errors.idTaken', args: [newId] });
    return this._run('rename', () => {
      const def = this.get(oldId);
      if (!def || def === this.schema) throw new Error('No control ' + oldId);
      def.id = newId;
      this._emit('structure', { ids: [newId], renamed: [oldId, newId] });
    });
  }

  /** Binds (or with null, unbinds) an event. Keeps { handler, busy } objects. */
  setEvent(id, evt, handler, label = 'event') {
    return this._run(label, () => {
      const def = this.get(id);
      if (!def) throw new Error('No control ' + id);
      const events = def.events || {};
      const cur = events[evt];
      if (handler == null) delete events[evt];
      else if (cur && typeof cur === 'object') cur.handler = handler;
      else events[evt] = handler;
      if (Object.keys(events).length) def.events = events; else delete def.events;
      this._emit('props', { ids: [id], keys: ['events'] });
    });
  }

  getHandler(id, evt) {
    const h = this.get(id)?.events?.[evt];
    return typeof h === 'string' ? h : h?.handler || null;
  }

  setBusy(id, evt, busy) {
    return this._run('event', () => {
      const def = this.get(id);
      const h = def?.events?.[evt];
      if (!h) return;
      const name = typeof h === 'string' ? h : h.handler;
      def.events[evt] = busy ? { handler: name, busy: true } : name;
      this._emit('props', { ids: [id], keys: ['events'] });
    });
  }
}
