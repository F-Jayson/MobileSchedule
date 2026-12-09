import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // Web 端测试只覆盖纯逻辑（站点来源校验、接口错误收敛），不加载 DOM；
    // 需要 window 的用例通过 tests/browserShim.ts 注入最小实现。
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    restoreMocks: true,
  },
})
