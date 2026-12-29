// C15: the build of the repository has to end well, at levels 2 and 3. Only
// the gate runs it.

import { commandCheck } from "./command-check.js";

export const build = commandCheck({
  id: "C15",
  name: "build",
  effects: [null, null, "block", "block"],
  command: "build",
  rule: "build-failed",
  timeoutMs: 300_000,
});
