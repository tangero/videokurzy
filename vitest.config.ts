import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { configDefaults, defineConfig } from "vitest/config";

const migrationsPath = path.resolve(__dirname, "drizzle/migrations");

export default defineConfig({
  plugins: [
    cloudflareTest(async () => {
      const migrations = await readD1Migrations(migrationsPath);
      return {
        wrangler: {
          configPath: "./wrangler.toml",
          environment: "test",
        },
        miniflare: {
          compatibilityFlags: ["nodejs_compat"],
          bindings: {
            TEST_MIGRATIONS: migrations,
          },
        },
      };
    }),
  ],
  // Vite od verze 8.1 nebere JSX z tsconfig.json pro soubory mimo jeho `include`, tedy pro tests/.
  oxc: { jsx: { runtime: "automatic", importSource: "hono/jsx" } },
  test: {
    // Better Auth přesměrovává výjimkou, kterou si sám zachytí, a to i při úspěšném přihlášení.
    // Vitest ji přesto hlásí jako neošetřenou. Vše ostatní dál shodí běh. Viz docs/gotchas.md.
    // Stejně hlásí i výpadek Resendu, který testy napodobují a /login/send ho zachytí.
    onUnhandledError: (error) =>
      !(error.name === "APIError" && (error as { status?: unknown }).status === "FOUND") &&
      !error.message?.startsWith("Failed to send magic link"),
    exclude: [...configDefaults.exclude, "**/.claude/**"],
    setupFiles: ["./tests/setup-db.ts"],
  },
});
