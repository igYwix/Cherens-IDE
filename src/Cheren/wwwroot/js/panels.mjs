// Bottom panel: Problems (live schema checks + last build) and Output (dotnet build/run).
import { el, icon, menu } from './ui.mjs';
import { t } from './i18n.mjs';
import { FORM } from './doc.mjs';
import { fileName } from './editor.mjs';
import { samePath } from './nav.mjs';
import { pick, problemKey, problemText } from './problems.mjs';

const MAX_OUTPUT = 4000;

export class BottomPanel {
  constructor(app, host) {
    this.app = app;
    this.host = host;
    this.tab = 'problems';
    this.build = [];          // messages from the last build
    this.outputLines = [];
    this.tabProblems = el('button.ptab', { onclick: () => this.show('problems') });
    this.tabOutput = el('button.ptab', { onclick: () => this.show('output') });
    this.shown = [];               // problems in the list, in order
    this.selected = new Set();     // their keys; survives the list being drawn again
    this.anchor = null;            // where a Shift+click range starts
    this.list = el('div.probs', { tabindex: 0, onkeydown: e => this.key(e) });
    this.output = el('pre#output');
    this.body = el('div.bb', this.list, this.output);
    host.append(el('div.bh', this.tabProblems, this.tabOutput, el('span', { style: { flex: 1 } }),
      el('button.tb', { dataset: { tipKey: 'panel.clear' }, onclick: () => this.clear() }, icon('trash')),
      el('button.tb', { dataset: { tipKey: 'panel.hide' }, onclick: () => this.app.togglePanel(false) }, icon('close'))), this.body);
    this.render();
  }

  show(tab) {
    this.tab = tab;
    this.app.togglePanel(true);
    this.render();
    if (tab === 'output') this.body.scrollTop = this.body.scrollHeight;
  }

  clear() {
    if (this.tab === 'output') { this.outputLines = []; this.output.textContent = ''; }
    else { this.build = []; this.render(); }
  }

  /** All problems: every open form's live issues, then build messages not already covered. */
  problems() {
    const out = [];
    for (const ed of this.app.editors.values()) {
      if (ed.isCode) { for (const i of ed.issues || []) out.push({ ...i, file: ed.path, source: 'live' }); continue; }
      for (const i of ed.issues) out.push({ ...i, file: i.codeLine ? ed.entry.codePath : ed.path, line: i.codeLine || i.line, editor: ed, source: 'schema' });
    }
    const live = [...this.app.editors.values()];
    for (const m of this.build) {
      // Open forms report schema and handler problems live; skip the build's copy of those.
      const coveredSchema = m.code.startsWith('NUI0') && live.some(ed => samePath(ed.path, m.file));
      const coveredCode = (m.code === 'NUI003') && live.some(ed => ed.entry.codePath && samePath(ed.entry.codePath, m.file));
      // An open code tab checks itself live: the build's compiler errors for it are stale.
      const coveredLive = /^CS\d/.test(m.code || '') && live.some(ed => ed.isCode && ed.liveReady && samePath(ed.path, m.file));
      if (!coveredSchema && !coveredCode && !coveredLive) out.push({ id: m.code, severity: m.severity, message: m.message, line: m.line, column: m.column, file: m.file, source: 'build' });
    }
    const rank = { error: 0, warning: 1, info: 2 };
    return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
  }

  render() {
    const probs = this.problems();
    const errors = probs.filter(p => p.severity === 'error').length;
    this.tabProblems.textContent = t('panel.problems');
    if (probs.length) this.tabProblems.append(el('span.badge' + (errors ? '.err' : ''), String(probs.length)));
    this.tabOutput.textContent = t('panel.output');
    this.tabProblems.classList.toggle('on', this.tab === 'problems');
    this.tabOutput.classList.toggle('on', this.tab === 'output');
    this.list.classList.toggle('hidden', this.tab !== 'problems');
    this.output.classList.toggle('hidden', this.tab !== 'output');
    this.app.statusProblems(probs);

    if (this.tab !== 'problems') return;
    this.shown = probs;
    const keys = new Set(probs.map(problemKey));
    for (const k of this.selected) if (!keys.has(k)) this.selected.delete(k);
    this.list.textContent = '';
    if (!probs.length) { this.list.append(el('div.empty', t('panel.noProblems'))); return; }
    for (const p of probs) {
      const where = p.control && p.control !== FORM ? p.control : '';
      this.list.append(el('div.prob.' + p.severity + (this.selected.has(problemKey(p)) ? '.on' : ''), { onclick: e => this.click(e, p), oncontextmenu: e => this.context(e, p), title: p.message },
        icon(p.severity === 'error' ? 'error' : p.severity === 'warning' ? 'warning' : 'info'),
        el('span.c', p.id),
        el('span.m', p.message),
        where ? el('span.w', where) : null,
        el('span.w', fileName(p.file) + ':' + p.line)));
    }
  }

  // ---------------------------------------------------------------- selection

  /** Click opens the problem; Ctrl+click adds or removes it, Shift+click selects the range. */
  click(e, p) {
    const key = problemKey(p), mode = e.shiftKey ? 'range' : e.ctrlKey || e.metaKey ? 'toggle' : 'one';
    this.selected = pick(this.shown.map(problemKey), this.selected, this.anchor, key, mode);
    if (mode !== 'range' || this.anchor == null) this.anchor = key;
    this.render();
    if (mode === 'one') this.go(p); else this.list.focus({ preventScroll: true });
  }

  context(e, p) {
    e.preventDefault();
    e.stopPropagation();
    if (!this.selected.has(problemKey(p))) { this.selected = new Set([problemKey(p)]); this.anchor = problemKey(p); this.render(); }
    this.list.focus({ preventScroll: true });
    menu([
      { label: t('edit.copy'), key: 'Ctrl+C', icon: 'copy', run: () => this.copy() },
      { label: t('edit.selectAll'), key: 'Ctrl+A', run: () => this.selectAll() },
    ], { x: e.clientX, y: e.clientY });
  }

  key(e) {
    const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
    if (ctrl && k === 'c') this.copy();
    else if (ctrl && k === 'a') this.selectAll();
    else if (e.key === 'Escape') { this.selected.clear(); this.render(); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  selectAll() { this.selected = new Set(this.shown.map(problemKey)); this.render(); }

  async copy() {
    const list = this.shown.filter(p => this.selected.has(problemKey(p)));
    if (!list.length) return;
    try { await navigator.clipboard.writeText(list.map(problemText).join('\r\n')); this.app.statusNote(t('panel.copied', list.length)); }
    catch { this.app.statusNote(t('panel.copyFailed')); }
  }

  go(p) {
    if (p.codeLine && p.editor) { this.app.openFile(p.editor.entry.codePath, p.codeLine, p.codeColumn); return; }
    if (p.id === 'NUI002' && p.editor && p.handler) { this.app.activate(p.editor); p.editor.select([p.control]); p.editor.bindEvent(p.control, p.event, p.handler); return; }
    if (p.source === 'schema' && p.editor) {
      this.app.activate(p.editor);
      p.editor.select([p.control || FORM]);
      return;
    }
    if (p.file.toLowerCase().endsWith('.pui.json')) {
      const ed = [...this.app.editors.values()].find(e => samePath(e.path, p.file));
      if (ed) { this.app.activate(ed); return; }
      const f = this.app.findForm(p.file);
      if (f) { this.app.openForm(f); return; }
    }
    this.app.openFile(p.file, p.line, p.column);
  }

  appendOutput(line, stream) {
    this.outputLines.push(line);
    // "0 Error(s)" / "0 Warning(s)" in the build summary are not problems.
    const zero = /^\s*0 (error|warning)\(s\)/i.test(line);
    const cls = stream === 'err' || (!zero && /\berror\b/i.test(line)) ? 'err' : !zero && /\bwarning\b/i.test(line) ? 'wrn' : '';
    const stick = this.body.scrollTop + this.body.clientHeight >= this.body.scrollHeight - 4;
    this.output.append(cls ? el('span.' + cls, line + '\n') : document.createTextNode(line + '\n'));
    if (this.outputLines.length > MAX_OUTPUT) { this.outputLines.shift(); this.output.firstChild?.remove(); }
    if (stick && this.tab === 'output') this.body.scrollTop = this.body.scrollHeight;
  }

  setBuild(messages) {
    this.build = messages || [];
    this.render();
  }
}

export { samePath };
