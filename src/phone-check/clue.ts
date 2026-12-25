const KEY = "phone-check";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Remembers what the page was doing, because Safari ends a page that uses too much memory without telling it.
 * Give it sessionStorage: each tab has its own, so a second open tab is not mistaken for a crash.
 * Leaving or reloading normally wipes the note; a cached return resumes it. A leftover note is a clue that
 * pagehide did not run, not proof of why the page ended. Its time is the last saved reading of the page's clock.
 */
export function startClue(store: Store, page: Pick<Window, "addEventListener">) {
  const old = store.getItem(KEY);
  store.removeItem(KEY);
  let step = "";
  let began = 0;
  let here = true;
  let timer: ReturnType<typeof setInterval> | undefined;
  const note = () => store.setItem(KEY, `${step}, ${Math.round((performance.now() - began) / 1000)} s in`);
  const resume = () => {
    clearInterval(timer);
    if (!here || !step) return;
    note();
    timer = setInterval(note, 1000);
  };
  page.addEventListener("pagehide", () => {
    here = false;
    clearInterval(timer);
    store.removeItem(KEY);
  });
  page.addEventListener("pageshow", (event) => {
    if (!event.persisted) return;
    here = true;
    resume();
  });
  return {
    /** What the page was doing when the browser ended it, if it did. */
    ended: old ?? undefined,
    now(what: string) {
      step = what;
      began = performance.now();
      resume();
    },
  };
}
