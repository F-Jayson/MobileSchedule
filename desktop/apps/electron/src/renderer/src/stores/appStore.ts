import { create } from 'zustand'
import type {
  AppBootstrapInfo,
  DatabaseHealthReport,
  ScheduleChangeEvent,
} from '@fjnu-schedule/core'

export type NavTab =
  | 'schedule'
  | 'today'
  | 'import'
  | 'tasks'
  | 'rooms'
  | 'school-schedule'
  | 'room-schedule'
  | 'forecast-schedule'
  | 'compare'
  | 'settings'
export type ThemeMode = 'light' | 'dark'
export type ThemeColor = 'sky-blue' | 'fjnu-crimson' | 'star-teal' | 'dusk-violet'

interface AppStoreState {
  activeTab: NavTab
  themeMode: ThemeMode
  themeColor: ThemeColor
  bootstrap: AppBootstrapInfo | null
  dbHealth: DatabaseHealthReport | null
  lastBusEvent: ScheduleChangeEvent | null
  errorMessage: string | null
  setActiveTab: (tab: NavTab) => void
  toggleThemeMode: () => void
  setThemeColor: (color: ThemeColor) => void
  setBootstrap: (info: AppBootstrapInfo) => void
  setDbHealth: (report: DatabaseHealthReport) => void
  setLastBusEvent: (event: ScheduleChangeEvent) => void
  setErrorMessage: (message: string | null) => void
}

export const useAppStore = create<AppStoreState>((set) => ({
  activeTab: 'schedule',
  themeMode: 'light',
  themeColor: 'sky-blue',
  bootstrap: null,
  dbHealth: null,
  lastBusEvent: null,
  errorMessage: null,
  setActiveTab: (activeTab) => set({ activeTab }),
  toggleThemeMode: () =>
    set((state) => ({ themeMode: state.themeMode === 'light' ? 'dark' : 'light' })),
  setThemeColor: (themeColor) => set({ themeColor }),
  setBootstrap: (bootstrap) => set({ bootstrap }),
  setDbHealth: (dbHealth) => set({ dbHealth }),
  setLastBusEvent: (lastBusEvent) => set({ lastBusEvent }),
  setErrorMessage: (errorMessage) => set({ errorMessage }),
}))
