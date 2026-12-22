import type { Profile } from "../core/extensions/index.js";
import { nestjs } from "./nestjs.js";
import { prisma } from "./prisma.js";
import { react } from "./react.js";

/** The profiles that exist. */
export const PROFILES: readonly Profile[] = [nestjs, prisma, react];
