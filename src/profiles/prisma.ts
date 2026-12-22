import type { Profile } from "../core/extensions/index.js";

/** The schema and the migrations of a database that Prisma manages. */
export const prisma: Profile = {
  name: "prisma",
  paths: {
    migrations: [
      "prisma/schema.prisma",
      "prisma/schema/**",
      "prisma/migrations/**",
    ],
  },
  risk: { level2: [], level3: [] },
};
