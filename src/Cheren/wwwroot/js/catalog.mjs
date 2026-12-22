// What the IDE derives from the SDK catalog: containment rules, toolbox groups, new-control defaults.
// Unknown types (a newer SDK) still work: they land in "Other" with no defaults.

import { FORM } from './doc.mjs';

export function kind(catalog, type) {
  return catalog.controls.find(c => c.name === type) || null;
}

/** May childType go into parentType ('Form' = the form)? Same rules as the generator (NUI012). */
export function rulesFor(catalog) {
  return {
    canContain(parentType, childType) {
      const child = kind(catalog, childType);
      if (!child) return parentType === FORM;
      if (parentType === FORM) return !child.parents;
      const parent = kind(catalog, parentType);
      if (!parent?.isContainer || child.visual === false) return false;
      if (parent.children && !parent.children.includes(childType)) return false;
      if (child.parents && !child.parents.includes(parentType)) return false;
      return true;
    },
  };
}

/** Toolbox sections; types not listed (and not hidden) go to "other". */
export const TOOLBOX = [
  { group: 'common', types: ['Label', 'LinkLabel', 'Button', 'TextBox', 'CheckBox', 'ToggleSwitch', 'RadioButton', 'ComboBox', 'ListBox', 'NumericUpDown', 'TrackBar', 'DateTimePicker', 'ProgressBar', 'ProgressRing', 'InfoBar', 'PictureBox', 'DataGrid', 'ListView', 'TreeView', 'CheckedListBox', 'MaskedTextBox', 'MonthCalendar', 'RichTextBox', 'HtmlView'] },
  { group: 'containers', types: ['Panel', 'GroupBox', 'TabControl', 'StackPanel', 'FlowLayoutPanel', 'TableLayoutPanel', 'SettingsCard', 'Expander', 'SplitContainer', 'Flyout'] },
  { group: 'navigation', types: ['NavigationView', 'WindowButtons'] },
  { group: 'menus', types: ['MenuStrip', 'ToolStrip', 'StatusStrip', 'ContextMenu'] },
  { group: 'components', types: ['Timer', 'ErrorProvider', 'NotifyIcon'] },
];

/** Added through their parent (outline / context menu), not from the toolbox. */
export const NOT_IN_TOOLBOX = ['TabPage', 'MenuItem', 'MenuSeparator', 'NavigationItem', 'SplitterPanel', 'ToolStripButton', 'ToolStripSeparator', 'StatusLabel'];

/** Containers that lay their children out (no x/y; dragging reorders). */
export const LAYOUT_TYPES = ['StackPanel', 'FlowLayoutPanel', 'TableLayoutPanel', 'SettingsCard', 'ToolStrip', 'StatusStrip'];

/** Docked by default (runtime dockDefault): the designer treats them like docked controls. */
export const DEFAULT_DOCK = { MenuStrip: 'top', ToolStrip: 'top', StatusStrip: 'bottom' };

export function toolboxGroups(catalog, exclude = null) {
  const known = new Set(TOOLBOX.flatMap(g => g.types));
  const present = new Set(catalog.controls.map(c => c.name));
  const groups = TOOLBOX.map(g => ({ group: g.group, types: g.types.filter(t => present.has(t)) }));
  const other = catalog.controls.filter(c => !c.userControl).map(c => c.name).filter(t => !known.has(t) && !NOT_IN_TOOLBOX.includes(t));
  if (other.length) groups.push({ group: 'other', types: other });
  // The project's user controls (not the one being designed: it cannot contain itself).
  const project = catalog.controls.filter(c => c.userControl && c.userControl !== exclude).map(c => c.name);
  if (project.length) groups.unshift({ group: 'project', types: project });
  return groups.filter(g => g.types.length);
}

/**
 * The catalog plus the project's user controls as control types (name = class name), checked like the
 * SDK's UserControl kind. ucs: [{ name, fullName }].
 */
export function withUserControls(catalog, ucs) {
  const base = catalog.controls.filter(c => !c.userControl);
  const uc = catalog.userControl || { isContainer: false, events: ['Click'], defaultEvent: 'Click', properties: [], visual: true };
  catalog.controls = [...base, ...ucs.filter(u => !base.some(b => b.name === u.name)).map(u => ({ ...uc, name: u.name, userControl: u.fullName }))];
  return catalog;
}

/**
 * What the page draws for a schema that places user controls: each instance becomes a "UserControl" box
 * holding the user control's own controls (ids "card1.x"), as Nelian.Forms does at run time.
 * schemas: full name -> parsed user control schema; names: type name -> full name.
 */
export function expandUserControls(schema, schemas, names, depth = 0) {
  if (!schemas?.size || depth > 8) return schema;
  const copy = structuredClone(schema);
  const walk = (list, prefix) => (list || []).forEach(def => {
    const full = names[def.type];
    const uc = full && schemas.get(full);
    if (uc) {
      const inner = expandUserControls({ controls: uc.controls || [] }, schemas, names, depth + 1).controls;
      def.type = 'UserControl';
      def.userControl = full;
      if (def.width == null && uc.width != null) def.width = uc.width;
      if (def.height == null && uc.height != null) def.height = uc.height;
      // As the runtime does (UserControl.ExpandInto): its own style is the base, the instance's wins;
      // states, anchor and the appearance properties come from it unless the instance sets them.
      if (uc.style) def.style = { ...uc.style, ...(def.style || {}) };
      for (const k of ['states', 'anchor', 'foreColor', 'backColor', 'backgroundImage', 'backgroundImageLayout', 'font'])
        if (def[k] == null && uc[k] != null) def[k] = structuredClone(uc[k]);
      def.children = prefixIds(structuredClone(inner), def.id);
    } else if (Array.isArray(def.children)) walk(def.children, prefix);
  });
  walk(copy.controls, '');
  return copy;
}

function prefixIds(list, prefix) {
  for (const d of list) {
    d.id = prefix + '.' + d.id;
    if (d.contextMenu) d.contextMenu = prefix + '.' + d.contextMenu;
    if (Array.isArray(d.children)) prefixIds(d.children, prefix);
  }
  return list;
}

/**
 * A new control's definition (WinForms-like sizes; Text = name). `next(type)` gives unique ids for
 * child items (tab pages, menu items) so they don't clash with each other.
 */
export function newControl(type, id, next) {
  const d = { id, type };
  switch (type) {
    case 'Button': return { ...d, text: id, width: 112, height: 32 };
    case 'TextBox': return { ...d, width: 200, height: 32 };
    case 'Label': case 'LinkLabel': case 'CheckBox': case 'RadioButton': return { ...d, text: id };
    case 'Panel': return { ...d, width: 240, height: 160 };
    case 'GroupBox': return { ...d, text: id, width: 240, height: 160 };
    case 'ComboBox': return { ...d, width: 160, items: [] };
    case 'ListBox': return { ...d, width: 160, height: 120, items: [] };
    case 'NumericUpDown': return { ...d, width: 120, value: 0, minimum: 0, maximum: 100 };
    case 'TrackBar': return { ...d, width: 200, value: 0, minimum: 0, maximum: 10 };
    case 'DateTimePicker': return { ...d, width: 200 };
    case 'ProgressBar': return { ...d, width: 200, value: 30 };
    case 'PictureBox': return { ...d, width: 100, height: 100 };
    case 'DataGrid': return { ...d, width: 360, height: 200, columns: [{ header: 'Column1' }, { header: 'Column2' }] };
    case 'TabControl': {
      const a = next('TabPage'), b = next('TabPage');
      return { ...d, width: 360, height: 240, children: [{ id: a, type: 'TabPage', text: a }, { id: b, type: 'TabPage', text: b }] };
    }
    case 'TabPage': return { ...d, text: id };
    case 'MenuStrip': {
      const f = next('MenuItem');
      return { ...d, children: [{ id: f, type: 'MenuItem', text: 'File' }] };
    }
    case 'MenuItem': return { ...d, text: id };
    case 'Timer': return { ...d, interval: 100 };
    case 'StackPanel': return { ...d, width: 240, height: 200, spacing: 8, children: [] };
    case 'FlowLayoutPanel': return { ...d, width: 320, height: 200, spacing: 8, children: [] };
    case 'TableLayoutPanel': return { ...d, width: 320, height: 200, columns: '1fr 1fr', spacing: 8, children: [] };
    case 'SettingsCard': return { ...d, text: id, description: '', width: 480, children: [] };
    case 'ToggleSwitch': return { ...d, checked: false };
    case 'ProgressRing': return { ...d };
    case 'InfoBar': return { ...d, text: id, severity: 'info', width: 400 };
    case 'HtmlView': return { ...d, width: 240, height: 160, html: '<p style="padding:12px">HtmlView</p>' };
    case 'WindowButtons': return { ...d, width: 138, height: 32 };
    case 'NavigationView': {
      const a = next('NavigationItem'), b = next('NavigationItem');
      return { ...d, width: 80, dock: 'left', compact: true, selectedIndex: 0, children: [
        { id: a, type: 'NavigationItem', text: a, icon: '\uE80F' }, { id: b, type: 'NavigationItem', text: b, icon: '\uE713', footer: true }] };
    }
    case 'NavigationItem': return { ...d, text: id, icon: '\uE8A5' };
    case 'ContextMenu': {
      const m = next('MenuItem');
      return { ...d, children: [{ id: m, type: 'MenuItem', text: m }] };
    }
    case 'TreeView': return { ...d, width: 220, height: 260, nodes: [{ text: 'Node0', expanded: true, children: [{ text: 'Node1' }, { text: 'Node2' }] }] };
    case 'ListView': return { ...d, width: 400, height: 220, view: 'details', columns: [{ header: 'Column1', width: 180 }, { header: 'Column2', width: 120 }], items: [] };
    case 'SplitContainer': {
      const a = next('SplitterPanel'), b = next('SplitterPanel');
      return { ...d, width: 480, height: 280, splitterDistance: 160, children: [{ id: a, type: 'SplitterPanel', children: [] }, { id: b, type: 'SplitterPanel', children: [] }] };
    }
    case 'SplitterPanel': return { ...d, children: [] };
    case 'ToolStrip': {
      const b = next('ToolStripButton');
      return { ...d, children: [{ id: b, type: 'ToolStripButton', text: b, icon: '\uE710' }] };
    }
    case 'StatusStrip': {
      const l = next('StatusLabel');
      return { ...d, children: [{ id: l, type: 'StatusLabel', text: l, spring: true }] };
    }
    case 'ToolStripButton': return { ...d, text: id, icon: '\uE710' };
    case 'CheckedListBox': return { ...d, width: 200, height: 120, items: ['Item1', 'Item2', 'Item3'], checkedIndices: [] };
    case 'MaskedTextBox': return { ...d, width: 200, mask: '(000) 000-0000' };
    case 'MonthCalendar': return { ...d, width: 260 };
    case 'RichTextBox': return { ...d, width: 320, height: 160 };
    case 'NotifyIcon': return { ...d, text: id };
    case 'Expander': return { ...d, text: id, description: '', expanded: true, width: 400, height: 160, children: [] };
    case 'Flyout': return { ...d, width: 260, height: 140, children: [] };
    case 'StatusLabel': return { ...d, text: id };
    default: return d;
  }
}

/** The child type a container adds with "Add item" (tab pages, menu items), or null. */
export function itemTypeOf(type) {
  return type === 'TabControl' ? 'TabPage'
    : type === 'MenuStrip' || type === 'MenuItem' || type === 'ContextMenu' ? 'MenuItem'
    : type === 'NavigationView' ? 'NavigationItem'
    : type === 'ToolStrip' ? 'ToolStripButton'
    : type === 'StatusStrip' ? 'StatusLabel'
    : null;
}

/** The separator a container adds with "Add separator", or null. */
export function separatorOf(type) {
  return type === 'MenuItem' || type === 'ContextMenu' ? 'MenuSeparator'
    : type === 'ToolStrip' || type === 'StatusStrip' ? 'ToolStripSeparator'
    : null;
}
