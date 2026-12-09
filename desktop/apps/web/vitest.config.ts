import { defineConfig } from 'vitest/config'

export default defineConfig({
  // 组件测试通过 react-dom/server 做静态渲染，不需要真实 DOM；
  // JSX 交给 esbuild 的 automatic 运行时，避免每个测试文件重复引入 React。
  esbuild: { jsx: 'automatic' },
  test: {
    // Web 端测试覆盖纯逻辑（站点来源校验、接口错误收敛）与无状态组件的渲染结果，
    // 不加载 DOM；需要 window 的用例通过 tests/browserShim.ts 注入最小实现。
    environment: 'node',
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    restoreMocks: true,
  },
})
