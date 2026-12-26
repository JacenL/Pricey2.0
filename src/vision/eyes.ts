import type { Category } from "@/catalogue/types";
import { startFollowing } from "./follow";
import { around, believed, decide, FAINT, needsCloserLook, settle, under, WHOLE, withRoom, type Box, type Point, type Row, type Seen, type Thing } from "./things";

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

  async function everything(picture: Picture): Promise<Seen[]> {
    const rows = await models.find(picture, WHOLE);
    // The camera always sends one size, so another one is a chosen photo or a turned phone.
    const now = `${picture.width} x ${picture.height}`;
    if (now !== size) following.forget();
    size = now;
    return settle(rows);
  }

  return {
    async look(picture: Picture): Promise<Thing[]> {
      return following.follow(await everything(picture));
    },

    async tap(picture: Picture, at: Point): Promise<Tap<Picture>> {
      if (!(at.x >= 0 && at.x <= 1 && at.y >= 0 && at.y <= 1)) return { result: "nothing" };
      const hit = under(await everything(picture), at);
      let tapped: Seen | "closer" | "nothing";
      if (needsCloserLook(hit)) {
        const part = around(at, picture.width, picture.height);
        tapped = decide(hit, at, part, settle(await models.find(picture, part), FAINT));
      } else {
        tapped = decide(hit, at);
      }
      if (typeof tapped === "string") return { result: tapped };

      const part = withRoom(tapped.box);
      const fingerprint = await models.print(picture, part);
      const crop = await models.cut(picture, part);
      const category = believed(tapped);
      const thing = { id: following.idAt(tapped.box), box: tapped.box };
      return category ? { result: "item", thing: { ...thing, category }, crop, fingerprint } : { result: "ask", thing: { ...thing, category }, crop, fingerprint };
    },
  };
}
