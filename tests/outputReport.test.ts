import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateMorningBrief } from "../src/ai/index.js";
import { buildSalesBriefPayload } from "../src/metrics/index.js";
import {
  getBriefOutputFilePath,
  getMetricsOutputFilePath,
  getNormalizedOrdersOutputFilePath,
  renderBriefMarkdown,
  renderNormalizedOrdersCsv,
  writeBriefMarkdownReport,
  writeMetricsJsonReport,
  writeNormalizedOrdersCsv,
} from "../src/output/markdownReport.js";
import { loadSalesData } from "../src/parsers/index.js";

const REAL_DATA_DIR = path.resolve(process.cwd(), "data");

describe("Output report generators (Markdown brief, JSON metrics, Excel-ready CSV)", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "markdown-report-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("renders a clean 30-second manager Markdown brief with date, comparison date, 5 Thai bullets, and 1 watch-out", async () => {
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
    const lineCount = markdown.trim().split("\n").length;

    expect(markdown).toContain("# สรุปยอดขายประจำวัน — 2026-12-07");
    expect(markdown).toContain("เทียบกับวันที่ 2026-12-06");
    expect(markdown).toContain("## สรุปสำคัญ 5 ข้อ");
    expect(markdown).toContain("## ⚠️ ข้อควรระวัง");
    expect(markdown).not.toContain("Number Guard");
    expect(markdown).not.toContain("metrics-2026-12-07.json");
    expect(lineCount).toBeLessThanOrEqual(20);

    for (const bullet of brief.content.bullets) {
      expect(markdown).toContain(`- ${bullet}`);
    }
    expect(markdown).toContain(`> ${brief.content.watchOut}`);
  });

  it("writes brief-2026-12-07.md, metrics-2026-12-07.json, and UTF-8 BOM normalized-orders.csv", async () => {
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

    // 1. Markdown brief
    const mdResult = writeBriefMarkdownReport(nestedOutDir, payload, brief);
    expect(mdResult.filePath).toBe(
      getBriefOutputFilePath(nestedOutDir, "2026-12-07")
    );
    expect(fs.readFileSync(mdResult.filePath, "utf8")).toBe(mdResult.markdown);

    // 2. JSON metrics Source of Truth
    const jsonResult = writeMetricsJsonReport(nestedOutDir, payload, brief);
    expect(jsonResult.filePath).toBe(
      getMetricsOutputFilePath(nestedOutDir, "2026-12-07")
    );
    const parsedJson = JSON.parse(fs.readFileSync(jsonResult.filePath, "utf8"));
    expect(parsedJson.targetDate).toBe("2026-12-07");
    expect(parsedJson.metrics.salesThb).toBe(220970);
    expect(parsedJson.metrics.validOrders).toBe(151);
    expect(parsedJson.comparison.salesChangePct).toBe(7.71);
    expect(parsedJson.briefAudit.verification.valid).toBe(true);
    expect(parsedJson.briefAudit.verification.verifiedNumbers.length).toBeGreaterThan(20);

    // 3. Excel-ready normalized CSV (UTF-8 BOM + 650 clean rows)
    const csvResult = writeNormalizedOrdersCsv(nestedOutDir, loaded.lines);
    expect(csvResult.filePath).toBe(
      getNormalizedOrdersOutputFilePath(nestedOutDir)
    );
    expect(csvResult.rowCount).toBe(650);
    const rawCsv = fs.readFileSync(csvResult.filePath, "utf8");
    expect(rawCsv.startsWith("\uFEFFplatform,order_id,order_date,")).toBe(true);
    const csvLines = rawCsv.trim().split(/\r?\n/);
    expect(csvLines).toHaveLength(651); // 1 header + 650 normalized lines
  });

  it("properly escapes commas and quotes in normalized CSV output", () => {
    const csv = renderNormalizedOrdersCsv([
      {
        platform: "shopee",
        orderId: "SP1",
        orderDate: "2026-12-07",
        orderTimestamp: "2026-12-07 10:00",
        rawStatus: "Completed",
        status: "completed",
        rawSku: "KN-0005",
        sku: "KN0005",
        productName: 'Knife Set, "Pro" 5 pcs',
        quantity: 1,
        unitPriceThb: 1290,
        lineTotalThb: 1290,
      },
    ]);
    expect(csv).toContain('"Knife Set, ""Pro"" 5 pcs"');
  });
});
