import { create } from 'zustand'
import type {
  ActiveWeekBundle,
  Semester,
  TodaySchedule,
} from '@fjnu-schedule/core'

interface ScheduleStoreState {
  semesters: Semester[]
  activeWeek: ActiveWeekBundle | null
  todaySchedule: TodaySchedule
  selectedWeek: number | null
  showWeekend: boolean
  showNonCurrentWeek: boolean
  loading: boolean
  error: string | null

  refreshAll: (requestedWeek?: number | null) => Promise<void>
  selectWeek: (week: number) => Promise<void>
  returnToCurrentWeek: () => Promise<void>
  toggleShowWeekend: () => void
  toggleShowNonCurrentWeek: () => void
  clearError: () => void
}

export const useScheduleStore = create<ScheduleStoreState>((set, get) => ({
  semesters: [],
  activeWeek: null,
  todaySchedule: { kind: 'no_active_semester' },
  selectedWeek: null,
  showWeekend: true,
  showNonCurrentWeek: false,
  loading: false,
  error: null,

  refreshAll: async (requestedWeek) => {
    const api = window.scheduleApi
    if (!api) return
    const targetWeek = requestedWeek !== undefined ? requestedWeek : get().selectedWeek
    set({ loading: true, error: null })
    try {
      const [semesters, activeWeek, todaySchedule] = await Promise.all([
        api.listSemesters(),
        api.getActiveWeek(targetWeek),
        api.getTodaySchedule(),
      ])
      set({
        semesters,
        activeWeek,
        todaySchedule,
        selectedWeek: activeWeek ? activeWeek.schedule.week : null,
        loading: false,
      })
    } catch (error) {
      set({
        loading: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  },

  selectWeek: async (week) => {
    const activeWeek = get().activeWeek
    const maxWeeks = activeWeek?.semester.config?.totalWeeks ?? 20
    const bounded = Math.max(1, Math.min(maxWeeks, week))
    set({ selectedWeek: bounded })
    await get().refreshAll(bounded)
  },

  returnToCurrentWeek: async () => {
    set({ selectedWeek: null })
    await get().refreshAll(null)
  },

  toggleShowWeekend: () => set((s) => ({ showWeekend: !s.showWeekend })),
  toggleShowNonCurrentWeek: () => set((s) => ({ showNonCurrentWeek: !s.showNonCurrentWeek })),
  clearError: () => set({ error: null }),
}))
