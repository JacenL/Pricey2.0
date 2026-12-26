// Usage: node scripts/clean-report.mjs WORK_FOLDER < report > public-report
// Review reports are posted in public. This takes out folder names from the owner's Mac.
import { readFileSync } from "node:fs";

/** On a Mac, /var, /tmp and /etc are the same folders as /private/var, /private/tmp and /private/etc. */
const plain = (folder) => folder.replace(/\/+$/, "").replace(/^\/private(?=\/)/, "");
const literal = (text) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
/** The folder itself, with or without /private, but not a longer name that starts the same way. */
const folder = (path, after = "(?![\\w-])") => new RegExp(`(?:/private)?${literal(path)}${after}`, "g");

export function cleanReport(text, workFolder, homeFolder) {
  const work = plain(workFolder);
  const home = plain(homeFolder);
  if (!work || !home) throw new Error("The work folder and the home folder must be real folders");
  return text
    .replace(/file:\/\/(?=\/)/g, "")
    .replace(folder(`${work}/review`, "/"), () => "")
    .replace(folder(`${work}/review`), () => "this folder")
    .replace(folder(work), () => "the work folder")
    .replace(folder(home), () => "~");
}

if (import.meta.main) {
  const work = process.argv[2];
  if (!work || !process.env.HOME) {
    console.error("Usage: node scripts/clean-report.mjs WORK_FOLDER < report");
    process.exit(1);
  }
  process.stdout.write(cleanReport(readFileSync(0, "utf8"), work, process.env.HOME));
}
