import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["tests/phone/**/*.test.ts"], environment: "node", testTimeout: 45000, hookTimeout: 180000, fileParallelism: false } });
