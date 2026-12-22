import { GENERIC_ADAPTER } from "../config/index.js";
import type {
  CommandName,
  Config,
  MarkerKind,
  PathGroup,
} from "../config/index.js";
import type {
  AdapterDefaults,
  Extensions,
  Profile,
  ReadFile,
} from "./contract.js";

/** A profile and the folder the repository assigns it to. */
interface Assigned {
  folder: string;
  profile: Profile;
}

function adapterDefaults(
  name: string,
  extensions: Extensions,
  read: ReadFile,
): AdapterDefaults {
  // The generic adapter is a name the core knows: nobody registers it.
  if (name === GENERIC_ADAPTER) {
    return { commands: {}, paths: {} };
  }
  const adapter = extensions.adapters.find((item) => item.name === name);
  if (adapter === undefined) {
    throw new Error(`unknown adapter: ${name}`);
  }
  return adapter.defaults(read);
}

/** The profiles in the order the repository declares them. */
function assignedProfiles(config: Config, extensions: Extensions): Assigned[] {
  // The own keys, as they are, so that "__proto__" is one more folder.
  return Object.entries(config.profiles).flatMap(([folder, names]) =>
    names.map((name) => {
      const profile = extensions.profiles.find((item) => item.name === name);
      if (profile === undefined) {
        throw new Error(`unknown profile: ${name}`);
      }
      return { folder, profile };
    }),
  );
}

/** Without repeats: the first one stays. */
function unique(items: string[]): string[] {
  return [...new Set(items)];
}

/**
 * The configuration of a repository, completed with what its adapter and its
 * profiles give. A declared command wins over the one of the adapter; a list
 * is the one of the adapter, then the ones of the profiles, then the declared
 * one, and only the adapter gives markers. Returns a new configuration. Throws when the configuration names an
 * adapter or a profile that `extensions` does not have: `parseConfig` rejects
 * those names when it is given the ones that exist.
 */
export function applyExtensions(
  config: Config,
  extensions: Extensions,
  read: ReadFile,
): Config {
  const defaults = adapterDefaults(config.adapter, extensions, read);
  const assigned = assignedProfiles(config, extensions);
  const fromProfiles = (
    list: (profile: Profile) => string[] | undefined,
  ): string[] =>
    assigned.flatMap(({ folder, profile }) =>
      (list(profile) ?? []).map((pattern) =>
        folder === "." ? pattern : `${folder}/${pattern}`,
      ),
    );

  // The keys come from the configuration, so a new command or a new group
  // of paths goes through here without a change.
  const commands = { ...config.commands };
  for (const name of Object.keys(config.commands) as CommandName[]) {
    commands[name] = config.commands[name] ?? defaults.commands[name] ?? null;
  }
  const paths = { ...config.paths };
  for (const group of Object.keys(config.paths) as PathGroup[]) {
    paths[group] = unique([
      ...(defaults.paths[group] ?? []),
      ...fromProfiles((profile) => profile.paths[group]),
      ...config.paths[group],
    ]);
  }
  const markers = { ...config.markers };
  for (const kind of Object.keys(config.markers) as MarkerKind[]) {
    markers[kind] = unique([
      ...(defaults.markers?.[kind] ?? []),
      ...config.markers[kind],
    ]);
  }
  return {
    ...config,
    commands,
    paths,
    markers,
    risk: {
      level2: unique([
        ...fromProfiles((profile) => profile.risk.level2),
        ...config.risk.level2,
      ]),
      level3: unique([
        ...fromProfiles((profile) => profile.risk.level3),
        ...config.risk.level3,
      ]),
    },
  };
}
