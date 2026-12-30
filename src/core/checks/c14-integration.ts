// C14: the integration tests have to pass against a real database, at levels
// 2 and 3. Only the gate runs it. Kletus knows no database: the repository
// declares a command that says whether it is there. Without a database the
// check fails; it is never skipped.

import { commandOutcome } from "./command-check.js";
import type { Check } from "./contract.js";
import { runCommand } from "./run-command.js";

export const integration: Check = {
  id: "C14",
  name: "integration",
  effects: [null, null, "block", "block"],
  timeoutMs: 300_000,
  runsCode: true,
  async run({ config, root }, signal) {
    const { databaseReady, integration: tests } = config.commands;
    if (databaseReady === null || tests === null) {
      const names = [
        ...(databaseReady === null ? ["databaseReady"] : []),
        ...(tests === null ? ["integration"] : []),
      ];
      return {
        status: "not-covered",
        message: `no ${names.join(" and no ")} command is declared`,
      };
    }
    const ready = await runCommand(databaseReady, { cwd: root, signal });
    if (ready.code !== 0) {
      return commandOutcome(databaseReady, ready, {
        rule: "database-unavailable",
        what: "The database is not there: the databaseReady command",
        fix: `Start the database, until \`${databaseReady.join(" ")}\` ends with 0, and try again.`,
      });
    }
    const result = await runCommand(tests, { cwd: root, signal });
    return commandOutcome(tests, result, {
      rule: "integration-failed",
      what: "The integration command",
    });
  },
};
