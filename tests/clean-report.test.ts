import { execSync } from "node:child_process";
import { describe, expect, it } from "vitest";

const work = "/var/folders/xx/abc/T/tmp.1a2B3c";
const home = "/Users/someone";
const clean = (text: string) =>
  execSync(`bash scripts/clean-report.sh ${work}`, { input: text, encoding: "utf8", env: { ...process.env, HOME: home } });

describe("clean-report", () => {
  it.each([
    [`[a.ts](file://${work}/review/src/a.ts)`, "[a.ts](src/a.ts)"],
    [`in /private${work}/review/src/a.ts:3`, "in src/a.ts:3"],
    [`Folder: ${work}/review`, "Folder: this folder"],
    [`Private folder: /private${work}/review.`, "Private folder: this folder."],
    [`Report: ${work}/report.md`, "Report: the work folder/report.md"],
    [`\`${home}\` "${home}" [${home}] ${home}: line 1`, '`~` "~" [~] ~: line 1'],
    [`${home}/orca/x`, "~/orca/x"],
  ])("cleans %j", (from, to) => {
    expect(clean(from)).toBe(to);
  });

  it("leaves other text alone, including text that only looks like the folder", () => {
    const text = "Use `s#a#b#g` & \\n in /var/folders/xx/abc/T/tmpX1a2B3c\nVERDICT: pass\n";
    expect(clean(text)).toBe(text);
  });
});
