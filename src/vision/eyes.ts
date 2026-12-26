import type { Category } from "@/catalogue/types";
import { startFollowing } from "./follow";
import { startOutlines } from "./outlines";
import { around, believed, decide, FAINT, inWhole, isClear, needsCloserLook, onPixels, settle, WHOLE, withRoom, type Box, type Point, type Row, type Seen, type Thing } from "./things";

/** What the models do with one part of a picture, given as shares of it. */
export type Models<Picture> = {
  find(picture: Picture, part: Box): Promise<Row[]>;
  print(picture: Picture, part: Box): Promise<number[]>;
  cut(picture: Picture, part: Box): Promise<Picture>;
};
type Size = { width: number; height: number };

export type Tap<Picture = ImageBitmap> =
  | { result: "item"; thing: Thing & { category: Category }; crop: Picture; fingerprint: number[] }
  /** The kind is not known: ask before a picture is sent. */
  | { result: "ask"; thing: Thing; crop: Picture; fingerprint: number[] }
  /** Cannot tell which item was meant. */
  | { result: "closer" }
  /** A person, a pet, a document, mail, a bank card or background. */
  | { result: "nothing" };

/** Looking and tapping, whatever runs the models. One call at a time. */
export function openEyes<Picture extends Size>(models: Models<Picture>) {
  const following = startFollowing();
  const outlines = startOutlines();
  let size = "";
  /** Whether the last boxes are those of a chosen photo. */
  let chosen = false;

  async function everything(picture: Picture): Promise<Seen[]> {
    const rows = await models.find(picture, WHOLE);
    // The camera always sends one size, so another one is a turned phone.
    const now = `${picture.width} x ${picture.height}`;
    if (now !== size) following.forget();
    size = now;
    return settle(rows, FAINT);
  }

  async function look(picture: Picture): Promise<Thing[]> {
    if (chosen) following.forget();
    chosen = false;
    return following.follow((await everything(picture)).filter(isClear));
  }

  async function outlined(picture: Picture, once: boolean): Promise<Thing[]> {
    const things = await look(picture);
    const chosen = outlines.choose(following.standing(), once);
    return things.filter(({ id }) => chosen.has(id));
  }

  return {
    /** Everything that is followed. */
    look,
    /** Only what gets an outline on the live picture. */
    watch: (picture: Picture) => outlined(picture, false),

    /** The boxes of one photo, as the model saw them. Nothing from before counts, and the next look starts fresh too. */
    async choose(picture: Picture): Promise<Thing[]> {
      chosen = true;
      const things = await outlined(picture, true);
      chosen = true;
      return things;
    },

    async tap(picture: Picture, at: Point): Promise<Tap<Picture>> {
      if (!(at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1)) return { result: "nothing" };
      const seen = await everything(picture);
      let tapped = decide(seen, at);
      let closer: Seen[] = [];
      if (needsCloserLook(seen, at)) {
        const look = onPixels(around(at, picture.width, picture.height), picture);
        const found = settle(await models.find(picture, look), FAINT);
        tapped = decide(seen, at, look, found);
        closer = found.filter(isClear).map((one) => inWhole(one, look));
      }
      if (typeof tapped === "string") return { result: tapped };

      const part = withRoom(tapped.box);
      const fingerprint = await models.print(picture, part);
      const crop = await models.cut(picture, part);
      const category = believed(tapped);
      const thing = { id: following.idOf(tapped, seen.filter(isClear), closer), box: tapped.box };
      return category ? { result: "item", thing: { ...thing, category }, crop, fingerprint } : { result: "ask", thing: { ...thing, category }, crop, fingerprint };
    },
  };
}
