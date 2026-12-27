import { SEEN, settle, type Row } from "./things";

/**
 * How many quarter turns to the left put the picture upright. People hold the phone sideways while its rotation lock is
 * on. Then neither the page nor the camera turns, and the models see a room that lies on its side: headphones were a car.
 */
export type Turn = 0 | 1 | 3;
const TURNS: Turn[] = [0, 1, 3];

/** One in this many live pictures is looked at in another direction too. After a win it is asked again sooner. */
export const ASK = 6;
export const AGAIN = 2;
/** The other direction must win this many times in a row, by this much. On two recordings from a phone, that was never wrong for an upright one. */
export const WINS = 3;
export const BY = 1.25;

/** The answers for a turned picture, as places in the picture itself. */
export function turnedBack(rows: Row[], turn: Turn): Row[] {
  if (turn === 0) return rows;
  return rows.map((row) => {
    const [score, x, y, w, h] = row.box;
    return { ...row, box: turn === 1 ? [score, 1 - y, x, h, w] : [score, y, 1 - x, h, w] };
  });
}

/** The models are surest when things stand the right way up. */
const sureness = (rows: Row[]) => settle(rows, SEEN).reduce((sum, { sure }) => sum + sure, 0);

/** Finds out from the pictures alone which way the phone is held. No permission is needed for that. */
export function startUpright() {
  let turn: Turn = 0;
  let wait = ASK;
  let wins = 0;
  let next = 0;
  const others = () => TURNS.filter((one) => one !== turn);

  return {
    turn: () => turn,
    /** After each live look. `ask` looks at the same picture in another direction. */
    async check(rows: Row[], ask: (turn: Turn) => Promise<Row[]>): Promise<void> {
      if (--wait > 0) return;
      const other = others()[next]!;
      const won = sureness(await ask(other)) > sureness(rows) * BY;
      wins = won ? wins + 1 : 0;
      if (wins >= WINS) [turn, wins, next] = [other, 0, 0];
      else if (!won) next = 1 - next;
      wait = won && wins > 0 ? AGAIN : ASK;
    },
    forget() {
      [turn, wait, wins, next] = [0, ASK, 0, 0];
    },
  };
}
