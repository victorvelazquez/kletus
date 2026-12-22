// C05: the type checking command of the repository has to pass, at levels 1
// to 3.

import { commandCheck } from "./command-check.js";

export const types = commandCheck({
  id: "C05",
  name: "types",
  effects: [null, "block", "block", "block"],
  command: "typecheck",
  rule: "types-failed",
  timeoutMs: 120_000,
});
