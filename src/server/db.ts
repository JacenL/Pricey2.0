import { neonDb, type Db } from "@/db/client";

let db: Db | undefined;

export function appDb(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is missing");
  return (db ??= neonDb(url));
}
