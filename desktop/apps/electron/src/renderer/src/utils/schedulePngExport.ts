import {
  findSectionTime,
  type ActiveWeekBundle,
} from '@fjnu-schedule/core'
import { COURSE_COLOR_PALETTE, resolveCourseColor } from '../constants/courseColors'

const WEEKDAYS = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日']

/** 使用原生 HTML5 Canvas 渲染高清周课表 PNG 并触发下载 */
export function exportWeekScheduleToPng(bundle: ActiveWeekBundle, showWeekend = true): void {
  const config = bundle.semester.config
  if (!config) return

  const days = showWeekend ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5]
  const totalSections = config.totalSections
  const leftColW = 92
  const colW = 190
  const headerH = 88
  const rowH = 74
  const width = leftColW + days.length * colW + 24
  const height = headerH + totalSections * rowH + 24

  const canvas = document.createElement('canvas')
  const dpr = 2
  canvas.width = width * dpr
  canvas.height = height * dpr
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.scale(dpr, dpr)
  ctx.fillStyle = '#f8fafc'
  ctx.fillRect(0, 0, width, height)

  // 标题栏
  ctx.fillStyle = '#0f172a'
  ctx.font = 'bold 20px "Microsoft YaHei", sans-serif'
  ctx.fillText(
    `${bundle.semester.displayName} · 第 ${bundle.schedule.week} 周`,
    20,
    34,
  )
  ctx.fillStyle = '#64748b'
  ctx.font = '12px "Microsoft YaHei", sans-serif'
  ctx.fillText(
    `${bundle.schedule.monday} ~ ${bundle.schedule.sunday} · 福建师范大学课程表桌面版`,
    20,
    56,
  )

  const tableTop = headerH
  // 列头
  ctx.font = 'bold 14px "Microsoft YaHei", sans-serif'
  days.forEach((day, idx) => {
    const x = leftColW + idx * colW
    ctx.fillStyle = '#1e293b'
    ctx.fillText(WEEKDAYS[day], x + colW / 2 - 14, tableTop - 10)
  })

  // 网格线与节次时间
  for (let sec = 1; sec <= totalSections; sec += 1) {
    const y = tableTop + (sec - 1) * rowH
    ctx.strokeStyle = '#e2e8f0'
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(12, y)
    ctx.lineTo(width - 12, y)
    ctx.stroke()

    const time = findSectionTime(config, sec)
    ctx.fillStyle = '#334155'
    ctx.font = 'bold 13px "Microsoft YaHei", sans-serif'
    ctx.fillText(`${sec}`, 38, y + 26)
    if (time) {
      ctx.fillStyle = '#64748b'
      ctx.font = '11px monospace'
      ctx.fillText(time.start, 24, y + 44)
      ctx.fillText(time.end, 24, y + 58)
    }
  }

  // 课程卡片
  for (const course of bundle.schedule.arrangements) {
    const colIdx = days.indexOf(course.dayOfWeek)
    if (colIdx < 0) continue

    const color = resolveCourseColor(course.name, bundle.courseNotes)
    const paletteItem = COURSE_COLOR_PALETTE[color.index] ?? COURSE_COLOR_PALETTE[0]
    const x = leftColW + colIdx * colW + 4
    const y = tableTop + (course.startSection - 1) * rowH + 4
    const cardW = colW - 8
    const cardH = (course.endSection - course.startSection + 1) * rowH - 8

    ctx.fillStyle = `${paletteItem.swatch}20`
    ctx.strokeStyle = paletteItem.swatch
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.roundRect(x, y, cardW, cardH, 10)
    ctx.fill()
    ctx.stroke()

    ctx.fillStyle = '#0f172a'
    ctx.font = 'bold 13px "Microsoft YaHei", sans-serif'
    ctx.fillText(course.name.slice(0, 12), x + 10, y + 24)
    ctx.fillStyle = '#475569'
    ctx.font = '11px "Microsoft YaHei", sans-serif'
    if (course.location) {
      ctx.fillText(course.location.slice(0, 15), x + 10, y + 44)
    }
    if (course.teacher) {
      ctx.fillText(course.teacher.slice(0, 14), x + 10, y + 62)
    }
  }

  const dataUrl = canvas.toDataURL('image/png')
  const link = document.createElement('a')
  link.href = dataUrl
  link.download = `fjnu-schedule-week${bundle.schedule.week}.png`
  link.click()
}
