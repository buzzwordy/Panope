// Lightweight persisted preferences (Electron renderer localStorage lives in the
// app's user-data dir, so it survives restarts).

export type Density = 'comfortable' | 'compact'

export type ThemeId = 'system' | 'dark' | 'light' | 'github-dark' | 'github-light'

/** True when the OS currently prefers a dark UI. */
export function systemPrefersDark(): boolean {
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch {
    return true
  }
}

/** Which CodeMirror / icon base a theme id maps to, resolving System live. */
export function themeBase(id: ThemeId): 'dark' | 'light' {
  if (id === 'system') return systemPrefersDark() ? 'dark' : 'light'
  return id === 'light' || id === 'github-light' ? 'light' : 'dark'
}

/** The data-theme attribute value to stamp for a theme id (System resolves). */
export function resolveDataTheme(id: ThemeId): string {
  if (id === 'system') return systemPrefersDark() ? 'dark' : 'light'
  return id
}

export const REFRESH_CHOICES: Array<{ seconds: number; label: string }> = [
  { seconds: 0, label: 'Off' },
  { seconds: 5, label: '5s' },
  { seconds: 10, label: '10s' },
  { seconds: 30, label: '30s' },
  { seconds: 60, label: '60s' }
]

export const THEMES: Array<{ id: ThemeId; label: string }> = [
  { id: 'system', label: 'System' },
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'github-dark', label: 'GitHub Dark' },
  { id: 'github-light', label: 'GitHub Light' }
]

/** A named list configuration: filters + column set, recallable per resource. */
export interface SavedView {
  name: string
  search: string
  labelFilter: string
  namespace: string
  /** hidden column ids at save time (undefined = catalog defaults) */
  hiddenColumns?: string[]
  /** status variants the view is narrowed to (empty/undefined = all) */
  statusFilter?: string[]
}

export interface Prefs {
  theme: ThemeId
  favorites: string[]
  density: Density
  /** hidden column ids per resource key */
  hiddenColumns: Record<string, string[]>
  lastNamespace?: string
  /** flash dashboard panels when new problems / warnings appear */
  alertFlash: boolean
  /** dashboard panel arrangement: explicit order + hidden ids */
  dashboardLayout: { order: string[]; hidden: string[] }
  /** saved list views per resource key */
  savedViews: Record<string, SavedView[]>
  /** sidebar width in px (drag handle); undefined = the token default */
  sidebarWidth?: number
  /** ask GitHub for a newer release on startup (the only non-cluster request) */
  updateCheck: boolean
  /** seconds between list re-fetches; 0 leaves updates to the watch alone */
  refreshSeconds: number
  /** release the user dismissed, so the same version isn't announced twice */
  updateSkipped?: string
  /** sidebar sections the user opened or closed, by name; others use their default */
  sidebarSections?: Record<string, boolean>
}

const KEY = 'panope.prefs.v1'
const DEFAULTS: Prefs = {
  theme: 'dark',
  favorites: [],
  density: 'comfortable',
  hiddenColumns: {},
  alertFlash: true,
  dashboardLayout: { order: [], hidden: [] },
  savedViews: {},
  updateCheck: true,
  refreshSeconds: 10
}

export function loadPrefs(): Prefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY) || '{}') as Partial<Prefs>) }
  } catch {
    return { ...DEFAULTS }
  }
}

export function savePrefs(patch: Partial<Prefs>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...loadPrefs(), ...patch }))
  } catch {
    /* ignore quota / disabled storage */
  }
}
