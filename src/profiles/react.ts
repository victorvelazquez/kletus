import type { Profile } from "../core/extensions/index.js";

/** What goes with a screen of a React application, and its bundler. */
export const react: Profile = {
  name: "react",
  paths: {
    source: ["**/*.css", "**/*.scss", "**/*.svg", "**/*.html"],
    toolConfig: ["vite.config.*"],
  },
  risk: { level2: [], level3: [] },
};
