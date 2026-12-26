import { useEffect, useRef, useState, type ReactNode } from "react";
import { drawn, type Size } from "../place";

/** The upper edge of a sheet, cut by hand, with a pen line along it. */
function Cut() {
  return (
    <svg className="cut" viewBox="0 0 100 12" preserveAspectRatio="none" aria-hidden="true">
      <path className="fill" d="M0 12V6C18 3.5 34 7.5 52 5.5S84 3 100 6.5V12Z" />
      <path className="line" d="M0 6C18 3.5 34 7.5 52 5.5S84 3 100 6.5" />
    </svg>
  );
}

/**
 * A heading that gets the focus when its paper appears. What was pressed is gone by then, and VoiceOver reads the
 * heading aloud.
 */
export function Heading({ children, name }: { children: ReactNode; name?: boolean }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return <h2 ref={heading} tabIndex={-1} className={name ? "name" : undefined}>{children}</h2>;
}

export const Page = ({ children }: { children: ReactNode }) => <section className="page"><div>{children}</div></section>;

/** `data-paper` tells the stage how much of the picture is covered. */
export const Sheet = ({ children }: { children: ReactNode }) => <section className="sheet" data-paper><Cut /><div>{children}</div></section>;

/** One line at the bottom. It is always there, because VoiceOver only reads changes in something it already knows. */
export function Strip({ says, late, children }: { says: string; late?: boolean; children?: ReactNode }) {
  return (
    <div className="strip" data-empty={!says} data-late={!!late}>
      {says && <Cut />}
      <div><p role="status">{says}</p>{children}</div>
    </div>
  );
}

export function Loading({ percent }: { percent: number }) {
  return <div className="loading"><progress max={100} value={percent} aria-label="Download" /><span aria-hidden="true">{percent}%</span></div>;
}

/** The same line as around things in the picture, around words. */
export function Framed({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>();
  useEffect(() => {
    const watcher = new ResizeObserver(() => frame.current && setSize({ width: frame.current.offsetWidth, height: frame.current.offsetHeight }));
    if (frame.current) watcher.observe(frame.current);
    return () => watcher.disconnect();
  }, []);
  return (
    <div className="framed" ref={frame}>
      {size && <svg aria-hidden="true"><path d={drawn({ x: 6, y: 6, w: size.width - 12, h: size.height - 12 }, 11)} /></svg>}
      {children}
    </div>
  );
}

/** Opens the phone's own photo picker. */
export function PhotoButton({ onPhoto, children, main }: { onPhoto: (file: File) => void; children: string; main?: boolean }) {
  return (
    <label className={main ? "press" : "plain photo"}>
      <input
        type="file" accept="image/*" className="unseen"
        onChange={({ currentTarget }) => {
          const file = currentTarget.files?.[0];
          currentTarget.value = ""; // so that the same photo can be chosen again
          if (file) onPhoto(file);
        }}
      />
      {children}
    </label>
  );
}
