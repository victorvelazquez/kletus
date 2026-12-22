// C04: the lint command of the repository has to pass, at levels 1 to 3. The
// patterns a repository bans are rules of its own lint.

import { commandCheck } from "./command-check.js";

export const lint = commandCheck({
  id: "C04",
  name: "lint",
  effects: [null, "block", "block", "block"],
  command: "lint",
  rule: "lint-failed",
  timeoutMs: 120_000,
});
