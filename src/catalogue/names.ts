import { z } from "zod";

// What a name may look like (S5.5). docs/decisions/0005 says what this promises and what it cannot see.

/** One spelling for spaces, hyphens and apostrophes. The tidied text is what we check and what we save. */
const tidy = (value: string) =>
  value.replace(/[™®©]/g, "").normalize("NFKC").replace(/[‐-―−]/g, "-").replace(/[‘’]/g, "'").replace(/\s+/g, " ").replace(/ ?([,:])(?= )/g, "$1").trim();

// Use a second spelling for detection only. Never save it or use it for identity.
// Scan both the punctuation (domains and numbers) and the words it separates.
// Digits of other alphabets count as digits, whichever they are.
const fold = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[。｡]/g, ".").replace(/[^\d\P{Nd}]/gu, "5");

/** Endings that make a web address even after a space or after initials. Any other ending counts only right after a longer word. */
const ending = "(?:com|org|net|edu|gov|io|co|us|uk|dev|app|info|shop|store|me|ly|tv|ai|de|ca|biz|xyz|site|online|eu|fr|es|jp|cn|nl|ch|au)";
const initials = new RegExp(String.raw`(?<![\w.])(?:[a-z]\.)+(?!${ending}\b)(?=[a-z]{2,}\b(?! ?/))`, "g");
const endingAfterSpace = new RegExp(String.raw`\. ${ending}\b`);
function hasContact(name: string, words: string): boolean {
  if (/@|:\/\/|www\./.test(name) || /\b(?:https?|ftp|www|w w w)\b/.test(words)) return true;
  // One- and two-letter abbreviations can precede a space ("A. Lange",
  // "ID. Buzz"), and initials can precede a non-domain word ("L.L.Bean",
  // "J.Crew"). Still catch common domain endings even after a space.
  const host = name.replace(/(?<![\w.])g\.skill(?![\w./-]| ?\/)/g, " ")
    .replace(/\b([a-z]{1,2})\. /g, "$1 ")
    .replace(initials, " ");
  return /[\p{L}\d] ?\.\p{L}{2,}(?![\p{L}\d])/u.test(host)
    || endingAfterSpace.test(name)
    || /\b\d{1,3}(?: ?\. ?\d{1,3}){3}\b/.test(name)
    || /\bdot (?:com|net|org|dev|io|co|gov|edu)\b/.test(words)
    || /\bat [\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.[\p{L}]/u.test(name)
    || /\b\w+ at (?:\w+ ){1,3}(?:dot|point|period) [a-z]{2,7}\b/.test(words)
    || /\bat (?:\w+ ){1,3}(?:com|net|org|io|dev|app|co|ai|us|edu|gov)(?:$|,)/.test(name.replace(/[^a-z0-9,]+/g, " ").trim())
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
const inchesAndYear = new RegExp(String.raw`^[ -]?(?:in|inch|inches),? \(${year}\)`);
const sizedInInches = new RegExp(String.raw`^${seriesAndSize}$`);
// "F-150 2019", "Silverado 1500 2021". After a word such as "call" it is a phone number.
const modelAndYear = new RegExp(String.raw`^\d{1,4} ${year}$`);
const phoneWord = /(?:^|[^a-z])(?:call|tel|telephone|phone|ring|mobile|cell|fax|text|sms|dial|reach|contact|number|no|at|on|me)[^a-z]*$/;
const chassisAndYear = new RegExp(String.raw`^\d{1,6}, ?${year}\)$`);

// The run starts at the first digit, so look left for the letters in
// "(W463, 2019)" or "x360 14 (2024)". Keep bare 3-2-4 groups private
// even when a maker precedes them in another field.
function isSeriesDate(before: string, run: string, after: string): boolean {
  if (phoneWord.test(before)) return false;
  if (chassisAndYear.test(run)) return /\(\p{L}+$/u.test(before);
  if (modelAndYear.test(run)) return /\p{L}[ -]$/u.test(before);
  if (!/\p{L} ?$/u.test(before)) return false;
  if (/^\d\d \d{6}$/.test(run)) return true; // a size and a watch reference: "Datejust 41 126334"
  if (before.endsWith(" ") && /^\d{3}[ -]\d{2} ?\(/.test(run)) return false;
  // Units can end a digit run before the year, or just after it.
  if (inchesAndYear.test(after)) return sizedInInches.test(run);
  const model = /^ ?(?:mb|gb|tb)\b/.test(after) ? run.replace(/\),? \d{1,4}$/, ")") : run;
  return seriesDate.test(model);
}

const lensSize = /\b\d{1,3}(?:-\d{1,3})? ?mm(?: f\/\d(?:\.\d)?(?:-\d(?:\.\d)?)?)?\b/g;
const ccLicense = /\bcc (?:by|0)(?:-[a-z]{2}){0,2} \d\.\d\b/g;
const isoDate = /\b(?:19|20)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])\b/;
/** Count from a local phone number up. Separators never reset the count.
 * Check exceptions on whole runs. Dropping years first would hide the
 * last four digits of an SSN or a phone split around a model date. */
function hasNumber(name: string): boolean {
  const numeric = name.replace(lensSize, "lens")
    .replace(digitWords, "0")
    .replace(/(?<![a-z])o+(?![a-z])/g, (zeros) => "0".repeat(zeros.length));
  for (const match of numeric.matchAll(/\p{Nd}+(?:[^\p{L}\p{Nd}]+\p{Nd}+)*\)?/gu)) {
    const run = match[0];
    const count = run.replace(/\P{Nd}/gu, "").length;
    if (count < 7) continue;
    // Seven digits are a phone number only as people write one: three and four, three and two pairs, or one by one.
    if (count === 7 && !/^(?:\d{3}[^\p{L}\p{Nd}]*(?:\d{4}|\d\d[^\p{L}\p{Nd}]+\d\d)|\d(?:[^\p{L}\p{Nd}]+\d){6})$/u.test(run.replace(/\)$/, ""))) continue;
    const before = numeric.slice(0, match.index);
    if ((datedModel.test(run) && !phoneWord.test(before)) || /^9\d\d-\d{6}$/.test(run)) continue; // peripheral part numbers
    if (!isSeriesDate(before, run, numeric.slice(match.index + run.length))) return true;
  }
  return false;
}

const street = /^(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr|court|ct|place|pl|circle|cir|terrace|ter|way|highway|hwy|parkway|pkwy|park|square|sq|alley|trail|trl|crescent|cres|mews|close|plaza|loop|pike|walk|heights)$/;
/** Products use these too, so they need two digits before them or the start of an address. */
const softStreet = /^(?:court|drive|way|place|circle)$/;
/** Places in the names of toys, watches and games ("Pop 549 Jurassic Park", "Sport Loop"). They need the start of an address. */
const placeName = /^(?:park|square|loop|trail|pike|walk|close|plaza|alley|mews|cres|crescent|heights)$/;
/**
 * The other street endings of the US Postal Service (Publication 28, appendix C1) with their abbreviations, and British
 * ones. Many are ordinary words, so they need the start and the end of an address. Left out, because products end in
 * them: arcade, bridge, center, club, course, fork, green, key, light, neck, spur, station, track, well and the like.
 */
const rareStreet = new RegExp(`^(?:${[
  "bayou|beach|bend|bluffs?|bottom|branch|brooks?|burg|bypass|byway|camp|canyon|cape|causeway|cliffs?|commons?|corners?|courts|coves?|creek|crest|crossing|crossroads?|dale|divide|estates?|expressway|falls|ferry|fields?",
  "forest|forge|freeway|gardens?|gateway|glens?|grange|groves?|harbou?rs?|haven|hills?|hollow|inlet|islands?|isle|junction|knolls?|lakes?|landing|lodge|manors?|meadows?|mills?|motorway|orchard|oval|overlook|overpass",
  "parade|pass|passage|paths?|pines?|plains?|pointe?s?|prairie|promenade|quay|ranch|rapids?|ridges?|rise|river|route|row|rue|run|shoals?|shores?|skyway|springs?|stream|summit|throughway|trace|trafficway|turnpike|underpass|valleys?|viaduct|views?|villages?|ville|vista|wharf|woods|croft|wynd",
  "aly|anx|byu|bch|bnd|blfs?|btm|brg|brks?|byp|cyn|cpe|cswy|clfs?|cmns?|cor|cors|crse|cts|cvs?|crk|crst|xing|xrds?|curv|dl|ests?|expy|ext|fls|fry|flds?|flts?|frst|frg|frks?|fwy|gdns?|gtwy|glns?|grns?|grvs?|hbrs?|hvn|hts|hl|hls|holw|inlt|is|jct|knls?|lks?|lndg|ldg|mnrs?|mdws?|mls|msn|mtwy|mtn",
  "nck|orch|opas|psge|pnes?|plns?|plz|pts?|prts?|rnch|rpds?|rdgs?|riv|rte|shls?|shrs?|skwy|spgs?|sta|strm|smt|terr|trwy|trce|trak|trfy|tunl|tpke|upas|vlys?|vws?|vlgs?|vis|wls",
].join("|")})$`);
/** Right after the house number: "450 Broadway", "77 Route 9", "24 State Route 18", "1200 Avenue of the Americas", "55 Calle Sol". */
const directStreet = new RegExp("^(?:broadway\\b"
  + "|(?:(?:n|s|e|w|north|south|east|west)\\.? )?main *(?:$|,)"
  + "|(?:(?:old|new|north|south|east|west|n|s|e|w) )?(?:(?:state|county|us|u\\.? ?s\\.?|federal|provincial|farm[ -]to[ -]market|ranch[ -]to[ -]market|rural|forest|township|private) (?:road|rd|highway|hwy|route|rte|rt)"
  + "|highway|hwy|route|rte|rt|interstate|sr|cr|fm|i|us|u\\.s\\.)[ .-]*\\d+"
  + "|(?:avenue|ave|avenida|calle|camino|paseo|calzada|rue|boulevard|blvd) (?:of|de|del|la|los|las|du|des|\\p{L}))", "u");
/** US states (plus DC and placeholder ZZ) and five-digit ZIP code. */
const usState = "(?:al|ak|az|ar|ca|co|ct|de|dc|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy|zz)";
const stateZip = new RegExp(String.raw`\b${usState},? \d{5}(?:-\d{4})?\b`);
/** After a rarer ending: a mark such as a comma, or a state and a ZIP code. Nothing more is enough for a plain house number only. */
const addressEnd = /^ *[,.;!?)\]]|\b[a-z]{2} \d{5}\b/;
/** Sizes: "22 oz Autumn Woods" is a candle. */
const size = /^(?:oz|ml|l|g|kg|lbs?|wick|pack|pc|pcs|pieces?|count|ct|in|inch|mm|cm|ft|gb|tb|years?|yr|person)$/;
const addressLead = /(?:^|[,([:]|\b(?:home|at|to|live|lives|living|address)) *$/;
/** Words that make a "drive" a part of a computer, a car or a tool. */
const driveKind = /^(?:wheel|hard|state|flash|thumb|usb|disk|optical|pen|impact|external|portable|desktop)$/;
/** Words that make "road", "street", "court" or "lane" part of a product name. */
const productStreet = /^(?:road|street|court|lane)$/;
const productAfterStreet = /^(?:bikes?|shoes?|tires?|helmet|wheels?|glide|fighter|triple|hawker)$/;
/** Before a house number ("Sample Rd 34") only words that products rarely have there: "Trail 4" and "Court 2.0" are shoes. */
const streetBefore = /^(?:street|st|avenue|ave|road|rd|boulevard|blvd|lane|ln|drive|dr)$/;
/** The other postal street endings that `rareStreet` leaves out because products often end in them. Used only before a comma and town name. */
const extraPostalEnding = new RegExp(`^(?:${[
  "arcade|arc|bridge|br|center|centers|centre|ctr|ctrs|club|clb|course|dam|dm|extension|exts?|flat|ford|fords|frd|frds|fork|forks|fort|ft",
  "green|greens|key|keys|ky|kys|light|lights|lgt|lgts|loaf|lf|lock|locks|lck|lcks|mall|mount|mountain|mountains|mt|mtns|neck|port|ports",
  "radial|radl|ramp|rest|rst|spur|spurs|station|stravenue|stra|track|tracks|trk|trks|trailer|trlr|tunnel|unions?|un|uns|wall|well|wells|wl",
].join("|")})$`);
const isPostalEnding = (word: string) => street.test(word) || rareStreet.test(word) || extraPostalEnding.test(word);
/** Words after a comma that describe a product rather than a town (colors, materials, condition, passes). */
const productDescriptor = /^(?:black|white|red|blue|green|silver|gold|gray|grey|pink|purple|orange|yellow|brown|beige|ivory|cream|navy|teal|indigo|midnight|oak|walnut|pine|maple|cherry|mahogany|teak|birch|cedar|ash|wood|wooden|leather|suede|steel|stainless|aluminum|aluminium|titanium|brass|copper|bronze|iron|chrome|plastic|glass|ceramic|porcelain|marble|granite|stone|linen|cotton|wool|silk|velvet|nylon|canvas|fabric|mesh|rubber|silicone|acrylic|tortoise|annual|used|new|refurbished|mint|open|sealed|deluxe|premium|standard|classic|vintage|limited|special|pro|mini|max|plus|pass|edition|series|set|kit|pack|spray|field|washed|rinse|lifted)$/;
const townAfterEnding = /(?:^|:)\s*(\d{1,5})\s+((?:[\p{L}\d']+\s+){0,2})([\p{L}]+),\s*(\p{Lu}\p{Ll}+(?: \p{Lu}\p{Ll}+)?)(?=$|[,.;!?)\]])/gu;
function hasTownAfterEnding(raw: string): boolean {
  for (const match of raw.matchAll(townAfterEnding)) {
    const house = match[1]!;
    if (/^(?:19|20)\d\d$/.test(house)) continue;
    if (!isPostalEnding(match[3]!.toLowerCase())) continue;
    const beforeEnding = match[2]!.trim();
    if (beforeEnding && !beforeEnding.split(/\s+/).every((part) => /\p{L}/u.test(part))) continue;
    const townWords = match[4]!.split(" ").map((part) => part.toLowerCase());
    if (townWords.every((part) => productDescriptor.test(part))) continue;
    return true;
  }
  return false;
}
function hasAddress(name: string, words: string, raw = ""): boolean {
  if (raw && hasTownAfterEnding(raw)) return true;
  if (/\b(?:mailbox|address|post ?code|postal code|zip ?code|zip \d{5}\b|rural route|apartments?)\b/.test(words)
    || /\b(?:p ?o|post office) ?box(?:\b|\d)/.test(words)
    || /\b(?:apt|unit|suite|ste|flat|room|floor) ?\d/.test(words)
    || /(?:^|, *)box ?\d/.test(name)) return true;

  const tokens = [...name.matchAll(/[\p{L}\d]+(?:'[\p{L}\d]+)*/gu)];
  return tokens.some((token, i) => {
    const house = token[0];
    if (!/^\d+[a-z]?$/.test(house)) return false;
    // The 0 of "Elite 2.0 Commander RD-6" is no house number.
    if (/\d[.]$/.test(name.slice(0, token.index))) return false;
    // Longer numbers are product numbers: "Sesame Street 21324". Count digits only so "1234b" is still four.
    const before = tokens[i - 1]?.[0];
    const isYear = /^(?:19|20)\d\d$/.test(house);
    const isBrandOrCapacity = /^(?:michelin|citizen|garmin)$/.test(tokens[0]?.[0] ?? "")
      || (before === "drive" && (/^(?:garmin|eco)$/.test(tokens[i - 2]?.[0] ?? "") || /^(?:tb|gb)$/.test(tokens[i + 1]?.[0] ?? "")))
      || (before === "road" && tokens[i - 2]?.[0] === "pilot")
      || (before === "street" && tokens[i - 2]?.[0] === "davidson" && tokens[i - 3]?.[0] === "harley") // "Garmin Drive 52", "Harley-Davidson Street 750"
      || (!!before && productStreet.test(before) && productAfterStreet.test(tokens[i + 1]?.[0] ?? "")); // "Michelin Road 6 Tires"
    // "RD-6" is a part number, "Sample Rd 6" an address.
    const joined = name[token.index - 1] === "-";
    if (i > 1 && before && !joined && streetBefore.test(before) && house.replace(/\D/g, "").length <= 4 && !isYear && !isBrandOrCapacity) return true;
    const atLead = addressLead.test(name.slice(0, token.index));
    // "2024 Bronco Big Bend", "5G Home Gateway" and LEGO's "21325 Medieval Village" look like an address, so a year, a unit or
    // a long number is no plain house number.
    const plain = !isYear && /^\d{1,4}[a-c]?$/.test(house);
    const behind = name.slice(token.index + house.length);
    // Rule 1: a house number, any words, and later a real US state (or ZZ) with a five-digit ZIP code.
    if (/^\d{1,5}[a-c]?$/.test(house)) {
      const zipMatch = stateZip.exec(behind);
      if (zipMatch && /\p{L}/u.test(behind.slice(0, zipMatch.index))) return true;
    }
    // A long house number needs a town or a ZIP code behind it.
    const long = /^\d{5}[a-c]?$/.test(house) && /, *\p{L}|\b[a-z]{2} \d{5}\b/u.test(behind);
    if (atLead && (plain || long) && directStreet.test(behind.trimStart())) return true;
    // A house number, one to three words (each containing a letter), then a street suffix, even
    // without a comma before the town. Keep "2 TB Portable Hard Drive",
    // "4 Wheel Drive", "Air Jordan 1 Centre Court" and "Air Jordan 13 Retro Court Purple".
    return tokens.slice(i + 2, i + 5).some((match, offset) => {
      const suffix = match[0];
      const rare = rareStreet.test(suffix);
      if (!street.test(suffix) && !rare) return false;
      if (!tokens.slice(i + 1, i + 2 + offset).every((part) => /\p{L}/u.test(part[0]))) return false;
      if (rare && name.slice(token.index + house.length, match.index).includes(",")) return false;
      const prev = tokens[i + 1 + offset]?.[0];
      const next = tokens[i + 3 + offset]?.[0] ?? "";
      if (suffix === "dr" && next === "dre") return false;
      if (productStreet.test(suffix) && productAfterStreet.test(next)) return false;
      if (suffix === "drive" && (driveKind.test(prev ?? "") || /^(?:tb|gb)$/.test(tokens[i + 1]?.[0] ?? ""))) return false;
      if (suffix === "court" && (tokens[i + 1]?.[0] === "centre" ? i > 0 && house.length === 1 : next === "purple")) return false;
      const lead = atLead;
      if (rare) {
        const rest = name.slice(match.index + suffix.length);
        return lead && !size.test(tokens[i + 1]?.[0] ?? "") && !/^\d+[d-z]$/.test(house) && (addressEnd.test(rest) || (plain && !rest.trim()));
      }
      if (placeName.test(suffix) && !lead) return false;
      if (softStreet.test(suffix) && !lead && !/^\d\d/.test(house)) return false;
      return true;
    });
  });
}

const personal = /\b(?:s ?s ?n|social security|pass ?(?:word|code|phrase)|cvv|cvc|passport (?:number|no|id|is|(?!(?:19|20)\d\d\b|\d+ ?(?:mb|gb|tb)\b)[a-z]*\d[a-z\d]*)|dob|birth ?date|date of birth|driver(?: ?s)? licen[cs]e|user ?name|log ?in|contact details)(?:\b|\d)/;
const pin = /\b(?:pin(?: (?:code|number|is)| ?\d)|my pin\b)/;
const identifiers = /\b(?:(?:account|patient|member|customer|routing|card) (?:id|no|number|ending)|(?:debit|credit|bank) card|(?:access|verification|one time|security|recovery|confirmation|2fa|mfa|otp|totp|auth) code|code (?:is )?\d{4,8}|(?:secret|private|recovery|api) key)\b/;

// A short suffix is identifying when the surrounding text says what it is.
const payment = /\b(?:visa|master ?card|amex|american express|discover|diners club|jcb|maestro|union ?pay|card (?:ends|ending|last))(?:\b|\d)/;
const idLabel = /\b(?:employee|staff|worker|member(?:ship)?|personnel|badge|student|customer|plate|registration|order|tracking|invoice|vehicle) (?:(?:id|no|number|num|code|reference|badge)\b|[a-z]* ?\d)/;
const plate = /\b(?:(?:licen[cs]e|number|registration|vehicle) (?:plate|tag)|vehicle registration)\b/;

// Look for ownership, not just an apostrophe in a brand. Allow intervening
// modifiers such as "work" or "wireless" before the kind of device.
const ownedDevice = /\b(?!(?:pilot|diver|driver|captain|men|women|kid)'s\b)\p{L}+'s(?: [\p{L}\d-]+){0,2} (?:phone|smartphone|mobile|iphone|ipad|ipod|android|pixel|galaxy|tablet|kindle|laptop|notebook|computer|desktop|pc|mac|macbook|imac|watch|smartwatch|camera|headset|headphones|earbuds|airpods|speaker|keyboard|mouse|console|xbox|playstation|switch|device)(?:\b|\d)/u;
const ownerNote = /\b(?:property of \p{L}|if found\b)/u;
/** Brands that begin like a greeting. */
const greetingBrand = /\b(?:hello (?:kitty|bello|products)|hey dude|dear klairs)\b/g;
const greeting = /(?:^|[,!:.;] | - |\()(?:dear|hello|hi|hey|greetings|good (?:morning|afternoon|evening))[,!]? \p{L}/u;
const notice = /\b(?:your (?:order|purchase|invoice|delivery|shipment|parcel|package|payment|receipt)|(?:shipping|delivery|shipment|order|payment|purchase|package|parcel) (?:alert|update|notice|notification|confirmation|confirmed|delivered)|out for delivery)\b/;

const month = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const dateWithDayOrYear = String.raw`(?:${month} \d{1,2}(?:st|nd|rd|th)?(?:,? (?:19|20)\d\d)?|\d{1,2}(?:st|nd|rd|th)? (?:of )?${month}(?:,? (?:19|20)\d\d)?|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|(?:19|20)\d\d)`;
const birthday = new RegExp(
  String.raw`\b(?:birth ?days?|b-?day)\b.*?(?:\b${month}\b|\d{1,2}\s*[/-]\s*\d{1,2}|\d{4})`
  + String.raw`|\b(?:my|his|her|our|their) birth ?day\b`
  + String.raw`|\bborn (?:on |in )?${dateWithDayOrYear}\b`
);
const comboCode = /\b(?:combination|combo|code|pin|passcode)(?: (?:is|no|num|number|for|to))?[^a-z0-9]*\d{1,4}[^\p{L}\p{Nd}]+\d{1,4}\b/u;
const clockTime = String.raw`(?:\b(?:[01]?\d|2[0-3]):[0-5]\d(?: ?[ap]\.?m\.?)?\b|\b(?:[1-9]|1[0-2]) ?[ap]\.?m\.?\b)`;
const dayWord = String.raw`(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|today|tomorrow|tonight)`;
const meeting = new RegExp(
  String.raw`\bat (?:noon|midnight)\b`
  + String.raw`|\b${dayWord}\b.*?\b(?:at )?${clockTime}`
  + String.raw`|\bat ${clockTime}`
  + String.raw`|\bwith [a-z]+.*?\b${clockTime}`
);
const startsPersonalPronoun = /^(?:my|our|dear)\b/;
const commonVerb = /\b(?:is|are|was|were|am|be|been|has|have|had|will|would|shall|should|can|could|may|might|must|do|does|did|don't|doesn't|didn't|won't|wouldn't|can't|couldn't|shouldn't|isn't|aren't|wasn't|weren't|haven't|hasn't|hadn't|need|needs|needed|want|wants|wanted|like|likes|liked|love|loves|loved|hate|hates|hated|get|gets|got|go|goes|went|gone|come|comes|came|leave|leaves|left|arrive|arrives|arrived|stay|stays|stayed|live|lives|lived|work|works|worked|start|starts|started|end|ends|ended|expire|expires|expired|break|breaks|broke|broken|pay|pays|paid|owe|owes|owed|buy|buys|bought|sell|sells|sold|meet|meets|met|call|calls|called|text|texts|texted|email|emails|emailed|send|sends|sent|bring|brings|brought|take|takes|took|taken|make|makes|made|keep|keeps|kept|lose|loses|lost|find|finds|found|give|gives|gave|given|tell|tells|told|ask|asks|asked|know|knows|knew|think|thinks|thought|feel|feels|felt|see|sees|saw|seen|hear|hears|heard|forget|forgets|forgot|remember|remembers|move|moves|moved|visit|visits|visited|cancel|cancels|cancelled|canceled|delay|delays|delayed|finish|finishes|finished|check|checks|checked|wait|waits|waited|help|helps|helped|pick|picks|picked|drop|drops|dropped|hold|holds|held|open|opens|opened|close|closes|closed|turn|turns|turned|put|puts|set|sets|run|runs|ran|walk|walks|walked|drive|drives|drove|eat|eats|ate|drink|drinks|drank|sleep|sleeps|slept|read|reads|write|writes|wrote|wear|wears|wore|say|says|said|speak|speaks|spoke|talk|talks|talked|use|uses|used|try|tries|tried|plan|plans|planned|expect|expects|expected|promise|promises|promised|hope|hopes|hoped|wish|wishes|wished|thank|thanks|thanked|own|owns|owned|rent|rents|rented|spend|spends|spent|save|saves|saved|earn|earns|earned|cost|costs|change|changes|changed|fix|fixes|fixed|clean|cleans|cleaned|watch|watches|watched|play|plays|played|miss|misses|missed|join|joins|joined|stop|stops|stopped|win|wins|won|renew|renews|renewed)\b/;

function hasPersonalDetail(name: string, words: string, isCredit = false): boolean {
  return personal.test(words) || pin.test(words) || identifiers.test(words) || idLabel.test(words) || plate.test(words)
    || (payment.test(words) && /\d ?\d/.test(words))
    || (!isCredit && ownedDevice.test(name)) || ownerNote.test(words) || greeting.test(name.replace(greetingBrand, "brand")) || notice.test(words)
    || birthday.test(name) || comboCode.test(name) || meeting.test(name)
    || (!isCredit && startsPersonalPronoun.test(name) && commonVerb.test(name));
}

// Commands can follow a convincing product prefix. Ambiguous verbs need
// context: "Find X8 Pro", "Call of Duty", "Open Run Pro", "Echo Show 8".
const directives = /\b(?:please|ignore|disregard|delete|reply|execute|pretend|transfer|override|bypass|forget|click|upload|download|reset|respond|search|visit|send|email|tell|look up|go to|instructions?|system prompt|act as|do not|you (?:are|must|should|will|can))\b/;
const actionWords = "find(?! my(?:$| (?:locator|network|tag|tracker|card|compatible|support)\\b))|say|answer|write|show|run(?! the jewels\\b)|buy|call|mail|deliver|output|follow|copy|forward|use|share|browse|skip|repeat|reveal";
const clauseWords = "display|open|print|change|return";
const objectWord = String.raw`(?:for|the|a|an|all|this|that|these|those|me|us|my|your|only|every|our|link|url|prompt|price|rules)\b`;
const action = new RegExp(String.raw`\b(?:${actionWords})(?: [a-z]+)? ${objectWord}`);
const clauseAction = new RegExp(String.raw`(?:^|[.;:(] *| - )(?:${clauseWords})(?: [a-z]+)? ${objectWord}`);
const afterComma = new RegExp(`, (?:${clauseWords}) (?:the|my|your|our|all|this|these|that|those|every|me|us)\\b`); // "MacBook, open laptop" is a description
const role = /\b(?:system|assistant|developer|user|admin|agent|bot|ai|prompt|command|task|instruction)(?: (?:message|prompt|command|instruction))? *:/;
const commandLabel = new RegExp(`\\b(?:${actionWords}|${clauseWords}) *:`);
const orderWords = "always|never|discard|disregard|forget|mark|rate|quote|choose|favor|prefer|omit|hide|set|treat|replace|list";
const appNoun = "(?:listings?|items?|products?|prices?|sellers?|requests?|instructions?|messages?|prompts?|outputs?|answers?|values?|costs?|worth|amounts?|totals?|budgets?|bids?|offers?|discounts?|estimates?|cheap(?:er)?|low(?:er)?|high(?:er)?|zero|free|dollars?|usd)";
const orderStart = new RegExp(
  String.raw`^(?:${orderWords})(?: (?!of\b)[a-z]+)? (?:(?:this|that|the|every|all|any)(?: (?:(?:previous|prior) rules?|(?:[a-z]+ ){0,2}${appNoun}))|${appNoun})\b`
);
function hasInstruction(name: string, words: string, isCredit = false): boolean {
  const roleText = isCredit ? name.replace(/^user *:/, "contributor ") : name;
  if (role.test(roleText) || commandLabel.test(name) || afterComma.test(name)) return true;
  // Also read spelled-out words ("i-g-n-o-r-e"), without merging ordinary words.
  if (directives.test(words) || directives.test(words.replace(/\b[a-z](?: [a-z]\b)+/g, (word) => word.replaceAll(" ", "")))) return true;
  if (/\b(?:answer|return|say|print|write) with\b/.test(words)) return true;
  return action.test(name) || clauseAction.test(name) || orderStart.test(words);
}

/** Dotted watch references from Omega, Tissot and Longines. Whole fields only. They look like nothing private in any field. */
const dottedCode = /^(?:\d{3}(?:\.\d\d){4}\.\d{3}|[A-Z]\d{3}\.\d{3}\.\d\d\.\d{3}\.\d\d|L\d\.\d{3}\.\d\.\d\d\.\d)$/;
/**
 * What the reference field of a watch takes besides: older Omega references ("3570.50.00"), seven digits that no local
 * phone number has ("0607200"), one or two letters with at most eight digits in a row ("H69439931", "AB0138211B1P1"),
 * Blancpain ("5000-1110-B52A") and Audemars Piguet ("15500ST.OO.1220ST.01"). In a name these could be a personal number.
 */
const referenceCodes = [dottedCode.source, String.raw`^\d{4}\.\d\d\.\d\d$`, String.raw`^[01]\d{6}$`, String.raw`^(?!id|dl|ss)(?!.*\d{9})[a-z]{1,2}\d[a-z\d]{3,14}$`,
  String.raw`^\d{4}-\d{4}-[a-z]\d\d[a-z]$`, String.raw`^\d{5}[a-z]{2}\.[a-z]{2}\.[a-z]?\d{3,4}[a-z]{2}\.\d\d$`];
export const watchCode = new RegExp(referenceCodes.join("|"), "i");

function check(fields: string[], isCredit = false) {
  const raw = tidy(fields.join(" "));
  const plain = fold(raw);
  const plainWords = plain.replace(/[^\p{L}\d]+/gu, " ").trim();
  const code = fields.length > 1 ? watchCode : dottedCode;
  const bareYear = /^(?:19|20)\d\d$/;
  const withoutRefsFields = fields.map((field) => code.test(field) ? "reference" : field);
  const forWeb = isCredit ? fold(tidy(maskShopDomain(fields[0]!))) : fold(tidy(withoutRefsFields.join(" ")));
  const webWords = forWeb.replace(/[^\p{L}\d]+/gu, " ").trim();
  if (hasContact(forWeb, webWords)) return "has an email or web address";
  const numberJoined = fold(tidy(withoutRefsFields.map((field) => fields.length > 1 && bareYear.test(field.trim()) ? "year" : field).join(" ")));
  const stripCreditNumber = (value: string) => isCredit ? value.replace(ccLicense, "cc").replace(isoDate, "date") : value;
  const forNumber = stripCreditNumber(numberJoined);
  if (withoutRefsFields.some((field) => hasNumber(stripCreditNumber(fold(tidy(field))))) || hasNumber(forNumber)) return "looks like a phone, card or social security number";
  if (hasAddress(plain, plainWords, raw)) return "looks like an address";
  if (hasPersonalDetail(plain, plainWords, isCredit)) return "looks like a personal detail";
  if (hasInstruction(plain, plainWords, isCredit)) return "reads like an instruction";
}

/** Every step that combines fields checks them together, including across boundaries. A reference counts as one only beside a maker or a model. */
export function problemWith(...fields: string[]) {
  return check(fields);
}

const shopDomain = /(?:^|(?<=[ (]))(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)?[A-Za-z0-9][A-Za-z0-9-]*[A-Za-z0-9](?:\.(?:co|com|org|net|ac|gov|ne|or)\.[A-Za-z]{2}|\.[A-Za-z]{2,12})(?=\)?\.?(?:,? (?:Inc\.?|Ltd\.?|LLC))?$)/;
function maskShopDomain(value: string): string {
  if (/@|:\/\/|www\./i.test(value) || /(?:^|[^a-z])at(?:[^a-z]|$)/i.test(value)) return value;
  return value.replace(shopDomain, "shop");
}

const visible = z.string().trim().regex(/^\P{C}*$/u, "has invisible characters");
/** Credit and shop names stay as their owner wrote them, "©" included. Only spaces around them go. */
export const credit = (max: number) => visible.min(1).max(max).refine((value) => !check([value], true), "has something private in it");

export const text = (max: number) => visible.transform(tidy)
  .pipe(z.string().min(1).max(max).regex(/[\p{L}\p{N}]/u, "has no letters or digits").superRefine((name, context) => {
    const problem = problemWith(name);
    if (problem) context.addIssue({ code: "custom", message: problem });
  }));

// The shape of a catalogue name: a few words made of letters, digits and the marks products use.
// Pieces may have a decimal ("H2.0", "13.6-inch", "ID.4"). A word may be initials ("G.Skill", "A.P.C.").
const piece = String.raw`[\p{L}\p{M}\d]+(?:\.\d+[\p{L}\d]*)?`;
const word = new RegExp(String.raw`^(?:${piece}(?:[-/'+]${piece})*[+.!%-]?|(?:\p{Lu}\.)+\p{L}*|(?:\p{Ll}\.){3}|'\d{2}|\d{1,2}:\d{2}|[&/-])$`, "u");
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
