import { describe, expect, it } from "vitest";
import type { Item, MatchAnswer } from "@/match/types";
import { next, OTHER, screenOf, start, type Event, type Found, type Order, type State } from "@/camera/state";

const item = (id: string): Item => ({ id, category: "phone", maker: "Acme", model: `One ${id}`, versions: [] });
const known: MatchAnswer = { answer: "known", item: item("1") };
const thing = { id: 7, category: "phone" as const, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 } };
const found: Found = { result: "item", thing, fingerprint: [1, 2] };
const at = { x: 0.2, y: 0.2 };
const phone = { id: 7, category: "phone" as const };

/** Sends events one after the other, and keeps every order. */
function run(events: Event[], from: State = start) {
  let state = from;
  const orders: Order[] = [];
  for (const event of events) {
    const [after, more] = next(state, event);
    state = after;
    orders.push(...more);
  }
  return { state, orders, does: orders.map((order) => order.do), screen: screenOf(state) };
}
const watch = run([{ type: "opened", welcomed: true }, { type: "camera", is: "on" }, { type: "finder", is: "ready" }]).state;
const tapped = run([{ type: "tap", at, thing }], watch).state;
const matching = run([{ type: "found", number: 1, found }], tapped).state;
const answered = (answer: MatchAnswer) => run([{ type: "matched", number: 1, answer, today: "2026-12-26" }], matching);
const noCamera = run([{ type: "camera", is: "refused" }], watch).state;
const file = new Blob();
const photo = run([{ type: "photo", file }, { type: "photo-seen", number: 1, things: [phone] }], noCamera).state;

describe("opening (S2.1)", () => {
  it("shows the welcome first, and asks for the camera only after it", () => {
    const first = run([{ type: "opened", welcomed: false }]);
    expect(first.screen).toBe("welcome");
    expect(first.does).toEqual(["wake"]);
    const then = run([{ type: "start" }], first.state);
    expect(then.does).toEqual(["open-camera", "load-finder", "remember"]);
    expect(then.screen).toBe("loading");
  });

  it("goes straight to the camera the next time, and wakes the database (S3.1)", () => {
    expect(run([{ type: "opened", welcomed: true }]).does).toEqual(["wake", "open-camera", "load-finder"]);
  });

  it("shows nothing before it knows which, and opens only once", () => {
    expect(screenOf(start)).toBe("blank");
    expect(run([{ type: "opened", welcomed: true }], watch).does).toEqual([]);
    expect(run([{ type: "start" }], watch).does).toEqual([]);
  });
});

describe("loading", () => {
  const loading = run([{ type: "opened", welcomed: true }, { type: "camera", is: "on" }]).state;

  it("shows whole percents that never go back or say 100 before it is ready", () => {
    const { state } = run([{ type: "progress", share: 0.412 }], loading);
    expect(state.percent).toBe(41);
    expect(next(state, { type: "progress", share: 0.415 })[0]).toBe(state);
    expect(next(state, { type: "progress", share: 0.2 })[0]).toBe(state);
    expect(run([{ type: "progress", share: 1.3 }], state).state.percent).toBe(99);
  });

  it("offers to try again when the download stopped, and wakes the server to see whether the phone is signed in", () => {
    const stopped = run([{ type: "finder", is: "unreached" }], loading);
    expect(stopped.screen).toBe("unreached");
    expect(run([{ type: "try-finder" }], stopped.state)).toMatchObject({ screen: "loading", does: ["wake", "load-finder"] });
  });

  it("says so when the models do not run on this phone", () => {
    expect(run([{ type: "finder", is: "cannot" }], loading).screen).toBe("cannot");
  });

  it("starts the models again once when they stop, and then gives up", () => {
    const lost = run([{ type: "finder", is: "lost" }], watch);
    expect(lost).toMatchObject({ screen: "loading", does: ["load-finder"] });
    expect(run([{ type: "finder", is: "ready" }, { type: "finder", is: "lost" }], lost.state)).toMatchObject({ screen: "cannot", does: [] });
  });
});

describe("watching (S2.2, S2.4)", () => {
  const seen = (time: number, ...things: (typeof phone)[]): Event => ({ type: "seen", things, at: time });

  it("changes only when other things are in view, not when they move", () => {
    const { state } = run([seen(0, phone)], watch);
    expect(state.things).toEqual([phone]);
    const moved = { ...thing, box: { x: 0.5, y: 0.5, w: 0.1, h: 0.1 } };
    expect(next(state, { type: "seen", things: [moved], at: 100 })[0]).toBe(state);
    expect(run([seen(200, phone, { ...phone, id: 3 })], state).state.things.map(({ id }) => id)).toEqual([3, 7]);
  });

  it("gives a hint after three seconds without a box, not before, and takes it away with the first box", () => {
    expect(run([seen(1000), seen(3999)], watch).state.hint).toBe(false);
    const { state } = run([seen(1000), seen(4000)], watch);
    expect(state.hint).toBe(true);
    expect(run([seen(4100, phone)], state).state.hint).toBe(false);
  });

  it("counts the three seconds again after a box", () => {
    expect(run([seen(0), seen(2900, phone), seen(3000), seen(5900)], watch).state.hint).toBe(false);
    expect(run([seen(0), seen(2900, phone), seen(3000), seen(6000)], watch).state.hint).toBe(true);
  });

  it("stops the camera while the page is hidden and starts it again after", () => {
    const hidden = run([seen(0, phone), { type: "hidden" }], watch);
    expect(hidden.does).toEqual(["close-camera"]);
    expect(run([seen(100, phone)], hidden.state).state).toBe(hidden.state);
    expect(run([{ type: "hidden" }], hidden.state).does).toEqual([]);
    const shown = run([{ type: "shown" }], hidden.state);
    expect(shown.does).toEqual(["wake", "open-camera"]);
    expect(run([{ type: "shown" }], shown.state).does).toEqual([]);
  });

  it("does not ask for the camera behind the welcome, or after it was refused", () => {
    expect(run([{ type: "opened", welcomed: false }, { type: "hidden" }, { type: "shown" }]).does).not.toContain("open-camera");
    expect(run([{ type: "hidden" }, { type: "shown" }], noCamera).does).not.toContain("open-camera");
  });
});

describe("a tap (S3.1, S2.3)", () => {
  it("freezes the picture, finds the thing, matches its numbers and shows the answer", () => {
    expect(run([{ type: "tap", at, thing }], watch)).toMatchObject({ screen: "tapped", orders: [{ do: "freeze" }, { do: "find", number: 1, at }] });
    expect(run([{ type: "found", number: 1, found }], tapped)).toMatchObject({ screen: "tapped", orders: [{ do: "match", number: 1, fingerprint: [1, 2] }] });
    expect(answered(known)).toMatchObject({ screen: "known", does: [], state: { frozen: { step: { item: { id: "1" }, version: null, details: false } } } });
  });

  it("outlines what it finds where there was no box, also when the kind is not known", () => {
    const { state, does } = run([{ type: "tap", at, thing: null }, { type: "found", number: 1, found: { ...found, result: "ask" } }], watch);
    expect(state.frozen?.thing).toEqual(thing);
    expect(does).toEqual(["freeze", "find", "match"]);
  });

  it.each(["closer", "nothing"] as const)("matches nothing when the phone says %s, and goes back to the live picture (S2.3, S2.6)", (result) => {
    const { state, does, screen } = run([{ type: "found", number: 1, found: { result } }], tapped);
    expect(screen).toBe(result);
    expect(does).toEqual(["let-go"]);
    expect(state.frozen).toBeNull();
    const seen = (time: number): Event => ({ type: "seen", things: [phone], at: time });
    expect(run([seen(0), seen(5999)], state).screen).toBe(result);
    expect(run([seen(0), seen(6000)], state).screen).toBe("watching");
    expect(run([{ type: "tap", at, thing }], state).state.note).toBeNull();
  });

  it("does nothing before the camera and the models are ready", () => {
    const loading = run([{ type: "opened", welcomed: true }, { type: "camera", is: "on" }]).state;
    expect(run([{ type: "tap", at, thing }], loading)).toMatchObject({ does: [], screen: "loading" });
  });

  it.each<[string, State, Event]>([
    ["found", tapped, { type: "found", number: 1, found }],
    ["find-failed", tapped, { type: "find-failed", number: 1 }],
    ["matched", matching, { type: "matched", number: 1, answer: known, today: "2026-12-26" }],
    ["match-failed", matching, { type: "match-failed", number: 1, why: "offline" }],
  ])("drops '%s' when it comes too late", (_, before, late) => {
    const back = run([{ type: "back" }], before).state;
    expect(run([late], back)).toMatchObject({ state: back, does: [] });
    const other = run([{ type: "tap", at: { x: 0.9, y: 0.9 }, thing: null }], before).state;
    expect(other.frozen?.number).toBe(2);
    expect(run([late], other)).toMatchObject({ state: other, does: [] });
  });

  it("keeps the answer while the page is hidden", () => {
    expect(run([{ type: "hidden" }, { type: "shown" }, { type: "camera", is: "on" }], answered(known).state)).toMatchObject({ screen: "known" });
  });
});

describe("not sure (S3.5)", () => {
  const unsure = answered({ answer: "unsure", choices: ["1", "2", "3", "4"].map(item) });

  it("shows at most three, and an item only after someone chose it", () => {
    expect(unsure.screen).toBe("unsure");
    expect(unsure.state.frozen?.step).toMatchObject({ choices: [{ id: "1" }, { id: "2" }, { id: "3" }] });
    expect(run([{ type: "choose", id: "2" }], unsure.state)).toMatchObject({ screen: "known", state: { frozen: { step: { item: { id: "2" } } } } });
  });

  it("asks for another angle after 'None of these', and when there is nothing to choose", () => {
    expect(run([{ type: "choose", id: null }], unsure.state).screen).toBe("angle");
    expect(answered({ answer: "unsure", choices: [] }).screen).toBe("angle");
  });

  it("never turns a single possibility into an answer", () => {
    expect(answered({ answer: "unsure", choices: [item("1")] }).screen).toBe("unsure");
  });
});

describe("an answer", () => {
  it("opens its details and takes the version people say (S3.6, S4.1)", () => {
    const { state } = run([{ type: "version", id: "5" }, { type: "details", open: true }], answered(known).state);
    expect(state.frozen?.step).toMatchObject({ version: "5", details: true });
    expect(run([{ type: "version", id: OTHER }], state).state.frozen?.step).toMatchObject({ version: OTHER });
  });

  it("goes back to the camera and lets the picture go", () => {
    expect(run([{ type: "back" }], answered(known).state)).toMatchObject({ screen: "watching", does: ["let-go"] });
  });
});

describe("no connection (S3.8)", () => {
  it.each(["offline", "server"] as const)("keeps the picture after '%s' and asks again with the same numbers", (why) => {
    const failed = run([{ type: "match-failed", number: 1, why }], matching);
    expect(failed).toMatchObject({ screen: "failed", does: [] });
    const again = run([{ type: "again" }], failed.state);
    expect(again).toMatchObject({ screen: "tapped", orders: [{ do: "match", number: 2, fingerprint: [1, 2] }] });
    expect(run([{ type: "match-failed", number: 1, why }], again.state).screen).toBe("tapped");
    expect(run([{ type: "matched", number: 2, answer: known, today: "2026-12-26" }], again.state).screen).toBe("known");
  });

  it("looks at the picture again when the models failed", () => {
    const failed = run([{ type: "find-failed", number: 1 }], tapped).state;
    expect(run([{ type: "again" }], failed).orders).toEqual([{ do: "find", number: 2, at }]);
  });

  it("goes to the password page when signed out", () => {
    expect(run([{ type: "signed-out" }], matching).does).toEqual(["sign-in"]);
  });
});

describe("no camera, and a chosen photo (S2.5)", () => {
  it.each(["refused", "missing", "busy"] as const)("explains it when the camera is %s, and can try again", (is) => {
    const { state, screen } = run([{ type: "camera", is }], watch);
    expect(screen).toBe("no-camera");
    expect(run([{ type: "try-camera" }], state)).toMatchObject({ screen: "loading", does: ["open-camera"] });
  });

  it("finds the things in the photo, and a tap works as on a frozen picture", () => {
    expect(run([{ type: "photo", file }], noCamera)).toMatchObject({ screen: "photo-opening", does: ["let-go", "read-photo"] });
    expect(screenOf(photo)).toBe("photo");
    expect(photo.things).toEqual([phone]);
    expect(run([{ type: "tap", at, thing }], photo).orders).toEqual([{ do: "find", number: 2, at }]);
  });

  it.each(["closer", "nothing"] as const)("stays on the photo and matches nothing when the phone says %s (S2.6)", (result) => {
    const { screen, does, state } = run([{ type: "tap", at, thing }, { type: "found", number: 2, found: { result } }], photo);
    expect([screen, does, state.note?.what]).toEqual(["photo", ["find"], result]);
  });

  it("goes back from an answer to the photo, and from there to the start", () => {
    const answer = run([{ type: "tap", at, thing }, { type: "found", number: 2, found }, { type: "matched", number: 2, answer: known, today: "2026-12-26" }], photo).state;
    const back = run([{ type: "back" }], answer);
    expect(back).toMatchObject({ screen: "photo", does: [], state: { things: [phone] } });
    expect(run([{ type: "back" }], back.state)).toMatchObject({ screen: "no-camera", does: ["let-go"] });
  });

  it("says so when the file is no photo, and drops a photo that was closed", () => {
    const opening = run([{ type: "photo", file }], noCamera).state;
    expect(run([{ type: "photo-broken", number: 1 }], opening)).toMatchObject({ screen: "no-camera", state: { note: { what: "photo" } } });
    const closed = run([{ type: "back" }], opening).state;
    expect(run([{ type: "photo-seen", number: 1, things: [phone] }], closed).state).toBe(closed);
  });
});
