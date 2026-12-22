import type { Profile } from "../core/extensions/index.js";

/** What protects and what decides in a NestJS application. */
export const nestjs: Profile = {
  name: "nestjs",
  paths: {
    tests: ["**/*.e2e-spec.ts"],
    toolConfig: ["nest-cli.json"],
  },
  risk: {
    level2: [
      "**/*.controller.ts",
      "**/*.service.ts",
      "**/*.resolver.ts",
      "**/*.gateway.ts",
      "**/*.module.ts",
    ],
    level3: ["**/*.guard.ts", "**/*.strategy.ts", "**/auth/**", "src/main.ts"],
  },
};
