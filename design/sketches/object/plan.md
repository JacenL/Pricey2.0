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
| Beet | `#A3244A` | The core of the board, seen at its edge, and the stub (4.9 to 1 on butter) |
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
- 346 by 500 units with cut corners, 7 units thick. It never hangs perfectly straight on to you, so a sliver of the beet edge always shows.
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
