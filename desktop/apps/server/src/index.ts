import 'dotenv/config'
import { loadServerConfig } from './config.js'
import { createScheduleServer } from './app.js'

async function main() {
  const config = loadServerConfig()
  const ctx = await createScheduleServer(config)

  const server = ctx.app.listen(config.port, config.host, () => {
    console.log(
      `[schedule-server] listening on http://${config.host}:${config.port} (env=${config.nodeEnv}, oidc=${Boolean(config.oidc)}, devAuth=${config.devAuthEnabled})`,
    )
  })

  const shutdown = (signal: string) => {
    console.log(`[schedule-server] received ${signal}, shutting down...`)
    server.close(() => {
      ctx.close()
      process.exit(0)
    })
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

main().catch((err) => {
  console.error('[schedule-server] fatal startup error:', err)
  process.exit(1)
})
