import type { Item, MatchAnswer } from "@/match/types";
import type { Point, Thing } from "@/vision";

/**
 * What the camera screen does, without React and without a browser: one state, events in, a new state and orders out.
 * The orders are for the browser part (src/camera/browser). The look (src/camera/look) reads the state and sends events.
 */

/** A thing without its box. Boxes move about ten times a second and do not go through the state. */
export type Named = Pick<Thing, "id" | "category">;
/** What the phone found for a tap. The pictures stay in the browser part. */
export type Found = { result: "item" | "ask"; thing: Thing; fingerprint: number[] } | { result: "closer" } | { result: "nothing" };
export type Trouble = "offline" | "server" | "finder";
/** `null` is "not sure", and "other" is a version that is not in the list. */
export type Chosen = string | null;
export const OTHER = "other";

export type Step =
  | { name: "opening" } // a chosen photo, before its things are found
  | { name: "pick" } // a chosen photo with its boxes
  | { name: "finding" }
  | { name: "matching"; fingerprint: number[] }
  | { name: "known"; item: Item; today: string; version: Chosen; details: boolean }
  | { name: "unsure"; choices: Item[]; today: string }
  | { name: "angle" }
  | { name: "failed"; why: Trouble; fingerprint: number[] | null };

/** A picture that stands still. Every tap has its own number, so an answer that comes too late changes nothing. */
export type Frozen = { number: number; from: "camera" | "photo"; at: Point | null; thing: Thing | null; step: Step };

export type State = {
  /** Null until the page knows whether this phone has seen the welcome. */
  welcomed: boolean | null;
  hidden: boolean;
  camera: "off" | "starting" | "on" | "refused" | "missing" | "busy";
  finder: "off" | "loading" | "ready" | "cannot" | "unreached";
  /** How much has arrived, in whole percent. */
  percent: number;
  restarts: number;
  things: Named[];
  /** Since when nothing had a box, in milliseconds. */
  emptySince: number | null;
  hint: boolean;
  note: { what: "closer" | "nothing" | "photo"; since: number | null } | null;
  taps: number;
  frozen: Frozen | null;
};

export type Event =
  | { type: "opened"; welcomed: boolean }
  | { type: "start" | "hidden" | "shown" | "try-camera" | "try-finder" | "again" | "back" | "signed-out" }
  | { type: "camera"; is: "on" | "refused" | "missing" | "busy" }
  | { type: "progress"; share: number }
  | { type: "finder"; is: "ready" | "cannot" | "unreached" | "lost" }
  | { type: "seen"; things: Named[]; at: number }
  | { type: "tap"; at: Point; thing: Thing | null }
  | { type: "photo"; file: Blob }
  | { type: "photo-seen"; number: number; things: Named[] }
  | { type: "photo-broken"; number: number }
  | { type: "found"; number: number; found: Found }
  | { type: "find-failed"; number: number }
  | { type: "matched"; number: number; answer: MatchAnswer; today: string }
  | { type: "match-failed"; number: number; why: Trouble }
  | { type: "choose"; id: string | null }
  | { type: "version"; id: Chosen }
  | { type: "details"; open: boolean };

export type Order =
  | { do: "wake" | "remember" | "open-camera" | "close-camera" | "load-finder" | "freeze" | "let-go" | "sign-in" }
  | { do: "read-photo"; number: number; file: Blob }
  | { do: "find"; number: number; at: Point }
  | { do: "match"; number: number; fingerprint: number[] };

export const start: State = {
  welcomed: null, hidden: false, camera: "off", finder: "off", percent: 0, restarts: 0,
  things: [], emptySince: null, hint: false, note: null, taps: 0, frozen: null,
};

/** S2.4 */
const HINT_AFTER = 3000;
const NOTE_FOR = 6000;

type Next = [State, Order[]];

/** Whether the camera's pictures should be searched for things now. */
export const watching = (state: State) => state.camera === "on" && state.finder === "ready" && !state.hidden && !state.frozen;

const same = (a: Named[], b: Named[]) => a.length === b.length && a.every((one, i) => one.id === b[i]!.id && one.category === b[i]!.category);
const inOrder = (things: Named[]) => things.map(({ id, category }) => ({ id, category })).sort((a, b) => a.id - b.id);
const clear = { things: [], emptySince: null, hint: false, note: null };

const begin = (state: State): Next => [{ ...state, welcomed: true, camera: "starting", finder: "loading", percent: 0 }, [{ do: "open-camera" }, { do: "load-finder" }]];

/** Back to the camera, or to the screen that offers a photo. */
const letGo = (state: State, note: State["note"] = null): Next => [{ ...state, ...clear, note, frozen: null }, [{ do: "let-go" }]];
const put = (state: State, frozen: Frozen, step: Step): State => ({ ...state, note: null, frozen: { ...frozen, step } });

function seen(state: State, event: { things: Named[]; at: number }): State {
  if (!watching(state)) return state;
  const now = inOrder(event.things);
  const things = same(now, state.things) ? state.things : now;
  const emptySince = things.length ? null : (state.emptySince ?? event.at);
  const hint = emptySince !== null && event.at - emptySince >= HINT_AFTER;
  let note = state.note;
  if (note && note.since === null) note = { ...note, since: event.at };
  else if (note && event.at - note.since! >= NOTE_FOR) note = null;
  // The same state again means nothing has to be drawn again.
  if (things === state.things && emptySince === state.emptySince && hint === state.hint && note === state.note) return state;
  return { ...state, things, emptySince, hint, note };
}

function tap(state: State, { at, thing }: { at: Point; thing: Thing | null }): Next {
  const number = state.taps + 1;
  const next = (from: Frozen["from"]): State => ({ ...state, taps: number, hint: false, emptySince: null, note: null, frozen: { number, from, at, thing, step: { name: "finding" } } });
  if (state.frozen) return state.frozen.step.name === "opening" ? [state, []] : [next(state.frozen.from), [{ do: "find", number, at }]];
  return watching(state) ? [next("camera"), [{ do: "freeze" }, { do: "find", number, at }]] : [state, []];
}

function again(state: State, frozen: Frozen): Next {
  if (frozen.step.name !== "failed") return [state, []];
  const { fingerprint } = frozen.step;
  const number = state.taps + 1;
  const next = { ...state, taps: number };
  if (fingerprint) return [put(next, { ...frozen, number }, { name: "matching", fingerprint }), [{ do: "match", number, fingerprint }]];
  return frozen.at ? [put(next, { ...frozen, number }, { name: "finding" }), [{ do: "find", number, at: frozen.at }]] : [state, []];
}

/** Answers for one tap or one photo. `frozen` is the one they belong to. */
function answered(state: State, frozen: Frozen, event: Extract<Event, { number: number }>): Next {
  const { name } = frozen.step;
  if (event.type === "photo-seen" && name === "opening") return [{ ...put(state, frozen, { name: "pick" }), things: inOrder(event.things) }, []];
  if (event.type === "photo-broken" && name === "opening") return letGo(state, { what: "photo", since: null });
  if (event.type === "found" && name === "finding") {
    const { found } = event;
    if (found.result === "item" || found.result === "ask") {
      const { fingerprint } = found;
      return [put(state, { ...frozen, thing: found.thing }, { name: "matching", fingerprint }), [{ do: "match", number: frozen.number, fingerprint }]];
    }
    const note = { what: found.result, since: null };
    // To move closer, people need the live picture.
    return frozen.from === "camera" ? letGo(state, note) : [{ ...put(state, { ...frozen, at: null, thing: null }, { name: "pick" }), note }, []];
  }
  if (event.type === "find-failed" && name === "finding") return [put(state, frozen, { name: "failed", why: "finder", fingerprint: null }), []];
  if (frozen.step.name === "matching") {
    if (event.type === "match-failed") return [put(state, frozen, { name: "failed", why: event.why, fingerprint: frozen.step.fingerprint }), []];
    if (event.type === "matched") {
      const { answer, today } = event;
      if (answer.answer === "known") return [put(state, frozen, { name: "known", item: answer.item, today, version: null, details: false }), []];
      return [put(state, frozen, answer.choices.length ? { name: "unsure", choices: answer.choices.slice(0, 3), today } : { name: "angle" }), []];
    }
  }
  return [state, []];
}

export function next(state: State, event: Event): Next {
  const { frozen } = state;
  const step = frozen?.step;
  switch (event.type) {
    case "opened": {
      if (state.welcomed !== null) return [state, []];
      const [after, orders] = event.welcomed ? begin(state) : [{ ...state, welcomed: false }, []];
      return [after, [{ do: "wake" }, ...orders]];
    }
    case "start": {
      if (state.welcomed !== false) return [state, []];
      const [after, orders] = begin(state);
      return [after, [...orders, { do: "remember" }]];
    }
    case "hidden": {
      if (state.hidden) return [state, []];
      const used = state.camera === "on" || state.camera === "starting";
      return [{ ...state, ...(frozen ? {} : clear), hidden: true, camera: used ? "starting" : state.camera }, [{ do: "close-camera" }]];
    }
    case "shown":
      if (!state.hidden) return [state, []];
      return [{ ...state, hidden: false }, [{ do: "wake" }, ...(state.camera === "starting" ? [{ do: "open-camera" } as const] : [])]];
    case "camera":
      if (state.hidden || state.camera === "off") return [state, []];
      return [{ ...state, ...(frozen || event.is === "on" ? {} : clear), camera: event.is }, event.is === "on" ? [] : [{ do: "close-camera" }]];
    case "try-camera":
      return [{ ...state, camera: "starting", note: null }, [{ do: "open-camera" }]];
    case "progress": {
      const percent = Math.min(99, Math.floor(event.share * 100));
      return [state.finder === "loading" && percent > state.percent ? { ...state, percent } : state, []];
    }
    case "finder":
      if (event.is !== "lost") return [{ ...state, finder: event.is }, []];
      // Once is bad luck. Twice means it does not work here.
      if (state.restarts > 0) return [{ ...state, finder: "cannot" }, []];
      return [{ ...state, ...(frozen ? {} : clear), finder: "loading", percent: 0, restarts: 1 }, [{ do: "load-finder" }]];
    case "try-finder":
      return [{ ...state, finder: "loading", percent: 0, restarts: 0 }, [{ do: "wake" }, { do: "load-finder" }]];
    case "seen":
      return [seen(state, event), []];
    case "tap":
      return tap(state, event);
    case "photo": {
      const number = state.taps + 1;
      const photo: Frozen = { number, from: "photo", at: null, thing: null, step: { name: "opening" } };
      return [{ ...state, ...clear, taps: number, frozen: photo }, [{ do: "let-go" }, { do: "read-photo", number, file: event.file }]];
    }
    case "photo-seen": case "photo-broken": case "found": case "find-failed": case "matched": case "match-failed":
      return frozen?.number === event.number ? answered(state, frozen, event) : [state, []];
    case "again":
      return frozen ? again(state, frozen) : [state, []];
    case "back":
      if (!frozen) return [state, []];
      // From an answer about a photo, first back to the photo.
      if (frozen.from === "photo" && step!.name !== "pick" && step!.name !== "opening") return [put(state, { ...frozen, at: null, thing: null }, { name: "pick" }), []];
      return letGo(state);
    case "choose": {
      if (step?.name !== "unsure") return [state, []];
      const item = step.choices.find(({ id }) => id === event.id);
      return [put(state, frozen!, item ? { name: "known", item, today: step.today, version: null, details: false } : { name: "angle" }), []];
    }
    case "version":
      return step?.name === "known" ? [put(state, frozen!, { ...step, version: event.id }), []] : [state, []];
    case "details":
      return step?.name === "known" ? [put(state, frozen!, { ...step, details: event.open }), []] : [state, []];
    case "signed-out":
      return [state, [{ do: "sign-in" }]];
  }
}

export type Screen =
  | "blank" | "welcome" | "loading" | "watching" | "closer" | "nothing" | "no-camera" | "cannot" | "unreached"
  | "photo-opening" | "photo" | "tapped" | "known" | "unsure" | "angle" | "failed";

/** Which screen people see. */
export function screenOf(state: State): Screen {
  const { frozen, camera, finder, note } = state;
  if (state.welcomed === null) return "blank";
  if (!state.welcomed) return "welcome";
  const waits = !frozen || frozen.step.name === "opening" || frozen.step.name === "finding";
  if (waits && (finder === "cannot" || finder === "unreached")) return finder;
  if (frozen) {
    const { name } = frozen.step;
    if (name === "opening") return "photo-opening";
    if (name === "pick") return "photo";
    return name === "finding" || name === "matching" ? "tapped" : name;
  }
  if (camera === "refused" || camera === "missing" || camera === "busy") return "no-camera";
  if (camera !== "on" || finder !== "ready") return "loading";
  return note && note.what !== "photo" ? note.what : "watching";
}
