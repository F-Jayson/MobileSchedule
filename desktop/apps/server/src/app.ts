import { existsSync } from 'node:fs'
import { join } from 'node:path'
import cors from 'cors'
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express'
import { CampusSnapshotStore, ClassTimetableArchiveService } from '@fjnu-schedule/storage'
import { createAuthRouter, type OidcProviderAdapter } from './auth/oidcRouter.js'
import type { ServerConfig } from './config.js'
import { AuthDatabase } from './db/authDatabase.js'
import { HttpError, createApiRouter } from './routes/apiRouter.js'
import { CloudSyncService } from './services/cloudSyncService.js'
import { UserWorkspaceManager } from './services/userWorkspaceManager.js'

export interface ScheduleServerContext {
  app: Express
  config: ServerConfig
  authDb: AuthDatabase
  workspaces: UserWorkspaceManager
  campusSnapshotStore: CampusSnapshotStore
  classArchiveService: ClassTimetableArchiveService
  close(): void
}

export async function createScheduleServer(
  config: ServerConfig,
  options: { oidcAdapter?: OidcProviderAdapter | null } = {},
): Promise<ScheduleServerContext> {
  const authDb = await AuthDatabase.open(join(config.dataDir, 'auth.sqlite'))
  const cloudSync = new CloudSyncService()
  const workspaces = new UserWorkspaceManager(
    config.dataDir,
    config.maxOpenUserDbs,
    config.webDavEncryptionKey,
    (ws) => cloudSync.attachWorkspace(ws),
  )
  const campusDir = join(config.dataDir, 'campus')
  const campusSnapshotStore = new CampusSnapshotStore(campusDir)
  const classArchiveService = new ClassTimetableArchiveService(campusDir)

  const app = express()
  app.disable('x-powered-by')
  if (config.trustProxy) {
    app.set('trust proxy', 1)
  }

  // 支持开发联调以及主/备多域名（如 kb.fjayson.com & cdn-kb.fjayson.com）CORS
  const allowedOrigins = new Set<string>(config.allowedOrigins)
  allowedOrigins.add(config.clientOrigin)
  if (config.oidc?.publicOrigin) {
    allowedOrigins.add(config.oidc.publicOrigin.origin)
  }
  if (config.fallbackPublicOrigin) {
    allowedOrigins.add(config.fallbackPublicOrigin.origin)
  }

  // 安全响应头。CSP 作为 XSS 的第二道防线：脚本只允许同源加载，
  // connect-src 额外放行主/备域名，保证跨域健康探测与备用线路可用。
  const connectSources = ["'self'", ...Array.from(allowedOrigins)].join(' ')
  const contentSecurityPolicy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src ${connectSources}`,
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ')

  app.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', contentSecurityPolicy)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    next()
  })
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || allowedOrigins.has(origin)) {
          callback(null, true)
          return
        }
        callback(null, false)
      },
      credentials: true,
    }),
  )

  app.use(express.json({ limit: `${config.maxUploadMb}mb` }))

  // 健康检查只用于存活探测（Web 主/备切换、Android 线路选择、容器健康检查），
  // 因此只回非敏感字段，也不再覆盖全局 CORS 白名单。
  app.get('/api/health', (_req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json({
      ok: true,
      service: 'fjnu-schedule-server',
      timestamp: Date.now(),
    })
  })

  app.use(
    '/api/auth',
    createAuthRouter({
      config,
      authDb,
      oidcAdapter: options.oidcAdapter,
    }),
  )

  app.use(
    '/api/v1',
    createApiRouter({
      config,
      authDb,
      workspaces,
      cloudSync,
      campusSnapshotStore,
      classArchiveService,
    }),
  )

  // 可选：生产单容器模式直接托管前端静态资源 + SPA 回退
  if (config.webDistDir && existsSync(join(config.webDistDir, 'index.html'))) {
    app.use(
      express.static(config.webDistDir, {
        index: false,
        maxAge: '7d',
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html') || filePath.endsWith('sw-failover.js')) {
            res.setHeader('Cache-Control', 'no-cache')
          }
        },
      }),
    )
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache')
      res.sendFile(join(config.webDistDir!, 'index.html'))
    })
  }

  // 统一错误出口：始终返回 JSON，避免 Express 默认错误页在非生产环境泄露堆栈。
  // `error` 保持字符串以兼容既有客户端解析，`code` 供新客户端区分错误类别。
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err)
      return
    }
    const status = err instanceof HttpError ? err.status : 500
    const message =
      err instanceof HttpError
        ? err.message
        : err instanceof Error && config.nodeEnv !== 'production'
          ? err.message
          : '服务器内部错误，请稍后重试'
    const code =
      err instanceof HttpError
        ? `HTTP_${status}`
        : err instanceof Error && err.name !== 'Error'
          ? err.name
          : 'INTERNAL_ERROR'
    if (status >= 500) {
      console.error('[server] 未处理的请求异常', err)
    }
    res.status(status).json({ error: message, code })
  })

  return {
    app,
    config,
    authDb,
    workspaces,
    campusSnapshotStore,
    classArchiveService,
    close() {
      workspaces.closeAll()
      authDb.close()
    },
  }
}
