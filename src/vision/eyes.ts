import type { Category } from "@/catalogue/types";
import { startFollowing } from "./follow";
import { around, believed, decide, FAINT, holds, inWhole, isClear, needsCloserLook, onPixels, settle, WHOLE, withRoom, type Box, type Point, type Row, type Seen, type Thing } from "./things";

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
  let size = "";
  /** Whether the last boxes are those of a chosen photo. */
  let chosen = false;
  /** The boxes people saw last. */
  let boxes: Thing[] = [];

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
    return (boxes = following.follow((await everything(picture)).filter(isClear)));
  }

  return {
    look,

    /** The boxes of one photo, as the model saw them. Nothing from before counts, and the next `look` starts fresh too. */
    async choose(picture: Picture): Promise<Thing[]> {
      chosen = true;
      const things = await look(picture);
      chosen = true;
      return things;
    },

    async tap(picture: Picture, at: Point): Promise<Tap<Picture>> {
      if (!(at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1)) return { result: "nothing" };
      const seen = await everything(picture);
      let tapped = decide(seen, at);
      let closer: Seen[] = [];
      const settled = needsCloserLook(seen, at) ? undefined : tapped;
      // Something that was not in a box under the finger was not pointed out to people yet, so all of it gets a second look, however sure the first one is.
      const inBox = new Set(boxes.filter(({ box }) => holds(box, at)).map(({ id }) => id));
      if (!settled || (typeof settled !== "string" && !following.isOneOf(inBox, settled, seen.filter(isClear)))) {
        const look = onPixels(around(at, picture.width, picture.height, typeof settled === "object" ? settled.box : undefined), picture);
        // A look at the whole picture again would only say the same.
        if (!settled || look.w < 1 || look.h < 1) {
          const found = settle(await models.find(picture, look), FAINT);
          tapped = decide(seen, at, look, found);
          closer = found.filter(isClear).map((one) => inWhole(one, look));
        }
      }
      if (typeof tapped === "string") return { result: tapped };

      const part = withRoom(tapped.box);
      const fingerprint = await models.print(picture, part);
      const crop = await models.cut(picture, part);
      const category = believed(tapped);
      const thing = { id: following.idOf(tapped, seen.filter(isClear), closer, at), box: tapped.box };
      return category ? { result: "item", thing: { ...thing, category }, crop, fingerprint } : { result: "ask", thing: { ...thing, category }, crop, fingerprint };
    },
  };
}
