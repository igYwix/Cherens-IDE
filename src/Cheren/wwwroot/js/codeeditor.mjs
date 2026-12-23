// A code tab: a source file in Monaco (vendored at vendor/monaco, MIT). It offers the same surface
// the app uses for form tabs (doc.dirty/undo/redo, save, on/emit, mount/hide/dispose), so tabs,
// close prompts and Save All treat both alike.
import { el, toast } from './ui.mjs';
import { t, errorText, language } from './i18n.mjs';
import { call } from './bridge.mjs';
import { samePath } from './nav.mjs';

const VS = 'vendor/monaco/vs';
// The editor's worker (hashed name of the vendored 0.58.0 build; update when upgrading Monaco).
const EDITOR_WORKER = VS + '/assets/editor.worker-Dpo8bqBT.js';

let loading = null;
let loadedLanguage = null;

/** Loads Monaco once (AMD build). Its UI language is fixed for the life of the page. */
export function loadMonaco(lang) {
  if (loading) return loading;
  loadedLanguage = lang === 'tr' ? 'tr' : 'en';
  loading = (async () => {
    document.head.append(el('link', { rel: 'stylesheet', href: VS + '/editor/editor.main.css' }));
    const script = src => new Promise((resolve, reject) => {
      const s = el('script', { src });
      s.onload = resolve;
      s.onerror = () => reject(new Error('Monaco: ' + src));
      document.head.append(s);
    });
    // The UI strings: a plain script that sets globalThis._VSCODE_NLS_MESSAGES. Asking the AMD loader
    // for it (availableLanguages) never finishes, because the file has no define(); load it first.
    if (loadedLanguage === 'tr') await script(VS + '/nls/lang/tr.js');
    await script(VS + '/loader.js');
    window.require.config({ paths: { vs: VS } });
    const monaco = await new Promise((resolve, reject) => window.require(['vs/editor/editor.main'], () => resolve(window.monaco), reject));

    // Monaco starts its worker from a blob that importScripts() the real file; WebView2's request
    // interception does not see requests made inside workers (net::ERR_CONNECTION_REFUSED). So the
    // page fetches the script (intercepted) and starts the worker from that text directly.
    try {
      const code = await (await fetch(EDITOR_WORKER)).text();
      const url = URL.createObjectURL(new Blob([code, "\nglobalThis.postMessage({ type: 'vscode-worker-ready' });"], { type: 'text/javascript' }));
      self.MonacoEnvironment = { getWorker: () => new Worker(url) };
    } catch (e) {
      console.warn('Monaco worker unavailable, running in the page', e);
    }

    registerIntel(monaco);

    monaco.editor.defineTheme('cheren-dark', {
      base: 'vs-dark',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#181818',
        'editorGutter.background': '#181818',
        'minimap.background': '#181818',
        'editor.lineHighlightBackground': '#ffffff0a',
        'editor.lineHighlightBorder': '#00000000',
        'editorLineNumber.foreground': '#5c5c5c',
        'editorLineNumber.activeForeground': '#c8c8c8',
        'editorCursor.foreground': '#a59af0',
        'editor.selectionBackground': '#6F5FD066',
        'editor.inactiveSelectionBackground': '#6F5FD033',
        'editor.selectionHighlightBackground': '#6F5FD02a',
        'editor.findMatchBackground': '#8f82e655',
        'editor.findMatchHighlightBackground': '#8f82e62a',
        'editorBracketMatch.border': '#8f82e6',
        'editorBracketMatch.background': '#00000000',
        'editorIndentGuide.background1': '#ffffff10',
        'editorIndentGuide.activeBackground1': '#ffffff2a',
        'editorWidget.background': '#262626',
        'editorWidget.border': '#ffffff1f',
        'editorSuggestWidget.background': '#262626',
        'editorSuggestWidget.selectedBackground': '#6F5FD040',
        'editorHoverWidget.background': '#262626',
        'menu.background': '#262626',
        'menu.selectionBackground': '#ffffff14',
        'menu.separatorBackground': '#ffffff1f',
        'input.background': '#ffffff0b',
        'focusBorder': '#8f82e6',
        'scrollbarSlider.background': '#ffffff1f',
        'scrollbarSlider.hoverBackground': '#ffffff33',
        'scrollbarSlider.activeBackground': '#ffffff40',
        'editorError.foreground': '#f1707b',
        'editorWarning.foreground': '#e2c08d',
        'editorInfo.foreground': '#79a8e6',
      },
    });
    return monaco;
  })();
  loading.catch(() => { loading = null; });
  return loading;
}

/** The language Monaco was loaded with (null = not loaded yet). */
export function monacoLanguage() { return loadedLanguage; }

function languageOf(path) {
  const ext = String(path).toLowerCase().split('.').pop();
  return { cs: 'csharp', csx: 'csharp', xml: 'xml', csproj: 'xml', props: 'xml', targets: 'xml', md: 'markdown', js: 'javascript', mjs: 'javascript', json: 'javascript', css: 'css', html: 'html', htm: 'html', resx: 'xml', config: 'xml', ps1: 'powershell', bat: 'bat', cmd: 'bat', sh: 'shell', yml: 'yaml', yaml: 'yaml', ini: 'ini', svg: 'xml' }[ext] || 'plaintext';
}

export function fileNameOf(p) { return String(p || '').split(/[\\/]/).pop(); }

// ------------------------------------------------------------------ IntelliSense (Roslyn in Cheren: code.complete / code.signature)

const intelFiles = new Map();   // model uri → { path, app }

function intelArgs(model, position) {
  const f = intelFiles.get(model.uri.toString());
  if (!f) return null;
  // Forms changed in the designer but not saved yet: their controls should complete already.
  const forms = {};
  for (const ed of f.app.editors?.values?.() || []) if (!ed.isCode && ed.doc?.dirty) forms[ed.path] = ed.doc.serialize();
  return { path: f.path, text: model.getValue(), offset: model.getOffsetAt(position), forms };
}

function registerIntel(monaco) {
  const K = monaco.languages.CompletionItemKind;
  monaco.languages.registerCompletionItemProvider('csharp', {
    triggerCharacters: ['.'],
    async provideCompletionItems(model, position) {
      const args = intelArgs(model, position);
      if (!args) return { suggestions: [] };
      let items;
      try { items = await call('code.complete', args); } catch { return { suggestions: [] }; }
      const w = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, w.startColumn, position.lineNumber, w.endColumn);
      return {
        suggestions: (items || []).map(i => ({
          label: i.label,
          kind: K[i.kind] ?? K.Text,
          detail: i.detail || undefined,
          documentation: i.doc || undefined,
          insertText: i.label,
          sortText: i.sort,
          range,
        })),
      };
    },
  });
  // Ctrl+click / F12. Monaco underlines a link only when it has the target's text: files without a tab get a hidden model.
  const previews = new Map();   // uri → { model, place }
  monaco.languages.registerDefinitionProvider('csharp', {
    async provideDefinition(model, position) {
      const args = intelArgs(model, position);
      if (!args) return null;
      let places;
      try { places = await call('code.definition', args); } catch { return null; }
      return (places || []).map(p => {
        const here = samePath(p.path, args.path);
        const uri = here ? model.uri : monaco.Uri.file(p.path);
        if (!here) {
          let target = monaco.editor.getModel(uri);
          if (!target) target = monaco.editor.createModel(p.text, p.control ? 'plaintext' : 'csharp', uri);
          else if (previews.get(uri.toString())?.model === target && target.getValue() !== p.text) target.setValue(p.text);
          else if (!previews.has(uri.toString())) return { uri, range: new monaco.Range(p.line, p.column, p.line, p.endColumn) };
          previews.set(uri.toString(), { model: target, place: p });
        }
        return { uri, range: new monaco.Range(p.line, p.column, p.line, p.endColumn) };
      });
    },
  });
  monaco.editor.registerEditorOpener({
    openCodeEditor(source, uri, at) {
      const from = intelFiles.get(source.getModel()?.uri.toString());
      if (!from) return false;
      from.app.recordPlace();
      if (uri.toString() === source.getModel().uri.toString()) return false;   // same file: Monaco moves the caret
      const path = previews.get(uri.toString())?.place.path || intelFiles.get(uri.toString())?.path || uri.fsPath;
      const line = at?.startLineNumber ?? at?.lineNumber ?? 1, column = at?.startColumn ?? at?.column ?? 1;
      from.app.openDefinition(path, line, column, previews.get(uri.toString())?.place.control);
      return true;
    },
  });
  monaco.languages.registerSignatureHelpProvider('csharp', {
    signatureHelpTriggerCharacters: ['(', ','],
    signatureHelpRetriggerCharacters: [','],
    async provideSignatureHelp(model, position) {
      const args = intelArgs(model, position);
      if (!args) return null;
      let r;
      try { r = await call('code.signature', args); } catch { return null; }
      if (!r || !r.signatures?.length) return null;
      return {
        value: {
          signatures: r.signatures.map(s => ({
            label: s.label,
            documentation: s.doc || undefined,
            parameters: s.parameters.map((p, i) => ({ label: p, documentation: s.paramDocs?.[i] || undefined })),
          })),
          activeSignature: r.activeSignature,
          activeParameter: r.activeParameter,
        },
        dispose() {},
      };
    },
  });
}

export class CodeEditor {
  constructor(app, path, text) {
    this.app = app;
    this.entry = { path, name: fileNameOf(path) };
    this.isCode = true;
    this.text = text;
    this.listeners = new Set();
    this.host = el('div.code', { style: { position: 'absolute', inset: 0 } });
    this.issues = [];
    this.controls = [];
    this.selection = [];
    this.canvas = null;
    this.markers = [];
    this.pendingGoto = null;
    this.editor = null;
    this.model = null;
    this.savedVersion = null;
    const self = this;
    // What the app reads from form tabs.
    this.doc = {
      get dirty() { return !!self.model && self.model.getAlternativeVersionId() !== self.savedVersion; },
      get canUndo() { return !!self.model?.canUndo?.(); },
      get canRedo() { return !!self.model?.canRedo?.(); },
      undo() { self.editor?.focus(); self.editor?.trigger('cheren', 'undo'); },
      redo() { self.editor?.focus(); self.editor?.trigger('cheren', 'redo'); },
      undoLabel: '',
      redoLabel: '',
      formClass: '',
      hadComments: false,
    };
  }

  get name() { return this.entry.name; }
  get path() { return this.entry.path; }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(what) { for (const fn of this.listeners) fn(what, this); }

  async mount(stage) {
    if (!this.host.isConnected) stage.append(this.host);
    this.host.classList.remove('hidden');
    if (!this.editor) {
      try { await this.create(); }
      catch (e) { toast(t('code.loadFailed', errorText(e)), 'error', 8000); return; }
    } else this.scheduleLive(0);   // forms may have changed in the designer (saved or not) while this tab was hidden
    this.editor.layout();
    this.editor.focus();
  }

  async create() {
    const monaco = await loadMonaco(language());
    this.monaco = monaco;
    const uri = monaco.Uri.file(this.entry.path);
    monaco.editor.getModel(uri)?.dispose();
    this.model = monaco.editor.createModel(this.text, languageOf(this.entry.path), uri);
    intelFiles.set(uri.toString(), { path: this.entry.path, app: this.app });
    this.model.updateOptions({ tabSize: 4, insertSpaces: true });
    this.savedVersion = this.model.getAlternativeVersionId();
    this.editor = monaco.editor.create(this.host, {
      model: this.model,
      theme: 'cheren-dark',
      automaticLayout: true,
      fontFamily: '"Cascadia Mono", "Cascadia Code", Consolas, "SF Mono", ui-monospace, monospace',
      fontSize: 13,
      lineHeight: 20,
      minimap: { enabled: true, renderCharacters: false, scale: 1 },
      scrollBeyondLastLine: false,
      smoothScrolling: false,
      cursorSmoothCaretAnimation: 'off',
      renderLineHighlight: 'all',
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: 'active', indentation: true },
      padding: { top: 8 },
      stickyScroll: { enabled: true },
      fixedOverflowWidgets: true,
      // The context menu in a shadow root would miss editor.main.css (linked to the page) and draw unstyled.
      useShadowDOM: false,
      unicodeHighlight: { ambiguousCharacters: false },   // Turkish ı, ş... are not look-alikes here
      wordBasedSuggestions: 'off',   // Roslyn completions (code.complete)
      mouseWheelZoom: true,
      gotoLocation: { alternativeDefinitionCommand: '' },   // on the declaration itself: stay
    });
    this.model.onDidChangeContent(() => { this.emit('doc'); this.scheduleLive(); });
    this.editor.onDidChangeCursorPosition(() => this.emit('cursor'));
    this.applyMarkers();
    this.scheduleLive(0);
    if (this.pendingGoto) { const g = this.pendingGoto; this.pendingGoto = null; this.goto(g.line, g.column); }
  }

  hide() { this.host.classList.add('hidden'); }

  dispose() {
    this.editor?.dispose();
    this.model?.dispose();
    this.host.remove();
  }

  /** Puts the caret on a line (1-based) and scrolls it into view. */
  goto(line = 1, column = 1) {
    if (!this.editor) { this.pendingGoto = { line, column }; return; }
    const ln = Math.max(1, Math.min(line, this.model.getLineCount()));
    const col = Math.max(1, Math.min(column, this.model.getLineMaxColumn(ln)));
    this.editor.setPosition({ lineNumber: ln, column: col });
    this.editor.revealPositionInCenterIfOutsideViewport({ lineNumber: ln, column: col });
    this.editor.focus();
  }

  get cursor() {
    const p = this.editor?.getPosition();
    return p ? { line: p.lineNumber, column: p.column } : null;
  }

  async save() {
    if (!this.doc.dirty) return true;
    const version = this.model.getAlternativeVersionId();
    try {
      await call('ws.write', { path: this.path, text: this.model.getValue() });
      this.savedVersion = version;
      this.emit('saved');
      return true;
    } catch (e) {
      toast(t('editor.saveFailed', this.name, errorText(e)), 'error', 8000);
      return false;
    }
  }

  /** The file changed on disk (stub added, edited elsewhere): take it as one undoable edit. */
  async reloadFromDisk() {
    let text;
    try { text = await call('ws.read', { path: this.path }); } catch { return; }
    if (!this.model) { this.text = text; return; }
    if (text === this.model.getValue()) return;
    const wasClean = !this.doc.dirty;
    this.model.pushEditOperations([], [{ range: this.model.getFullModelRange(), text }], () => null);
    if (wasClean) this.savedVersion = this.model.getAlternativeVersionId();
    this.emit('doc');
  }

  /** Compiler messages for this file (from the last build). */
  // ------------------------------------------------------------ live errors (Roslyn, no build needed)

  /** Checks the file again shortly after typing stops (and when other files change). */
  scheduleLive(delay = 500) {
    if (!/\.(cs|csx)$/i.test(this.entry.path)) return;
    clearTimeout(this.liveTimer);
    this.liveTimer = setTimeout(() => this.runLive(), delay);
  }

  async runLive() {
    if (!this.model || !this.monaco) return;
    const version = this.model.getVersionId();
    const run = this.liveRun = (this.liveRun || 0) + 1;
    const args = intelArgs(this.model, { lineNumber: 1, column: 1 });
    if (!args) return;
    let r;
    try { r = await call('code.diagnostics', args); } catch { return; }
    if (!this.model || this.model.getVersionId() !== version) return;   // typed meanwhile: the next run follows
    if (run !== this.liveRun) return;   // a newer check (with newer forms) is on its way
    const S = this.monaco.MarkerSeverity;
    this.liveReady = true;
    this.issues = (r || []).map(m => ({ id: m.code, severity: m.severity, message: m.message, line: m.line, column: m.column }));
    this.monaco.editor.setModelMarkers(this.model, 'live', (r || []).map(m => ({
      severity: m.severity === 'error' ? S.Error : S.Warning,
      message: m.message,
      code: m.code,
      source: 'C#',
      startLineNumber: m.line, startColumn: m.column,
      endLineNumber: m.endLine, endColumn: m.endLine === m.line && m.endColumn <= m.column ? m.column + 1 : m.endColumn,
    })));
    this.applyMarkers();   // the build's (now stale) compiler errors for this file go away
    this.emit('issues');
  }

  setMarkers(messages) {
    this.markers = messages || [];
    this.applyMarkers();
  }

  applyMarkers() {
    if (!this.model || !this.monaco) return;
    const S = this.monaco.MarkerSeverity;
    const lines = this.model.getLineCount();
    // Once live checking runs, the build's compiler errors (CS....) for this file are stale; keep the rest (NUI...).
    const shown = this.liveReady ? this.markers.filter(m => !/^CS\d/.test(m.code || '')) : this.markers;
    this.monaco.editor.setModelMarkers(this.model, 'build', shown.map(m => {
      const ln = Math.max(1, Math.min(m.line || 1, lines));
      return {
        severity: m.severity === 'error' ? S.Error : m.severity === 'warning' ? S.Warning : S.Info,
        message: m.message,
        code: m.code,
        source: 'dotnet',
        startLineNumber: ln,
        startColumn: Math.max(1, m.column || 1),
        endLineNumber: ln,
        endColumn: this.model.getLineMaxColumn(ln),
      };
    }));
  }

  // Form-tab members the app may call.
  key() { return false; }
  check() { }
  select() { }
}
