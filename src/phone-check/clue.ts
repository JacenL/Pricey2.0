const KEY = "phone-check";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Remembers what the page was doing, because Safari ends a page that uses too much memory without telling it.
 * Give it sessionStorage: each tab has its own, so a second open tab is not mistaken for a crash.
 * Leaving or reloading the page normally wipes the note, so a note that is still there means the page was ended.
 */
export function startClue(store: Store, page: Pick<Window, "addEventListener">) {
  const old = store.getItem(KEY);
  store.removeItem(KEY);
  let step = "";
  let began = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const note = () => store.setItem(KEY, `${step}, ${Math.round((performance.now() - began) / 1000)} s in`);
  page.addEventListener("pagehide", () => {
    clearInterval(timer);
    store.removeItem(KEY);
  });
  return {
    /** What the page was doing when the browser ended it, if it did. */
    ended: old ?? undefined,
    now(what: string) {
      clearInterval(timer);
      step = what;
      began = performance.now();
      note();
      timer = setInterval(note, 1000);
    },
  };
}
