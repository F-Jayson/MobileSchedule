import 'dotenv/config'
import { loadServerConfig } from './config.js'
import { createScheduleServer } from './app.js'
import { ensureDataDirWritable } from './services/dataDirPreflight.js'

/** 关闭时等待在途请求的上限；超时后强制退出，避免挂起连接拖住进程。 */
const SHUTDOWN_FORCE_EXIT_MS = 10_000

async function main() {
  const config = loadServerConfig()
  // 先确认数据目录可写：卷属主错误要在启动阶段暴露，而不是等第一个用户建库时抛 EACCES。
  ensureDataDirWritable(config.dataDir)
  const ctx = await createScheduleServer(config)

  const server = ctx.app.listen(config.port, config.host, () => {
    console.log(
      `[schedule-server] listening on http://${config.host}:${config.port} (env=${config.nodeEnv}, oidc=${Boolean(config.oidc)}, devAuth=${config.devAuthEnabled})`,
    )
  })

  // 慢速请求（Slowloris）会长期占用连接：显式设置请求与头部超时，并限制空闲长连接。
  server.requestTimeout = 30_000
  server.headersTimeout = 35_000
  server.keepAliveTimeout = 5_000

  let shuttingDown = false

  const shutdown = (signal: string) => {
    if (shuttingDown) return
    shuttingDown = true
    console.log(`[schedule-server] received ${signal}, shutting down...`)
    const forceExit = setTimeout(() => {
      console.error('[schedule-server] graceful shutdown timed out, forcing exit')
      process.exit(1)
    }, SHUTDOWN_FORCE_EXIT_MS)
    forceExit.unref?.()
    server.close(() => {
      clearTimeout(forceExit)
      try {
        ctx.close()
      } catch (error) {
        console.error('[schedule-server] failed to close resources:', error)
      }
      process.exit(0)
    })
    // 停止接收新连接后立即断开空闲 keep-alive 连接，否则 close() 要等到超时才回调。
    server.closeIdleConnections?.()
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))

  // 进程级兜底：未捕获异常/未处理的 Promise 拒绝必须先记录再优雅退出，
  // 静默崩溃会让部署方无法从日志定位问题。
  process.on('uncaughtException', (error) => {
    console.error('[schedule-server] uncaught exception:', error)
    shutdown('uncaughtException')
  })
  process.on('unhandledRejection', (reason) => {
    console.error('[schedule-server] unhandled rejection:', reason)
    shutdown('unhandledRejection')
  })
}

main().catch((err) => {
  console.error('[schedule-server] fatal startup error:', err)
  process.exit(1)
})
