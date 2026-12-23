import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "tests/fixtures/**"],
    // Many tests run Git and the command, and the macOS machine of the CI takes
    // more than the default of 5 seconds for some of them.
    testTimeout: 30_000,
  },
});
