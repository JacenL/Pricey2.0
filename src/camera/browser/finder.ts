import { startVision } from "@/vision";

type Vision = Awaited<ReturnType<typeof startVision>>;
type Reasons = "ready" | "cannot" | "unreached" | "lost";

/** The model files and the runtime, as they arrive after unpacking. Only for the bar, so nearly right is enough. */
const EXPECTED = 50e6 + ("Suspending" in WebAssembly ? 18e6 : 29e6);
/** This many failed pictures in a row mean that the models have stopped. */
const ENOUGH = 3;

/** Whether loading may work the next time. If not, the models do not run on this phone. */
export const mayWorkLater = (message: string) => /fetch|load failed|network|connection|answered \d|did not load|got stuck|is missing|larger than expected|does not match/i.test(message);

/** Keeps the models that find things: loads them, starts them again, and lets others wait until they are ready. */
export function openFinder(tell: (is: Reasons) => void, progress: (share: number) => void) {
  let turn = 0;
  let vision: Vision | undefined;
  let failures = 0;
  let waiting: ((vision: Vision) => void)[] = [];

  function stop() {
    turn += 1;
    vision?.stop();
    vision = undefined;
  }

  return {
    async load() {
      stop();
      const mine = turn;
      let bytes = 0;
      try {
        const started: Vision = await startVision((more) => {
          bytes += more;
          if (mine === turn) progress(bytes / EXPECTED);
        });
        if (mine !== turn) return started.stop();
        vision = started;
        failures = 0;
        for (const go of waiting.splice(0)) go(started);
        tell("ready");
      } catch (error) {
        if (mine === turn) tell(mayWorkLater(error instanceof Error ? error.message : String(error)) ? "unreached" : "cannot");
      }
    },
    /**
     * Does something with the models, once they are there. One bad answer is only an error. Several in a row, and they are lost.
     * What nobody wants any more is not done, and says nothing about the models: its picture may be gone.
     */
    async use<T>(job: (vision: Vision) => Promise<T>, wanted: () => boolean): Promise<T> {
      const mine = vision ?? await new Promise<Vision>((go) => waiting.push(go));
      if (!wanted()) throw new Error("not wanted any more");
      try {
        const answer = await job(mine);
        failures = 0;
        return answer;
      } catch (error) {
        if (!wanted()) throw error;
        failures += 1;
        if (mine === vision && failures >= ENOUGH) {
          stop();
          tell("lost");
        }
        throw error;
      }
    },
    stop() {
      stop();
      waiting = [];
    },
  };
}
