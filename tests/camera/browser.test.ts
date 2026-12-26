import { afterEach, describe, expect, it, vi } from "vitest";
import { mayWorkLater } from "@/camera/browser/finder";
import { lookUp, wake } from "@/camera/browser/lookup";
import { openBackCamera, whyNot } from "@/camera/browser/pictures";

const asked = vi.fn<typeof fetch>();
const answer = (body: unknown, status = 200) => {
  vi.stubGlobal("fetch", asked.mockResolvedValue(new Response(typeof body === "string" ? body : JSON.stringify(body), { status })));
};
afterEach(() => void (vi.unstubAllGlobals(), asked.mockReset()));

describe("asking the server", () => {
  it("sends the numbers and nothing else (S3.1)", async () => {
    answer({ answer: "unsure", choices: [] });
    expect(await lookUp([1, 2])).toEqual({ answer: { answer: "unsure", choices: [] } });
    const [url, init] = asked.mock.calls[0]!;
    expect(url).toBe("/api/match");
    expect(JSON.parse(String(init!.body))).toEqual({ model: "models-1", fingerprint: [1, 2] });
  });

  it("tells signed out, a failing server and no connection apart (S3.8)", async () => {
    answer({ error: "signed out" }, 401);
    expect(await lookUp([1])).toEqual({ signedOut: true });
    answer({ error: "unavailable" }, 503);
    expect(await lookUp([1])).toEqual({ why: "server" });
    answer({ answer: "known", item: {} });
    expect(await lookUp([1])).toEqual({ why: "server" });
    answer("<html>");
    expect(await lookUp([1])).toEqual({ why: "server" });
    vi.stubGlobal("fetch", asked.mockRejectedValue(new TypeError("Load failed")));
    expect(await lookUp([1])).toEqual({ why: "offline" });
  });

  it("notices when the phone is signed out while waking the database", async () => {
    answer({}, 401);
    expect(await wake()).toBe(false);
    answer({}, 503);
    expect(await wake()).toBe(true);
    vi.stubGlobal("fetch", asked.mockRejectedValue(new TypeError("Load failed")));
    expect(await wake()).toBe(true);
  });
});

describe("why something does not start", () => {
  it("tells a refused camera from a missing and a busy one", () => {
    const named = (name: string) => whyNot(new DOMException("", name));
    expect(["NotAllowedError", "SecurityError", "NotFoundError", "OverconstrainedError", "NotReadableError", "AbortError"].map(named)).toEqual(["refused", "refused", "missing", "missing", "busy", "busy"]);
    expect(whyNot("?")).toBe("busy");
  });

  it("says that the camera is missing where the browser has none to ask for", async () => {
    vi.stubGlobal("navigator", {});
    expect(whyNot(await openBackCamera().catch((error: unknown) => error))).toBe("missing");
  });

  it.each(["Failed to fetch", "Load failed", "/models/a.onnx answered 503", "/runtime/ort.mjs did not load (x)", "loading got stuck", "/models/a.onnx does not match its SHA-256"])("tries again after: %s", (message) => {
    expect(mayWorkLater(message)).toBe(true);
  });
  it.each(["no access to the graphics chip (WebGPU) here", "the models give wrong answers on this device", "no canvas here"])("does not run here after: %s", (message) => {
    expect(mayWorkLater(message)).toBe(false);
  });
});
