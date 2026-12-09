import { describe, expect, it } from 'vitest'

import { describeConstraintViolation } from '../src/routes/constraintMessages.js'

describe('约束失败翻译', () => {
  it('把课程星期/节次触发器文案翻成 422', () => {
    const error = new Error(
      'SQLITE_CONSTRAINT: 课程星期或节次不合法：星期必须在 1-7 之间，结束节次不得小于开始节次',
    )
    expect(describeConstraintViolation(error)).toEqual({
      status: 422,
      message: '课程星期或节次不合法：星期必须在 1-7 之间，且结束节次不得小于开始节次。',
    })
  })

  it('把周次越界触发器文案翻成 422', () => {
    const error = new Error('SQLITE_CONSTRAINT: 课程周次必须在 1-60 之间')
    expect(describeConstraintViolation(error)?.status).toBe(422)
    expect(describeConstraintViolation(error)?.message).toContain('周次超出允许范围')
  })

  it('唯一索引与外键冲突翻成 409', () => {
    expect(
      describeConstraintViolation(new Error('SQLITE_CONSTRAINT: UNIQUE constraint failed: course_notes.semester_id')),
    ).toEqual({ status: 409, message: '该课程的笔记已存在，请刷新后重试。' })
    expect(
      describeConstraintViolation(new Error('SQLITE_CONSTRAINT: FOREIGN KEY constraint failed'))?.message,
    ).toContain('数据关联已变化')
  })

  it('其它约束失败与普通异常不受影响', () => {
    expect(describeConstraintViolation(new Error('SQLITE_CONSTRAINT: NOT NULL constraint failed'))).toEqual({
      status: 422,
      message: '数据不满足约束条件，已拒绝写入。',
    })
    expect(describeConstraintViolation(new Error('随便一个错误'))).toBeNull()
    expect(describeConstraintViolation('not an error')).toBeNull()
  })
})
