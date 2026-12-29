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
    // Stejně hlásí i výpadek Resendu z tests/routes/login-send.test.ts, poznáme ho podle textu z napodobené odpovědi.
    onUnhandledError: (error) =>
      !(error.name === "APIError" && (error as { status?: unknown }).status === "FOUND") &&
      !/^Failed to send magic link: \d+ simulated outage$/.test(error.message ?? ""),
    exclude: [...configDefaults.exclude, "**/.claude/**"],
    setupFiles: ["./tests/setup-db.ts"],
  },
});
