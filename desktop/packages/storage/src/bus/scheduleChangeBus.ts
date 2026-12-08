import { EventEmitter } from 'node:events'
import type { ScheduleChangeEvent, ScheduleChangeTopic } from '@fjnu-schedule/core'

const CHANGE_EVENT = 'schedule:changed'

/**
 * 主进程统一数据变更事件总线。
 * 仓储层写入完成后统一通过此总线发布事件，由渲染进程、托盘提醒与桌面挂件分别订阅。
 */
export class ScheduleChangeBus {
  private readonly emitter = new EventEmitter()

  emitChange(topic: ScheduleChangeTopic, semesterId?: number | null): ScheduleChangeEvent {
    const payload: ScheduleChangeEvent = {
      topic,
      semesterId: semesterId ?? null,
      timestamp: Date.now(),
    }
    this.emitter.emit(CHANGE_EVENT, payload)
    return payload
  }

  subscribe(listener: (event: ScheduleChangeEvent) => void): () => void {
    this.emitter.on(CHANGE_EVENT, listener)
    return () => {
      this.emitter.off(CHANGE_EVENT, listener)
    }
  }
}

export const scheduleChangeBus = new ScheduleChangeBus()
