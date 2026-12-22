// C02: the formatting command of the repository has to pass, at every level.

import { commandCheck } from "./command-check.js";

export const format = commandCheck({
  id: "C02",
  name: "format",
  effects: ["block", "block", "block", "block"],
  command: "format",
  rule: "format-failed",
});
