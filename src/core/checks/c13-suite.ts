// C13: the whole suite of the repository has to pass, at levels 2 and 3. Only
// the gate runs it. When C06 already ran the suite, that result is the one.

import { commandOutcome } from "./command-check.js";
import type { Check } from "./contract.js";
import { runSuite } from "./suite.js";

export const testSuite: Check = {
  id: "C13",
  name: "test-suite",
  effects: [null, null, "block", "block"],
  // Not less than the one of C06, which may be the one that runs the suite.
  timeoutMs: 300_000,
  runsCode: true,
  async run(context, signal) {
    const suite = await runSuite(context, signal);
    if (suite === null) {
      return { status: "not-covered", message: "no test command is declared" };
    }
    return commandOutcome(suite.command, suite.result, {
      rule: "suite-failed",
      what: "The whole suite",
    });
  },
};
