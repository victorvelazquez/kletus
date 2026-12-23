// C10: a change cannot add a dependency that the registry does not have, one
// published a few days ago or one with a known vulnerability, at levels 1 to 3.
// It looks only at what the change adds to a manifest or a lockfile, and asks
// through the source of the adapter. What the source throws is not caught: a
// failure to read or to ask is an error of the check, never a pass.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Dependency, ReadFile } from "../extensions/index.js";
import { groupsOf, readFileAt, readWorktreeFile } from "../git/index.js";
import type { Check, CheckFinding, CheckOutcome } from "./contract.js";
import { printable } from "./printable.js";

const DAY_MS = 86_400_000;

/** A dependency that a file did not have before the change. */
interface Added {
  path: string;
  dependency: Dependency;
  /** The file is a lockfile: it says what gets installed. */
  isLocked: boolean;
}

function isSame(a: Dependency, b: Dependency): boolean {
  return (
    a.name === b.name &&
    a.spec === b.spec &&
    a.version === b.version &&
    a.locked === b.locked &&
    a.local === b.local
  );
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** By name and then by version, with the one without a version first. */
function byNameAndVersion(a: Dependency, b: Dependency): number {
  return compare(a.name, b.name) || compare(a.version ?? "", b.version ?? "");
}

/**
 * What to ask: one dependency for each name and version. A local one is code
 * of the repository, and is not asked for. Neither is what a manifest asks for
 * with a name that a lockfile declares as local, `linked`: a package can ask
 * for the range or the exact version of another one of the repository. That
 * another manifest says so is not enough, since any file can. One without a
 * version takes those that the change adds for that name and that same spec,
 * such as the one a lockfile gives to the range of a manifest; if there are
 * none, those that the files already had for them. The version of another spec
 * says nothing: a URL and a version are two packages. Neither does any other
 * version when the lockfile fixes something else, such as a commit.
 */
function questions(
  added: readonly Added[],
  current: readonly Dependency[],
  linked: ReadonlySet<string>,
): Dependency[] {
  const asked = new Map<string, Dependency>();
  for (const { dependency, isLocked } of added) {
    const { name, spec, version, locked, local } = dependency;
    if (local || (linked.has(name) && !isLocked)) continue;
    let options = [dependency];
    if (version === null && locked === null) {
      const known = added.some(
        ({ dependency: other }) =>
          other.name === name && other.spec === spec && other.version !== null,
      );
      // The versions that the change adds are asked for on their own.
      if (known) continue;
      const had = current.filter(
        (other) =>
          other.name === name && other.spec === spec && other.version !== null,
      );
      if (had.length > 0) options = had;
    }
    for (const option of options) {
      const id = JSON.stringify([name, option.version]);
      if (!asked.has(id)) asked.set(id, option);
    }
  }
  return [...asked.values()].sort(byNameAndVersion);
}

export function createNewDependencies(
  options: { now?: () => number } = {},
): Check {
  const now = options.now ?? Date.now;
  return {
    id: "C10",
    name: "new-dependencies",
    effects: [null, "block", "block", "block"],
    timeoutMs: 120_000,
    async run(
      { root, base, config, change, dependencies: source },
      signal,
    ): Promise<CheckOutcome> {
      const { manifests, lockfiles } = config.paths;
      const files = change.files.filter(
        ({ path, status }) =>
          status !== "deleted" &&
          groupsOf(path, { manifests, lockfiles }).length > 0,
      );
      if (files.length === 0) return { status: "pass" };
      if (source === undefined) {
        return {
          status: "not-covered",
          message: "the adapter does not read dependencies",
        };
      }

      // As the branch found it: what the base changed later is not the change.
      const readBefore: ReadFile = (path) =>
        readFileAt(root, base.mergeBase, path);
      const readToday: ReadFile = (path) => readWorktreeFile(root, path);
      const added: Added[] = [];
      const current: Dependency[] = [];
      const linked = new Set<string>();
      for (const { path, oldPath } of files) {
        const today = source.declared(
          path,
          readFileSync(join(root, path), "utf8"),
          readToday,
        );
        if (today === null) continue;
        current.push(...today);
        const old = oldPath ?? path;
        const text = readBefore(old);
        const before =
          text === null ? [] : (source.declared(old, text, readBefore) ?? []);
        const isLocked = groupsOf(path, { lockfiles }).length > 0;
        for (const dependency of today) {
          if (isLocked && dependency.local) linked.add(dependency.name);
          if (!before.some((had) => isSame(had, dependency))) {
            added.push({ path, dependency, isLocked });
          }
        }
      }

      const asked = questions(added, current, linked);
      if (asked.length === 0) return { status: "pass" };
      const facts = await source.lookup(asked, signal);
      if (facts.length !== asked.length) {
        throw new Error("the registry did not answer for each dependency");
      }

      const time = now();
      const minimum = config.limits.dependencyAge;
      const findings: CheckFinding[] = [];
      const unresolved: string[] = [];
      for (const [index, fact] of facts.entries()) {
        const { found, published, vulnerabilities } = fact;
        const { name, version } = asked[index] as Dependency;
        const shown = `\`${printable(name)}${version === null ? "" : `@${version}`}\``;
        const places = added
          .filter(({ dependency }) => dependency.name === name)
          .map(({ path }) => path);
        const file =
          places.find((path) => groupsOf(path, { manifests }).length > 0) ??
          places[0] ??
          null;
        const report = (rule: string, message: string, fix: string): void => {
          findings.push({ file, line: null, rule, message, fix, patch: null });
        };

        if (!found) {
          report(
            "dependency-not-found",
            `The registry does not have ${shown}.`,
            "Check the name and the version; do not add a package the registry does not have.",
          );
          continue;
        }
        if (version === null) {
          unresolved.push(printable(name));
          continue;
        }
        const day = published ?? "";
        const date = Date.parse(day);
        if (Number.isNaN(date)) {
          throw new Error(
            "the registry gave a date it should not for a dependency",
          );
        }
        if (time - date < minimum * DAY_MS) {
          report(
            "dependency-too-new",
            `The version ${shown} was published on ${printable(day.slice(0, 10))}, and a new dependency has to be at least ${String(minimum)} day${minimum === 1 ? "" : "s"} old.`,
            "Use a version that has been published for longer, or wait.",
          );
        }
        const count = vulnerabilities.length;
        if (count > 0) {
          report(
            "dependency-vulnerable",
            `The version ${shown} has ${String(count)} known vulnerabilit${count === 1 ? "y" : "ies"}: ${vulnerabilities.join(", ")}.`,
            "Use a version without known vulnerabilities.",
          );
        }
      }

      if (findings.length > 0) return { status: "fail", findings };
      if (unresolved.length > 0) {
        return {
          status: "not-covered",
          message: `could not tell which version would be installed of: ${unresolved.join(", ")}`,
        };
      }
      return { status: "pass" };
    },
  };
}

export const newDependencies = createNewDependencies();
