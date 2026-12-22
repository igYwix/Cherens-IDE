// How each schema property is edited in the inspector. Unknown properties (new SDK controls
// before Cheren learns about them) fall back to a JSON text editor, so the IDE never blocks them.

export const GROUPS = ['layout', 'appearance', 'data', 'behavior', 'style', 'window', 'other'];

const VARIANTS = {
  Button: ['default', 'accent', 'subtle'],
  Label: ['body', 'title', 'subtitle', 'caption', 'error'],
};

export const PROPS = {
  // control
  x: { group: 'layout', type: 'number' },
  y: { group: 'layout', type: 'number' },
  width: { group: 'layout', type: 'number', auto: true },
  height: { group: 'layout', type: 'number', auto: true },
  anchor: { group: 'layout', type: 'anchor' },
  dock: { group: 'layout', type: 'enum', options: () => ['none', 'top', 'bottom', 'left', 'right', 'fill'], def: 'none' },
  column: { group: 'layout', type: 'number', min: 0 },
  row: { group: 'layout', type: 'number', min: 0 },
  columnSpan: { group: 'layout', type: 'number', min: 1 },
  rowSpan: { group: 'layout', type: 'number', min: 1 },
  orientation: { group: 'layout', type: 'enum', options: () => ['vertical', 'horizontal'], def: 'vertical' },
  spacing: { group: 'layout', type: 'number', min: 0 },
  padding: { group: 'layout', type: 'text', mono: true, placeholder: '12px' },
  align: { group: 'layout', type: 'enum', options: () => ['start', 'center', 'end', 'stretch'] },
  autoScroll: { group: 'layout', type: 'bool', def: false },
  headerVisible: { group: 'appearance', type: 'bool', def: true },
  compact: { group: 'appearance', type: 'bool', def: false },
  description: { group: 'appearance', type: 'text' },
  icon: { group: 'appearance', type: 'text', mono: true, placeholder: '\uE713 / assets/icon.png' },
  badge: { group: 'appearance', type: 'text' },
  severity: { group: 'appearance', type: 'enum', options: () => ['info', 'success', 'warning', 'error'], def: 'info' },
  onText: { group: 'appearance', type: 'text' },
  offText: { group: 'appearance', type: 'text' },
  size: { group: 'appearance', type: 'number', min: 8 },
  html: { group: 'data', type: 'code' },
  src: { group: 'data', type: 'text', mono: true, placeholder: 'assets/page.html' },
  clickable: { group: 'behavior', type: 'bool', def: false },
  closable: { group: 'behavior', type: 'bool', def: true },
  active: { group: 'behavior', type: 'bool', def: true },
  footer: { group: 'behavior', type: 'bool', def: false },
  minimize: { group: 'behavior', type: 'bool', def: true },
  maximize: { group: 'behavior', type: 'bool', def: true },
  dragRegion: { group: 'behavior', type: 'bool', def: false },
  flyout: { group: 'behavior', type: 'enum', options: (t, doc) => (doc ? doc.all().filter(e => e.def.type === 'Flyout').map(e => e.def.id) : []) },
  transition: { group: 'appearance', type: 'enum', options: () => ['none', 'fade', 'slide', 'drill'], def: 'none' },
  placement: { group: 'layout', type: 'enum', options: () => ['bottom', 'top', 'left', 'right', 'center'], def: 'bottom' },
  expanded: { group: 'appearance', type: 'bool', def: true },
  contextMenu: { group: 'behavior', type: 'enum', options: (t, doc) => (doc ? doc.all().filter(e => e.def.type === 'ContextMenu').map(e => e.def.id) : []) },
  text: { group: 'appearance', type: 'text', multiline: true },
  variant: { group: 'appearance', type: 'enum', options: type => VARIANTS[type] || [] },
  surface: { group: 'appearance', type: 'enum', options: () => ['card', 'none'], def: 'card' },
  placeholder: { group: 'appearance', type: 'text' },
  className: { group: 'appearance', type: 'text' },
  wrap: { group: 'appearance', type: 'bool', def: true },
  markup: { group: 'appearance', type: 'bool', def: false },
  textAlign: { group: 'appearance', type: 'enum', options: () => ['left', 'center', 'right'], def: t => (t === 'Button' ? 'center' : 'left') },
  image: { group: 'appearance', type: 'image', placeholder: 'assets/picture.png' },
  imageAlign: { group: 'appearance', type: 'enum', options: () => ['left', 'right', 'top', 'bottom'], def: 'left' },
  // appearance, every control (WinForms ForeColor, BackColor, BackgroundImage, Font, BorderStyle...)
  foreColor: { group: 'appearance', type: 'color' },
  backColor: { group: 'appearance', type: 'color' },
  backgroundImage: { group: 'appearance', type: 'image', placeholder: 'assets/background.png' },
  backgroundImageLayout: { group: 'appearance', type: 'enum', options: () => ['tile', 'none', 'center', 'stretch', 'zoom'], def: 'tile' },
  font: { group: 'appearance', type: 'font' },
  borderStyle: { group: 'appearance', type: 'enum', options: () => ['none', 'fixedSingle', 'fixed3D'] },
  borderColor: { group: 'appearance', type: 'color' },
  sizeMode: { group: 'appearance', type: 'enum', options: () => ['zoom', 'stretch', 'cover', 'center', 'normal'], def: 'zoom' },
  marquee: { group: 'appearance', type: 'bool', def: false },
  // data
  items: { group: 'data', type: t => (t === 'ListView' ? 'json' : 'lines') },
  nodes: { group: 'data', type: 'json' },
  checkedIndices: { group: 'data', type: 'json' },
  boldedDates: { group: 'data', type: 'json' },
  runs: { group: 'data', type: 'json' },
  mask: { group: 'behavior', type: 'text', mono: true, placeholder: '(000) 000-0000' },
  promptChar: { group: 'appearance', type: 'text' },
  wordWrap: { group: 'behavior', type: 'bool', def: true },
  allowDrop: { group: 'behavior', type: 'bool', def: false },
  minimizeBox: { group: 'window', type: 'bool', def: true },
  maximizeBox: { group: 'window', type: 'bool', def: true },
  showInTaskbar: { group: 'window', type: 'bool', def: true },
  opacity: { group: 'window', type: 'number', min: 0, max: 1, step: 0.05 },
  view: { group: 'appearance', type: 'enum', options: () => ['details', 'list', 'largeIcon', 'tile'], def: 'details' },
  gridLines: { group: 'appearance', type: 'bool', def: false },
  showLines: { group: 'appearance', type: 'bool', def: true },
  fullRowSelect: { group: 'appearance', type: 'bool', def: true },
  displayStyle: { group: 'appearance', type: 'enum', options: () => ['iconAndText', 'icon', 'text'], def: 'iconAndText' },
  checkOnClick: { group: 'behavior', type: 'bool', def: false },
  spring: { group: 'layout', type: 'bool', def: false },
  splitterDistance: { group: 'layout', type: 'number', min: 0 },
  fixedPanel: { group: 'layout', type: 'enum', options: () => ['none', 'panel1', 'panel2'], def: 'none' },
  panel1MinSize: { group: 'layout', type: 'number', min: 0 },
  panel2MinSize: { group: 'layout', type: 'number', min: 0 },
  isSplitterFixed: { group: 'behavior', type: 'bool', def: false },
  panel1Collapsed: { group: 'layout', type: 'bool', def: false },
  panel2Collapsed: { group: 'layout', type: 'bool', def: false },
  // TableLayoutPanel: CSS track sizes; DataGrid: header list / sample rows
  columns: { group: 'data', type: t => (t === 'TableLayoutPanel' ? 'text' : 'columns'), placeholder: t => (t === 'TableLayoutPanel' ? '200px 1fr' : '') },
  rows: { group: 'data', type: t => (t === 'TableLayoutPanel' ? 'text' : 'json'), placeholder: t => (t === 'TableLayoutPanel' ? 'auto 1fr' : '') },
  selectedIndex: { group: 'data', type: 'number', min: -1 },
  multiSelect: { group: 'behavior', type: 'bool', def: false },
  value: { group: 'data', type: t => (t === 'DateTimePicker' ? 'text' : 'number'), placeholder: t => (t === 'DateTimePicker' ? '2026-12-31' : '') },
  minimum: { group: 'data', type: 'number' },
  maximum: { group: 'data', type: 'number' },
  increment: { group: 'data', type: 'number' },
  decimals: { group: 'data', type: 'number', min: 0 },
  step: { group: 'data', type: 'number', min: 1 },
  format: { group: 'data', type: 'enum', options: () => ['date', 'time', 'datetime'], def: 'date' },
  minDate: { group: 'data', type: 'text', placeholder: '2000-01-01' },
  maxDate: { group: 'data', type: 'text', placeholder: '2099-12-31' },
  group: { group: 'behavior', type: 'text' },
  multiline: { group: 'behavior', type: 'bool', def: false },
  dialogResult: { group: 'behavior', type: 'enum', options: () => ['ok', 'cancel', 'yes', 'no', 'abort', 'retry', 'ignore'], def: 'none' },
  shortcut: { group: 'behavior', type: 'text', placeholder: 'Ctrl+S' },
  interval: { group: 'behavior', type: 'number', min: 1 },
  enabled: { group: 'behavior', type: 'bool', def: true },
  visible: { group: 'behavior', type: 'bool', def: true },
  checked: { group: 'behavior', type: 'bool', def: false },
  password: { group: 'behavior', type: 'bool', def: false },
  readOnly: { group: 'behavior', type: 'bool', def: false },
  maxLength: { group: 'behavior', type: 'number', min: 0 },
  tabIndex: { group: 'behavior', type: 'number' },
  tooltip: { group: 'behavior', type: 'text' },
  style: { group: 'style', type: 'style' },
  states: { group: 'style', type: 'json' },
  animations: { group: 'style', type: 'animations' },
  // form
  form: { group: 'window', type: 'text', mono: true },
  title: { group: 'window', type: 'text' },
  minWidth: { group: 'window', type: 'number', min: 0 },
  minHeight: { group: 'window', type: 'number', min: 0 },
  resizable: { group: 'window', type: 'bool', def: true },
  theme: { group: 'window', type: 'enum', options: () => ['system', 'light', 'dark'], def: 'system' },
  accent: { group: 'window', type: 'color', placeholder: '#6F5FD0' },
  titleBar: { group: 'window', type: 'enum', options: () => ['system', 'custom', 'none'], def: 'system' },
  stylesheet: { group: 'window', type: 'text', mono: true, placeholder: 'assets/app.css' },
  startPosition: { group: 'window', type: 'enum', options: () => ['center', 'manual'], def: 'center' },
  acceptButton: { group: 'window', type: 'enum', options: (t, doc) => buttons(doc) },
  cancelButton: { group: 'window', type: 'enum', options: (t, doc) => buttons(doc) },
};

function buttons(doc) {
  return doc ? doc.all().filter(e => e.def.type === 'Button').map(e => e.def.id) : [];
}

/** Inspector rows for a control type (or the form), from the SDK catalog, grouped. */
const ITEM_TYPES = new Set(['NavigationItem', 'MenuItem', 'MenuSeparator', 'TabPage', 'SplitterPanel', 'ToolStripSeparator']);

const PLACING_PANELS = new Set(['StackPanel', 'FlowLayoutPanel', 'TableLayoutPanel', 'SettingsCard', 'ToolStrip', 'StatusStrip']);
const CELL = ['column', 'row', 'columnSpan', 'rowSpan'];

/** parentType/def (optional) drop rows the parent ignores: a layout panel places its children itself. */
export function rowsFor(catalog, type, parentType, def) {
  let names;
  if (type === 'UserControlRoot') {
    names = ['foreColor', 'backColor', 'backgroundImage', 'backgroundImageLayout', 'font', 'style'];   // a user control's own top level: its size has its own row
  } else if (type === 'Form') {
    names = catalog.formProperties.filter(p => !['$schema', 'controls', 'events', 'width', 'height'].includes(p));   // size: own row
  } else {
    const kind = catalog.controls.find(c => c.name === type);
    // Components (Timer) have no place on screen: only their own settings and enabled.
    // Items drawn by their parent (nav and menu entries) are not placed: no layout rows.
    const common = kind?.visual === false ? ['enabled']
      : ITEM_TYPES.has(type) ? catalog.commonProperties.filter(p => PROPS[p]?.group !== 'layout')
      : catalog.commonProperties;
    names = [...common, ...(kind?.properties || [])].filter(p => !['id', 'type', 'events', 'children'].includes(p));
    if (parentType !== undefined) {
      const placed = PLACING_PANELS.has(parentType);
      names = names.filter(p => !(placed && ['x', 'y', 'anchor', 'dock'].includes(p)) &&
        !(CELL.includes(p) && parentType !== 'TableLayoutPanel' && def?.[p] === undefined));
    }
  }
  const rows = [...new Set(names)].map(name => {   // a control may list a common property again (Label's textAlign)
    const meta = { name, ...(PROPS[name] || { group: 'other', type: 'json' }) };
    // A control's opacity is its own; the form's is the window's.
    if (name === 'opacity' && type !== 'Form') meta.group = 'appearance';
    if (typeof meta.def === 'function') meta.def = meta.def(type);
    // Some properties depend on the control (DateTimePicker's value is a date string).
    if (typeof meta.type === 'function') meta.type = meta.type(type);
    if (typeof meta.placeholder === 'function') meta.placeholder = meta.placeholder(type);
    return meta;
  });
  // x/y and width/height share a row.
  return GROUPS.map(g => ({ group: g, rows: rows.filter(r => r.group === g) })).filter(g => g.rows.length);
}

/**
 * The style after editing one row: `now` is the control's style as it is now (not as the grid drew it,
 * or a second edit puts the first one back), `key` the row's key before, `newKey` after ('' = remove).
 * Keeps the order of the other rows.
 */
export function styleWith(now, key, newKey, value) {
  const n = {};
  for (const k of Object.keys(now || {})) {
    if (k === key) { if (newKey) n[newKey] = value; }
    else if (k !== newKey) n[k] = now[k];
  }
  if (newKey && !(key in (now || {}))) n[newKey] = value;
  return n;
}

/** Common CSS properties offered when adding a style row. */
export const STYLE_KEYS = ['color', 'background', 'fontSize', 'fontWeight', 'borderRadius', 'border', 'padding', 'opacity', 'textAlign', 'letterSpacing', 'boxShadow'];
