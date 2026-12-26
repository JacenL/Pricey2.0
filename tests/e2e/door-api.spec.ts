import { expect, test } from "@playwright/test";

const dbUrl = `http://127.0.0.1:${process.env.E2E_DB_PORT ?? "5439"}`;

test.beforeEach(async ({ request }) => {
  const res = await request.post(`${dbUrl}/reset`);
  expect(res.ok()).toBe(true);
});

test("stranger calling /api/health gets 401", async ({ request }) => {
  const res = await request.get("/api/health");
  expect(res.status()).toBe(401);
});

test("stranger calling a made-up /api/ address gets 401", async ({ request }) => {
  const res = await request.get("/api/made-up-route");
  expect(res.status()).toBe(401);
});

test("stranger requesting protected pages is sent to the password page", async ({ request }) => {
  for (const path of ["/", "/phone-check", "/made-up-page"]) {
    const res = await request.get(path, { maxRedirects: 0 });
    expect(res.status(), path).toBeGreaterThanOrEqual(300);
    expect(res.status(), path).toBeLessThan(400);
    const location = res.headers()["location"] ?? "";
    expect(location, path).toContain("/password");
  }
});
