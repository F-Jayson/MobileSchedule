import {
  BookOpen,
  Building2,
  CalendarDays,
  CalendarRange,
  CheckSquare,
  Clock3,
  Compass,
  DownloadCloud,
  Settings,
  Users,
} from 'lucide-react'
import type { NavTab, ThemeColor } from '@renderer/stores/appStore'

/** 侧边栏导航项；`requiresAuth` 为 false 的页面未登录也可访问。 */
export const NAV_ITEMS: Array<{
  id: NavTab
  label: string
  icon: typeof CalendarDays
  requiresAuth: boolean
}> = [
  { id: 'schedule', label: '周课表', icon: CalendarDays, requiresAuth: true },
  { id: 'today', label: '今日课程', icon: Clock3, requiresAuth: true },
  { id: 'import', label: '课表导入', icon: DownloadCloud, requiresAuth: true },
  { id: 'tasks', label: '待办中心', icon: CheckSquare, requiresAuth: true },
  { id: 'rooms', label: '空教室', icon: Building2, requiresAuth: false },
  { id: 'school-schedule', label: '全校课表', icon: BookOpen, requiresAuth: false },
  { id: 'room-schedule', label: '教室课表', icon: CalendarRange, requiresAuth: false },
  { id: 'forecast-schedule', label: '前瞻课表', icon: Compass, requiresAuth: false },
  { id: 'compare', label: '空闲对比', icon: Users, requiresAuth: true },
  { id: 'settings', label: '设置中心', icon: Settings, requiresAuth: true },
]

export const THEME_PALETTES: Array<{ id: ThemeColor; label: string; dot: string }> = [
  { id: 'sky-blue', label: '晴空蓝', dot: '#2563eb' },
  { id: 'fjnu-crimson', label: '师大绛红', dot: '#be123c' },
  { id: 'star-teal', label: '星雨青绿', dot: '#08796f' },
  { id: 'dusk-violet', label: '暮山紫', dot: '#7c3aed' },
]
