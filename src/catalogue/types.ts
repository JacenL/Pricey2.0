import { z } from "zod";
import { credit as anyCredit, label as anyLabel, problemWith as nameProblem, text, watchCode } from "./names.ts";

/** What a password, a key or a code may be for. */
const lock = "api|secret|private|access|auth|oauth|bearer|signing|encryption|decryption|ssh|vpn|ftp|smtp|imap|rdp|sql|db|database|server|cloud|admin|master|root|host|service|webhook|deploy|bot|client|github|gitlab|slack|discord|stripe|licen[cs]e|activation|product|serial|account|user|login|recovery|backup|bitlocker|wi-?fi|wlan|wpa\\d?|wep|network|router|hotspot|guest|app|e?mail|bank|wallet|vault|site|web|system|computer|pc|laptop|phone|door|gate|alarm|unlock|entry|garage|safe|house|home|office|locker";
/** Words that may stand in a name, but not as the label of what comes next. */
const labelWord = "keys?|ky|pass(?:es)?|pins?|puk|codes?|tokens?|tok|log-?ins?|lgn|sign-?ins?|user-?(?:name|id)|users?|accounts?|auth|oauth|secrets?|creds?|credentials?|combo|combination";
/** In a name or a credit these are no label either. In a link they are ordinary pieces of a path. */
const moreLabels = "wi-?fi|ssid|networks?|usr|ids?|acct|members?|hint|answer|seed|mnemonic|phrase|private|signature|api|session|certs?|certificates?|licen[cs]es?|serial|activation|safe|door|gate|alarm|e?mail|address|phone|birthday|born";
/** Words for a password or a key, however they are joined: "APIKey", "access_token", "api/key". A "secret" alone is a brand as well. */
const secretLabel = new RegExp([
  "pass-?(?:word|wd|phrase|code)", "(?<![a-z])(?!paws?(?![a-z]))p[as]{0,3}-?w(?:o?r?d)?s?(?![a-z])", "(?<![a-z])web-?hooks?(?![a-z])", "(?:client|api|app|shared|user)-?secret", "secret-?(?:access|token)", "(?<![a-z])credentials?(?![a-z])",
  `(?:${lock})-?keys?(?!-?(?:board|pad|cap|chain|ring|less|fob|stone))`,
  "(?<![a-z])(?:psk|bearer|authorization|otp|totp|2fa|mfa)(?![a-z])", "(?:one-?time|verification|security|recovery|backup|login|auth|pin|sms)-?(?:code|pin|phrase)", "seed-?phrase",
  "(?:door|gate|alarm|unlock|entry|garage|safe|lock|access)-?code(?![a-z])", "(?<![a-z])(?:pin|puk|cvv|cvc|ssn)(?:-?(?:code|number|no))?-\\d{3,}(?![a-z\\d])", "session-?id(?![a-z])", "(?<![a-z])jwt(?![a-z])", "(?:session|auth|login)-?cookie",
  // A thing people buy may be a phone key or a door pin too, so of those only a value makes them a secret.
  `(?<![a-z])(?:${lock})-?(?:pass|pin|login|codes?|tokens?|secrets?)(?![a-z])`, "(?<![a-z])(?:pass|pin|code|token|secret|login)-(?=[a-z]*\\d)(?=\\d*[a-z])[a-z\\d]{6,}(?![a-z\\d])", `(?<![a-z])(?:${labelWord}|${moreLabels}|cvv|cvc|ssn)-(?:is|was|equals)-`, "(?<![a-z])(?:key|pass|code)-?\\d{4,}(?![a-z\\d])",
  // "Token Ring" begins with the word. After another word it is the token of something.
  "[a-z\\d]-tokens?-[a-z\\d]",
  "(?:access|auth|authentication|authorization|session|bearer|refresh|security|(?<![a-z])api|(?<![a-z])id)-?token", "postgres|mongodb|mysql|rediss?|amqps?|mssql|sqlite",
].join("|"));
/** How the keys of well-known services begin, also without any word before them. */
const secretValue = /(?<![A-Za-z0-9])(?:sk-(?:ant|proj|live|test|svcacct|admin|or-v1)-|[srp]k_(?:live|test)_|gh[pousr]_|github_pat_|x(?:ox[abprs]|app)-|A[SKIB]IA[0-9A-Z]{12}|AIza[\w-]{16}|GOCSPX-[\w-]{10}|gl(?:pat|oas|dt|rtr?|ptt|ft|cbt|imt|agent|soat|ffct|wt)-|npm_|hf_|pypi-|do[por]_v1_|npg_|sbp_|vcp_|shp(?:at|ss|ca)_|ya29\.|SG\.|whsec_|eyJ[\w-]{4,}\.eyJ|-----BEGIN )/;
/** What a license key looks like: three or more groups of four or five, with letters and digits, alone or after its label. In a longer word two groups must mix both themselves ("left-front-view" is no key). */
const keyGroups = /(?<![a-z\d])[a-z\d]{4,5}(?:-[a-z\d]{4,5}){2,}(?![a-z\d])/gi;
const keyLabel = new RegExp(`(?<![a-z])(?:${labelWord}|licen[cs]e|serial|product|activation)-`, "gi");
const mixesBoth = (text: string) => /[a-z]/i.test(text) && /\d/.test(text);
const hasLicenseKey = (text: string, split = false) => {
  const plain = text.replace(/[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/gi, " ").replace(keyLabel, " ");
  return [...plain.matchAll(keyGroups)].some(({ 0: key, index }) => {
    const alone = plain[index - 1] !== "-" && plain[index + key.length] !== "-";
    const needed = alone ? (split ? 1 : 0) : 2;
    return mixesBoth(key) && key.split("-").filter(mixesBoth).length >= needed;
  });
};
/** A single piece of 16+ letters and digits with both kinds is a key, not a word or a decimal shop number. */
const keyLike = /(?<![A-Za-z0-9])(?![\da-f]+(?![A-Za-z0-9]))(?=[A-Za-z0-9]*[A-Za-z])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{16,}(?![A-Za-z0-9])/;
const looksLikeTokenHalf = (part: string) => { const trimmed = part.trim(); return !!trimmed && !/\s/.test(trimmed) && /[A-Za-z]\d|\d[A-Za-z]|[a-z][A-Z]/.test(trimmed); };
/** Any Unicode decimal digit -> ASCII 0-9, and spoken digit words -> digits for detection only. */
const digitWords = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
const tenWords = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const digitWordMap: Record<string, string> = { oh: "0", ...Object.fromEntries([...digitWords.map((word, i) => [word, String(i)]), ...tenWords.map((word, i) => [word, String(20 + 10 * i)])]) };
const digitBases = [0x30, 0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xed0, 0xf20, 0x1040, 0x17e0, 0x1810, 0xff10];
const toAsciiDigit = (d: string) => { const c = d.codePointAt(0)!; const base = digitBases.find((b) => c >= b && c < b + 10); return base === undefined ? d : String(c - base); };
const asDigits = (s: string) => s.normalize("NFKC").replace(/\p{Nd}/gu, toAsciiDigit).replace(/(?<![a-z])(?:oh|zero|one|two|three|four(?:teen)?|five|six(?:teen|ty)?|seven(?:teen|ty)?|eight(?:een|y)?|nine(?:teen|ty)?|ten|eleven|twelve|thirteen|fifteen|twenty|thirty|forty|fifty)(?![a-z])/gi, (w) => digitWordMap[w.toLowerCase()]!);
/** A label word and a number of 3+ digits anywhere in the same text, in either order but not a model code like K380s. A PIN may be shorter, or written in groups. */
const codeNumber = "(?<![a-z\\d])\\d{3,}(?![a-z\\d])";
/** "61-Key Keyboard" counts its keys: a two-digit number before the word, and nothing or a word for such a keyboard after it. */
const countedKeys = "(?<=(?<!\\d[ .-]?)\\d\\d[ -])keys?(?=$|[ ,)-]+(?:keyboards?|numpad|keypad|digital|piano|midi|usb|mini|portable|wireless|compact|mechanical|gaming|weighted|semi|fully|hammer|synth(?:esizer)?|controller|full|touch|electric|electronic|stage)(?![a-z]))";
const strongLabel = "(?<![a-z])(?:pins?|puk|(?!" + countedKeys + ")key|codes?|pass|logins?|accounts?|(?:pass|pin|key|gate|door)[- ]?codes?|pass-?w(?:or)?ds?|pwd?|secrets?|tokens?|combo|combination|cv[vc]2?|csc|expiry|expiration|expires|iban|(?:swift|card|security|account|routing|sort|bank)[- ]?(?:numbers?|no|code))(?![a-z])";
const shortNumber = "(?<![a-z\\d])\\d[\\d ./-]*\\d(?![a-z\\d])";
const mixedWord = "(?<![a-z\\d])(?=[a-z-]*\\d)(?=[\\d-]*[a-z])[a-z\\d-]{2,}(?![a-z\\d])";
/** Letters and digits that change places more than once ("X7m9k4"). A model code does so once or twice ("K380s"). */
const codeWord = "(?<![a-z\\d])(?:(?:[a-z]+\\d+){2,}[a-z]*|(?:\\d+[a-z]+){2,}\\d*)(?![a-z\\d])";
/** One digit may be a key or a PIN as well, but only right after its label. "Keys" is a word of many keyboards ("Pebble Keys 2 K380s"), so only a code of four or more right after it counts. */
const oneDigit = "(?<![a-z])(?:(?:key|pins?|puk|codes?|logins?|pass-?codes?|pass-?words?)[^a-z\\d]+\\d(?![a-z\\d])|keys[^a-z\\d]+(?=[a-z]*\\d)[a-z\\d]{4,}(?![a-z\\d]))";
const pinAndNumber = new RegExp(`${oneDigit}|${strongLabel}.*?(?:${shortNumber}|${mixedWord})|(?:${shortNumber}|${mixedWord}).*?${strongLabel}`, "i");
/** Four digits or more, also in groups ("47 11", "4-7-1-1"). */
const groupedNumber = "(?<![a-z\\d])\\d(?:[ ./-]?\\d){3,}(?![a-z\\d])";
const anyCode = `(?:${codeNumber}|${codeWord}|${groupedNumber})`;
const labelAndNumber = new RegExp(`(?<![a-z])(?:${labelWord})(?![a-z]).*?${anyCode}|${anyCode}.*?(?<![a-z])(?:${labelWord})(?![a-z])`, "i");
/** A number that begins, is as long and adds up as only that of a payment card does, or any number of such a length beside the words for a card. */
const cardStart = /^(?:3[47]\d{13}|4(?:\d{12}|\d{15}|\d{18})|(?:5[1-5]|2[2-7])\d{14}|(?:6\d|5[0678]|35)\d{14,17}|3(?:0[0-5]|[689]\d)\d{11})$/;
const besideCard = /(?<![a-z])(?:cards?|visa|master-?card|maestro|discover|union-?pay|amex|american[ _-]express)(?![a-z]).*?(?<!\d)\d(?:[ ._-]?\d){11,18}(?!\d)|(?<!\d)\d(?:[ ._-]?\d){11,18}(?!\d).*?(?<![a-z])(?:cards?|visa|master-?card|maestro|discover|union-?pay|amex|american[ _-]express)(?![a-z])/i;
function hasCardNumber(text: string): boolean {
  return besideCard.test(text) || [...text.matchAll(/(?<!\d)\d{13,19}(?!\d)/g)].some(([number]) => cardStart.test(number) &&
    [...number].reverse().reduce((sum, digit, i) => sum + (i % 2 ? [0, 2, 4, 6, 8, 1, 3, 5, 7, 9][Number(digit)]! : Number(digit)), 0) % 10 === 0);
}
/** Whether two fields that are stored apart have one key of a well-known service between them. */
const splitsKey = (first: string, second: string) => ["", "-", "_"].some((sign) => secretValue.test(`${first.replace(/^.*\//, "")}${sign}${second}`.normalize("NFKC")));
/** The same for every link of a thing with every text that is saved beside it, in both orders. */
export const linksSplitKey = (links: (string | null | undefined)[], texts: (string | null | undefined)[]) =>
  links.some((link) => !!link && texts.some((text) => !!text && (splitsKey(link, text) || splitsKey(text, link.replace(/^https?:\/\/(?:[^/]*\/)*/i, "")))));
/** No product or credit needs one of these words, so whatever stands beside it, also plain letters, may be the PIN or the password. "Ai Pin" is a product. */
const pinWord = /(?<![a-z])(?:pin(?=[^\p{L}\p{N}]+[\p{L}\p{N}])|(?<=\bis (?:the|my|our) )pin|puk|pass-?code|password|cvv|cvc)(?![a-z])/iu;
function hasSecret(...parts: string[]): boolean {
  const all = parts.join(" ").normalize("NFKC").replace(/(?<!\p{L})(?:\p{L}[ .-]{1,3}){2,}(?:\p{L}(?!\p{L}))?/gu, (initials) => `${initials.replace(/[ .-]+/g, "")} `); // "P.I.N.", "P I N"
  const numAll = asDigits(all);
  const joined = (group: string[]) =>
    hasLicenseKey(group.join("-").normalize("NFKC"), true)
    || (group.length > 1 && group.every(looksLikeTokenHalf) && keyLike.test(group.join("").normalize("NFKC")))
    || ["", "-", "_"].some((sign) => secretValue.test(group.join(sign).normalize("NFKC")));
  // One key may stand in two adjacent fields (or all fields together), with or without the sign that was between its halves.
  const split = parts.length > 1 && (joined(parts) || parts.slice(0, -1).some((_, i) => joined(parts.slice(i, i + 2))));
  return secretValue.test(all) || hasCardNumber(numAll) || hasLicenseKey(all) || split || labelAndNumber.test(numAll) || pinAndNumber.test(numAll) || secretLabel.test(all.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-"));
}
const SECRET = "has a password or a key in it";
/** After a ":" a name has a title ("Zelda: Tears") or a number ("4:3"); anything else follows a label. No word of a product is this long or has a key shape. */
const badColonOrEquals = /\d:\s(?!\d)|:(?!(?<=\d:)\d|\s\p{Lu}[\p{L}'’.&-]*(?:[\s,:!?)]|$))|=/u;
const notInName = /\d:\s(?!\d)|:(?!(?<=\d:)\d|\s\p{Lu}[\p{L}'’.&-]*(?:[\s,:!?)]|$))|=|[A-Za-z0-9]{20}|(?<![A-Za-z0-9])(?=[A-Za-z0-9]*[A-Za-z])(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{16,}(?![A-Za-z0-9])/u;
/** A word without vowels before a ":" is a short form of a label ("PSWD:"), except the few that titles have. */
const shortLabel = /(?<!\p{L})(?!(?:mr|mrs|dr|st|vs|tv|pc|ps|nba|nfl|nhl|mlb)(?!\p{L}))[b-df-hj-np-tv-xz]{2,}\s*:(?!\d)/iu;
/** A label with its ":", arrow, slash with spaces, or right after it a dash with spaces. */
const asLabel = new RegExp(`(?<![a-z])(?:(?:${labelWord})(?![a-z])(?:[^:]*:(?!\\d)| +[\\p{Pd}/] |\\s*(?:->|=>))|(?:${moreLabels})(?![a-z])(?:\\s*:(?!\\d)| +\\p{Pd} |\\s*(?:->|=>)))`, "iu");
const month = "(?:jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*";
const anyDate = `(?:\\d{1,4}[-/._ ]+\\d{1,2}[-/._ ]+\\d{1,4}|\\d{6,8}|(?:\\d{1,4}(?:st|nd|rd|th)?[-/._, ]*(?:of[-_ ]+)?)?${month}[-/._, ]*(?:the[-_ ]+)?\\d{1,4}(?:st|nd|rd|th)?(?:[-/._, ]+(?:(?:of|in)[-_ ]+)?(?:the[-_ ]+year[-_ ]+)?\\d{2,4})?|\\d{1,2}(?:st|nd|rd|th)?[-/._, ]*(?:of[-_ ]+)?${month})(?![a-z\\d])`;
const birthWord = "(?:birth[-_. ]?(?:day|date)s?|b-?day|d[-_. ]?o[-_. ]?b|date[-_. ]of[-_. ]birth)";
const smallWord = "(?:(?:is|was|on|the|in|at|my|his|her|our|their|your|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?)[^a-z\\d]+)*";
/** A day beside a word for a birthday. A day in the folders of a link before it belongs to an article ("/2024/05/10/birthday-gifts"). */
const birthDate = new RegExp(`(?<![a-z])(?:${birthWord}|born)(?![a-z])[^a-z\\d]*${smallWord}${anyDate}|(?<![a-z\\d])${anyDate}[-_., :()]+${smallWord}${birthWord}(?![a-z])`, "i");
/** In a name or a credit it need not stand right beside it, whatever is between them. */
const birthNear = new RegExp(`(?<![a-z])(?:${birthWord}|born)(?![a-z]).*?(?<![a-z\\d])${anyDate}|(?<![a-z\\d])${anyDate}.*?(?<![a-z])(?:${birthWord}|born)(?![a-z])`, "i");
/** In a name or a credit the year alone says it too. */
const birthYear = new RegExp(`(?<![a-z])(?:${birthWord}|born)(?![a-z])[^a-z\\d]*${smallWord}(?:19|20)\\d\\d(?!\\d)`, "i");
/** A house number, four to eight words and the ending of a street. `names.ts` reads streets of up to three words. */
const streetEnd = "(?:street|st|avenue|ave?|road|rd|boulevard|blvd|lane|ln|parkway|pkwy|highway|hwy|freeway|expressway|terrace|terr?|crescent|cres|court|ct|circle|cir|alley|aly|trail|trl|mews|heights|hts|plaza|plz|turnpike|tpke|causeway|gardens|grove|close|square|sq|ridge|row)";
const softEnd = "(?:drive|dr|way|place|pl|loop|walk|pike|park|hill|hollow|creek|run|bend|view|point|crossing|path|pass|glen|valley|manor|meadows?)";
const house = "(?<![\\p{L}\\p{N}.])\\d{1,5}(?:[a-z]|[-/]\\d{1,4})?";
const nameWords = "(?: (?:[\\p{L}'’.-]+|\\d+(?:st|nd|rd|th)))";
const longStreet = new RegExp(`${house}${nameWords}{4,8} `
  + `(?:${streetEnd}|(?<!(?:hard|flash|thumb|disk|state|usb|portable|external|backup|optical|test|wheel|ssd|front|rear|all) )(?:drive|dr)|(?<=\\d\\d .*)(?:way|place|pl|loop|walk|pike|park))\\.?(?![\\p{L}\\p{N}])`
  + "(?! (?:bikes?|shoes?|tires?|helmet|wheels?|glide|fighter|triple|hawker)(?!\\p{L}))", "iu");
/** A house number, any ending of a street and the number or letter of a home. */
const streetAndUnit = new RegExp(`${house}${nameWords}{1,8} (?:${streetEnd}|${softEnd})\\.? (?:apt|apartment|unit|suite|ste|flat|floor|fl|room|rm|no|#)\\.? ?#?[\\p{L}\\p{N}-]{1,5}(?![\\p{L}\\p{N}])`, "iu");
const PERSONAL = "looks like a personal detail";
const isPersonal = (text: string) => { const plain = text.normalize("NFKC"), digits = asDigits(plain); return birthDate.test(digits) || birthNear.test(digits) || birthYear.test(digits) || [longStreet, streetAndUnit].some((address) => address.test(plain.replace(/[\s,]+/g, " "))) || phoneLabel.test(digits); };
function nameNeedsLess(...parts: string[]): string | undefined {
  const all = parts.join(" ").normalize("NFKC");
  if (hasSecret(...parts) || pinWord.test(all) || asLabel.test(all) || shortLabel.test(all)) return SECRET;
  if (isPersonal(all)) return PERSONAL;
  return badColonOrEquals.test(all) || parts.some((part) => notInName.test(part.normalize("NFKC"))) ? "has something in it that a name does not need: a \"=\", a \":\" without a title after it, or a very long word" : undefined;
}
/** Everything that keeps a name out of the catalogue. All its parts are read together. */
export const problemWith = (...parts: string[]) => nameNeedsLess(...parts) ?? nameProblem(...parts);
export const label: typeof anyLabel = (...rules) => anyLabel(...rules).superRefine((name, context) => {
  const message = nameNeedsLess(name);
  if (message) context.addIssue({ code: "custom", message });
});
/** A credit names people, shops and licences. What stands before a ":" must say so: anything else there could be a label for something private. */
const creditLabel = /(?:^|[,;(|] ?)(?:photo(?:graph)?|picture|image|source|credits?|courtesy|via|licen[cs]e)s?(?: credits?| source| by)?$/i;
const isCredit = (name: string) => {
  const plain = name.normalize("NFKC");
  return !hasSecret(name) && !isPersonal(name) && !pinWord.test(plain) && !asLabel.test(plain) && !/=|[A-Za-z0-9]{24}|[\da-f]{20}/i.test(plain) && !keyLike.test(plain) && plain.split(":").slice(0, -1).every((before) => creditLabel.test(before.trim()));
};
export const credit: typeof anyCredit = (max) => anyCredit(max).refine(isCredit, "has something in it that a credit does not need: a password, a key, a birthday, an address, or a label that is not for a photo, a source or a licence");

/** What sets versions apart in each category (docs/decisions/0003), and prices outside which we suspect a mistake, in dollars. */
export const categories = {
  phone: { versionBy: ["storage"], dollars: [15, 5_000] },
  laptop: { versionBy: ["chip", "memory", "storage"], dollars: [30, 15_000] },
  tablet: { versionBy: ["storage", "mobileData"], dollars: [15, 5_000] },
  keyboard: { versionBy: ["switches", "layout"], dollars: [5, 5_000] },
  headphones: { versionBy: ["edition"], dollars: [3, 10_000] },
  console: { versionBy: ["edition", "storage"], dollars: [10, 5_000] },
  camera: { versionBy: ["lens"], dollars: [10, 75_000] },
  watch: { versionBy: ["reference", "material"], dollars: [5, 2_000_000] },
  sneaker: { versionBy: ["colourway"], dollars: [10, 100_000] },
  car: { versionBy: ["year", "trim", "mileage"], dollars: [300, 10_000_000] },
  other: { versionBy: ["edition", "size"], dollars: [1, 250_000] },
} as const satisfies Record<string, { versionBy: readonly string[]; dollars: readonly [number, number] }>;

export type Category = keyof typeof categories;
export const categoryNames = Object.keys(categories) as Category[];

/** Fixed bands, so the same car is not saved twice under two spellings. */
export const mileageBands = ["under 10,000", "10,000 to 30,000", "30,000 to 60,000", "60,000 to 100,000", "over 100,000"] as const;

// Some fields have one spelling for one version, so it cannot be saved twice with two prices.
const amount = String.raw`[1-9]\d{0,3}(?:\.\d{1,2})?`;
const units = ["MB", "GB", "TB"];
/** "1024GB" is "1 TB", and "1500 GB" and "1536 GB" are "1.5 TB". A whole number wins: 5120 MB is 5 GB. Otherwise storage counts in thousands and memory in 1,024s. */
const capacity = (first: number, second: number) => text(16).transform((value, context) => {
  const [, number, unit = ""] = new RegExp(`^(${amount}) ?(MB|GB|TB)$`, "i").exec(value) ?? [];
  if (!number) {
    context.addIssue({ code: "custom", message: "must be a capacity with units" });
    return z.NEVER;
  }
  let [size, step] = [Number(number), units.indexOf(unit.toUpperCase())];
  while (step < 2) {
    const larger = [100, 1].map((parts) => [size / first, size / second].find((next) => next >= 1 && Number.isInteger(Number(((next * 100) / parts).toFixed(6))))).find(Boolean);
    if (!larger) break;
    size = larger;
    step += 1;
  }
  return `${size} ${units[step]}`;
});
/** What each unit is in the smallest of its kind. */
const unitSizes: Record<string, [base: string, factor: number]> = {
  mm: ["mm", 1], cm: ["mm", 10], m: ["mm", 1000], in: ["in", 1], inch: ["in", 1], inches: ["in", 1], ft: ["in", 12], ml: ["ml", 1], L: ["ml", 1000],
  "fl oz": ["fl oz", 1], qt: ["fl oz", 32], gal: ["fl oz", 128], g: ["g", 1], kg: ["g", 1000], oz: ["oz", 1], lb: ["oz", 16],
};
/** From this many on, the larger unit is written, if that is exact with two decimals. */
const largerUnits: Record<string, [from: number, unit: string, factor: number]> = { mm: [100, "cm", 10], ml: [1000, "L", 1000], g: [1000, "kg", 1000] };
/** "55-inch" is "55 in", and "1000 ml" is "1 L". Counted in hundredths, so nothing is rounded: "1000.1 ml" stays. */
const size = text(40).transform((value, context) => {
  if (/^(?:XXS|XS|S|M|L|XL|XXL|XXXL)$/.test(value)) return value;
  const refuse = (message: string) => {
    context.addIssue({ code: "custom", message });
    return z.NEVER;
  };
  const [, numbers, unit] = new RegExp(`^(${amount}(?: x ${amount}){0,2})[ -]?(${Object.keys(unitSizes).join("|")})$`).exec(value) ?? [];
  if (!numbers || !unit) return refuse("must be a clothing size or a measurement with units");
  const [base, factor] = unitSizes[unit]!;
  const sides = numbers.split(" x ").map((side) => Math.round(Number(side) * 100) * factor);
  const written = (name: string, step: number) =>
    sides.every((side) => side % step === 0 && side / step >= 100 && side / step < 1_000_000) ? `${sides.map((side) => side / step / 100).join(" x ")} ${name}` : undefined;
  const [from, larger, step] = largerUnits[base] ?? [Infinity, base, 1];
  return (Math.max(...sides) >= from * 100 ? written(larger, step) : undefined) ?? written(base, 1) ?? refuse("is too large for a product");
});
/** A list of allowed answers, and other spellings that mean the same. */
const oneOf = (answers: string[], same: Record<string, string>) => z.enum([...answers, ...Object.keys(same)]).transform((value) => same[value] ?? value);
/** Every part has a digit, except a few letters before or after a hyphen ("DW-5600E-1V"). So a web address does not fit. */
const watchReference = /^(?=.*\d)(?:[a-z]{1,4}-)?[a-z]*\d[a-z0-9]*(?:[-./][a-z]*\d[a-z0-9]*|-[a-z]{1,4})*$/i;
const versionFields = {
  storage: capacity(1000, 1024),
  memory: capacity(1024, 1000),
  chip: label(60, 6),
  mobileData: oneOf(["Wi-Fi", "Wi-Fi + Cellular"], { "4G": "Wi-Fi + Cellular", "5G": "Wi-Fi + Cellular", LTE: "Wi-Fi + Cellular" }),
  switches: label(60, 6),
  layout: z.enum(["ANSI", "ISO", "JIS", "QWERTY", "AZERTY", "QWERTZ", "Dvorak", "Colemak"]),
  edition: label(60, 6),
  lens: label(80, 12),
  reference: z.union([z.string().trim().regex(watchCode), text(32).refine((value) => watchReference.test(value), "must be a reference code")]),
  material: oneOf(["stainless steel", "titanium", "gold", "yellow gold", "white gold", "rose gold", "platinum", "silver", "aluminum", "ceramic", "carbon fiber", "resin", "plastic", "brass", "bronze", "two-tone"],
    { steel: "stainless steel", aluminium: "aluminum", "carbon fibre": "carbon fiber" }),
  colourway: label(60, 8),
  year: z.string().regex(/^(18|19|20)\d\d$/, "must be a year"),
  trim: label(40, 6),
  mileage: z.enum(mileageBands),
  size,
};

/** https with a normal host name: no sign-in part, port or bare number address, and no name in other letters ("xn--"). The database checks the same rule. */
const linkRule = /^https:\/\/(?!(?:[^/]*\.)?xn--)(?=[^/]{1,253}(?:\/|$))([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9](\/\S*)?$/;
export const webLink = z.string().trim().transform((value, context) => {
  // Only plain characters, and letters and digits of any alphabet. The rest can be invisible.
  // No character fits both halves of that rule: otherwise a long link with one wrong sign takes forever to refuse.
  // URL repairs controls, backslashes, empty credentials and default ports; refuse
  // those before normalising Unicode hosts, spaces in paths and a missing slash.
  const authority = /^https:\/\/([^/?#]+)/i.exec(value)?.[1];
  const unrepaired = !!authority && !/[@:]/.test(authority) && !/\\/.test(value) && /^(?:[ -~]|(?![ -~]|\p{Default_Ignorable_Code_Point})[\p{L}\p{N}])+$/u.test(value);
  const link = unrepaired && URL.canParse(value) ? new URL(value).href : "";
  if (link.length <= 2000 && linkRule.test(link)) return link;
  context.addIssue({ code: "custom", message: "must be an https link to a website" });
  return z.NEVER;
});

/** What may stand after "?" in a link we save: which product or version, and how large a picture is. */
const linkFields = new Set(["id", "pid", "sku", "skuid", "itemid", "productid", "variant", "v", "color", "colour", "size", "storage", "w", "h", "wid", "hei", "width", "height", "fmt", "format", "qlt", "quality", "io"]);
/** The words and signs of a path. No "@", "=", "%" or another link. */
const pathText = /^(?!.*:\/)[\p{L}\p{M}\p{N}\p{Pd}/._~,()'!+&: ]*$/u;
const fieldText = /^[\p{L}\p{N}][\p{L}\p{N}._, -]{0,59}$/u;
/** The size of a picture in one value ("io=width:1200,height:900,transform:fit"). Before any other ":" there could be a label. */
const pictureSize = /^(?:(?:width|height|quality):\d{1,5}|(?:transform|format):[a-z]{2,10})(?:,(?:(?:width|height|quality):\d{1,5}|(?:transform|format):[a-z]{2,10}))*$/;
const secretWord = /pass-?(?:word|wd|phrase|code)|secret|credential|(?:access|auth|session|bearer|refresh|id)-?token|api-?key|postgres|mongodb|mysql|rediss?|amqps?|mssql|sqlite/;
/** Digits in groups that belong to a file or a product: a day, a UUID, a Nike style code and the number of a Shopify shop. */
const harmlessDigits = /(?<!\d)(?:(?:19|20)\d\d([-/])(?:0?[1-9]|1[0-2])\1(?:0?[1-9]|[12]\d|3[01])|(?:0?[1-9]|[12]\d|3[01])-(?:0?[1-9]|[12]\d|3[01])-(?:19|20)\d\d)(?!\d)|(?<![\da-f])[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}(?![\da-f])|(?<![a-z])[a-z]{2}\d{4}-\d{3}(?!\d)|\/s\/files\/1(?:\/\d{4}){3}(?=\/)/gi;
const otherProblems = ["has an email or web address", "looks like an address", "looks like a personal detail", "reads like an instruction"];

/** A word that says a phone number comes next, and then at least seven digits, also in one piece. */
const phoneLabel = /(?<!\p{L})(?:tel|telephone|phone|call|mobile|cell|fax|sms|whatsapp|dial|contact|ssn)(?:[^\p{L}\p{Nd}]*(?:no|number|us|me))?[^\p{L}\p{Nd}]*(?:\p{Nd}[^\p{L}\p{Nd}]*){7}/iu;
const sameSigns = (text: string) => text.normalize("NFKC").replace(/\p{Pd}/gu, "-");
/**
 * Whether seven to nineteen digits stand here in several groups, whatever is between them: a phone, card or social security
 * number. In one piece they may as well be the number of a product.
 */
function hasWrittenNumber(text: string): boolean {
  const plain = sameSigns(text);
  const digits = plain.replace(harmlessDigits, "x");
  if (/\+ *\d{7}/.test(digits) || phoneLabel.test(digits)) return true;
  return [...digits.matchAll(/\p{Nd}+(?:[^\p{L}\p{Nd}]+\p{Nd}+)+/gu)].some(([run]) => {
    const count = run.replace(/\P{Nd}/gu, "").length;
    // Seven are a phone number only as people write one: three and four, three and two pairs, or one by one.
    if (count === 7) return /^(?:\d{3}\D+\d{4}|\d{3}\D+\d\d\D+\d\d|\d(?:\D+\d){6})$/.test(run);
    // More digits than any such number has are the name of a file, unless a phone number stands among them as people write one.
    return count > 7 && (count <= 19 || /(?<!\d)\d{3}\D+\d{3}\D+\d{4}(?!\d)/.test(run));
  });
}
/** Whether the words of one piece of a link say nothing about a person and name no password. */
function isPlain(words: string): boolean {
  const plain = sameSigns(words);
  if (secretWord.test(plain.toLowerCase().replace(/[_. ]+/g, "-"))) return false;
  const spaced = plain.replace(/[-_.]+/g, " ");
  if (spaced.toLowerCase() === "upload") return true; // where many shops keep their pictures
  // Without any digits only a number in words is left ("five five five").
  return !otherProblems.includes(nameProblem(spaced) ?? "") && !nameProblem(spaced.replace(/\p{Nd}+/gu, " "))?.includes("phone");
}

/** Every separator between words in a path segment becomes "-", lowercased, after decoding %20. */
const normSegment = (seg: string) => sameSigns(seg).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const privatePathLabel = new RegExp(`^(?:(?:${labelWord})(?:-|$)|(?:magic-link|one-time|sign-in|sign-up|log-in|api-key|reset|invite|invites|invitation|join|accept|activate|activation|share|shared|verify|verification|confirm|confirmation|unsubscribe|oauth|sso|hook|hooks|webhook|webhooks|session|sessions|cookie|cookies|licen[cs]es?|serial|recovery|backup|psk|otp|totp|2fa|mfa|jwt|bearer|creds?|credentials?|password|passcode|passphrase|callback|authorize|revoke|redeem|claim|enroll)(?:-|$))`);
/** Whether a piece of a path is a private label for the next one ("/key/…", "/magic_link/…") or a Slack webhook path ("/services/T…/B…/…"). */
const hasPrivatePathLabel = (path: string) => /\/services\/[A-Z0-9]+\/[A-Z0-9]+\/[^/]/i.test(path) || path.split("/").filter(Boolean).slice(0, -1).some((seg) => privatePathLabel.test(normSegment(seg)));

const hasLabelWord = new RegExp(`(?<![a-z])(?:${labelWord})(?![a-z])`, "i");
const endsWithLabel = /(?:^|-)(?:pins?|puk|pass|passcodes?|passwords?|codes?|combo|tokens?|secrets?|logins?)$/i;
/** A path without the years in pieces that have no label and do not follow a label piece: "/mx-keys-s/launch-2025/" stays, "/atm-pin/1984/" does not. */
const withoutYears = (path: string) => new RegExp(strongLabel, "i").test(path.split("/").map(normSegment).join(" ")) ? path : path.split("/").map((piece, i, pieces) => (hasLabelWord.test(normSegment(piece)) || (i > 0 && endsWithLabel.test(normSegment(pieces[i - 1]!))) ? piece : piece.replace(/(?<!\d)(?:19|20)\d\d(?!\d)/g, ""))).join("/");

/** A UUID, or 16 or more of 0 to 9 and a to f: the name of a picture, or the key of a private page. */
const longCode = /(?<![a-z\d])(?:[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}|(?=[\da-f]*[a-f])(?=[\da-f]*\d)[\da-f]{16,})(?![a-z\d])/i;
const pictureFile = /\.(?:jpe?g|png|webp|avif|gif)$/i;
const privateWord = new RegExp(`(?:^|-)(?:${labelWord}|magic|one-time|sign|join|accept|activate|reset|invit\\w*|share|shared|verify|verification|confirm|confirmation|unsubscribe|sso|session|recovery|access|private|\\w*login|\\w*token\\w*)(?:-|$)`);
/** Whether a long code stands where only pictures have one: before a last piece in words or in the name of a picture file, and beside no word for a private page. */
function longCodeIsPublic(hostname: string, path: string, values: string[]): boolean {
  if (values.some((value) => longCode.test(value))) return false;
  if (!longCode.test(path)) return true;
  const last = path.split("/").filter(Boolean).at(-1) ?? "";
  if (!pictureFile.test(last) && (longCode.test(last) || !/\p{L}{3}/u.test(last))) return false;
  return ![...hostname.split("."), ...path.split("/")].some((piece) => privateWord.test(normSegment(piece)));
}

/** A long piece of letters and digits is a key, unless it is one word or the number of a file (only 0 to 9 and a to f). */
const longPiece = /(?<![A-Za-z0-9])(?![a-z]+(?![A-Za-z0-9])|[\da-f]+(?![A-Za-z0-9]))[A-Za-z0-9]{20,}/;
/** Addresses that are made to be called with a key in them, or carry a secret prefix, and not for people to read. */
const callHost = /(?:^|\.)(?:hooks?|api|webhooks?|oauth|secrets?|tokens?|npg|sbp|vcp)(?:[-.]|$)/i;
/** The same inside one value ("id=key:…"), or inside a query value ("?id=key_…"). */
const labelledValue = new RegExp(`(?<![a-z])(?:${labelWord})(?![a-z])[^a-z\\d]*(?:[:=,~]|[-_ ]{2})`, "i");
const labelledQueryValue = new RegExp(`(?<![a-z])(?:${labelWord})(?![a-z])[-_.:~ ]+\\S`, "i");

/** Whether the pieces of a path are a street address together ("/123/Example/Street"). */
function hasStreet(path: string): boolean {
  const pieces = sameSigns(path).split(/[/\-_.,: ]+/).filter(Boolean);
  return pieces.some((piece, i) => /^\d{1,5}[a-z]?$/i.test(piece) && [2, 3, 4].some((length) => nameProblem(pieces.slice(i, i + length + 1).join(" ")) === "looks like an address"));
}

/**
 * A link that we save as a source. Only what a product link needs may be in it, because a list of what must not be there is
 * never complete: known fields after "?" with short plain values, nothing after "#", and a path of plain words.
 */
export const sourceLink = webLink.refine((link) => {
  const { hostname, pathname, search, searchParams, hash } = new URL(link);
  let path: string;
  try {
    path = decodeURIComponent(pathname);
    decodeURIComponent(search);
  } catch {
    return false;
  }
  return !hash && ![hostname, asDigits(path), ...searchParams.values()].some((value) => birthDate.test(value)) && ![hostname, path, ...searchParams.values()].some((value) => pinWord.test(value.normalize("NFKC"))) && !hasSecret(hostname + withoutYears(path), ...searchParams.values()) && !callHost.test(hostname) && !new RegExp(secretValue.source, "i").test(hostname) && !hasPrivatePathLabel(path) && longCodeIsPublic(hostname, path, [...searchParams.values()]) && ![path, ...searchParams.values()].some((value) => longPiece.test(value) || keyLike.test(value)) && ![path, ...searchParams.values()].some((value) => labelledValue.test(value)) && ![...searchParams.values()].some((value) => labelledQueryValue.test(value)) && !hasWrittenNumber(hostname) && !hasStreet(hostname) && pathText.test(path) && !hasWrittenNumber(path) && path.split("/").every(isPlain) && !hasStreet(path)
    && [...searchParams].every(([name, value]) => linkFields.has(name.toLowerCase()) && (fieldText.test(value) || pictureSize.test(value)) && !hasWrittenNumber(value) && isPlain(value));
}, "has more in it than a product link needs. Take out what stands after \"?\" or \"#\", or choose another link");

export const lookInput = z.strictObject({ category: z.enum(categoryNames), maker: label(60, 8, true), model: label(120, 16) }).superRefine(({ maker, model }, context) => {
  const problem = problemWith(maker, model); // half a phone number in each field is still a phone number
  if (problem) context.addIssue({ code: "custom", path: ["model"], message: problem });
});
export type LookInput = z.infer<typeof lookInput>;

export type VersionDetails = Record<string, string>;

/** An empty answer means the version is not known. */
export function versionInput(category: Category) {
  const fields = Object.fromEntries(categories[category].versionBy.map((name) => {
    const value = versionFields[name];
    return [name, value.optional()];
  }));
  return z.strictObject(fields).transform((details) => Object.fromEntries(Object.entries(details).filter(([, value]) => value !== undefined)) as VersionDetails);
}

const cents = z.int().positive();

/** The site behind a link: "m.example.com" and "example.com" are one, and so are "a.co.uk" and "www.a.co.uk". An ending that is not in the list counts as one site. The database has the same list. */
const doubleEnding = /\.(?:(?:co|org|ac|gov)\.uk|(?:com|net|org)\.au|(?:co|ne|or|ac)\.jp|co\.(?:nz|kr|in|za|il|id|th)|com\.(?:br|mx|cn|sg|hk|tw|tr|ar|co|my|ph|vn))$/;
function siteOf(link: string): string {
  const parts = URL.canParse(link) ? new URL(link).hostname.split(".") : [];
  return parts.slice(doubleEnding.test(`.${parts.join(".")}`) ? -3 : -2).join(".");
}

/** S5.2 and "typical used price" in SPEC.md. `today` is a date such as 2026-12-25. */
export function priceInput(category: Category, today: string) {
  const [least, most] = categories[category].dollars;
  return z.strictObject({
    condition: z.enum(["new", "used"]),
    currency: z.literal("USD"),
    lowCents: cents,
    highCents: cents,
    basis: z.enum(["retail", "listings", "guides"]),
    evidenceCount: z.int().positive().max(1_000_000),
    sourceUrl: webLink,
    sourceName: credit(80),
    sourceCredit: credit(200).optional(),
    moreSourceUrls: z.array(webLink).max(20).default([]),
    provider: z.enum(["web", "auto.dev"]).default("web"),
    pricedOn: z.iso.date().refine((date) => date >= "2000-01-01", "must be on or after 2000-01-01"),
  }).superRefine((price, context) => {
    const problem = (path: string, message: string) => context.addIssue({ code: "custom", path: [path], message });
    if (price.highCents < price.lowCents) problem("highCents", "is below the low price");
    if (price.lowCents < least * 100 || price.highCents > most * 100) problem("lowCents", `is not sensible for a ${category}: expected $${least} to $${most}`);
    // Half a phone number or key in each of the two is still private. The name of a shop may end in ".com".
    if (price.sourceCredit && (hasSecret(price.sourceName, price.sourceCredit) || [" ", ", "].every((joined) => !credit(300).safeParse(`${price.sourceName.replaceAll(".", " ")}${joined}${price.sourceCredit}`).success))) problem("sourceCredit", "has something private in it together with the name of the source");
    if (linksSplitKey([price.sourceUrl, ...price.moreSourceUrls], [price.sourceName, price.sourceCredit])) problem("sourceUrl", "has a password or a key in it together with the name or the credit of the source");
    if (price.pricedOn > today) problem("pricedOn", "is in the future");
    if (price.provider !== "auto.dev" && [price.sourceUrl, ...price.moreSourceUrls].some((url) => /^https:\/\/(?:[a-z0-9-]+\.)*auto\.dev(?:\/|$)/i.test(url))) {
      problem("provider", "Auto.dev sources must use the auto.dev provider");
    }
    if ((price.condition === "new") !== (price.basis === "retail")) problem("basis", "new prices come from shops, used prices from listings or guides");
    if (price.basis === "listings" && price.evidenceCount < 5) problem("evidenceCount", "needs five sellers");
    if (price.basis === "guides") {
      const sites = new Set([price.sourceUrl, ...price.moreSourceUrls].map(siteOf));
      if (price.evidenceCount < 2 || sites.size < 2) problem("evidenceCount", "needs two independent price guides, with a link to each");
      if (price.highCents * 5 > price.lowCents * 6) problem("highCents", "is more than 20% above the other guide");
    }
  });
}
export type PriceInput = z.infer<ReturnType<typeof priceInput>>;

/** Unknown is treated like present: no instant answer. */
export type TwinState = "none" | "present" | "unknown";
