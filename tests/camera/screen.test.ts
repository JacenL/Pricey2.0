import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createScreen, type Elements } from "@/camera/browser/screen";
import { screenOf } from "@/camera/state";

/** The real screen, with a stand-in for the browser, the camera and the models. */
type Picture = { width: number; height: number; closed: boolean; close: () => void };
const picture = (): Picture => { const one: Picture = { width: 4, height: 3, closed: false, close: () => void (one.closed = true) }; return one; };
const usable = async (one: unknown) => { if (!one || (one as Picture).closed) throw new Error("the picture is gone"); };

const world = vi.hoisted(() => ({ start: vi.fn(), current: vi.fn(), read: vi.fn() }));
vi.mock("@/vision", () => ({ startVision: world.start }));
vi.mock("@/vision/camera", () => ({ followCamera: () => ({ nextPicture: () => new Promise(() => {}), currentPicture: world.current, stop: () => {} }) }));
vi.mock("@/camera/browser/pictures", async (original) => ({
  ...await original<typeof import("@/camera/browser/pictures")>(),
  openBackCamera: async () => { if (!camera) throw new DOMException("", "NotFoundError"); return { getTracks: () => [] }; },
  readPhoto: world.read,
}));

let camera = true;
const vision = { stop: vi.fn(), look: vi.fn(), choose: vi.fn(async (one: unknown) => (await usable(one), [])), tap: vi.fn(async (one: unknown) => (await usable(one), { result: "nothing" })) };
const settled = () => new Promise((go) => setTimeout(go, 5));
let leave = () => {};
async function open() {
  const screen = createScreen();
  const still = { width: 0, height: 0, getContext: () => null };
  leave = screen.mount({ video: { srcObject: null, play: async () => {} }, still } as unknown as Elements, (things) => things, () => {});
  screen.send({ type: "start" });
  await settled();
  return screen;
}
beforeEach(() => {
  camera = true;
  for (const one of [vision.stop, vision.choose, vision.tap]) one.mockClear();
  world.start.mockReset().mockResolvedValue(vision);
  world.current.mockReset().mockImplementation(async () => picture());
  world.read.mockReset().mockImplementation(async () => picture());
  vi.stubGlobal("document", { hidden: false, addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("removeEventListener", () => {});
  vi.stubGlobal("fetch", async () => new Response("{}"));
});
afterEach(() => { leave(); vi.unstubAllGlobals(); });
const file = new Blob(["a photo"]);

describe("photos that nobody waits for any more", () => {
  it("say nothing about the models, however many there were while these were loading", async () => {
    camera = false;
<<<<<<< land/T-021
    let ready: (models: typeof vision) => void = () => {};
=======
    let ready = (_: unknown) => {};
>>>>>>> lead/camera-preview
    world.start.mockReturnValue(new Promise((go) => { ready = go; }));
    const screen = await open();
    for (let i = 0; i < 4; i++) {
      screen.send({ type: "photo", file });
      await settled();
      screen.send({ type: "back" });
    }
    screen.send({ type: "photo", file });
    await settled();
    ready(vision);
    await settled();
    expect(vision.choose).toHaveBeenCalledOnce();
    expect([screen.state().finder, screen.state().restarts, screenOf(screen.state())]).toEqual(["ready", 0, "photo"]);
  });

  it("say nothing about the models when they were on their way either", async () => {
    camera = false;
    const screen = await open();
    vision.choose.mockImplementation(async (one: unknown) => { await settled(); await usable(one); return []; });
    for (let i = 0; i < 4; i++) {
      screen.send({ type: "photo", file });
      await new Promise((go) => setTimeout(go, 1));
      screen.send({ type: "back" });
      await settled();
      await settled();
    }
    expect(vision.choose.mock.calls.length).toBeGreaterThan(2);
    expect([screen.state().finder, screen.state().restarts]).toEqual(["ready", 0]);
  });

  it("still notice models that have really stopped", async () => {
    camera = false;
    const screen = await open();
    vision.choose.mockImplementation(async () => { throw new Error("the device is lost"); });
    for (let i = 0; i < 3; i++) {
      screen.send({ type: "photo", file });
      await settled();
    }
    expect(screen.state().restarts).toBe(1);
    expect(world.start).toHaveBeenCalledTimes(2);
  });
});

describe("a tap without a picture", () => {
  it("goes back to the camera, where the next tap works, and not to a \"Try again\" that never can (S3.8)", async () => {
    const screen = await open();
    expect(screenOf(screen.state())).toBe("watching");
    world.current.mockRejectedValueOnce(new Error("no picture"));
    screen.send({ type: "tap", at: { x: 0.5, y: 0.5 }, thing: null });
    await settled();
    expect(screenOf(screen.state())).toBe("watching");
    expect(vision.tap).not.toHaveBeenCalled();
    screen.send({ type: "tap", at: { x: 0.5, y: 0.5 }, thing: null });
    await settled();
    expect(vision.tap).toHaveBeenCalledOnce();
  });
});
