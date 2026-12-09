import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // 后端逻辑在 server/__tests__；前端可测的纯逻辑（不含组件）放在 src/**/__tests__
    include: ["server/__tests__/**/*.test.js", "src/**/__tests__/**/*.test.js"],
    exclude: ["node_modules/**", "dist/**", "tmp/**", "walangx.cn/**"],
    setupFiles: ["./server/__tests__/setup.js"],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
