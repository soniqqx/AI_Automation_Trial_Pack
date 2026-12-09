import fs from "node:fs";
import { parse } from "csv-parse/sync";
import type {
  NormalizedOrderLine,
  OrderStatus,
  Platform,
  ProductMaster,
} from "../types/sales.js";
import { validateCsvFile } from "./csvValidator.js";
import {
  type ExcelDateOrder,
  type ParsedOrderDate,
  normalizeOrderStatus,
  parsePlatformDate,
  parsePositiveInteger,
  parseThbAmount,
} from "./normalizers.js";
import {
  type HeaderSchemaVersion,
  type OrderCanonicalField,
  normalizeHeader,
  stripBom,
} from "./schemaRegistry.js";

export type RowValidationErrorCode =
  | "EMPTY_REQUIRED_FIELD"
  | "UNKNOWN_STATUS"
  | "INVALID_DATE"
  | "INVALID_NUMBER"
  | "NEGATIVE_VALUE"
  | "PRICE_MISMATCH";

export interface RowValidationIssue {
  /** Raw CSV column header where the error occurred */
  column: string;
  /** Canonical order field name */
  field: OrderCanonicalField;
  code: RowValidationErrorCode;
  rawValue: string;
  message: string;
}

export interface RejectedOrderRow {
  platform: Platform;
  fileName: string;
  /** 1-based CSV line number (header = 1, first data row = 2) */
  rowNumber: number;
  rawRow: Readonly<Record<string, string>>;
  issues: RowValidationIssue[];
}

export interface PlatformParseResult {
  platform: Platform;
  filePath: string;
  fileName: string;
  schemaVersion: string;
  rawRowCount: number;
  duplicateRowsRemoved: number;
  unknownSkuCount: number;
  /** Clean, validated order lines safe for metrics calculation (no null fields) */
  lines: NormalizedOrderLine[];
  /** Quarantined rows that failed row-level validation */
  rejectedRows: RejectedOrderRow[];
}

export interface ColumnErrorSummary {
  platform: Platform;
  fileName: string;
  column: string;
  field: OrderCanonicalField;
  affectedRowCount: number;
  rowNumbers: number[];
  codes: Partial<Record<RowValidationErrorCode, number>>;
  /** First error message observed for this column to make CLI diagnostics actionable */
  sampleMessage: string;
  /** First raw cell value that failed validation in this column */
  sampleRawValue: string;
}

/**
 * Aggregates rejected rows by platform and CSV column so the CLI can show
 * a concise report of which columns failed and how many records were affected.
 */
export function summarizeRejectedRows(
  rejectedRows: readonly RejectedOrderRow[]
): ColumnErrorSummary[] {
  const byKey = new Map<string, ColumnErrorSummary>();

  for (const rejected of rejectedRows) {
    for (const issue of rejected.issues) {
      const key = `${rejected.platform}|${rejected.fileName}|${issue.column}`;
      let summary = byKey.get(key);
      if (!summary) {
        summary = {
          platform: rejected.platform,
          fileName: rejected.fileName,
          column: issue.column,
          field: issue.field,
          affectedRowCount: 0,
          rowNumbers: [],
          codes: {},
          sampleMessage: issue.message,
          sampleRawValue: issue.rawValue,
        };
        byKey.set(key, summary);
      }

      if (!summary.rowNumbers.includes(rejected.rowNumber)) {
        summary.rowNumbers.push(rejected.rowNumber);
        summary.affectedRowCount++;
      }
      summary.codes[issue.code] = (summary.codes[issue.code] ?? 0) + 1;
    }
  }

  return [...byKey.values()].sort(
    (a, b) =>
      a.platform.localeCompare(b.platform) || a.column.localeCompare(b.column)
  );
}

/** Validates a CSV file if no matched schema was supplied, returning the active schema version. */
export function resolvePlatformSchema(
  filePath: string,
  platform: Platform,
  matchedSchema?: HeaderSchemaVersion
): HeaderSchemaVersion {
  if (matchedSchema) return matchedSchema;

  const validation = validateCsvFile(filePath, platform);
  if (!validation.valid || !validation.matchedSchema) {
    const reasons = validation.errors.map((e) => e.message).join("; ");
    throw new Error(`Invalid ${platform} CSV (${filePath}): ${reasons}`);
  }
  return validation.matchedSchema;
}

/** Reads a UTF-8 CSV file into normalized-header record objects. */
export function readCsvRecords(filePath: string): Record<string, string>[] {
  const rawText = stripBom(fs.readFileSync(filePath, "utf8"));
  return parse(rawText, {
    columns: (headers: string[]) => headers.map(normalizeHeader),
    skip_empty_lines: true,
    relax_column_count: false,
  }) as Record<string, string>[];
}

export function validateRequiredText(
  rawValue: string,
  column: string,
  field: OrderCanonicalField,
  issues: RowValidationIssue[]
): string | null {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    issues.push({
      column,
      field,
      code: "EMPTY_REQUIRED_FIELD",
      rawValue,
      message: `Required column "${column}" is empty.`,
    });
    return null;
  }
  return trimmed;
}

export function validateDateField(
  platform: Platform,
  rawValue: string,
  column: string,
  issues: RowValidationIssue[],
  excelDateOrder?: ExcelDateOrder
): ParsedOrderDate | null {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    issues.push({
      column,
      field: "orderTimestamp",
      code: "EMPTY_REQUIRED_FIELD",
      rawValue,
      message: `Required column "${column}" is empty.`,
    });
    return null;
  }

  try {
    return parsePlatformDate(platform, trimmed, { excelDateOrder });
  } catch (err) {
    issues.push({
      column,
      field: "orderTimestamp",
      code: "INVALID_DATE",
      rawValue,
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export function validateStatusField(
  platform: Platform,
  rawValue: string,
  column: string,
  issues: RowValidationIssue[]
): OrderStatus | null {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    issues.push({
      column,
      field: "rawStatus",
      code: "EMPTY_REQUIRED_FIELD",
      rawValue,
      message: `Required column "${column}" is empty.`,
    });
    return null;
  }

  try {
    return normalizeOrderStatus(platform, trimmed);
  } catch (err) {
    issues.push({
      column,
      field: "rawStatus",
      code: "UNKNOWN_STATUS",
      rawValue,
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export function validateThbAmountField(
  rawValue: string,
  column: string,
  field: OrderCanonicalField,
  issues: RowValidationIssue[]
): number | null {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    issues.push({
      column,
      field,
      code: "EMPTY_REQUIRED_FIELD",
      rawValue,
      message: `Required column "${column}" is empty.`,
    });
    return null;
  }

  const stripped = trimmed
    .replace(/฿/g, "")
    .replace(/thb/gi, "")
    .replace(/,/g, "")
    .replace(/\s+/g, "");

  if (/^-\d+(\.\d+)?$/.test(stripped)) {
    issues.push({
      column,
      field,
      code: "NEGATIVE_VALUE",
      rawValue,
      message: `Column "${column}" cannot be negative: "${rawValue}".`,
    });
    return null;
  }

  try {
    return parseThbAmount(trimmed);
  } catch (err) {
    issues.push({
      column,
      field,
      code: "INVALID_NUMBER",
      rawValue,
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

export function validatePositiveIntField(
  rawValue: string,
  column: string,
  field: OrderCanonicalField,
  issues: RowValidationIssue[]
): number | null {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    issues.push({
      column,
      field,
      code: "EMPTY_REQUIRED_FIELD",
      rawValue,
      message: `Required column "${column}" is empty.`,
    });
    return null;
  }

  const stripped = trimmed.replace(/,/g, "");
  if (/^-\d+(\.\d+)?$/.test(stripped)) {
    issues.push({
      column,
      field,
      code: "NEGATIVE_VALUE",
      rawValue,
      message: `Column "${column}" cannot be negative: "${rawValue}".`,
    });
    return null;
  }

  try {
    return parsePositiveInteger(trimmed);
  } catch (err) {
    issues.push({
      column,
      field,
      code: "INVALID_NUMBER",
      rawValue,
      message: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/** Resolves canonical product name from master catalog; tracks unknown SKUs gracefully. */
export function resolveProductName(
  normalizedSku: string,
  rawProductName: string,
  products: ReadonlyMap<string, ProductMaster>
): { productName: string; isUnknownSku: boolean } {
  const master = products.get(normalizedSku);
  if (master) {
    return { productName: master.productName, isUnknownSku: false };
  }
  return {
    productName: rawProductName.trim() || normalizedSku,
    isUnknownSku: true,
  };
}
