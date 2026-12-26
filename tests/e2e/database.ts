import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import type { Db } from "../../src/db/client";
import type { Migration } from "../../src/db/migrate";

export const DEFAULT_DB_PORT = 5439;
export const TEST_PASSWORD = "correct-horse-battery-staple";

const rawParsers: Record<number, (value: string) => string> = new Proxy(
  {},
  { get: () => (value: string) => value },
);

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

async function start(): Promise<void> {
  const port = Number(process.env.E2E_DB_PORT ?? DEFAULT_DB_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid E2E_DB_PORT: ${process.env.E2E_DB_PORT}`);
  }

  const pg = await PGlite.create({ extensions: { vector } });
  const db = {
    query: async <Row = Record<string, unknown>>(text: string, params: unknown[] = []) =>
      (await pg.query<Row>(text, params)).rows,
  };

  const { applyMigrations, readMigrations } = (await import(
    new URL("../../src/db/migrate.ts", import.meta.url).href
  )) as {
    applyMigrations: (db: Db, migrations: Migration[]) => Promise<string[]>;
    readMigrations: (folder: string) => Migration[];
  };
  const { hashPassword } = (await import(
    new URL("../../src/server/auth/password.ts", import.meta.url).href
  )) as {
    hashPassword: (password: string) => Promise<string>;
  };

  const migrations = readMigrations("db/migrations");
  await applyMigrations(db, migrations);

  const initialPassword = process.env.E2E_PASSWORD ?? TEST_PASSWORD;
  const initialHash = await hashPassword(initialPassword);
  await pg.query("select set_password($1)", [initialHash]);

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);

      if (req.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
        sendJson(res, 200, { ok: true });
        return;
      }

      if (req.method === "POST" && url.pathname === "/sql") {
        const body = await readJson(req);
        const query = typeof body.query === "string" ? body.query : "";
        const params = Array.isArray(body.params) ? body.params : [];
        const result = await pg.query(query, params, {
          rowMode: "array",
          parsers: rawParsers,
        });
        sendJson(res, 200, {
          fields: result.fields.map((field) => ({
            name: field.name,
            dataTypeID: field.dataTypeID,
          })),
          rows: result.rows,
          command: result.command ?? null,
          rowCount: result.rowCount ?? null,
        });
        return;
      }

      if (req.method === "POST" && url.pathname === "/reset") {
        await pg.query("delete from password_tries");
        await pg.query("select set_password($1)", [initialHash]);
        sendJson(res, 200, { ok: true });
        return;
      }

      sendJson(res, 404, { message: `Not found: ${req.method} ${url.pathname}` });
    } catch (error) {
      const pgError = error as { message?: string; code?: string; detail?: string; hint?: string };
      sendJson(res, 400, {
        message: pgError.message ?? String(error),
        code: pgError.code,
        detail: pgError.detail,
        hint: pgError.hint,
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve());
  });

  console.log(`Stand-in Neon database listening on http://127.0.0.1:${port}`);

  const shutdown = async () => {
    server.close();
    await pg.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await start();
}
