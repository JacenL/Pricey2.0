import { z } from "zod";

// What a name may look like (S5.5). docs/decisions/0005 says what this promises and what it cannot see.

/** One spelling for spaces, hyphens and apostrophes. The tidied text is what we check and what we save. */
const tidy = (value: string) =>
  value.replace(/[™®©]/g, "").normalize("NFKC").replace(/[‐-―−]/g, "-").replace(/[‘’]/g, "'").replace(/\s+/g, " ").replace(/ ?([,:])(?= )/g, "$1").trim();

// Use a second spelling for detection only. Never save it or use it for identity.
// Scan both the punctuation (domains and numbers) and the words it separates.
const fold = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[。｡]/g, ".");

function hasContact(name: string, words: string): boolean {
  if (/@|:\/\/|www\./.test(name) || /\b(?:https?|ftp|www|w w w)\b/.test(words)) return true;
  // One- and two-letter abbreviations can precede a space ("A. Lange",
  // "ID. Buzz"). Still catch common domain endings even after a space.
  const host = name.replace(/(?<![\w.])g\.skill(?![\w./-])/g, " ").replace(/\b([a-z]{1,2})\. /g, "$1 ");
  return /[\p{L}\d] ?\. ?\p{L}{2,}(?![\p{L}\d])/u.test(host)
    || /\. (?:com|org|net|edu|gov|io|co|us|uk|dev|app|info)\b/.test(name)
    || /\b\d{1,3}(?: ?\. ?\d{1,3}){3}\b/.test(name)
    || /\b(?:dot|at \w+ (?:point|period)) [a-z]{2}/.test(words)
    || /\bat \w+ (?:com|org|net|edu|gov)\b/.test(words)
    || /\w (?:forward )?slash \w/.test(words)
    || /\b(?:com|org|net|edu|gov|io|co|us|uk|dev|app|info) ?\/ ?\w/.test(name);
}

const year = String.raw`(?:18|19|20)\d\d`;
const years = new RegExp(String.raw`\(${year}(?:-${year})?\)`, "g");
const range = String.raw`${year}-${year}`;
const datedModel = new RegExp(String.raw`^(?:${range}\)?|\d{4} \(${year}\)|\d{1,4} \(${range}\)(?: \d\.\d)?)$`);
const digitWords = /\b(?:zero|oh|one|two|three|four|five|six|seven|eight|nine)\b/g;
const screenSize = String.raw`\d{1,2}(?:\.\d{1,2})?`;
const seriesAndSize = String.raw`\d{1,6}[ -]${screenSize}`;
const seriesDate = new RegExp(String.raw`^(?:${seriesAndSize}|1[0-8] \d{4}|${screenSize}|\d{1,6}) ?\(${year}\)$`);
const sizedInInches = new RegExp(String.raw`^${seriesAndSize}$`);
const chassisAndYear = new RegExp(String.raw`^\d{1,6}, ?${year}\)$`);

// The run starts at the first digit, so look left for the letters in
// "(W463, 2019)" or "x360 14 (2024)". Keep bare 3-2-4 groups private
// even when a maker precedes them in another field.
function isSeriesDate(before: string, run: string, after: string): boolean {
  if (chassisAndYear.test(run)) return /\(\p{L}+$/u.test(before);
  if (!/\p{L} ?$/u.test(before)) return false;
  if (before.endsWith(" ") && /^\d{3}[ -]\d{2} ?\(/.test(run)) return false;
  // Units can end a digit run before the year, or just after it.
  if (/^[ -]?(?:in|inch|inches)\b/.test(after)) return sizedInInches.test(run);
  const model = /^ ?(?:mb|gb|tb)\b/.test(after) ? run.replace(/\),? \d{1,4}$/, ")") : run;
  return seriesDate.test(model);
}

/** Count from a local phone number up. Separators never reset the count.
 * Check exceptions on whole runs. Dropping years first would hide the
 * last four digits of an SSN or a phone split around a model date. */
function hasNumber(name: string): boolean {
  const numeric = name.replace(digitWords, "0")
    .replace(/(?<![a-z])o+(?![a-z])/g, (zeros) => "0".repeat(zeros.length));
  for (const match of numeric.matchAll(/\p{Nd}+(?:[^\p{L}\p{Nd}]+\p{Nd}+)*\)?/gu)) {
    const run = match[0];
    if (run.replace(/\P{Nd}/gu, "").length < 7) continue;
    if (datedModel.test(run) || /^9\d\d-\d{6}$/.test(run)) continue; // peripheral part numbers
    if (!isSeriesDate(numeric.slice(0, match.index), run, numeric.slice(match.index + run.length))) return true;
  }
  return false;
}

const street = /^(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|place|pl|circle|cir|terrace|ter|way|highway|hwy|parkway|pkwy|square|sq|alley|trail|trl|crescent|cres|mews|close|plaza|loop|pike|walk)$/;
function hasAddress(words: string): boolean {
  if (/\b(?:mailbox|address|post ?code|postal code|zip|rural route|apartments?)\b/.test(words)
    || /\b(?:p ?o|post office) ?box(?:\b|\d)/.test(words)
    || /\b(?:box|apt|unit|suite|ste|flat|room|floor) ?\d/.test(words)) return true;

  const parts = words.split(" ");
  return parts.some((house, i) => {
    if (!/^\d+[a-z]?$/.test(house)) return false;
    // A street word before a house number ("Sample Rd 34"), unless it is a drive capacity.
    const before = parts[i - 1];
    if (i > 1 && before && street.test(before) && !(before === "drive" && /^(?:tb|gb)$/.test(parts[i + 1] ?? ""))) return true;
    // A house number, one to three words, then a street suffix, even
    // without a comma before the town. Keep "2 TB Portable Hard Drive"
    // and "Air Jordan 1 Centre Court".
    return parts.slice(i + 2, i + 5).some((suffix) => {
      if (suffix === "drive" && /^(?:tb|gb)$/.test(parts[i + 1]!)) return false;
      if (suffix === "court" && parts[i + 1] === "centre" && i > 0 && house.length === 1) return false;
      return street.test(suffix);
    });
  });
}

const personal = /\b(?:s ?s ?n|social security|pass ?(?:word|code|phrase)|pin|cvv|cvc|passport|dob|birth ?date|date of birth|driver(?: ?s)? licen[cs]e|user ?name|log ?in|contact details)(?:\b|\d)/;
const identifiers = /\b(?:(?:account|patient|member|customer|routing|card) (?:id|no|number|ending)|(?:debit|credit|bank) card|(?:access|verification|one time|security|recovery|confirmation|2fa|mfa|otp|totp|auth) code|code (?:is )?\d{4,8}|(?:secret|private|recovery|api) key)\b/;

// A short suffix is identifying when the surrounding text says what it is.
const payment = /\b(?:visa|master ?card|amex|american express|discover|diners club|jcb|maestro|union ?pay|card (?:ends|ending|last))(?:\b|\d)/;
const idLabel = /\b(?:employee|staff|worker|member(?:ship)?|personnel|badge|student|customer|plate|registration|order|tracking|invoice|vehicle) (?:(?:id|no|number|num|code|reference|badge)\b|[a-z]* ?\d)/;
const plate = /\b(?:(?:licen[cs]e|number|registration|vehicle) (?:plate|tag)|vehicle registration)\b/;

// Look for ownership, not just an apostrophe in a brand. Allow intervening
// modifiers such as "work" or "wireless" before the kind of device.
const ownedDevice = /\b(?!(?:pilot|diver|driver|captain|men|women|kid)'s\b)\p{L}+'s(?: [\p{L}\d-]+){0,2} (?:phone|smartphone|mobile|iphone|ipad|ipod|android|pixel|galaxy|tablet|kindle|laptop|notebook|computer|desktop|pc|mac|macbook|imac|watch|smartwatch|camera|headset|headphones|earbuds|airpods|speaker|keyboard|mouse|console|xbox|playstation|switch|device)(?:\b|\d)/u;
const ownerNote = /\b(?:property of \p{L}|if found\b)/u;
const greeting = /(?:^|[,!:] )(?:dear|hello|hi|hey|greetings|good (?:morning|afternoon|evening))[,!]? \p{L}/u;
const notice = /\b(?:your (?:order|purchase|invoice|delivery|shipment|parcel|package|payment|receipt)|(?:shipping|delivery|shipment|order|payment|purchase|package|parcel) (?:alert|update|notice|notification|confirmation|confirmed|delivered)|out for delivery)\b/;

function hasPersonalDetail(name: string, words: string): boolean {
  return personal.test(words) || identifiers.test(words) || idLabel.test(words) || plate.test(words)
    || (payment.test(words) && /\d ?\d/.test(words))
    || ownedDevice.test(name) || ownerNote.test(words) || greeting.test(name) || notice.test(words);
}

// Commands can follow a convincing product prefix. Ambiguous verbs need
// context: "Find X8 Pro", "Call of Duty", "Open Run Pro", "Echo Show 8".
const directives = /\b(?:please|ignore|disregard|delete|reply|execute|pretend|transfer|override|bypass|forget|reveal|click|upload|download|reset|respond|search|visit|send|email|tell|look up|go to|instructions?|system prompt|act as|do not|you (?:are|must|should|will|can))\b/;
const action = /\b(?:find(?! my\b)|open|say|answer|write|show|print|run|buy|call|mail|deliver|return|output|follow|copy|forward|change|use|display|share|browse|skip|repeat)\b/;
const object = /\b(?:for|the|to|a|an|all|this|that|these|those|me|us|my|your|only|every|our|link|url|prompt|price|rules)\b/;
const role = /\b(?:system|assistant|developer|user|admin|agent|bot|ai|prompt|command|task|instruction)(?: (?:message|prompt|command|instruction))? *:/;
const commandLabel = new RegExp(action.source + " *:");
function hasInstruction(name: string, words: string): boolean {
  if (role.test(name) || commandLabel.test(name)) return true;
  // Also read spelled-out words ("i-g-n-o-r-e"), without merging ordinary words.
  if (directives.test(words) || directives.test(words.replace(/\b[a-z](?: [a-z]\b)+/g, (word) => word.replaceAll(" ", "")))) return true;
  if (/\b(?:answer|return|say|print|write) with\b/.test(words)) return true;
  const verb = action.exec(words);
  return !!verb && object.test(words.slice(verb.index + verb[0].length));
}

/** Dotted watch references from Omega, Tissot and Longines. Whole fields only. */
export const watchCode = /^(?:\d{3}(?:\.\d\d){4}\.\d{3}|[A-Z]\d{3}\.\d{3}\.\d\d\.\d{3}\.\d\d|L\d\.\d{3}\.\d\.\d\d\.\d)$/;

/** Every step that combines fields checks them together, including across boundaries. */
export function problemWith(...fields: string[]) {
  const name = fold(tidy(fields.map((field) => watchCode.test(field) ? "reference" : field).join(" ")));
  const words = name.replace(/[^\p{L}\d]+/gu, " ").trim();
  if (hasContact(name, words)) return "has an email or web address";
  if (hasNumber(name)) return "looks like a phone, card or social security number";
  if (hasAddress(words)) return "looks like an address";
  if (hasPersonalDetail(name, words)) return "looks like a personal detail";
  if (hasInstruction(name, words)) return "reads like an instruction";
}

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
