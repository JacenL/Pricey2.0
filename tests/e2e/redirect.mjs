const dbPort = process.env.E2E_DB_PORT ?? "5439";
const standInUrl = `http://127.0.0.1:${dbPort}/sql`;
const realFetch = globalThis.fetch;

function toUrl(input) {
  if (typeof input === "string") return new URL(input);
  if (input instanceof URL) return input;
  if (input && typeof input.url === "string") return new URL(input.url);
  throw new Error(`Unexpected fetch input: ${String(input)}`);
}

globalThis.fetch = async function redirectedFetch(input, init) {
  const target = toUrl(input);

  if (target.protocol === "https:" && target.hostname === "api.test.invalid" && target.pathname === "/sql") {
    if (input instanceof Request) {
      const redirected = new Request(standInUrl, input);
      return realFetch(redirected, init);
    }
    return realFetch(standInUrl, init);
  }

  if (target.hostname !== "127.0.0.1") {
    throw new Error(`Blocked outbound request during e2e tests: ${target.origin}${target.pathname}`);
  }

  return realFetch(input, init);
};
