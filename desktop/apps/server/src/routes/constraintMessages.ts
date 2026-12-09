/**
 * 把 SQLite 约束失败翻译成可读响应。
 *
 * 数据库层的触发器与唯一索引只抛 `SQLITE_CONSTRAINT: <中文说明>`，
 * 直接透传会让客户端看到英文错误码，或落到兜底的 400 分支里失去语义。
 */

export interface ConstraintViolation {
  status: number
  message: string
}

interface ConstraintRule {
  match: RegExp
  status: number
  message: string
}

const RULES: ConstraintRule[] = [
  {
    match: /课程星期或节次不合法/,
    status: 422,
    message: '课程星期或节次不合法：星期必须在 1-7 之间，且结束节次不得小于开始节次。',
  },
  {
    match: /课程周次必须在 1-60 之间/,
    status: 422,
    message: '课程周次超出允许范围（1-60），请检查导入数据后重试。',
  },
  {
    match: /UNIQUE constraint failed: course_notes/,
    status: 409,
    message: '该课程的笔记已存在，请刷新后重试。',
  },
  {
    match: /FOREIGN KEY constraint failed/,
    status: 409,
    message: '数据关联已变化（学期或导入批次可能已被删除），请刷新后重试。',
  },
  {
    match: /SQLITE_CONSTRAINT/,
    status: 422,
    message: '数据不满足约束条件，已拒绝写入。',
  },
]

export function describeConstraintViolation(error: unknown): ConstraintViolation | null {
  if (!(error instanceof Error)) return null
  const text = `${error.name}: ${error.message}`
  for (const rule of RULES) {
    if (rule.match.test(text)) return { status: rule.status, message: rule.message }
  }
  return null
}
