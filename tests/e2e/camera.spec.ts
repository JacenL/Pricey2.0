import { expect, test as base, type Page } from "@playwright/test";
import type { Thing } from "../../src/vision";
import { numbersFor } from "./camera-items";
import { replaceModels, type Scene } from "./camera-worker";

const dbUrl = `http://127.0.0.1:${process.env.E2E_DB_PORT ?? "5439"}`;
const password = process.env.E2E_PASSWORD ?? "correct-horse-battery-staple";

/** Places are shares of the picture. The made-up camera is wider than a phone, so only its middle is on the screen. */
const thing = (id: number, category: Thing["category"], x: number, y: number, w = 0.08, h = 0.15): Thing => ({ id, category, box: { x, y, w, h } });
const headphones = thing(1, "headphones", 0.41, 0.15);
const phone = thing(2, "phone", 0.51, 0.15);
const item = (one: Thing, ...sides: number[]) => ({ box: one.box, result: "item" as const, thing: one, fingerprint: numbersFor(...sides) });
const desk: Scene = { things: [headphones, phone], there: [item(headphones, 1), item(phone, 2)] };
/** One thing, which the made-up models recognise as these items. */
const only = (...sides: number[]): Scene => ({ things: [phone], there: [item(phone, ...sides)] });
/** In the middle of the screen, below every box. */
const nowhere = { x: 0.4, y: 0.4, w: 0.2, h: 0.3 };

type Open = (scene?: Scene, how?: { welcomed?: boolean }) => Promise<{ change: (scene: Partial<Scene>) => Promise<void> }>;
type Sent = { method: string; path: string; body: string | null };

const test = base.extend<{ sent: Sent[]; open: Open }>({
  /** Everything that leaves the page. At the end of every test, nothing but numbers may have left it. */
  sent: async ({ page }, give) => {
    const sent: Sent[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (/^https?:$/.test(url.protocol)) sent.push({ method: request.method(), path: url.pathname, body: request.postData() });
    });
    await give(sent);
    for (const { method, path, body } of sent.filter(({ method }) => method !== "GET")) {
      expect(method).toBe("POST");
      if (path === "/api/password") continue;
      expect(path).toBe("/api/match");
      const { model, fingerprint, ...rest } = JSON.parse(body!) as { model: string; fingerprint: number[] };
      expect([model, fingerprint.length, fingerprint.every(Number.isFinite), rest]).toEqual(["models-1", 512, true, {}]);
    }
  },
  /** Signs in, with made-up models, and lands on the camera. */
  open: async ({ page, request, sent }, give) => {
    expect(sent).toEqual([]);
    await give(async (scene = desk, { welcomed = true } = {}) => {
      expect((await request.post(`${dbUrl}/reset`)).ok()).toBe(true);
      const models = await replaceModels(page, scene);
      await page.addInitScript((yes) => {
        if (yes) localStorage.setItem("pricey-welcomed", "yes");
        const media = navigator.mediaDevices;
        const ask = media.getUserMedia.bind(media);
        const counted = window as Window & { asked?: number };
        media.getUserMedia = (wish) => {
          counted.asked = (counted.asked ?? 0) + 1;
          return ask(wish);
        };
      }, welcomed);
      await page.goto("/");
      await page.getByLabel("Password").fill(password);
      await page.getByRole("button", { name: "Come in" }).click();
      await expect(page.locator("main.camera")).toBeVisible();
      if (welcomed && !scene.broken) await expect.poll(models.used, "the made-up models are in place").toBeGreaterThan(0);
      return models;
    });
  },
});

test.use({ launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] } });

const screen = (page: Page) => page.locator("main.camera");
const at = (page: Page, name: string) => expect(screen(page)).toHaveAttribute("data-screen", name);
const box = (page: Page, name: string) => page.getByRole("button", { name: `${name}, see its price` });
const still = (page: Page) => page.getByRole("img", { name: /frozen picture|Your photo/ });
const matches = (sent: Sent[]) => sent.filter(({ path }) => path === "/api/match").length;
const asked = (page: Page) => page.evaluate(() => (window as Window & { asked?: number }).asked ?? 0);

async function tapBox(page: Page, name: string) {
  await expect(box(page, name)).toBeVisible();
  const place = (await box(page, name).boundingBox())!;
  await page.mouse.click(place.x + place.width / 2, place.y + place.height / 2);
}
/** Below the boxes and above the words at the bottom. */
async function tapEmpty(page: Page) {
  const { width, height } = page.viewportSize()!;
  await page.mouse.click(width / 2, height * 0.55);
}
/** A picture made on the spot, because this repo holds no photos. */
async function aPhoto(page: Page, width = 900, height = 1200) {
  const data = await page.evaluate(([w, h]) => {
    const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#6b8fb5";
    context.fillRect(0, 0, w!, h!);
    context.fillStyle = "#222222";
    context.fillRect(w! * 0.5, h! * 0.15, w! * 0.1, h! * 0.15);
    return canvas.toDataURL("image/png").split(",")[1]!;
  }, [width, height]);
  return { name: "photo.png", mimeType: "image/png", buffer: Buffer.from(data, "base64") };
}
async function refuseCamera(page: Page, name = "NotAllowedError") {
  await page.addInitScript((why) => {
    // The counting one (see "open") hands this answer on.
    Object.defineProperty(MediaDevices.prototype, "getUserMedia", { configurable: true, value: () => Promise.reject(new DOMException("", why)) });
  }, name);
}
async function pretendHidden(page: Page, hidden: boolean) {
  await page.evaluate((is) => {
    Object.defineProperty(document, "hidden", { configurable: true, value: is });
    document.dispatchEvent(new Event("visibilitychange"));
  }, hidden);
}

for (const viewport of [{ width: 402, height: 874 }, { width: 360, height: 640 }]) {
  test.describe(`${viewport.width} x ${viewport.height}`, () => {
    test.use({ viewport, hasTouch: true });

    test("S2.1 the first visit explains the camera before it asks for it, and only once", async ({ page, open }) => {
      await open(desk, { welcomed: false });
      await at(page, "welcome");
      await expect(page.getByText("Point your camera at a thing, tap it, and see what it costs.")).toBeVisible();
      await expect(page.getByText("For passengers, not drivers.")).toBeVisible();
      await expect(page.getByText(/a picture of the item you tapped may be sent to Claude.*anything on the item’s screen/)).toBeVisible();
      const start = page.getByRole("button", { name: "Open the camera" });
      await expect(start).toBeInViewport({ ratio: 1 });
      expect(await asked(page)).toBe(0);
      await start.click();
      await at(page, "watching");
      expect(await asked(page)).toBe(1);
      await page.reload();
      await at(page, "watching");
      await expect(start).toHaveCount(0);
    });

    test("S2.2 six things get drawn outlines that follow them", async ({ page, open }) => {
      const six = [0.05, 0.25, 0.45].flatMap((y, i) => [thing(i * 2 + 1, "phone", 0.41, y, 0.07, 0.12), thing(i * 2 + 2, null, 0.51, y, 0.07, 0.12)]);
      const { change } = await open({ things: six, there: [] });
      const outlines = page.locator("[data-outline]");
      await expect(outlines).toHaveCount(6);
      await expect(page.locator("[data-outline] path").first()).toHaveAttribute("d", /^M.*C.*Q/);
      const first = page.locator('[data-outline="1"]');
      const before = (await first.boundingBox())!;
      await change({ things: six.map((one) => ({ ...one, box: { ...one.box, y: one.box.y + 0.1 } })) });
      await expect.poll(async () => (await first.boundingBox())!.y - before.y).toBeGreaterThan(viewport.height * 0.09);
      const after = (await first.boundingBox())!;
      expect(Math.abs(after.x - before.x)).toBeLessThan(2);
      expect(Math.abs(after.width - before.width)).toBeLessThan(2);
      await change({ things: [] });
      await expect(outlines).toHaveCount(0);
    });

    test("S2.3 a tap beside every box outlines what is there and treats it as tapped", async ({ page, open }) => {
      const found = thing(9, "headphones", nowhere.x, nowhere.y, nowhere.w, nowhere.h);
      await open({ things: [phone], there: [item(phone, 2), item(found, 1)] });
      await expect(box(page, "Phone")).toBeVisible();
      await tapEmpty(page);
      await expect(page.getByRole("heading", { name: "Acme Quiet 5" })).toBeVisible();
      await expect(page.locator('[data-outline="9"]')).toHaveCount(1);
      await expect(page.locator("[data-outline]")).toHaveCount(1);
    });

    test("S2.3 when it cannot tell which thing was meant, it asks to move closer and matches nothing", async ({ page, open, sent }) => {
      await open({ things: [phone], there: [item(phone, 2), { box: nowhere, result: "closer" }] });
      await expect(box(page, "Phone")).toBeVisible();
      await tapEmpty(page);
      await expect(page.getByRole("status")).toContainText("Move closer");
      await expect(still(page)).toHaveCount(0);
      expect(matches(sent)).toBe(0);
    });

    test("S2.4 a hint comes after three seconds without a box, and goes with the first one", async ({ page, open }) => {
      const { change } = await open({ things: [], there: [] });
      await at(page, "watching");
      const hint = page.getByText("Try pointing at one thing.");
      await page.waitForTimeout(1500);
      await expect(hint).toHaveCount(0);
      await expect(hint).toBeVisible({ timeout: 4000 });
      await change({ things: [phone] });
      await expect(hint).toHaveCount(0);
    });

    test("S2.5 a refused camera is explained, and a chosen photo works like a frozen picture", async ({ page, open }) => {
      await refuseCamera(page);
      await open();
      await at(page, "no-camera");
      await expect(page.getByRole("heading", { name: "The camera is off for this site" })).toBeVisible();
      await expect(page.getByText("Tap Camera, then Allow.")).toBeVisible();
      await page.getByLabel("Choose a photo").setInputFiles(await aPhoto(page));
      await at(page, "photo");
      await expect(still(page)).toBeVisible();
      await expect(page.locator("[data-outline]")).toHaveCount(2);
      await tapBox(page, "Headphones");
      await expect(page.getByRole("heading", { name: "Acme Quiet 5" })).toBeVisible();
      await expect(page.locator(".amount")).toHaveText("$399");
      await expect(still(page)).toBeVisible();
      await page.getByRole("button", { name: "Back to the photo" }).click();
      await expect(page.locator("[data-outline]")).toHaveCount(2);
      await page.getByRole("button", { name: "Close the photo" }).click();
      await at(page, "no-camera");
    });

    test("S2.5 a missing camera is explained too, and a file that is no photo says so", async ({ page, open }) => {
      await refuseCamera(page, "NotFoundError");
      await open();
      await expect(page.getByRole("heading", { name: "No camera here" })).toBeVisible();
      await page.getByLabel("Choose a photo").setInputFiles({ name: "notes.png", mimeType: "image/png", buffer: Buffer.from("not a picture") });
      await expect(page.getByRole("alert").filter({ hasText: "did not open" })).toBeVisible();
    });

    test("S2.6 a person gets no box, no name and no price, and what they hold can be tapped", async ({ page, open, sent }) => {
      const held = thing(2, "phone", 0.46, 0.15);
      await open({ things: [held], there: [item(held, 2), { box: { x: 0.3, y: 0, w: 0.4, h: 1 }, result: "nothing" }] });
      await expect(page.locator("[data-outline]")).toHaveCount(1);
      await tapEmpty(page);
      await expect(page.getByRole("status")).toContainText("No price for that.");
      await expect(page.getByText("$")).toHaveCount(0);
      expect(matches(sent)).toBe(0);
      await tapBox(page, "Phone");
      await expect(page.getByRole("heading", { name: "Acme Slab 12" })).toBeVisible();
      expect(matches(sent)).toBe(1);
    });

    test("S2.6 a person in a chosen photo gives nothing either", async ({ page, open, sent }) => {
      await refuseCamera(page);
      await open({ things: [phone], there: [item(phone, 2), { box: { x: 0, y: 0, w: 1, h: 1 }, result: "nothing" }] });
      await page.getByLabel("Choose a photo").setInputFiles(await aPhoto(page));
      await at(page, "photo");
      await page.mouse.click(viewport.width / 2, viewport.height * 0.45);
      await expect(page.getByRole("status").filter({ hasText: "No price for that." })).toBeVisible();
      await expect(page.locator("[data-outline]")).toHaveCount(1);
      expect(matches(sent)).toBe(0);
      await tapBox(page, "Phone");
      await expect(page.getByRole("heading", { name: "Acme Slab 12" })).toBeVisible();
    });

    test("S3.1 a tap on a known item freezes the picture and shows its name and price", async ({ page, open, sent }) => {
      await open();
      await expect.poll(() => sent.some(({ path }) => path === "/api/health"), "opening the page wakes the database").toBe(true);
      await tapBox(page, "Headphones");
      const name = page.getByRole("heading", { name: "Acme Quiet 5" });
      await expect(name).toBeVisible();
      await expect(name).toBeFocused();
      await expect(page.getByRole("button", { name: /^\$399 new/ })).toBeVisible();
      await expect(still(page)).toBeVisible();
      expect(await still(page).evaluate((canvas: HTMLCanvasElement) => canvas.width)).toBeGreaterThan(0);
      expect(matches(sent)).toBe(1);
      // The largest things on the screen after a tap.
      const sizes = await screen(page).evaluate((main) => {
        const size = (one: Element) => parseFloat(getComputedStyle(one).fontSize);
        const [name, amount] = [main.querySelector(".name")!, main.querySelector(".amount")!];
        return { name: size(name), amount: size(amount), others: [...main.querySelectorAll(".sheet p, .sheet label, .sheet select, .sheet .plain, .sheet .state")].map(size) };
      });
      expect(Math.min(sizes.name, sizes.amount)).toBeGreaterThan(Math.max(...sizes.others));
      await page.getByRole("button", { name: "Back to the camera" }).click();
      await expect(box(page, "Headphones")).toBeVisible();
    });

    test("S3.5 not sure: possibilities without a price, and one only after someone chose it", async ({ page, open }) => {
      await open(only(3, 4));
      await tapBox(page, "Phone");
      await expect(page.getByRole("heading", { name: "Is it one of these?" })).toBeVisible();
      await expect(page.getByText(/another angle/)).toBeVisible();
      await expect(page.getByText("$")).toHaveCount(0);
      await page.getByRole("button", { name: "Acme Clack 61" }).click();
      await expect(page.getByRole("heading", { name: "Acme Clack 61" })).toBeVisible();
      await expect(page.locator(".amount")).toHaveText("$89");
    });

    test("S3.5 'None of these', and an item nobody knows, ask for another angle", async ({ page, open, sent }) => {
      const { change } = await open(only(3, 4));
      await tapBox(page, "Phone");
      await page.getByRole("button", { name: "None of these" }).click();
      const angle = page.getByRole("heading", { name: "Try another angle" });
      await expect(angle).toBeVisible();
      await expect(page.getByText("$")).toHaveCount(0);
      await page.getByRole("button", { name: "Back to the camera" }).click();
      await change(only(100));
      await tapBox(page, "Phone");
      await expect(angle).toBeVisible();
      expect(matches(sent)).toBe(2);
    });

    test("S3.6 versions with different prices show the whole range, and choosing one narrows it", async ({ page, open }) => {
      await open();
      await tapBox(page, "Phone");
      await expect(page.getByText("$699 to $1,099").first()).toBeVisible();
      await expect(page.getByText("Depends on storage")).toBeVisible();
      await expect(page.getByText("Price is for 128 GB and 256 GB").first()).toBeVisible();
      const version = page.getByLabel("Your version");
      await expect(version.locator("option:checked")).toHaveText("Not sure");
      await version.selectOption({ label: "256 GB" });
      await expect(page.locator(".amount")).toHaveText("$1,099");
      await expect(page.getByText("Depends on")).toHaveCount(0);
      for (const label of ["512 GB", "A different one"]) {
        await version.selectOption({ label });
        await expect(page.getByText("We have no price for your version yet.")).toBeVisible();
        await expect(page.locator(".amount")).toHaveCount(0);
      }
      await version.selectOption({ label: "Not sure" });
      await expect(page.locator(".amount")).toHaveText("$699 to $1,099");
    });

    test("S3.8 without a connection it says so, keeps the picture and tries again", async ({ page, open, context }) => {
      await open();
      await expect(box(page, "Headphones")).toBeVisible();
      await context.setOffline(true);
      await tapBox(page, "Headphones");
      await expect(page.getByRole("heading", { name: "No connection" })).toBeVisible();
      await expect(still(page)).toBeVisible();
      await context.setOffline(false);
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.getByRole("heading", { name: "Acme Quiet 5" })).toBeVisible();
    });

    test("S3.8 a lookup that fails says so, and can be tried again", async ({ page, open }) => {
      await open();
      await page.route("**/api/match", (route) => route.fulfill({ status: 503, json: { error: "unavailable" } }));
      await tapBox(page, "Headphones");
      await expect(page.getByRole("heading", { name: "The price lookup failed" })).toBeVisible();
      await expect(still(page)).toBeVisible();
      await page.unroute("**/api/match");
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.locator(".amount")).toHaveText("$399");
    });

    test("S4.1 a tap on the price shows both prices with their dates, sources and credit", async ({ page, open }) => {
      await open();
      await tapBox(page, "Headphones");
      const price = page.getByRole("button", { name: /^\$399 new/ });
      await expect(price).toHaveAttribute("aria-expanded", "false");
      await price.click();
      await expect(price).toHaveAttribute("aria-expanded", "true");
      await expect(page.getByRole("heading", { name: "Acme Quiet 5" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "New: $399" })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Used: $180 to $240" })).toBeVisible();
      await expect(page.getByText(/^Checked [A-Z][a-z]{2} \d{1,2}, \d{4}/)).toHaveCount(2);
      await expect(page.getByText("Data by Example Market")).toBeVisible();
      const link = page.getByRole("link", { name: "Example Market" });
      await expect(link).toHaveAttribute("href", "https://example.com/example-market");
      await expect(link).toHaveAttribute("target", "_blank");
      await price.click();
      await expect(link).toBeHidden();
    });

    for (const [model, amount, other] of [["Acme Clack 60", "$40 to $60", "New"], ["Acme Clack 61", "$89", "Used"]] as const) {
      test(`S4.2 only one price is known (${model}): the ${other.toLowerCase()} one is left out`, async ({ page, open }) => {
        await open(only(3, 4));
        await tapBox(page, "Phone");
        await page.getByRole("button", { name: model }).click();
        await page.locator(".price").click();
        await expect(page.locator(".amount")).toHaveText(amount);
        await expect(page.locator(".details h3")).toHaveCount(1);
        await expect(page.locator(".details")).not.toContainText(other);
      });
    }

    test("S4.3 a price older than 30 days shows its age, and after 180 days it is the last known one", async ({ page, open }) => {
      const { change } = await open(only(5));
      await tapBox(page, "Phone");
      await expect(page.getByRole("button", { name: /^\$550 new, 6[01] days old/ })).toBeVisible();
      await page.getByRole("button", { name: "Back to the camera" }).click();
      await change(only(6));
      await tapBox(page, "Phone");
      await expect(page.getByRole("button", { name: /^\$70 to \$95 last known price, used/ })).toBeVisible();
    });

    test("the download shows its progress", async ({ page, open }) => {
      const { change } = await open({ ...desk, waits: true });
      await at(page, "loading");
      await expect(page.getByRole("status")).toHaveText("Getting ready");
      await expect.poll(() => page.getByRole("progressbar", { name: "Download" }).getAttribute("value").then(Number)).toBeGreaterThan(30);
      await change({ waits: false });
      await at(page, "watching");
      await expect(page.getByRole("progressbar")).toHaveCount(0);
    });

    test("everything to press is at least 44 by 44, and no text is cut off at 200%", async ({ page, open }) => {
      const check = async (where: string) => {
        for (const large of [false, true]) {
          await page.evaluate((is) => { document.documentElement.style.fontSize = is ? "200%" : ""; }, large);
          await page.waitForTimeout(300);
          const { small, cut } = await screen(page).evaluate((main) => {
            const shown = (one: Element) => one.checkVisibility({ visibilityProperty: true }) && !one.closest(".unseen, [inert]");
            const [width, height] = [innerWidth, innerHeight];
            const small = [...main.querySelectorAll("button, select, a, label:has(input)")].filter(shown).filter((one) => {
              const { width, height } = one.getBoundingClientRect();
              return width < 43.9 || height < 43.9;
            }).map((one) => one.textContent || one.getAttribute("aria-label"));
            const cut: string[] = [];
            const words = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
            for (let text = words.nextNode(); text; text = words.nextNode()) {
              const parent = text.parentElement!;
              if (!text.textContent!.trim() || !shown(parent) || parent.closest("option")) continue;
              const range = document.createRange();
              range.selectNodeContents(text);
              // What can be scrolled to is not cut off.
              const scrolls = !!parent.closest(".page, .sheet > div");
              for (const line of range.getClientRects()) {
                if (line.left < -0.5 || line.right > width + 0.5 || (!scrolls && (line.top < 0 || line.bottom > height))) cut.push(text.textContent!);
              }
            }
            for (const one of main.querySelectorAll(".page, .sheet, .sheet > div, .strip > div")) {
              if (one.scrollWidth > one.clientWidth + 1 || one.getBoundingClientRect().top < -0.5) cut.push(`too large: ${one.className || one.parentElement!.className}`);
            }
            return { small, cut };
          });
          expect({ small, cut }, `${where}, ${large ? "200%" : "100%"}`).toEqual({ small: [], cut: [] });
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      };
      const { change } = await open(desk, { welcomed: false });
      await check("welcome");
      await page.getByRole("button", { name: "Open the camera" }).click();
      await expect(box(page, "Phone")).toBeVisible();
      await check("watching");
      await tapBox(page, "Phone");
      await page.locator(".price").click();
      await check("known, with details");
      await page.getByRole("button", { name: "Back to the camera" }).click();
      await change({ there: [item(phone, 3, 4)] });
      await tapBox(page, "Phone");
      await at(page, "unsure");
      await check("unsure");
      await page.getByRole("button", { name: "None of these" }).click();
      await check("another angle");
      await page.getByRole("button", { name: "Back to the camera" }).click();
      await change({ there: [{ box: phone.box, result: "closer" }] });
      await tapBox(page, "Phone");
      await at(page, "closer");
      await check("closer");
      await page.route("**/api/match", (route) => route.abort());
      await change({ there: [item(phone, 2)] });
      await tapBox(page, "Phone");
      await expect(page.getByRole("heading", { name: "No connection" })).toBeVisible();
      await check("no connection");
    });

    test("the papers without a camera are not cut off at 200% either", async ({ page, open }) => {
      await refuseCamera(page);
      await open();
      await at(page, "no-camera");
      await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
      const wide = await page.locator(".page").evaluate((one) => one.scrollWidth - one.clientWidth);
      expect(wide).toBeLessThanOrEqual(0);
      await page.getByRole("button", { name: "Try the camera again" }).scrollIntoViewIfNeeded();
      await expect(page.getByRole("button", { name: "Try the camera again" })).toBeInViewport({ ratio: 1 });
      await page.getByLabel("Choose a photo").setInputFiles(await aPhoto(page, 1200, 900));
      await at(page, "photo");
      await expect(page.getByRole("heading", { name: "Your photo" })).toBeInViewport({ ratio: 1 });
    });
  });
}

test.describe("other ways to use it", () => {
  test.use({ viewport: { width: 402, height: 874 } });

  test("works with only a keyboard, from the welcome to the source of a price", async ({ page, open }) => {
    await open(desk, { welcomed: false });
    await at(page, "welcome");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Open the camera" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(box(page, "Headphones")).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(box(page, "Headphones")).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading", { name: "Acme Quiet 5" })).toBeFocused();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Example Shop" })).toBeFocused();
    await page.getByRole("button", { name: "Back to the camera" }).focus();
    await page.keyboard.press("Enter");
    await expect(box(page, "Headphones")).toBeVisible();
  });

  test("keeps calm when the phone asks for less motion", async ({ page, open }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open();
    await tapBox(page, "Headphones");
    await expect(page.locator(".sheet")).toBeVisible();
    const moving = await page.evaluate(() => document.getAnimations().map((one) => (one as CSSAnimation).animationName ?? "transition"));
    expect(moving).toEqual([]);
  });

  test("the picture makes room for the paper, and is back in its place at once", async ({ page, open }) => {
    const low = thing(3, "headphones", 0.46, 0.75);
    await open({ things: [low], there: [item(low, 1)] });
    await tapBox(page, "Headphones");
    await expect(page.locator(".sheet")).toBeVisible();
    // The outline ends above the paper.
    await expect.poll(async () => {
      const [line, paper] = [(await page.locator("[data-outline]").boundingBox())!, (await page.locator(".sheet").boundingBox())!];
      return paper.y - (line.y + line.height);
    }).toBeGreaterThan(0);
    await page.getByRole("button", { name: "Back to the camera" }).click();
    await expect(box(page, "Headphones")).toBeVisible();
    expect(await page.locator(".stage").evaluate((stage) => [stage.getAnimations().length, stage.getBoundingClientRect().top])).toEqual([0, 0]);
  });

  test("a box can never be pressed where it is not drawn", async ({ page, open }) => {
    // Looks at every button in the moment it appears, before the next frame is drawn.
    await page.addInitScript(() => {
      const seen: string[] = [];
      Object.assign(window, { seen });
      new MutationObserver((changes) => {
        for (const { addedNodes } of changes) for (const node of addedNodes) {
          const buttons = node instanceof Element ? [node, ...node.querySelectorAll("*")].filter((one) => one.matches("[data-thing]")) : [];
          for (const button of buttons) if (!(button as HTMLElement).style.transform) seen.push(getComputedStyle(button).visibility);
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await open();
    await expect(box(page, "Phone")).toBeVisible();
    const seen = await page.evaluate(() => (window as Window & { seen?: string[] }).seen!);
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(["hidden"]));
  });

  test("an answer that comes too late changes nothing", async ({ page, open }) => {
    await open();
    let answer = () => {};
    const held = new Promise<void>((go) => { answer = go; });
    let first = true;
    await page.route("**/api/match", async (route) => {
      if (first) {
        first = false;
        await held;
      }
      await route.continue();
    });
    await tapBox(page, "Headphones");
    await page.getByRole("button", { name: "Back to the camera" }).click();
    await tapBox(page, "Phone");
    await expect(page.getByRole("heading", { name: "Acme Slab 12" })).toBeVisible();
    const late = page.waitForResponse("**/api/match");
    answer();
    await late;
    await page.waitForTimeout(300);
    await expect(page.getByRole("heading", { name: "Acme Slab 12" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Acme Quiet 5" })).toHaveCount(0);
  });

  test("the camera stops while the page is hidden and starts when it is back", async ({ page, open }) => {
    await open();
    await at(page, "watching");
    const tracks = () => page.evaluate(() => {
      const stream = document.querySelector("video")!.srcObject as MediaStream | null;
      return stream?.getTracks().map((track) => track.readyState) ?? [];
    });
    expect(await tracks()).toEqual(["live"]);
    await pretendHidden(page, true);
    expect(await tracks()).toEqual([]);
    await pretendHidden(page, false);
    await expect(box(page, "Phone")).toBeVisible();
    expect(await tracks()).toEqual(["live"]);
  });

  test("a changed password leads to the password page at the next tap", async ({ page, open, request }) => {
    await open();
    await expect(box(page, "Phone")).toBeVisible();
    expect((await request.post(`${dbUrl}/reset`)).ok()).toBe(true);
    await tapBox(page, "Phone");
    await expect(page).toHaveURL(/\/password$/);
    await expect(page.getByLabel("Password")).toBeVisible();
  });

  test("says so when the models do not run on this phone, and offers to load again after a broken download", async ({ page, open }) => {
    const { change } = await open({ ...desk, waits: true });
    await change({ waits: false, broken: "loading got stuck" });
    await expect(page.getByRole("heading", { name: "The download stopped" })).toBeVisible();
    await page.unroute(/\/_next\/static\/.*worker[^/]*\.js/);
    await replaceModels(page, { ...desk, broken: "no access to the graphics chip (WebGPU) here" });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { name: "This phone can’t find things yet" })).toBeVisible();
  });

  test("works when nothing can be saved on the phone", async ({ page, open }) => {
    await page.addInitScript(() => {
      Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new DOMException("", "SecurityError"); };
    });
    await open(desk, { welcomed: false });
    await page.getByRole("button", { name: "Open the camera" }).click();
    await expect(box(page, "Phone")).toBeVisible();
  });
});
