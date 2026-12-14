import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * 内部工作区包在运行时按 package.json 的 exports 解析到 `dist/`，测试若沿用这套解析，
 * 读到的就是上一次构建的产物：切换分支或改过源码但没重新构建时，测试结果会与源码不一致。
 * 这里把工作区包指向源码，保证测试断言的对象始终是当前代码。
 */
const workspaceSource = (path: string): string =>
  fileURLToPath(new URL(`../../packages/${path}`, import.meta.url))

export default defineConfig({
  resolve: {
    alias: {
      '@fjnu-schedule/core': workspaceSource('core/src/index.ts'),
      '@fjnu-schedule/storage': workspaceSource('storage/src/index.ts'),
    },
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
})
