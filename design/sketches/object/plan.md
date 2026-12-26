# Look sketch "object": the plan

Pricey ties a price tag on things. A shop does that with a loop of thread and a piece of board, so this sketch has only those two materials.

## The idea
- **The outline is the string.** Each thing in view has a loop of cotton thread laid loosely around it, as if someone circled it by hand. Tap one, and that loop takes colour, pulls tight, and a tag drops out of it on the same thread.
- **One tag, every moment.** The welcome, the price, the closer look and the details are all printed on the same object: the same size of board, the same hole, the same stub at the bottom. More to read means the tag turns over and comes nearer. No panel ever slides in.
- **The stub is the action.** Shop tags have a stub below a line of punched holes. Whatever you can do next is written there, under your thumb. On the first visit you tear it off.
- **You go in through the hole.** After the tear, the hole in the tag comes towards you and the camera picture is on the other side.

## Colour
| Name | Hex | Use |
| --- | --- | --- |
| Butter board | `#F4D06F` | Both faces of the tag |
| Plum ink | `#2A1520` | Everything printed (11.5 to 1 on butter) |
| Beet | `#971C42` | The core of the board, seen at its edge, the stub, and words you can tap (5.5 to 1 on butter) |
| Raspberry thread | `#D9365E` | The thread around the thing you chose |
| Cotton | `#FFF4DC` | The other threads, and words on the picture |
| Spruce wall | `#1E4B46` | Painted wall behind the tag on the first visit, before there is a camera picture |

## Type
- **Mochiy Pop P One** for prices and the one short headline. It comes from the lettering on hand-made price cards in Japanese shops, so its numbers are made for this job. The price is as wide as the tag lets it be.
- **Zen Maru Gothic** (500, 700) for everything else. Round ends, quiet, easy to read small.
- Both under the SIL Open Font License, stored in `fonts/` with their licences. 39 KB together.

## Layout
Text on the tag is left aligned, like a filled-in label. The face sits in the middle under the hole, because it belongs to the object and not to the text.

```
 first visit      looking          price            details
 |      |         |  ~~~~     |    |   (loop)  |    |  (loop)   |
 |  /o\ |         | (    )~   |    |     |     |    |  /-o-\    |
 | |..  |         |  ~~~~(_)  |    |   /-o-\   |    | |name     |
 | |Tap |         |  ~~~      |    |  | . . |  |    | |$79 new  |
 | |a.. |         | (   )     |    |  |Name |  |    | |$38 used |
 | |----|         |           |    |  |$79  |  |    | |---------|
 | |stub|         | Tap some..|    |  |-----|  |    | |Not right|
 |      |         |           |    | Keep look.|    | Keep look.|
```

On the picture there is only one line of words, in the lower left corner, in the same place in every moment.

## The object
- 346 by 500 units with cut corners, 18 units thick, like a toy. It never hangs perfectly straight on to you, so a sliver of the beet edge always shows. With more to read, it turns further towards you.
- A thread with a heavy board on it, worked out 240 times a second: it swings, twists on the thread, and the board bends a little when it is pulled. A lamp at the upper left lights it, and it casts a shadow.
- The face is two eyes and a short mouth. It looks at the thing it is tied to, at your finger when you hold it, and leans in with bigger eyes for a closer look. No arms, legs or cheeks.

## The price arrives
| Time after the tap | What happens |
| --- | --- |
| 0 s | The picture stops. Colour runs along the thread from your finger. |
| 0 to 0.25 s | The tag drops edge first, so you see the beet edge, then turns to face you with the price already printed. |
| before 0.5 s | The price can be read. It never counts up and nothing covers it. |
| to about 2 s | It swings, twists back, settles, and its eyes open and look at the thing. |

## What I changed before building
Checked against the lists in the frontend-design skill:
- **Brown card, string and a serif** was the first idea for a real tag. That is the cream, serif and terracotta look. Changed to dyed butter board with a coloured core.
- **A sheet from below for details** is the rounded card again. Changed to the back of the tag.
- **A round button on the first screen.** Changed to the stub.
- **A price that counts up** hides the price. Dropped.
- **Corner brackets around things** look like a scanner. Changed to thread.
- **A dark screen with one bright colour** is a common machine-made look too. The dark here is the photo's own shadow, and the first screen is a painted wall.
- No labels in capitals, no dots between bits of text, no arrows, no typewriter face.

## Made up
The names, prices, dates, shops and numbers of listings are all invented. The links go to example.com.

## What I looked at critically in my first version, and what I changed
1. **The loops looked ruled.** They followed the corners, and the two ends ran side by side. Now they cut corners, wander a little, and the ends cross the way a pen or a thread does. Pulled tight, the loose ends are gone.
2. **The board looked like a sticker.** At 7 units its coloured edge was hardly visible. It is now 18 thick, and the lamp draws a thin bright line along the cut edge.
3. **The lamp bleached the ink.** Light may now change the board a lot and the ink only a little.
4. **The lines on the large tag ran downhill,** because it hung as slanted as the small one. It now hangs almost flat when there is more to read.
5. **Paper fibres looked like hairs** between small letters. Fewer, shorter and paler now.
6. **The wall looked scratched, not painted.** Broader, softer strokes.
7. **The lower half of the camera view was empty.** The picture is larger now and fades into its own shadow only below the chair.
8. **The first swing left the screen** when the thing was near the edge. The tag now drops towards the middle.
9. **The knot slid along the loop** while the picture moved. It is tied to one place now.
10. **The torn stub hung in the air** in front of the opening hole. It drops faster now, turning around its own middle.

## Good to know
- The picture is `desk-dark.jpg`: a mouse (one price), a laptop (not sure, then a range) and a chair (used price only). Any spot without a thing asks you to move closer.
- "Not right?" also works: three other matches and "None of these".
- You can take hold of the tag and swing it. On a phone it also hangs true when the phone leans, if the browser allows the sensor. That needs https on an iPhone, so it does nothing when the file is opened directly.
- For pictures, the address can stop time: `index.html#price@0.5` is half a second after the tap. Also `#welcome`, `#looking`, `#checking@1.6`, `#checking@5` and `#details@3`.
- Every word on the canvas also exists as real, see-through text or a real button, for VoiceOver and the keyboard.

## For the real app
- Words on the picture stay readable because the bottom of the picture always fades to dark. The real camera view needs the same fade, or a bright room will swallow the words.
- After the tap, the picture slides so the thing sits near the middle. That uses parts of the camera picture just outside the screen, which a phone camera does have.
