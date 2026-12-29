// The 55 built-in icon names of Orca 1.4.324 (declarative/orca-components.d.ts, IconName), in its order. A test compares them with the installed Orca.
export const ICONS = [
  'activity', 'bar-chart-3', 'bell', 'blocks', 'book', 'bot', 'bug', 'calendar',
  'cloud', 'code', 'database', 'file-text', 'flag', 'folder', 'gauge', 'globe',
  'hammer', 'layers', 'lightbulb', 'package', 'plug', 'puzzle', 'rocket', 'star',
  'terminal', 'wrench', 'zap', 'add', 'remove', 'delete', 'edit', 'refresh',
  'search', 'settings', 'check', 'close', 'info', 'warning', 'error', 'open-external',
  'copy', 'download', 'upload', 'play', 'pause', 'stop', 'more', 'expand',
  'collapse', 'next', 'filter', 'branch', 'file', 'agent', 'link'
] as const
export type Icon = (typeof ICONS)[number]
export const DEFAULT_ICON: Icon = 'layers'
/** A stored value that is not one of the names gives the default icon. */
export const iconOf = (value: unknown): Icon => ICONS.find((name) => name === value) ?? DEFAULT_ICON
