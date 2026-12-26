import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const dbUrl = `http://127.0.0.1:${process.env.E2E_DB_PORT ?? "5439"}`;
const rightPassword = process.env.E2E_PASSWORD ?? "correct-horse-battery-staple";

async function resetDb(request: APIRequestContext): Promise<void> {
  const res = await request.post(`${dbUrl}/reset`);
  expect(res.ok()).toBe(true);
}

async function rotatePassword(request: APIRequestContext): Promise<void> {
  const res = await request.post(`${dbUrl}/sql`, {
    data: {
      query: "select set_password(password_hash) from door",
      params: [],
    },
  });
  expect(res.ok()).toBe(true);
}

async function signIn(page: Page, password: string): Promise<void> {
  await page.getByLabel("Password").fill(password);
  const loaded = page.waitForEvent("load");
  await page.getByRole("button", { name: "Come in" }).click();
  await loaded;
}

test.beforeEach(async ({ request }) => {
  await resetDb(request);
});

for (const path of ["/", "/phone-check", "/made-up-page"]) {
  test(`stranger opening ${path} gets the password page`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(/\/password(\?|$)/);
    await expect(page.getByLabel("Password")).toBeVisible();
    await expect(page.getByRole("button", { name: "Come in" })).toBeVisible();
  });
}

test("wrong password shows a message and does not let anyone in", async ({ page }) => {
  await page.goto("/");
  await signIn(page, "wrong-password-123");
  await expect(page).toHaveURL(/\/password\?/);
  await expect(page.getByRole("alert").filter({ hasText: "That is not the password" })).toBeVisible();
  await expect(page.getByLabel("Password")).toBeVisible();
});

test("right password lets a person in and stays signed in after a reload", async ({ page }) => {
  await page.goto("/");
  await signIn(page, rightPassword);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Pricey 2.0" })).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Pricey 2.0" })).toBeVisible();
});

test("ten wrong tries block the eleventh even with the right password, while a second signed-in browser keeps working", async ({ browser, request }) => {
  const signedInContext = await browser.newContext();
  const signedInPage = await signedInContext.newPage();
  await signedInPage.goto("/");
  await signIn(signedInPage, rightPassword);
  await expect(signedInPage).toHaveURL(/\/$/);
  await expect(signedInPage.getByLabel("Password")).toHaveCount(0);

  const attackerContext = await browser.newContext();
  const attackerPage = await attackerContext.newPage();
  await attackerPage.goto("/");
  for (let i = 1; i <= 10; i++) {
    await signIn(attackerPage, `wrong-password-${i}`);
    await expect(attackerPage).toHaveURL(/\/password\?/);
    await expect(attackerPage.getByRole("alert").filter({ hasText: "That is not the password" })).toBeVisible();
  }

  const triesRes = await request.post(`${dbUrl}/sql`, {
    data: {
      query: "select count(*) from password_tries",
      params: [],
    },
  });
  expect(triesRes.ok()).toBe(true);
  const triesBody = (await triesRes.json()) as { rows: string[][] };
  expect(triesBody.rows[0]?.[0]).toBe("10");

  await signIn(attackerPage, rightPassword);
  await expect(attackerPage).toHaveURL(/\/password\?/);
  await expect(attackerPage.getByRole("alert").filter({ hasText: "Too many tries" })).toBeVisible();

  await signedInPage.reload();
  await expect(signedInPage).toHaveURL(/\/$/);
  await expect(signedInPage.getByLabel("Password")).toHaveCount(0);
  await expect(signedInPage.getByRole("heading", { name: "Pricey 2.0" })).toBeVisible();

  await attackerContext.close();
  await signedInContext.close();
});

test("changing the password signs an open page out at the next step", async ({ page, request }) => {
  await page.goto("/");
  await signIn(page, rightPassword);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel("Password")).toHaveCount(0);

  await rotatePassword(request);

  await page.reload();
  await expect(page).toHaveURL(/\/password(\?|$)/);
  await expect(page.getByLabel("Password")).toBeVisible();
});

test("password page works with only the keyboard", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Password")).toBeFocused();
  await page.keyboard.type(rightPassword);
  const loaded = page.waitForEvent("load");
  await page.keyboard.press("Enter");
  await loaded;
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByLabel("Password")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Pricey 2.0" })).toBeVisible();
});

test.describe("phone touch targets", () => {
  test.use({ viewport: { width: 402, height: 874 } });

  test("password page controls are at least 44 by 44", async ({ page }) => {
    await page.goto("/password");
    await expect(page.getByLabel("Password")).toBeVisible();

    const controls = page.locator("button:visible, input:visible, a:visible");
    const count = await controls.count();
    expect(count).toBeGreaterThanOrEqual(2);

    for (let i = 0; i < count; i++) {
      const box = await controls.nth(i).boundingBox();
      expect(box, `control ${i}`).not.toBeNull();
      expect(box!.width, `control ${i} width`).toBeGreaterThanOrEqual(44);
      expect(box!.height, `control ${i} height`).toBeGreaterThanOrEqual(44);
    }
  });
});
