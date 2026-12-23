import { setTimeout } from "node:timers/promises";
import { expect, test, vi } from "vitest";
import { createNpmLookup } from "../src/adapters/npm-registry.js";
import type {
  Dependency,
  DependencyFacts,
} from "../src/core/extensions/index.js";
import { startFakeRegistry } from "./helpers/fake-registry.ts";
import type { Answer, FakeRegistry } from "./helpers/fake-registry.ts";

const DATE = "2018-04-09T01:10:45.796Z";
const OLD_DATE = "2014-03-14T09:09:42.000Z";
const LEFT_PAD: Answer = {
  body: {
    versions: { "1.0.0": {}, "1.3.0": {} },
    time: {
      created: OLD_DATE,
      modified: DATE,
      "1.0.0": OLD_DATE,
      "1.3.0": DATE,
    },
  },
};
const NOT_FOUND = { found: false, published: null, vulnerabilities: [] };
const BAD_ANSWER = "the registry sent an answer it should not for left-pad";

function dependency(name: string, version: string | null = null): Dependency {
  return { name, spec: version ?? "^1.0.0", version, local: false };
}

function found(published: string | null): DependencyFacts {
  return { found: true, published, vulnerabilities: [] };
}

function lookup(
  registry: FakeRegistry,
  dependencies: Dependency[],
  signal = new AbortController().signal,
): Promise<DependencyFacts[]> {
  return createNpmLookup(registry.url)(dependencies, signal);
}

function unreachable(registry: FakeRegistry): string {
  return `could not reach the registry at ${registry.url}`;
}

/** The error a lookup of left-pad 1.3.0 rejects with. */
async function failure(registry: FakeRegistry): Promise<Error> {
  const error: unknown = await lookup(registry, [
    dependency("left-pad", "1.3.0"),
  ]).catch((reason: unknown) => reason);
  if (!(error instanceof Error)) throw new Error("the lookup did not reject");
  return error;
}

test("a package and a version that exist give the date of the version", async () => {
  const registry = await startFakeRegistry({ "left-pad": LEFT_PAD });
  expect(await lookup(registry, [dependency("left-pad", "1.3.0")])).toEqual([
    found(DATE),
  ]);
  expect(registry.requests).toEqual(["GET /left-pad"]);
  expect(registry.accepts).toEqual(["application/json"]);
});

test("a package that does not exist is not found", async () => {
  const registry = await startFakeRegistry();
  expect(
    await lookup(registry, [dependency("nope", "1.0.0"), dependency("nope")]),
  ).toEqual([NOT_FOUND, NOT_FOUND]);
  expect(registry.requests).toEqual(["GET /nope"]);
});

// `created` is a key of `time`, and `constructor`, one every object inherits.
test.each(["9.9.9", "created", "constructor"])(
  "a version that does not exist is not found: %s",
  async (version) => {
    const registry = await startFakeRegistry({ "left-pad": LEFT_PAD });
    expect(await lookup(registry, [dependency("left-pad", version)])).toEqual([
      NOT_FOUND,
    ]);
  },
);

test("without a version it only tells that the package exists", async () => {
  const registry = await startFakeRegistry({
    "left-pad": LEFT_PAD,
    timeless: { body: { versions: {} } },
  });
  expect(
    await lookup(registry, [dependency("left-pad"), dependency("timeless")]),
  ).toEqual([found(null), found(null)]);
});

test("a name with a scope is encoded", async () => {
  const registry = await startFakeRegistry({ "@types/node": LEFT_PAD });
  expect(await lookup(registry, [dependency("@types/node", "1.3.0")])).toEqual([
    found(DATE),
  ]);
  expect(registry.requests).toEqual(["GET /%40types%2Fnode"]);
});

test.each([
  "../x",
  "a/b/c",
  "a/b",
  "@a/b/c",
  "@/b",
  "@a/",
  "@.a/b",
  "@a/.b",
  "@a/_b",
  "@_a/b",
  "@a/@b/c",
  ".x",
  "_x",
  "__proto__",
  "",
  "a b",
  " a",
  "a\n",
  "a?b",
  "a%2fb",
  "ñ",
  "a".repeat(215),
])("a name no package can have is not asked about: %j", async (name) => {
  const registry = await startFakeRegistry({ [name]: LEFT_PAD });
  expect(await lookup(registry, [dependency(name, "1.3.0")])).toEqual([
    NOT_FOUND,
  ]);
  expect(registry.requests).toEqual([]);
});

test.each([
  "JSONStream",
  "@Scope/Name",
  "@SCOPE/name",
  "@a.b_c~d-1/e.f_g~h-2",
  "a.b_c~d-1",
  "-",
  "~x",
  "7zip",
  "@7a/7b",
  "@~a/-b",
  "@-a/~b",
  "a".repeat(214),
])("a name a package can have is asked about: %s", async (name) => {
  const registry = await startFakeRegistry({ [name]: LEFT_PAD });
  expect(await lookup(registry, [dependency(name, "1.3.0")])).toEqual([
    found(DATE),
  ]);
});

test("there is one answer for each dependency, in the same order", async () => {
  const registry = await startFakeRegistry({ a: LEFT_PAD, c: LEFT_PAD });
  expect(
    await lookup(registry, [
      dependency("c", "1.0.0"),
      dependency("b", "1.0.0"),
      dependency("a", "1.3.0"),
    ]),
  ).toEqual([found(OLD_DATE), NOT_FOUND, found(DATE)]);
  expect(registry.requests).toEqual(["GET /c", "GET /b", "GET /a"]);
});

test("a package is asked for only once", async () => {
  const registry = await startFakeRegistry({ "left-pad": LEFT_PAD });
  expect(
    await lookup(registry, [
      dependency("left-pad", "1.0.0"),
      dependency("left-pad", "1.3.0"),
    ]),
  ).toEqual([found(OLD_DATE), found(DATE)]);
  expect(registry.requests).toEqual(["GET /left-pad"]);
});

test("a local dependency throws before anything is asked", async () => {
  const registry = await startFakeRegistry({ "left-pad": LEFT_PAD });
  await expect(
    lookup(registry, [
      dependency("left-pad", "1.3.0"),
      { ...dependency("sibling"), local: true },
    ]),
  ).rejects.toThrow(/^a local dependency is never looked up$/);
  expect(registry.requests).toEqual([]);
});

test("a registry that is off throws, with the origin and the cause", async () => {
  const registry = await startFakeRegistry();
  await registry.stop();
  const error: unknown = await createNpmLookup(`${registry.url}/npm`)(
    [dependency("left-pad")],
    new AbortController().signal,
  ).catch((reason: unknown) => reason);
  expect(error).toMatchObject({
    message: unreachable(registry),
    cause: { message: "fetch failed" },
  });
});

test.each([500, 403, 204])("a status %i throws", async (status) => {
  const registry = await startFakeRegistry({
    "left-pad": { status, body: status === 204 ? "" : LEFT_PAD.body },
  });
  expect((await failure(registry)).message).toBe(
    `the registry answered ${String(status)} for left-pad`,
  );
});

test.each<[string, unknown]>([
  ["not JSON", "<html>"],
  ["null", "null"],
  ["no versions", { time: { "1.3.0": DATE } }],
  ["versions as a list", { versions: ["1.3.0"], time: { "1.3.0": DATE } }],
  ["no time", { versions: { "1.3.0": {} } }],
  ["time as null", { versions: { "1.3.0": {} }, time: null }],
  ["no date", { versions: { "1.3.0": {} }, time: { "1.0.0": DATE } }],
  ["a number as date", { versions: { "1.3.0": {} }, time: { "1.3.0": 1 } }],
])("an answer of another shape throws: %s", async (_, body) => {
  const registry = await startFakeRegistry({ "left-pad": { body } });
  expect((await failure(registry)).message).toBe(BAD_ANSWER);
});

test.each([200, 404, 500])("a body that is cut throws: %i", async (status) => {
  const registry = await startFakeRegistry({
    "left-pad": { ...LEFT_PAD, status, failure: "cut" },
  });
  expect((await failure(registry)).message).toBe(unreachable(registry));
});

test("a redirection is not followed", async () => {
  const other = await startFakeRegistry({ "left-pad": LEFT_PAD });
  const registry = await startFakeRegistry({
    "left-pad": {
      status: 302,
      headers: { location: `${other.url}/left-pad` },
    },
  });
  expect((await failure(registry)).message).toBe(unreachable(registry));
  expect(other.requests).toEqual([]);
});

test.each<[NonNullable<Answer["failure"]>, Error | undefined]>([
  ["silent", undefined],
  ["silent", new Error("time is up")],
  ["stuck", undefined],
])("the signal stops a %s answer, with its own error", async (how, reason) => {
  const registry = await startFakeRegistry({
    "left-pad": { ...LEFT_PAD, failure: how },
  });
  const controller = new AbortController();
  const { signal } = controller;
  const result = lookup(
    registry,
    [dependency("left-pad"), dependency("next")],
    signal,
  ).catch((error: unknown) => error);
  await vi.waitFor(() => {
    expect(registry.requests).toHaveLength(1);
  });
  // Time for what should not come: the packages are asked for one at a time.
  await setTimeout(50);
  controller.abort(reason);
  const error = await result;
  expect(registry.requests).toEqual(["GET /left-pad"]);
  expect(error).toBe(signal.reason);
  expect(error).toHaveProperty("name", reason ? "Error" : "AbortError");
});
