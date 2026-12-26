import { useEffect, useRef, type MouseEvent, type RefObject } from "react";
import type { Box, Thing } from "@/vision";
import { boxNames } from "../answer";
import type { CameraScreen } from "../browser/screen";
import { aim, drawn, glide, lay, lift, onScreen, type Size } from "../place";
import { screenOf, type Named, type State } from "../state";

/** A chosen photo leaves room for the paper below it. */
const PHOTO_SHARE = 0.72;
/** The small ring that shows where the finger was, before the thing there is found. */
const RING = 56;
const FINGER = 44;

export function layFor(state: State, picture: Size, screen: Size): Box {
  return state.frozen?.from === "photo" ? lay(picture, { width: screen.width, height: screen.height * PHOTO_SHARE }, "contain") : lay(picture, screen, "cover");
}

/** What gets a line now: everything in view, or only what was tapped. */
function outlined(state: State): Named[] {
  const { frozen, things } = state;
  if (!frozen || frozen.step.name === "pick") return screenOf(state) === "loading" ? [] : things;
  if (frozen.thing) return [{ id: frozen.thing.id, category: frozen.thing.category }];
  return frozen.at && screenOf(state) === "tapped" ? [{ id: -frozen.number, category: null }] : [];
}

type Props = { screen: CameraScreen; state: State; stage: RefObject<HTMLDivElement | null>; video: RefObject<HTMLVideoElement | null>; still: RefObject<HTMLCanvasElement | null> };

/** The picture and the drawn lines. React only knows which things there are. Where they are is written with each frame. */
export function Stage({ screen, state, stage, video, still }: Props) {
  const lines = useRef(new Map<number, SVGGElement>());
  const buttons = useRef(new Map<number, HTMLButtonElement>());

  useEffect(() => {
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    const places = new Map<number, Box>();
    let before = performance.now();
    let asked = requestAnimationFrame(function frame(now) {
      asked = requestAnimationFrame(frame);
      const ms = calm.matches ? Infinity : now - before;
      before = now;
      const root = stage.current;
      if (!root) return;
      const state = screen.state();
      const { frozen } = state;
      const size = { width: root.clientWidth, height: root.clientHeight };
      const picture = layFor(state, screen.live.picture, size);
      if (frozen && still.current) Object.assign(still.current.style, { left: `${picture.x}px`, top: `${picture.y}px`, width: `${picture.w}px`, height: `${picture.h}px` });

      const wanted = new Map(screen.live.things.map(({ id, box }) => [id, box]));
      if (frozen?.thing) wanted.set(frozen.thing.id, frozen.thing.box);
      if (frozen?.at) wanted.set(-frozen.number, { x: frozen.at.x - RING / 2 / picture.w, y: frozen.at.y - RING / 2 / picture.h, w: RING / picture.w, h: RING / picture.h });

      for (const id of places.keys()) if (!lines.current.has(id)) places.delete(id);
      for (const [id, line] of lines.current) {
        const to = wanted.get(id);
        if (!to) continue;
        const from = places.get(id);
        const box = from ? glide(from, to, ms) : to;
        places.set(id, box);
        const at = onScreen(box, picture);
        const path = drawn(at, id);
        for (const part of line.children) if (part.getAttribute("d") !== path) part.setAttribute("d", path);
        const button = buttons.current.get(id);
        if (!button) continue;
        const [w, h] = [Math.max(FINGER, at.w), Math.max(FINGER, at.h)];
        Object.assign(button.style, { transform: `translate(${at.x - (w - at.w) / 2}px, ${at.y - (h - at.h) / 2}px)`, width: `${w}px`, height: `${h}px` });
      }

      const paper = root.parentElement?.querySelector<HTMLElement>("[data-paper]")?.offsetHeight ?? 0;
      const up = frozen?.thing && frozen.step.name !== "pick" ? lift(onScreen(frozen.thing.box, picture), size.height, paper) : 0;
      const moved = up ? `translateY(${-up}px)` : "";
      if (root.style.transform !== moved) {
        root.dataset.lifted = String(up > 0);
        root.style.transform = moved;
      }
    });
    return () => cancelAnimationFrame(asked);
  }, [screen, stage, still]);

  function tap(event: MouseEvent<HTMLDivElement>) {
    const root = event.currentTarget;
    const { things, picture: size } = screen.live;
    const now = screen.state();
    const picture = layFor(now, size, { width: root.clientWidth, height: root.clientHeight });
    // The keyboard presses a box without a place on it, and VoiceOver exactly in its middle. Both mean this box, whatever lies on it.
    const button = (event.target as Element).closest<HTMLElement>("[data-thing]");
    const { left = 0, top = 0, width = 0, height = 0 } = button?.getBoundingClientRect() ?? {};
    const middle = Math.hypot(event.clientX - left - width / 2, event.clientY - top - height / 2) < 1;
    const pressed: Thing | undefined = button && (event.detail === 0 || middle) ? things.find(({ id }) => String(id) === button.dataset.thing) : undefined;
    if (pressed) {
      const { box } = pressed;
      return screen.send({ type: "tap", at: { x: box.x + box.w / 2, y: box.y + box.h / 2 }, thing: pressed });
    }
    const corner = root.getBoundingClientRect();
    const spot = { x: event.clientX - corner.left, y: event.clientY - corner.top };
    const meant = aim(things, spot, picture);
    if (meant) screen.send({ type: "tap", ...meant });
  }

  const things = outlined(state);
  const names = boxNames(things);
  // Behind a page that covers everything there is nothing to see or to press.
  const covered = ["blank", "welcome", "no-camera", "cannot"].includes(screenOf(state));
  const pressable = !state.frozen || state.frozen.step.name === "pick";
  return (
    <div className="stage" ref={stage} onClick={tap} inert={covered} data-from={state.frozen?.from}>
      <video ref={video} muted playsInline autoPlay aria-label="What the camera sees" />
      <canvas ref={still} role="img" aria-label={state.frozen?.from === "photo" ? "Your photo" : "The frozen picture"} hidden={!state.frozen} />
      <svg aria-hidden="true">
        {things.map(({ id }) => (
          <g key={id} data-outline={id} ref={(line) => {
            const all = lines.current;
            if (line) all.set(id, line);
            return () => void all.delete(id);
          }}>
            <path className="under" pathLength={1} /><path className="line" pathLength={1} />
          </g>
        ))}
      </svg>
      {pressable && things.map(({ id }, i) => (
        <button key={id} type="button" data-thing={id} aria-label={`${names[i]}, see its price`} ref={(button) => {
          const all = buttons.current;
          if (button) all.set(id, button);
          return () => void all.delete(id);
        }} />
      ))}
    </div>
  );
}
