import type { Plugin } from "vite";

const NATIVE_SERVER_EXTERNALS = ["better-sqlite3", "cloudflare:workers"];

export function nativeSqliteExternals(): Plugin {
  return {
    name: "ce-native-sqlite-externals",
    configEnvironment(name, config) {
      if (name !== "rsc" && name !== "ssr") {
        return;
      }

      const existingExternal = config.resolve?.external;
      const external = Array.isArray(existingExternal)
        ? [...new Set([...existingExternal, ...NATIVE_SERVER_EXTERNALS])]
        : existingExternal === true
          ? true
          : NATIVE_SERVER_EXTERNALS;

      return {
        resolve: {
          external,
        },
        build: {
          rolldownOptions: {
            external: NATIVE_SERVER_EXTERNALS,
          },
        },
      };
    },
  };
}
