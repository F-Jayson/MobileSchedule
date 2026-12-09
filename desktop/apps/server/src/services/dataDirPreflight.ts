import { accessSync, constants, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 启动前确认数据目录可用。
 *
 * 容器部署最常见的故障是卷挂载后属主与容器内用户不一致（宿主机 root 建的空目录挂进以 node 运行的容器），
 * 表现为首次写库时报 EACCES，日志里只有 SQLite 的错误码，很难定位。这里在启动阶段做一次真实写入探针，
 * 失败时给出「目录 / 建议属主 / 当前进程 uid」三类信息，让部署方一次改对。
 */
export function ensureDataDirWritable(dataDir: string): void {
  try {
    mkdirSync(dataDir, { recursive: true })
    accessSync(dataDir, constants.W_OK)
    const probePath = join(dataDir, `.write-probe-${process.pid}`)
    writeFileSync(probePath, 'ok')
    rmSync(probePath, { force: true })
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(
      `数据目录不可写：${dataDir}（${detail}）。` +
        '容器部署时请确认挂载卷的属主与容器内运行用户一致（镜像内以 node 用户运行，uid 1000）：' +
        `在宿主机执行 chown -R 1000:1000 <挂载目录> 后重启容器；当前进程 uid=${typeof process.getuid === 'function' ? process.getuid() : 'unknown'}。`,
    )
  }
}
