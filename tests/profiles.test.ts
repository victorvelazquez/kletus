import { afterEach, expect, test } from "vitest";
import { ADAPTERS } from "../src/adapters/index.js";
import { runRisk } from "../src/core/commands/risk.js";
import { type Config, parseConfig } from "../src/core/config/index.js";
import { applyExtensions } from "../src/core/extensions/index.js";
import {
  type Change,
  type FileChange,
  groupsOf,
} from "../src/core/git/index.js";
import { isValidPattern } from "../src/core/glob.js";
import { assessRisk } from "../src/core/risk/index.js";
import { PROFILES } from "../src/profiles/index.js";
import {
  createFixtureRepo,
  type FixtureRepo,
  useCleanGitConfig,
} from "./helpers/fixture-repo.ts";

useCleanGitConfig();

const EXTENSIONS = { adapters: ADAPTERS, profiles: PROFILES };
const MIGRATION = "prisma/migrations/20261201000000_init/migration.sql";

type Assigned = Record<string, string[]>;

/** The configuration of a repository with these profiles, completed. */
function configured(profiles: Assigned, adapter = "typescript"): Config {
  const result = parseConfig(
    JSON.stringify({ branches: { production: "main" }, adapter, profiles }),
    {
      adapters: ADAPTERS.map((item) => item.name),
      profiles: PROFILES.map((item) => item.name),
    },
  );
  if (!result.ok) {
    throw new Error("the configuration is not valid");
  }
  return applyExtensions(result.config, EXTENSIONS, () => null);
}

/** A change to these files, modified unless the status says otherwise. */
function changeTo(paths: string[], status: FileChange["status"]): Change {
  return {
    files: paths.map((path) => ({
      path,
      oldPath: null,
      status,
      binary: false,
      added: [],
      deleted: 0,
    })),
  };
}

/** The level of a change to these files, and the signals that decide it. */
function risk(profiles: Assigned, ...paths: string[]): unknown {
  return assessRisk(changeTo(paths, "modified"), configured(profiles));
}

/** The lists of one profile alone that have a pattern for the path. */
function listsOf(path: string, profile: string, folder: string): string[] {
  const { paths, risk } = configured({ [folder]: [profile] }, "generic");
  return groupsOf(path, { ...paths, ...risk });
}

const open: FixtureRepo[] = [];

afterEach(() => {
  for (const repo of open.splice(0)) repo.cleanup();
});

/**
 * A copy of the fixture where main declares the adapter and these profiles,
 * and a branch named work adds these files without a commit.
 */
function createRepo(profiles: Assigned, ...added: string[]): FixtureRepo {
  const repo = createFixtureRepo("repo-ts");
  open.push(repo);
  const config = { branches: { production: "main" }, adapter: "typescript" };
  repo.writeFile("kletus.json", `${JSON.stringify({ ...config, profiles })}\n`);
  repo.commit("Add the configuration");
  repo.git("switch", "--quiet", "--create", "work");
  for (const path of added) repo.writeFile(path, "-- one\n");
  return repo;
}

test("the profiles are nestjs, prisma and react, with valid patterns", () => {
  const patterns = PROFILES.flatMap((profile) => [
    ...Object.values(profile.paths).flat(),
    ...profile.risk.level2,
    ...profile.risk.level3,
  ]);

  expect(PROFILES.map((profile) => profile.name)).toEqual([
    "nestjs",
    "prisma",
    "react",
  ]);
  expect(patterns).toHaveLength(19);
  expect(patterns.filter((pattern) => !isValidPattern(pattern))).toEqual([]);
});

test("a Prisma migration is level 3 without declaring its path", async () => {
  const repo = createRepo({ ".": ["prisma"] }, MIGRATION);

  const result = await runRisk({
    cwd: repo.dir,
    base: null,
    extensions: EXTENSIONS,
  });

  expect(result.error).toBeNull();
  expect(result.risk).toEqual({
    level: 3,
    signals: [{ name: "migration", level: 3, files: [MIGRATION] }],
  });
});

test("without the profile, the migration is a file of an unknown type", () => {
  expect(risk({}, MIGRATION)).toEqual({
    level: 2,
    signals: [{ name: "unknown-file-type", level: 2, files: [MIGRATION] }],
  });
});

test("a profile holds in the folder the repository assigns it to", () => {
  const profiles = { "apps/api": ["prisma"] };

  expect(risk(profiles, "apps/api/prisma/schema.prisma")).toEqual({
    level: 3,
    signals: [
      { name: "migration", level: 3, files: ["apps/api/prisma/schema.prisma"] },
    ],
  });
  expect(risk(profiles, "prisma/schema.prisma")).toEqual({
    level: 2,
    signals: [
      { name: "unknown-file-type", level: 2, files: ["prisma/schema.prisma"] },
    ],
  });
});

test.each([
  ["src/auth/auth.service.ts", 3, "declared-level-3"],
  ["src/users/roles.guard.ts", 3, "declared-level-3"],
  ["src/auth/jwt.strategy.ts", 3, "declared-level-3"],
  ["src/main.ts", 3, "declared-level-3"],
  ["src/users/users.controller.ts", 2, "declared-level-2"],
  ["src/users/users.service.ts", 2, "declared-level-2"],
  ["src/users/users.module.ts", 2, "declared-level-2"],
  ["test/app.e2e-spec.ts", 2, "existing-test-changed"],
])("with nestjs, a change to %s is level %i, %s", (path, level, name) => {
  expect(risk({ ".": ["nestjs"] }, path)).toEqual({
    level,
    signals: [{ name, level, files: [path] }],
  });
});

test("with nestjs, a change to a data transfer object is level 1", () => {
  expect(risk({ ".": ["nestjs"] }, "src/users/dto/create-user.dto.ts")).toEqual(
    { level: 1, signals: [{ name: "code", level: 1, files: [] }] },
  );
});

test("without nestjs, none of those files is above level 1", () => {
  const paths = ["src/auth/jwt.strategy.ts", "src/users/users.service.ts"];

  expect(risk({}, ...paths)).toMatchObject({ level: 1 });
});

test("react knows what goes with a screen", () => {
  const paths = ["src/App.css", "src/logo.svg"];

  expect(risk({ ".": ["react"] }, ...paths)).toEqual({
    level: 1,
    signals: [{ name: "code", level: 1, files: [] }],
  });
  expect(risk({}, ...paths)).toEqual({
    level: 2,
    signals: [{ name: "unknown-file-type", level: 2, files: paths }],
  });
});

test("with react, a change to the configuration of Vite is level 3", () => {
  // The typescript adapter knows that file too: only the generic one shows
  // what the profile adds.
  const change = changeTo(["vite.config.ts"], "modified");

  expect(assessRisk(change, configured({ ".": ["react"] }, "generic"))).toEqual(
    {
      level: 3,
      signals: [{ name: "check-config", level: 3, files: ["vite.config.ts"] }],
    },
  );
  expect(assessRisk(change, configured({}, "generic"))).toMatchObject({
    level: 2,
  });
});

/** Paths, separated by spaces, and the lists each one is in, exactly. */
const EXACT: [profile: string, lists: string[], paths: string][] = [
  ["nestjs", ["level3"], "a.guard.ts src/users/roles.guard.ts"],
  ["nestjs", ["level3"], "a.strategy.ts src/login/jwt.strategy.ts"],
  ["nestjs", ["level3"], "auth/a.ts src/auth/deep/a.css auth/README"],
  ["nestjs", ["level3"], "src/main.ts auth/a.guard.ts"],
  ["nestjs", [], "a.guard.tsx aguard.ts a.guards.ts a.guard.ts.bak"],
  ["nestjs", [], "a.strategy.tsx astrategy.ts a.strategys.ts"],
  ["nestjs", [], "a.strategy.ts.bak xauth/a.ts authx/a.ts auth.ts src/auth"],
  ["nestjs", [], "main.ts src/main.tsx xsrc/main.ts src/xmain.ts"],
  ["nestjs", [], "src/main.ts.bak lib/src/main.ts src/deep/main.ts"],
  ["nestjs", ["level2"], "a.controller.ts src/users/users.controller.ts"],
  ["nestjs", ["level2"], "a.service.ts src/users/users.service.ts"],
  ["nestjs", ["level2"], "a.resolver.ts src/users/users.resolver.ts"],
  ["nestjs", ["level2"], "a.gateway.ts src/chat/chat.gateway.ts"],
  ["nestjs", ["level2"], "a.module.ts src/users/users.module.ts"],
  ["nestjs", ["level2", "level3"], "auth/auth.service.ts src/auth/a.module.ts"],
  ["nestjs", [], "a.controller.tsx acontroller.ts a.controllers.ts"],
  ["nestjs", [], "a.controller.ts.bak a.service.tsx aservice.ts"],
  ["nestjs", [], "a.services.ts a.service.ts.bak a.resolver.tsx"],
  ["nestjs", [], "aresolver.ts a.resolvers.ts a.resolver.ts.bak"],
  ["nestjs", [], "a.gateway.tsx agateway.ts a.gateways.ts a.gateway.ts.bak"],
  ["nestjs", [], "a.module.tsx amodule.ts a.modules.ts a.module.ts.bak"],
  ["nestjs", ["tests"], "a.e2e-spec.ts test/app.e2e-spec.ts"],
  ["nestjs", [], "a.e2e-spec.tsx ae2e-spec.ts a.e2e-specs.ts a.e2e.ts"],
  ["nestjs", [], "a.e2e-spec.ts.bak a.spec.ts a.int-spec.ts a.dto.ts"],
  ["nestjs", ["toolConfig"], "nest-cli.json"],
  ["nestjs", [], "xnest-cli.json nest-cli.json.bak nest-cli.yaml"],
  ["nestjs", [], "src/nest-cli.json nest.json"],
  ["prisma", ["migrations"], "prisma/schema.prisma prisma/schema/user.prisma"],
  ["prisma", ["migrations"], "prisma/schema/deep/a.sql prisma/migrations/a"],
  ["prisma", ["migrations"], `${MIGRATION} prisma/migrations/lock.toml`],
  ["prisma", [], "schema.prisma prisma/schema.prisma.bak prisma/schema"],
  ["prisma", [], "prisma/xschema.prisma prisma/user.prisma prisma/seed.ts"],
  ["prisma", [], "prisma/schemas/a.prisma prisma/xschema/a.prisma"],
  ["prisma", [], "prisma/migrations prisma/xmigrations/a.sql"],
  ["prisma", [], "prisma/migration/a.sql migrations/a.sql"],
  ["prisma", [], "xprisma/schema.prisma db/prisma/schema.prisma"],
  ["prisma", [], "prismax/schema.prisma prisma/deep/schema.prisma"],
  ["prisma", [], "xprisma/schema/a.prisma xprisma/migrations/a.sql"],
  ["prisma", [], "prisma/migrationsx/a.sql"],
  ["prisma", [], "db/prisma/schema/a.prisma db/prisma/migrations/a.sql"],
  ["react", ["source"], "a.css src/App.css a.scss src/deep/one.scss"],
  ["react", ["source"], "a.svg src/logo.svg a.html public/deep/index.html"],
  ["react", [], "a.css.map acss a.csss a.sass ascss a.scss.bak a.less"],
  ["react", [], "asvg a.svgz a.svg.bak ahtml a.htm a.html.bak a.tsx"],
  ["react", ["toolConfig"], "vite.config.ts vite.config.js vite.config.mts"],
  ["react", ["toolConfig"], "vite.config.json vite.config.d.ts"],
  ["react", [], "xvite.config.ts vite.configs.ts vite.config vite.ts"],
  ["react", [], "src/vite.config.ts vitest.config.ts"],
];

test.each(
  EXACT.flatMap(([profile, lists, paths]) =>
    paths.split(" ").map((path) => [profile, path, lists] as const),
  ),
)("for %s, %s is in exactly %j, in its folder", (profile, path, lists) => {
  expect([
    listsOf(path, profile, "."),
    listsOf(`apps/api/${path}`, profile, "apps/api"),
    listsOf(path, profile, "apps/api"),
  ]).toEqual([lists, lists, []]);
});
