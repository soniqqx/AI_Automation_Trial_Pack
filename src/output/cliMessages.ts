import path from "node:path";
import type { GeneratedBriefResult } from "../ai/index.js";
import type { DatasetDetectionError } from "../parsers/datasetDetector.js";
import type {
  ColumnErrorSummary,
  PlatformParseResult,
  RowValidationErrorCode,
} from "../parsers/rowValidation.js";
import type { DatasetType } from "../parsers/schemaRegistry.js";
import type { SalesBriefPayload } from "../types/sales.js";

const DATASET_LABELS: Readonly<Record<DatasetType, string>> = {
  shopee: "Shopee",
  lazada: "Lazada",
  tiktok: "TikTok Shop",
  products: "รายการสินค้าหลัก (products.csv)",
};

export function getDatasetLabel(dataset: DatasetType): string {
  return DATASET_LABELS[dataset];
}

function fileNameFromPath(filePath?: string): string {
  return filePath ? path.basename(filePath) : "(ไม่ทราบชื่อไฟล์)";
}

/** Formats a single dataset detection error into plain Thai + actionable fix hint. */
export function formatDatasetError(err: DatasetDetectionError): {
  problem: string;
  fix: string;
} {
  const fileName = fileNameFromPath(err.filePath);
  const label = err.dataset ? getDatasetLabel(err.dataset) : "";

  switch (err.code) {
    case "DIRECTORY_NOT_FOUND":
      return {
        problem: `ไม่พบโฟลเดอร์ข้อมูล (${err.message.replace(/^Data directory not found:\s*/i, "")})`,
        fix: "ตรวจสอบชื่อโฟลเดอร์ หรือระบุใหม่ด้วยคำสั่ง: npm run brief -- --data-dir <path>",
      };
    case "NOT_A_DIRECTORY":
      return {
        problem: "พาธที่ระบุไม่ใช่โฟลเดอร์",
        fix: "กรุณาระบุเป็นโฟลเดอร์ที่เก็บไฟล์ CSV ทั้ง 4 ไฟล์",
      };
    case "MISSING_DATASET":
      return {
        problem: `ไม่พบไฟล์ข้อมูลของ ${label}`,
        fix: "กรุณาวางไฟล์ CSV ให้ครบ 4 ไฟล์ (Shopee, Lazada, TikTok Shop และ products.csv)",
      };
    case "DUPLICATE_DATASET":
      return {
        problem: `พบไฟล์ข้อมูลของ ${label} มากกว่า 1 ไฟล์ในโฟลเดอร์เดียวกัน`,
        fix: "เก็บไว้เฉพาะ 1 ไฟล์ต่อแพลตฟอร์ม เพื่อป้องกันการนับยอดขายซ้ำ",
      };
    case "AMBIGUOUS_DATASET":
      return {
        problem: `ไฟล์ "${fileName}" มีชื่อคอลัมน์ซ้ำซ้อนกับหลายแพลตฟอร์ม`,
        fix: "ตรวจสอบว่าไม่ได้นำข้อมูลหลายแพลตฟอร์มมารวมไว้ในไฟล์เดียวกัน",
      };
    case "UNRECOGNIZED_DATASET":
      return {
        problem: `ไม่รู้จักรูปแบบไฟล์ "${fileName}" (ชื่อคอลัมน์ไม่ตรงกับ Shopee, Lazada, TikTok หรือ Products)`,
        fix: "ตรวจสอบว่าไม่ได้ลบ/แก้ชื่อคอลัมน์หัวตาราง หรือย้ายไฟล์ที่ไม่เกี่ยวข้องออกจากโฟลเดอร์",
      };
    case "INVALID_FILE":
      return formatInvalidFileCause(fileName, err.causeCode);
  }
}

function formatInvalidFileCause(
  fileName: string,
  causeCode: DatasetDetectionError["causeCode"]
): { problem: string; fix: string } {
  switch (causeCode) {
    case "INVALID_EXTENSION":
      return {
        problem: `ไฟล์ "${fileName}" ไม่ใช่ไฟล์ .csv (ระบบรับเฉพาะไฟล์ .csv)`,
        fix: "นำไฟล์นี้ออกจากโฟลเดอร์ หรือเปิดใน Excel แล้ว Save As เป็น \"CSV UTF-8 (.csv)\"",
      };
    case "EMPTY_FILE":
      return {
        problem: `ไฟล์ "${fileName}" เป็นไฟล์ว่าง ไม่มีข้อมูล`,
        fix: "กรุณา export ไฟล์ใหม่จากแพลตฟอร์ม",
      };
    case "BINARY_CONTENT":
      return {
        problem: `ไฟล์ "${fileName}" มีข้อมูลแบบ Excel/ไบนารี (อาจถูกเปลี่ยนนามสกุลเป็น .csv โดยตรง)`,
        fix: "เปิดใน Excel แล้วเลือก Save As → \"CSV UTF-8 (.csv)\" แทนการเปลี่ยนชื่อไฟล์",
      };
    case "INVALID_ENCODING":
      return {
        problem: `ไฟล์ "${fileName}" ไม่ใช่รหัสภาษา UTF-8`,
        fix: "เปิดใน Excel แล้วเลือก Save As → \"CSV UTF-8 (.csv)\"",
      };
    case "MALFORMED_CSV":
      return {
        problem: `ไฟล์ "${fileName}" มีโครงสร้าง CSV เสียหาย (จำนวนคอลัมน์ไม่เท่ากันหรือเครื่องหมายคำพูดไม่ครบ)`,
        fix: "กรุณา export ไฟล์ใหม่โดยไม่แก้ไขโครงสร้างคอลัมน์",
      };
    case "MISSING_HEADER_ROW":
      return {
        problem: `ไฟล์ "${fileName}" ไม่มีแถวหัวตาราง (Header)`,
        fix: "ตรวจสอบว่าแถวแรกของไฟล์เป็นชื่อคอลัมน์ครบถ้วน",
      };
    case "DUPLICATE_HEADERS":
      return {
        problem: `ไฟล์ "${fileName}" มีชื่อคอลัมน์ซ้ำกัน`,
        fix: "ลบหรือเปลี่ยนชื่อคอลัมน์ที่ซ้ำให้ไม่เหมือนกัน",
      };
    default:
      return {
        problem: `ไม่สามารถอ่านไฟล์ "${fileName}" ได้`,
        fix: "ตรวจสอบว่าไฟล์ไม่เสียหายและเป็นไฟล์ CSV UTF-8",
      };
  }
}

/** Returns true if any rejected column looks like an Excel-reformatted slash date. */
export function hasExcelDateIssue(
  summaries: readonly ColumnErrorSummary[]
): boolean {
  return summaries.some((s) =>
    s.sampleMessage.includes("Ambiguous slash date")
  );
}

/** Translates a column error summary into one short, plain-Thai explanation. */
export function describeColumnIssue(summary: ColumnErrorSummary): string {
  const sample = summary.sampleRawValue.trim();
  const primaryCode = Object.keys(summary.codes)[0] as
    | RowValidationErrorCode
    | undefined;

  if (summary.sampleMessage.includes("Ambiguous slash date")) {
    return `รูปแบบวันที่ถูกแปลงเป็น "/" (เช่น "${sample}") ซึ่งมักเกิดจากการเปิดแล้วกด Save ใน Excel`;
  }
  if (summary.sampleMessage.includes("Buddhist Era")) {
    return `วันที่ "${sample}" ไม่ใช่ปี พ.ศ. (ไฟล์ TikTok ต้องใช้ปี พ.ศ. เช่น 07/12/2569)`;
  }
  if (summary.sampleMessage.includes("Expected CE year")) {
    return `วันที่ "${sample}" เป็นปี พ.ศ. แต่แพลตฟอร์มนี้ต้องใช้ปี ค.ศ. (เช่น 2026)`;
  }

  switch (primaryCode) {
    case "EMPTY_REQUIRED_FIELD":
      return "พบค่าว่างในคอลัมน์ที่จำเป็นต้องมีข้อมูล";
    case "UNKNOWN_STATUS":
      return `ไม่รู้จักสถานะออเดอร์ "${sample}"`;
    case "INVALID_DATE":
      return `รูปแบบวันที่ไม่ถูกต้อง (เช่น "${sample}")`;
    case "INVALID_NUMBER":
      return `ค่าไม่ใช่ตัวเลขที่ถูกต้อง (เช่น "${sample}")`;
    case "NEGATIVE_VALUE":
      return `ค่าติดลบไม่ได้ (เช่น "${sample}")`;
    case "PRICE_MISMATCH":
      return `ยอดรวมไม่ตรงกับ จำนวน × ราคาต่อชิ้น (พบค่า "${sample}")`;
    default:
      return summary.sampleMessage;
  }
}

/** Formats row numbers cleanly, showing up to 5 examples. */
export function formatRowPreview(rowNumbers: readonly number[]): string {
  if (rowNumbers.length === 1) {
    return `แถวที่ ${rowNumbers[0]}`;
  }
  if (rowNumbers.length <= 5) {
    return `แถวที่ ${rowNumbers.join(", ")}`;
  }
  return `เช่น แถวที่ ${rowNumbers.slice(0, 5).join(", ")}, ...`;
}

/** Formats the actionable fix steps when an entire platform has 0 valid rows. */
export function formatFullPlatformAbortLines(
  fullyRejected: readonly PlatformParseResult[],
  isExcelDateError: boolean
): string[] {
  const platformList = fullyRejected
    .map((p) => `${getDatasetLabel(p.platform)} (${p.fileName})`)
    .join(", ");

  const lines = [
    "",
    `❌ หยุดการทำงาน: ข้อมูลของ ${platformList} ใช้ไม่ได้ทุกแถว (เหลือ 0 แถว)`,
    "",
    "วิธีแก้ไข:",
  ];

  if (isExcelDateError) {
    lines.push(
      "  1. (แนะนำ) ใช้ไฟล์ CSV ต้นฉบับที่ export จากแพลตฟอร์มโดยไม่เปิด Save ใน Excel",
      "  2. หรือรันใหม่โดยระบุรูปแบบวันที่จาก Excel ของเครื่องคุณ:",
      "     • เครื่องไทย / UK (วัน/เดือน/ปี):   npm run brief -- --excel-date-order dmy",
      "     • เครื่อง US / Mac (เดือน/วัน/ปี):   npm run brief -- --excel-date-order mdy"
    );
  } else {
    lines.push(
      "  • กรุณาตรวจสอบและแก้ไขข้อมูลในไฟล์ CSV ตามสาเหตุด้านบน แล้วลองรันใหม่อีกครั้ง"
    );
  }

  return lines;
}

function formatThb(amount: number): string {
  return `฿${amount.toLocaleString("en-US", {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedThb(delta: number): string {
  if (delta > 0) return `+${formatThb(delta)}`;
  if (delta < 0) return `-${formatThb(Math.abs(delta))}`;
  return formatThb(0);
}

function formatSignedPct(pct: number | null): string {
  if (pct === null) return "N/A";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

function formatSignedInt(value: number): string {
  return value > 0 ? `+${value}` : String(value);
}

/** Formats the calculated daily metrics payload for concise terminal display. */
export function formatMetricsSummaryLines(payload: SalesBriefPayload): string[] {
  const { metrics, comparison } = payload;
  const lines: string[] = [
    "",
    `Sales Metrics (${metrics.date} vs ${comparison.previousDate}):`,
    `  - Total Sales     : ${formatThb(metrics.salesThb)} (${formatSignedPct(comparison.salesChangePct)} / ${formatSignedThb(comparison.salesChangeThb)} vs ${formatThb(comparison.previousSalesThb)})`,
    `  - Valid Orders    : ${metrics.validOrders} (${formatSignedPct(comparison.ordersChangePct)} / ${formatSignedInt(comparison.ordersChange)} vs ${comparison.previousValidOrders})`,
    `  - AOV             : ${formatThb(metrics.aovThb)}`,
    `  - Cancelled / Ret : ${metrics.cancelledOrders} cancelled | ${metrics.returnedOrders} returned`,
    "  - Top 5 Products:",
  ];

  if (metrics.topProducts.length === 0) {
    lines.push("      (no valid sales on this date)");
  } else {
    for (const item of metrics.topProducts) {
      lines.push(
        `      #${item.rank} ${item.sku} ${item.productName}: ${formatThb(item.salesThb)} (${item.unitsSold} units)`
      );
    }
  }

  return lines;
}

/** Formats the AI (or fallback template) Thai morning brief for terminal display. */
export function formatBriefSummaryLines(brief: GeneratedBriefResult): string[] {
  const sourceLabel =
    brief.source === "gemini"
      ? `Gemini (${brief.model}, attempt ${brief.attempts})`
      : "Fallback Template (deterministic code)";

  const lines: string[] = [
    "",
    `Thai Morning Brief [${sourceLabel} | Numbers verified: ${brief.verification.checkedNumberCount} token(s)]:`,
  ];

  if (brief.fallbackReason) {
    lines.push(`  ⚠️  ${brief.fallbackReason}`);
  }

  for (const bullet of brief.content.bullets) {
    lines.push(`  • ${bullet}`);
  }
  lines.push(`  ⚠️ ข้อควรระวัง: ${brief.content.watchOut}`);

  return lines;
}
