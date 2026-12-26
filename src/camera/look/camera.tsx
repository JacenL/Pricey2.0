"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createScreen } from "../browser/screen";
import { inView } from "../place";
import { screenOf, start } from "../state";
import "./colors.css";
import "./look.css";
import { Look } from "./look";
import { layFor, Stage } from "./stage";

export default function Camera() {
  const router = useRouter();
  const [screen] = useState(createScreen);
  const state = useSyncExternalStore(screen.subscribe, screen.state, () => start);
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const still = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!video.current || !still.current) return;
    return screen.mount({ video: video.current, still: still.current }, (things, picture) => {
      const size = { width: stage.current?.clientWidth ?? 0, height: stage.current?.clientHeight ?? 0 };
      return inView(things, layFor(screen.state(), picture, size), size);
    }, () => router.push("/password"));
  }, [screen, router]);

  const name = screenOf(state);
  return (
    <main className="camera" data-screen={name}>
      {/* The words come first: when a paper is put away, the next Tab goes on to the things in the picture. */}
      <Look screen={name} state={state} send={screen.send} />
      <Stage screen={screen} state={state} stage={stage} video={video} still={still} />
    </main>
  );
}
