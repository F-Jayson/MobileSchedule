import { BookOpen, CalendarRange, Compass, Sparkles } from 'lucide-react'

export type UpcomingFeatureId = 'school-schedule' | 'room-schedule' | 'forecast-schedule'

interface FeatureMeta {
  title: string
  subtitle: string
  description: string
  highlights: string[]
  icon: typeof BookOpen
}

const FEATURE_META: Record<UpcomingFeatureId, FeatureMeta> = {
  'school-schedule': {
    title: '全校课表查看',
    subtitle: '跨学院与班级课表浏览入口',
    description:
      '支持按学院、专业、年级与行政班级快速检索并浏览全校各班级的完整周课表，方便跨专业旁听与排课参考。',
    highlights: ['按学院 / 专业 / 班级多级筛选', '完整周课表网格浏览', '课程教师与地点快速检索'],
    icon: BookOpen,
  },
  'room-schedule': {
    title: '教室课表查看',
    subtitle: '单间教室全周排课占用视图入口',
    description:
      '支持按校区、教学楼与教室编号查询指定教室的整周课程安排与占用时段，直观掌握教室使用节奏。',
    highlights: ['按校区 / 楼栋 / 教室号定位', '单间教室 7×12 节排课透视', '支持按周次切换查看'],
    icon: CalendarRange,
  },
  'forecast-schedule': {
    title: '前瞻课表',
    subtitle: '基于同专业上一届历史课表的下学期推算入口',
    description:
      '在学校官方正式课表公布前，根据一年前相同专业高一年级的历史课表推算下学期可能的课程安排（例如 2024 级参考一年前 2023 级同专业课表），辅助提前规划选课与学习节奏。',
    highlights: [
      '自动匹配同学院同专业上一年级历史课表',
      '标注“历史推算参考”与正式课表区分',
      '官方发布后支持一键切换或对比差异',
    ],
    icon: Compass,
  },
}

interface FeatureEntryPageProps {
  featureId: UpcomingFeatureId
}

export function FeatureEntryPage({ featureId }: FeatureEntryPageProps) {
  const meta = FEATURE_META[featureId]
  const Icon = meta.icon

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto p-6">
      <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-7 shadow-2xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start gap-4">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white shadow-xs"
            style={{ backgroundColor: 'var(--brand-primary)' }}
          >
            <Icon className="h-6 w-6" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold">{meta.title}</h2>
              <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-950/50 dark:text-blue-300">
                <Sparkles className="h-3 w-3" />
                功能入口已预留
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{meta.subtitle}</p>
          </div>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {meta.description}
        </p>

        <div className="mt-5 rounded-xl border border-slate-100 bg-slate-50/80 p-4 dark:border-slate-800 dark:bg-slate-800/50">
          <div className="mb-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
            规划能力要点
          </div>
          <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
            {meta.highlights.map((item) => (
              <li key={item} className="flex items-center gap-2">
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: 'var(--brand-primary)' }}
                />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  )
}
