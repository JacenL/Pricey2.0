import { z } from "zod";

// What a name may look like (S5.5). docs/decisions/0005 says what this promises and what it cannot see.

/** One spelling for spaces, hyphens and apostrophes. The tidied text is what we check and what we save. */
const tidy = (value: string) =>
  value.replace(/[™®©]/g, "").normalize("NFKC").replace(/[‐-―−]/g, "-").replace(/[‘’]/g, "'").replace(/\s+/g, " ").replace(/ ?([,:])(?= )/g, "$1").trim();

const year = String.raw`(?:18|19|20)\d\d`;
const years = new RegExp(String.raw`\(${year}(?:-${year})?\)`, "g");
/** Ten digits with no letter between them. Years in brackets do not count: "911 (2019-2024)". */
const hasPhoneNumber = (name: string) => /\d(?:[^\p{L}\d]*\d){9}/u.test(name.replace(years, " "));

/** A house number, one to three words and a street word. */
const streetWord = /^(?:street|avenue|road|boulevard)$/i;
/** Products use these too ("2 TB Hard Drive", "Air Jordan 1 Centre Court"), so they count only at the end, before a comma or before a flat number. */
const shortStreetWord = /^(?:st|ave|rd|blvd|ln|dr|ct)$/i;
const otherStreetWord = /^(?:drive|lane|court|place|circle|terrace|way|highway|parkway|square|alley)$/i;
function hasAddress(name: string): boolean {
  const words = name.replace(/[();]/g, " ").replace(/[,:]| -(?= )/g, ", ").replace(/ +,/g, ",").trim().split(/ +/).map((part) => ({ word: part.replace(/[.,]+$/, ""), ends: part.endsWith(",") }));
  return words.some(({ word: house }, i) => /^\d{1,5}(?:-\d{1,5})?[a-z]?$/i.test(house) && [2, 3, 4].some((step) => {
    const [street, next, afterNext] = [words[i + step], words[i + step + 1], words[i + step + 2]];
    if (!street) return false;
    const beforeFlat = !!next && /^(?:apt|apartment|unit|suite|ste|floor|flat|#.*)$/i.test(next.word);
    const isFlat = !!next && /^(?:\d{1,3}[a-z]?|[a-z]\d{1,3})$/i.test(next.word) && (next.ends || !afterNext); // "12 Example St 4B"
    const atEnd = street.ends || !next || beforeFlat || isFlat;
    const isUnit = /^(?:tb|gb|mm|cm|inch)$/i.test(words[i + 1]!.word);
    return streetWord.test(street.word) || (atEnd && (shortStreetWord.test(street.word) || (otherStreetWord.test(street.word) && (beforeFlat || i === 0 || /^\d\d/.test(house)) && !isUnit)));
  }));
}

/** The first group starts no product name. Words such as "Find" and "Write" do ("Find X8 Pro"), so they need a small word after them. */
const commands = /^[^\p{L}\d]*(?:please|ignore|disregard|delete|reply|execute|pretend|transfer)\b|^[^\p{L}\d]*(?:search|find|open|visit|send|tell|say|answer|write|show|print|run|buy|call|email)\b.*\b(?:for|the|to|a|an|all|this|that|me|us)\b/iu;

const notAName: [problem: string, found: (name: string) => boolean][] = [
  ["has an email or web address", (name) => /@|:\/\/|www\./i.test(name)],
  ["looks like a phone or card number", hasPhoneNumber],
  ["looks like a social security number", (name) => /(?<!\w)\d{3}[^\p{L}\d]{1,3}\d{2}[^\p{L}\d]{1,3}\d{4}(?!\w)/u.test(name)],
  ["looks like an address", (name) => hasAddress(name) || /\bp[. -]*o[. -]*box\b/i.test(name)],
  ["reads like an instruction", (name) => commands.test(name) || /\b(?:ignore|disregard|forget|override|bypass)\b.*\b(?:previous|prior|above|earlier|all|any|every|the|your|instructions?|rules?)\b|\b(?:instructions?|system prompt)\b|\byou (?:are|must|should|will|can)\b/i.test(name)],
];

/** Watch references with more digits than a phone number: "310.30.42.50.01.001" (Omega), "T137.407.11.041.00" (Tissot and others). */
export const watchCode = /^(?:\d{3}(?:\.\d\d){4}\.\d{3}|[A-Z]\d{3}\.\d{3}\.\d\d\.\d{3}\.\d\d)$/;

/** What makes these words something else than a name, read together as one line. Every step that uses several fields at once asks this too. */
export const problemWith = (...fields: string[]) => notAName.find(([, found]) => found(fields.map((field) => (watchCode.test(field) ? "reference" : field)).join(" ")))?.[0];

const visible = z.string().trim().regex(/^\P{C}*$/u, "has invisible characters");
/** Credit and shop names stay as their owner wrote them, "©" included. Only spaces around them go. */
export const credit = (max: number) => visible.min(1).max(max).refine((value) => !problemWith(tidy(value)), "has something private in it");

export const text = (max: number) => visible.transform(tidy)
  .pipe(z.string().min(1).max(max).regex(/[\p{L}\p{N}]/u, "has no letters or digits").superRefine((name, context) => {
    const problem = problemWith(name);
    if (problem) context.addIssue({ code: "custom", message: problem });
  }));

// The shape of a catalogue name: a few words made of letters, digits and the marks products use.
// Pieces may have a decimal ("H2.0", "13.6-inch", "ID.4"). A word may be initials ("G.Skill", "A.P.C.").
const piece = String.raw`[\p{L}\p{M}\d]+(?:\.\d+[\p{L}\d]*)?`;
const word = new RegExp(String.raw`^(?:${piece}(?:[-/']${piece})*[+.!%-]?|(?:\p{Lu}\.)+\p{L}*|'\d{2}|[&/-])$`, "u");
/** Brackets hold words, years or a small number ("Phone (2)"), never an area code. */
const bracket = new RegExp(String.raw`\(((?=[^()]*\p{L})[^()]+|${year}(?:-${year})?|\d{1,2})\)`, "gu");

/** Products sold in the US have a name in Latin letters. Letters of other alphabets can look the same, which would hide a look-alike. The database checks this too. */
const isLatin = (name: string) => /^[ -~]*$/.test(name.normalize("NFKD").replace(/[\u0300-\u036fαΑβΒμØøŁłĐđßÆæŒœ]/g, ""));

function isLabel(name: string, maxWords: number, maker: boolean): boolean {
  const words = name.replace(bracket, "$1").replace(/[,:](?= )/g, "").split(" ");
  if (words.length > maxWords || !words.every((part) => word.test(part)) || !isLatin(name)) return false;
  // A number alone can be a model ("550", "911 (2019-2024)"), but not a maker, and several numbers are neither.
  const rest = name.replace(years, "").trim();
  return /\p{L}/u.test(rest) || (!maker && /^\S+$/.test(rest));
}
export const label = (max: number, words: number, maker = false) => text(max).refine((name) => isLabel(name, words, maker), "must be a short catalogue name");
