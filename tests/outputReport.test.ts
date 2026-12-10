import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateMorningBrief } from "../src/ai/index.js";
import { buildSalesBriefPayload } from "../src/metrics/index.js";
import {
  getBriefOutputFilePath,
  renderBriefMarkdown,
  writeBriefMarkdownReport,
} from "../src/output/markdownReport.js";
import { loadSalesData } from "../src/parsers/index.js";

const REAL_DATA_DIR = path.resolve(process.cwd(), "data");

describe("Markdown Morning Brief report generator", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "markdown-report-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("renders 5 Thai bullets, 1 watch-out, code-calculated Core + Supporting tables, and Number Guard trace", async () => {
    const loaded = loadSalesData(REAL_DATA_DIR);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const payload = buildSalesBriefPayload(
      loaded.lines,
      loaded.dataQuality,
      "2026-12-07"
    );
    const brief = await generateMorningBrief(payload, { disableAi: true });

    const markdown = renderBriefMarkdown(payload, brief);

    // Manager top section
    expect(markdown).toContain("# สรุปยอดขายประจำวัน (Morning Sales Brief) — 2026-12-07");
    expect(markdown).toContain("## สรุปสำคัญ 5 ข้อ");
    expect(markdown).toContain("## ⚠️ ข้อควรระวัง");

    // All 5 bullets and watch-out appear verbatim
    for (const bullet of brief.content.bullets) {
      expect(markdown).toContain(`- ${bullet}`);
    }
    expect(markdown).toContain(`> ${brief.content.watchOut}`);

    // Code-calculated reference tables
    expect(markdown).toContain("## ตัวเลขที่คำนวณจากโค้ด (Source of Truth)");
    expect(markdown).toContain("### 1. ตัวเลขหลักตามนิยามโจทย์ (Core Metrics)");
    expect(markdown).toContain("฿220,970");
    expect(markdown).toContain("+7.71%");
    expect(markdown).toContain("฿1,463.38");
    expect(markdown).toContain("### 2. สินค้าขายดี 5 อันดับแรก");
    expect(markdown).toContain("`KN0005`");
    expect(markdown).toContain("### 3. ตัวเลขประกอบรายแพลตฟอร์ม");
    expect(markdown).toContain("Lazada");
    expect(markdown).toContain("-40.66%");
    expect(markdown).toContain("Number Guard");
    expect(markdown).toContain("<details>");
  });

  it("writes output/brief-2026-12-07.md and creates missing output directories automatically", async () => {
    const loaded = loadSalesData(REAL_DATA_DIR);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const payload = buildSalesBriefPayload(
      loaded.lines,
      loaded.dataQuality,
      "2026-12-07"
    );
    const brief = await generateMorningBrief(payload, { disableAi: true });

    const nestedOutDir = path.join(tmpDir, "nested", "output");
    const expectedPath = getBriefOutputFilePath(nestedOutDir, "2026-12-07");
    const result = writeBriefMarkdownReport(nestedOutDir, payload, brief);

    expect(result.filePath).toBe(expectedPath);
    expect(fs.existsSync(expectedPath)).toBe(true);
    expect(fs.readFileSync(expectedPath, "utf8")).toBe(result.markdown);
  });
});
