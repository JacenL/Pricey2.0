# Pricey, pencil and paper, the sleek one

## The idea
A designer's notebook has two things in it: good paper and one sharp pencil. So everything the app says is written on paper, and on the camera picture the pencil only draws. That is one rule for the whole app, and it is also why every word can be read on any picture.

There is **one tag, and it is the same one the whole time**.
- On the first visit it hangs in front of you. You tear off its stub.
- The torn stub is the only control from then on. It lies at the bottom, under your thumb, and says what you can do.
- The tag itself hangs from whatever you tapped, with the torn edge still showing. It is far or near, front or back. No panel ever comes in.

## Lean: sleek
The paper, the string and the light do the work. They are worked out for real, in a small shader: thin paper with fibres, a die-cut edge, a punched hole, two-ply twine, graphite that shines a little when the tag swings through the light. The rest is left empty.

## Colour
The first theme, Snow:
| Name | Hex | Use |
| --- | --- | --- |
| Paper | `#F3F6FA` | The tag |
| Graphite | `#22262E` | What the pencil writes |
| Cobalt | `#1F4C9E` | The blue pencil: one underline, words you can tap. Also the dyed stub |
| Sky wall | `#B9CADD` | The wall on the first visit |
| White | `#FFFFFF` | Outlines on the picture, one ply of the twine |

Night is black paper, white pencil and grey twine. Kraft is brown wrapping paper with dark brown and deep blue pencil. All colours of all themes stand in `themes.js`, and nothing else in there changes the look.

## Type
- **Klee One** (SIL Open Font License), 400 and 600, for all words. It is the neat pencil handwriting of Japanese schoolbooks: exact, but clearly from a hand. Cut down to the letters we need.
- **The numbers of prices** are drawn for this app, one stroke each, so the pencil can really write them. They are as wide as the tag allows, in full strokes.
- Left aligned, as people write. Only the face sits in the middle, under the hole.

## Layout
```
 first visit     looking         price           details
 |      |       | (picture) |   |  (thing)  |   | (thing)   |
 |  /o\ |       |  ~~~~     |   |     |     |   |   |       |
 | | .. |       | (    )    |   |   /-o-\   |   | /-o-----\ |
 | |Tap |       |  ~~~~     |   |  | . . |  |   | |name   | |
 | |a...|       |           |   |  |$79  |  |   | |$79 new| |
 | |vvvv|       |           |   |  |_____|  |   | |$40 us.| |
 | |stub|       |           |   |  |vvvvv|  |   | |Not ri.| |
 |  ooo |       | [stub   ] |   | [stub  ]  |   | [stub]ooo |
```
`ooo` is the bunch: three small tags on strings that hang from behind the big one. Tap one and you have changed the paper. They swing when the big one swings.

## The one bold moment
Tap. The outline is plucked like a string and pulls tight, the tag drops out of it and swings, and the pencil writes the price first, before the name. All other marks come after it: name, one confident underline, "New".

## Checked against the usual machine-made looks
| Usual look | First idea | Now |
| --- | --- | --- |
| Cream paper, clay accent | Off-white paper is the cream look in another tint | Cold white paper on a blue wall. The warm theme is brown wrapping paper with blue pencil, not cream |
| Near-black with one bright accent | Night with an electric blue | Night has no accent at all. Black, greys, white pencil |
| Hairlines and newspaper columns | Ruled notebook lines on the paper | No lines. One measuring line, only where there is something to measure |
| Kit of rounded cards, grey shadows | A strip of glass at the bottom for the hint | The torn stub. The shadow of the tag follows its bend, and is darker where the paper is close |
| Capitals above titles, dots between facts, arrows | "NEW" as a label | "New", written after the price |
| Everything fades and slides up | Words fading in | Words are written, left to right. Things have weight |
| A handwriting font on a normal app | Font numbers for the price | The price is strokes, and there are no buttons that are not paper |

## Made up
All names, makers (Pellowick, Tambrel, Quorlet, Huxabee), shops (Thimblemart, Rummagely), prices, dates and counts are invented. Links go to example.com. The things in the photo are real products, and the names on the tag are not theirs.
