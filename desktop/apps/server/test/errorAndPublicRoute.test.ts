import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ZodError, z } from 'zod'
import { ArchiveServiceError } from '@fjnu-schedule/storage'
import { createScheduleServer } from '../src/app.js'
import { resolveAuthCookieNames } from '../src/auth/oidcRouter.js'
import { loadServerConfig } from '../src/config.js'
import { HttpError, mapErrorToHttpResponse } from '../src/routes/apiRouter.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      rmSync(dir, { recursive: true, force: true })
    } catch {
      // Windows temp dir scan fallback
    }
  }
})

function buildTestConfig(dataDir: string) {
  return loadServerConfig({
    NODE_ENV: 'production',
    DATA_DIR: dataDir,
    CLIENT_ORIGIN: 'http://127.0.0.1:5280',
    DEV_AUTH_ENABLED: 'false',
    MAX_UPLOAD_MB: '20',
  })
}

describe('mapErrorToHttpResponse（P1-3 & P2-17）', () => {
  it('把 ZodError 映射为 400 VALIDATION_ERROR 且附带字段路径与中文摘要', () => {
    let caught: unknown
    try {
      z.object({ roomName: z.string().min(1) }).parse({ roomName: '' })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(ZodError)
    const mapped = mapErrorToHttpResponse(caught, { nodeEnv: 'production', maxUploadMb: 20 })
    expect(mapped.status).toBe(400)
    expect(mapped.code).toBe('VALIDATION_ERROR')
    expect(mapped.error).toContain('roomName')
  })

  it('生产环境下保留 4xx 业务错误的可读中文提示且不泄露内部 err.name', () => {
    const err = new ArchiveServiceError('管理员尚未发布该学期全校课表', 404, 'ARCHIVE_NOT_LOADED')
    const mapped = mapErrorToHttpResponse(err, { nodeEnv: 'production', maxUploadMb: 20 })
    expect(mapped.status).toBe(404)
    expect(mapped.error).toContain('尚未发布该学期全校课表')
    expect(mapped.code).not.toBe('ArchiveServiceError')
  })

  it('识别 body-parser 的 413 entity.too.large 与 400 entity.parse.failed 返回中文提示', () => {
    const tooLarge = Object.assign(new Error('request entity too large'), {
      status: 413,
      type: 'entity.too.large',
    })
    const mapped413 = mapErrorToHttpResponse(tooLarge, { nodeEnv: 'production', maxUploadMb: 20 })
    expect(mapped413.status).toBe(413)
    expect(mapped413.code).toBe('PAYLOAD_TOO_LARGE')
    expect(mapped413.error).toContain('20')

    const badJson = Object.assign(new SyntaxError('Unexpected token'), {
      status: 400,
      type: 'entity.parse.failed',
    })
    const mapped400 = mapErrorToHttpResponse(badJson, { nodeEnv: 'production', maxUploadMb: 20 })
    expect(mapped400.status).toBe(400)
    expect(mapped400.code).toBe('INVALID_JSON')
  })

  it('未知 500 异常在生产环境返回统一兜底文案与 INTERNAL_ERROR，不暴露内部类名', () => {
    class SecretInternalError extends Error {
      constructor() {
        super('SQLITE_INTERNAL_SECRET_DETAIL')
        this.name = 'SecretInternalError'
      }
    }
    const mapped = mapErrorToHttpResponse(new SecretInternalError(), {
      nodeEnv: 'production',
      maxUploadMb: 20,
    })
    expect(mapped.status).toBe(500)
    expect(mapped.code).toBe('INTERNAL_ERROR')
    expect(mapped.error).not.toContain('SQLITE_INTERNAL_SECRET_DETAIL')

    const httpErr = new HttpError(409, '版本冲突', 'SYNC_REVISION_CONFLICT')
    const mappedConflict = mapErrorToHttpResponse(httpErr, { nodeEnv: 'production', maxUploadMb: 20 })
    expect(mappedConflict.status).toBe(409)
    expect(mappedConflict.code).toBe('SYNC_REVISION_CONFLICT')
  })
})

describe('公开只读接口懒加载会话鉴权（P2-16）', () => {
  it('携带会话 Cookie 访问 /api/v1/campus/terms 时不触发同步会话查库', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fjnu-server-p216-'))
    tempDirs.push(dir)
    const config = buildTestConfig(dir)
    const cookieName = resolveAuthCookieNames(config).sessionCookie
    const server = await createScheduleServer(config)
    const spy = vi.spyOn(server.authDb, 'findUserBySessionToken')

    const httpServer = await new Promise<import('node:http').Server>((resolve) => {
      const s = server.app.listen(0, '127.0.0.1', () => resolve(s))
    })
    try {
      const address = httpServer.address()
      const port = typeof address === 'object' && address ? address.port : 0
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/campus/terms`, {
        headers: { Cookie: `${cookieName}=dummy-token-123` },
      })
      expect(res.status).toBe(200)
      expect(spy).toHaveBeenCalledTimes(0)

      // 对比：访问需要鉴权的 /api/v1/semesters 应正常触发一次会话查询
      const semRes = await fetch(`http://127.0.0.1:${port}/api/v1/semesters`, {
        headers: { Cookie: `${cookieName}=dummy-token-123` },
      })
      expect(semRes.status).toBe(401)
      expect(spy).toHaveBeenCalledTimes(1)
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()))
      server.close()
    }
  })
})
