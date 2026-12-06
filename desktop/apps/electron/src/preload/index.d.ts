import type { ScheduleDesktopApi } from './index.js'

declare global {
  interface Window {
    scheduleApi?: ScheduleDesktopApi
  }
}

export {}
