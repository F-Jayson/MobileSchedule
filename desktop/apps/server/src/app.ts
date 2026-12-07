import { existsSync } from 'node:fs'
import { join } from 'node:path'
import cors from 'cors'
import express, { type Express } from 'express'
import { CampusSnapshotStore, ClassTimetableArchiveService } from '@fjnu-schedule/storage'
import { createAuthRouter, type OidcProviderAdapter } from './auth/oidcRouter.js'
import type { ServerConfig } from './config.js'
import { AuthDatabase } from './db/authDatabase.js'
import { createApiRouter } from './routes/apiRouter.js'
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

  // 安全响应头
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    next()
  })

  // 开发模式下支持前后端分端口 CORS 联调
  const allowedOrigins = new Set<string>([config.clientOrigin])
  if (config.oidc?.publicOrigin) {
    allowedOrigins.add(config.oidc.publicOrigin.origin)
  }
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

  app.get('/api/health', (_req, res) => {
    res.set('Cache-Control', 'no-store')
    res.json({
      ok: true,
      service: 'fjnu-schedule-server',
      authEngine: authDb.engine,
      oidcConfigured: Boolean(config.oidc),
      campusArchiveLoaded: Boolean(classArchiveService.getInfo()),
      campusSnapshotLoaded: Boolean(campusSnapshotStore.load()),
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
          if (filePath.endsWith('index.html')) {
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
