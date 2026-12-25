import { execSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { cleanReport } from "../scripts/clean-report.mjs";

const work = "/var/folders/xx/abc/T/tmp.1a2B3c";
const home = "/Users/someone";
const clean = (text: string, from = work, user = home) => cleanReport(text, from, user);

describe("cleanReport", () => {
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

  it.each([`/private${work}`, `${work}/`, `/private${work}//`])("accepts the work folder written as %j", (from) => {
    expect(clean(`${work}/review/a.ts and /private${work}/review/b.ts`, from)).toBe("a.ts and b.ts");
  });

  it("does not touch longer names that start the same way", () => {
    const text = `/Users/someone-else/x /Users/someone2/x ${work}4d/x`;
    expect(clean(text)).toBe(text);
  });

  it.each(["/tmp/a#b", "/tmp/a&b", "/tmp/a$&b", "/tmp/a (b)", "/tmp/a+[b]"])("handles special characters in %j", (from) => {
    expect(clean(`see /private${from}/review/a.ts in ${from}`, from)).toBe("see a.ts in the work folder");
  });

  it("leaves other text alone, including text that only looks like the folder", () => {
    const text = "Do not allow `file://` links. Use `s#a#b#g` & \\n $& in /var/folders/xx/abc/T/tmpX1a2B3c\nVERDICT: pass\n";
    expect(clean(text)).toBe(text);
  });

  it("refuses an empty folder, which would match everything", () => {
    expect(() => clean("x", "/")).toThrow();
    expect(() => clean("x", work, "")).toThrow();
  });

  it("works as a command", () => {
    const out = execSync(`node scripts/clean-report.mjs ${work}`, { input: `${home}/a ${work}/review/b`, encoding: "utf8", env: { ...process.env, HOME: home } });
    expect(out).toBe("~/a b");
  });
});
