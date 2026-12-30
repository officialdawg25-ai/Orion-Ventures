import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["tests/live/**/*.test.ts"], environment: "node", testTimeout: 45000, hookTimeout: 180000, fileParallelism: false } });
