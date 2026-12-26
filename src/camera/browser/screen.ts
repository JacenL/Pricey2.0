import type { Thing } from "@/vision";
import { followCamera, type Camera } from "@/vision/camera";
import type { Size } from "../place";
import { next, start, watching, type Event, type Order, type State } from "../state";
import { openFinder } from "./finder";
import { lookUp, wake } from "./lookup";
import { close, empty, openBackCamera, readPhoto, show, whyNot } from "./pictures";

/** The boxes of the newest picture. They change about ten times a second, so they are read with each frame and never go through React. */
export type Live = { things: Thing[]; picture: Size };
export type Elements = { video: HTMLVideoElement; still: HTMLCanvasElement };
export type CameraScreen = ReturnType<typeof createScreen>;

const WELCOMED = "pricey-welcomed";
function wasWelcomed(): boolean {
  try {
    return localStorage.getItem(WELCOMED) === "yes";
  } catch {
    return false; // Not available, for example when cookies are blocked. Then the welcome comes every time.
  }
}
function rememberWelcome() {
  try {
    localStorage.setItem(WELCOMED, "yes");
  } catch {}
}

/** Connects the state with the camera, the models and the network. Nothing starts before `mount`. */
export function createScreen() {
  let state: State = start;
  let elements: Elements | undefined;
  const live: Live = { things: [], picture: { width: 0, height: 0 } };
  const listeners = new Set<() => void>();

  let asked = 0;
  let stream: MediaStream | undefined;
  let camera: Camera | undefined;
  let searched: Camera | undefined;
  let held: Promise<ImageBitmap> | undefined;

  const finder = openFinder((is) => send({ type: "finder", is }), (share) => send({ type: "progress", share }));

  function send(event: Event) {
    if (!elements) return;
    const [after, orders] = next(state, event);
    const changed = after !== state;
    state = after;
    for (const order of orders) carryOut(order);
    if (changed) for (const listener of listeners) listener();
    void search();
  }

  function closeCamera() {
    asked += 1;
    camera?.stop();
    close(stream);
    camera = stream = undefined;
    if (elements) elements.video.srcObject = null;
  }

  async function openCamera() {
    closeCamera();
    const mine = asked;
    try {
      const opened = await openBackCamera();
      if (mine !== asked || !elements) return close(opened);
      stream = opened;
      // The phone can take the camera away, for example for a call.
      for (const track of opened.getTracks()) track.onended = () => mine === asked && send({ type: "camera", is: "busy" });
      const { video } = elements;
      video.srcObject = opened;
      await video.play();
      if (mine !== asked) return;
      camera = followCamera(video);
      send({ type: "camera", is: "on" });
    } catch (error) {
      if (mine === asked) send({ type: "camera", is: whyNot(error) });
    }
  }

  /** Looks for things in one camera picture after the other, for as long as someone watches. */
  async function search() {
    const from = camera;
    if (!from || searched === from || !watching(state)) return;
    searched = from;
    const goesOn = () => from === camera && watching(state);
    while (goesOn()) {
      let picture: ImageBitmap;
      try {
        picture = await from.nextPicture();
      } catch {
        if (goesOn()) send({ type: "camera", is: "busy" });
        break;
      }
      try {
        if (!goesOn()) break;
        const things = await finder.use((vision) => vision.look(picture), goesOn);
        if (goesOn()) see(things, picture);
      } catch {
        // One bad answer. The next picture may be better, and the finder counts them.
      } finally {
        picture.close();
      }
    }
    if (searched === from) searched = undefined;
    // Someone may have come back to the camera while the last picture was on its way.
    if (goesOn()) void search();
  }

  function see(things: Thing[], { width, height }: Size) {
    live.picture = { width, height };
    live.things = visible(things, live.picture);
    send({ type: "seen", things: live.things, at: performance.now() });
  }
  /** The look says which part of the picture people see. */
  let visible: (things: Thing[], picture: Size) => Thing[] = (things) => things;
  let signIn = () => {};

  function hold(coming: Promise<ImageBitmap>) {
    letGo();
    const mine = (held = coming);
    return mine.then((picture) => {
      if (held !== mine || !elements) return false;
      live.picture = { width: picture.width, height: picture.height };
      show(elements.still, picture);
      return true;
    });
  }
  function letGo() {
    held?.then((picture) => picture.close(), () => {});
    held = undefined;
    live.things = [];
    if (elements) empty(elements.still);
  }

  /** Whether this is still the newest tap or photo. */
  const isNewest = (number: number) => () => state.frozen?.number === number;

  async function choosePhoto(number: number, file: Blob) {
    try {
      const coming = readPhoto(file);
      if (!(await hold(coming))) return;
      const picture = await coming;
      const things = await finder.use((vision) => vision.choose(picture), isNewest(number));
      if (!isNewest(number)()) return;
      live.things = things;
      send({ type: "photo-seen", number, things });
    } catch {
      send({ type: "photo-broken", number });
    }
  }

  async function find(number: number, at: { x: number; y: number }) {
    try {
      const picture = await held;
      if (!picture) return;
      const tap = await finder.use((vision) => vision.tap(picture, at), isNewest(number));
      if (tap.result === "closer" || tap.result === "nothing") return send({ type: "found", number, found: tap });
      const { result, thing, fingerprint } = tap;
      tap.crop.close(); // Nobody needs the cut-out here: only the numbers are sent.
      send({ type: "found", number, found: { result, thing, fingerprint } });
    } catch {
      send({ type: "find-failed", number });
    }
  }

  async function match(number: number, fingerprint: number[]) {
    const result = await lookUp(fingerprint);
    if ("signedOut" in result) send({ type: "signed-out" });
    else if ("why" in result) send({ type: "match-failed", number, why: result.why });
    else send({ type: "matched", number, answer: result.answer, today: new Date().toISOString().slice(0, 10) });
  }

  /** Without a picture there is nothing to try again with, so then people go back to the camera. */
  function freeze() {
    const coming = camera ? camera.currentPicture() : Promise.reject(new Error("no camera"));
    hold(coming).catch(() => held === coming && send({ type: "back" }));
  }

  function carryOut(order: Order): void {
    switch (order.do) {
      case "wake": return void wake().then((signedIn) => signedIn || send({ type: "signed-out" }));
      case "remember": return rememberWelcome();
      case "open-camera": return void openCamera();
      case "close-camera": return closeCamera();
      case "load-finder": return void finder.load();
      case "freeze": return freeze();
      case "let-go": return letGo();
      case "read-photo": return void choosePhoto(order.number, order.file);
      case "find": return void find(order.number, order.at);
      case "match": return void match(order.number, order.fingerprint);
      case "sign-in": return signIn();
    }
  }

  return {
    live,
    send,
    state: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /** Starts everything, and gives back what ends it. */
    mount(parts: Elements, inView: typeof visible, toPassword: () => void) {
      elements = parts;
      visible = inView;
      signIn = toPassword;
      const look = () => send({ type: document.hidden ? "hidden" : "shown" });
      const leave = () => send({ type: "hidden" });
      document.addEventListener("visibilitychange", look);
      addEventListener("pagehide", leave);
      addEventListener("pageshow", look);
      send({ type: "opened", welcomed: wasWelcomed() });
      if (document.hidden) leave();
      return () => {
        document.removeEventListener("visibilitychange", look);
        removeEventListener("pagehide", leave);
        removeEventListener("pageshow", look);
        closeCamera();
        letGo();
        finder.stop();
        elements = undefined;
        state = start;
      };
    },
  };
}
