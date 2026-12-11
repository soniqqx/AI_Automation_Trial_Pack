import fs from "node:fs";
import path from "node:path";
import type { GeneratedBriefResult } from "../ai/index.js";
import { toSalesCategory } from "../parsers/normalizers.js";
import type { NormalizedOrderLine, SalesBriefPayload } from "../types/sales.js";

const UTF8_BOM = "\uFEFF";

/**
 * Renders a concise, 30-second manager Morning Sales Brief in Markdown:
 * - Header & brief metadata
 * - 5 Thai bullets
 * - 1 Watch-out callout
 * - Compact footer pointing to the code-calculated metrics JSON and normalized CSV table
 */
export function renderBriefMarkdown(
  payload: SalesBriefPayload,
  brief: GeneratedBriefResult
): string {
  const { comparison } = payload;
  const sourceLabel =
    brief.source === "gemini"
      ? `Gemini (\`${brief.model}\`)`
      : "Fallback Template (code)";

  const lines: string[] = [
    `# สรุปยอดขายประจำวัน — ${payload.targetDate}`,
    "",
    `> เทียบกับวันที่ \`${comparison.previousDate}\` · สรุปโดย: ${sourceLabel} · ตรวจตัวเลขแล้ว ${brief.verification.checkedNumberCount} จุด (${brief.verification.valid ? "ผ่าน 100%" : "พบข้อผิดพลาด"})`,
    "",
  ];

  if (brief.fallbackReason) {
    lines.push(`> หมายเหตุ: ${brief.fallbackReason}`, "");
  }

  lines.push("## สรุปสำคัญ 5 ข้อ", "");
  for (const bullet of brief.content.bullets) {
    lines.push(`- ${bullet}`);
  }

  lines.push(
    "",
    "## ⚠️ ข้อควรระวัง",
    "",
    `> ${brief.content.watchOut}`,
    "",
    "---",
    "",
    `_ตัวเลขทุกตัวคำนวณจากโค้ดทั้งหมด — ดูรายละเอียดตัวเลขและหลักฐานการตรวจสอบได้ที่ \`metrics-${payload.targetDate}.json\` และตารางรวมข้อมูลที่ทำความสะอาดแล้วที่ \`normalized-orders.csv\`_`,
    ""
  );

  return lines.join("\n");
}

/** Builds the standard Markdown brief output path: `<outputDir>/brief-<targetDate>.md`. */
export function getBriefOutputFilePath(
  outputDir: string,
  targetDate: string
): string {
  return path.join(outputDir, `brief-${targetDate}.md`);
}

/** Builds the JSON Source-of-Truth metrics output path: `<outputDir>/metrics-<targetDate>.json`. */
export function getMetricsOutputFilePath(
  outputDir: string,
  targetDate: string
): string {
  return path.join(outputDir, `metrics-${targetDate}.json`);
}

/** Builds the Excel-ready unified CSV table output path: `<outputDir>/normalized-orders.csv`. */
export function getNormalizedOrdersOutputFilePath(outputDir: string): string {
  return path.join(outputDir, "normalized-orders.csv");
}

/** Ensures outputDir exists and writes the concise Markdown brief to `brief-<targetDate>.md`. */
export function writeBriefMarkdownReport(
  outputDir: string,
  payload: SalesBriefPayload,
  brief: GeneratedBriefResult
): { filePath: string; markdown: string } {
  fs.mkdirSync(outputDir, { recursive: true });
  const filePath = getBriefOutputFilePath(outputDir, payload.targetDate);
  const markdown = renderBriefMarkdown(payload, brief);
  fs.writeFileSync(filePath, markdown, "utf8");
  return { filePath, markdown };
}

/**
 * Writes the complete code-calculated metrics and Number Guard verification trace
 * to `metrics-<targetDate>.json` as an auditable Source of Truth.
 */
export function writeMetricsJsonReport(
  outputDir: string,
  payload: SalesBriefPayload,
  brief: GeneratedBriefResult
): { filePath: string; json: string } {
  fs.mkdirSync(outputDir, { recursive: true });
  const filePath = getMetricsOutputFilePath(outputDir, payload.targetDate);
  const document = {
    targetDate: payload.targetDate,
    previousDate: payload.comparison.previousDate,
    metrics: payload.metrics,
    comparison: payload.comparison,
    dataQuality: payload.dataQuality,
    briefAudit: {
      source: brief.source,
      model: brief.model,
      attempts: brief.attempts,
      fallbackReason: brief.fallbackReason ?? null,
      verification: brief.verification,
    },
  };
  const json = `${JSON.stringify(document, null, 2)}\n`;
  fs.writeFileSync(filePath, json, "utf8");
  return { filePath, json };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const NORMALIZED_CSV_HEADERS = [
  "platform",
  "order_id",
  "order_date",
  "order_timestamp",
  "status",
  "sales_category",
  "raw_status",
  "sku",
  "raw_sku",
  "product_name",
  "quantity",
  "unit_price_thb",
  "line_total_thb",
] as const;

/**
 * Renders the unified clean NormalizedOrderLine[] table as an Excel-compatible UTF-8 CSV
 * (with leading UTF-8 BOM so Thai characters display cleanly when double-clicked in Excel).
 */
export function renderNormalizedOrdersCsv(
  lines: readonly NormalizedOrderLine[]
): string {
  const rows: string[] = [NORMALIZED_CSV_HEADERS.join(",")];

  for (const line of lines) {
    rows.push(
      [
        line.platform,
        line.orderId,
        line.orderDate,
        line.orderTimestamp,
        line.status,
        toSalesCategory(line.status),
        line.rawStatus,
        line.sku,
        line.rawSku,
        line.productName,
        line.quantity,
        line.unitPriceThb,
        line.lineTotalThb,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }

  return `${UTF8_BOM}${rows.join("\r\n")}\r\n`;
}

/** Writes the unified clean order table to `normalized-orders.csv` (UTF-8 with BOM for Excel). */
export function writeNormalizedOrdersCsv(
  outputDir: string,
  lines: readonly NormalizedOrderLine[]
): { filePath: string; rowCount: number } {
  fs.mkdirSync(outputDir, { recursive: true });
  const filePath = getNormalizedOrdersOutputFilePath(outputDir);
  const csv = renderNormalizedOrdersCsv(lines);
  fs.writeFileSync(filePath, csv, "utf8");
  return { filePath, rowCount: lines.length };
}
