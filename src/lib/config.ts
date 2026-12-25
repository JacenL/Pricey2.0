/** Settings that differ between copies of the app running side by side. */
export type AppConfig = { port: number; databaseName: string };

export function readConfig(env: Record<string, string | undefined>): AppConfig {
  const port = Number(env.PORT ?? "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a whole number from 1 to 65535");
  }
  const databaseName = env.DATABASE_NAME ?? "app_dev";
  if (!/^[A-Za-z0-9_]{1,63}$/.test(databaseName)) {
    throw new Error("DATABASE_NAME may only contain letters, numbers and underscores, up to 63");
  }
  return { port, databaseName };
}
