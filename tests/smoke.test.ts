import { describe, expect, it } from "vitest";
import { parseCliArgs } from "../src/index.js";

describe("CLI argument parsing", () => {
  it("uses default target date 2026-12-07 when no flags are provided", () => {
    const opts = parseCliArgs([]);
    expect(opts.targetDate).toBe("2026-12-07");
    expect(opts.sendLark).toBe(false);
  });

  it("parses custom --date and --send-lark flags", () => {
    const opts = parseCliArgs(["--date", "2026-12-06", "--send-lark"]);
    expect(opts.targetDate).toBe("2026-12-06");
    expect(opts.sendLark).toBe(true);
  });
});
