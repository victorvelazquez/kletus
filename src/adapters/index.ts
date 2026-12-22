import type { Adapter } from "../core/extensions/index.js";
import { typescript } from "./typescript.js";

/** The adapters that exist, besides the generic one. */
export const ADAPTERS: readonly Adapter[] = [typescript];
