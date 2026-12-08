import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type CliLogger,
  parseCliArgs,
  runDatasetValidation,
} from "../src/index.js";

function createCaptureLogger(): {
  logger: CliLogger;
  logs: string[];
  warns: string[];
  errors: string[];
} {
  const logs: string[] = [];
  const warns: string[] = [];
  const errors: string[] = [];
  return {
    logs,
    warns,
    errors,
    logger: {
      log: (msg) => logs.push(msg),
      warn: (msg) => warns.push(msg),
      error: (msg) => errors.push(msg),
    },
  };
}

describe("CLI argument parsing", () => {
  it("uses default options when no flags are provided", () => {
    const opts = parseCliArgs([]);
    expect(opts.targetDate).toBe("2026-12-07");
    expect(opts.sendLark).toBe(false);
    expect(opts.strictHeaders).toBe(false);
  });

  it("parses custom --date, --data-dir, --strict-headers, and --send-lark flags", () => {
    const opts = parseCliArgs([
      "--date",
      "2026-12-06",
      "--data-dir",
      "./custom-data",
      "--strict-headers",
      "--send-lark",
    ]);
    expect(opts.targetDate).toBe("2026-12-06");
    expect(opts.dataDir).toBe("./custom-data");
    expect(opts.strictHeaders).toBe(true);
    expect(opts.sendLark).toBe(true);
  });
});

describe("CLI dataset validation integration", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-validation-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns exitCode 0 and lists all 4 detected datasets for the real data/ directory", () => {
    const capture = createCaptureLogger();
    const opts = parseCliArgs(["--data-dir", path.resolve(process.cwd(), "data")]);

    const { exitCode, detection } = runDatasetValidation(opts, capture.logger);

    expect(exitCode).toBe(0);
    expect(detection.valid).toBe(true);
    expect(capture.errors).toEqual([]);
    expect(capture.logs.some((l) => l.includes("shopee_orders.csv"))).toBe(true);
    expect(capture.logs.some((l) => l.includes("tiktok_orders.csv"))).toBe(true);
  });

  it("returns exitCode 1 and logs actionable errors when a non-CSV file is placed in dataDir", () => {
    fs.writeFileSync(path.join(tmpDir, "wrong.xlsx"), "not a csv", "utf8");

    const capture = createCaptureLogger();
    const opts = parseCliArgs(["--data-dir", tmpDir]);

    const { exitCode, detection } = runDatasetValidation(opts, capture.logger);

    expect(exitCode).toBe(1);
    expect(detection.valid).toBe(false);
    expect(
      capture.errors.some((e) => e.includes("INVALID_FILE:INVALID_EXTENSION"))
    ).toBe(true);
  });
});
