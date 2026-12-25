import { execSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// Through the shell: Node cannot search PATH itself in the agents' sandbox.
const files = execSync("git -c core.quotePath=off ls-files --cached --others --exclude-standard", { encoding: "utf8" })
  .split("\n")
  .filter(Boolean);

describe("files in this public repo", () => {
  it("has files to check", () => {
    expect(files).toContain("SPEC.md");
  });

  it("keeps photos out, except drawn artwork in public/art/", () => {
    const pictures = files.filter((f) => /\.(jpe?g|png|webp|gif|avif|heic|heif|tiff?|bmp|dng|mov|mp4)$/i.test(f));
    expect(pictures.filter((f) => !f.startsWith("public/art/"))).toEqual([]);
  });

  it("keeps secrets and private folders out", () => {
    const secret = files.filter((f) => /(^|\/)\.env(\.|$)/.test(f) && !f.endsWith(".env.example"));
    const personal = files.filter((f) => /^(private|notes)\//.test(f) || f === "lead-setup.md");
    expect([...secret, ...personal]).toEqual([]);
  });

  it("has no CLAUDE.md, which would hide AGENTS.md from Claude Code", () => {
    expect(files.filter((f) => /(^|\/)CLAUDE(\.local)?\.md$/.test(f))).toEqual([]);
  });
});
