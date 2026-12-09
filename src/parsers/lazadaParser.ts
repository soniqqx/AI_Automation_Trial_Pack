import path from "node:path";
import type { NormalizedOrderLine, ProductMaster } from "../types/sales.js";
import { type ExcelDateOrder, normalizeSku } from "./normalizers.js";
import {
  type PlatformParseResult,
  type RejectedOrderRow,
  type RowValidationIssue,
  readCsvRecords,
  resolvePlatformSchema,
  resolveProductName,
  validateDateField,
  validateRequiredText,
  validateStatusField,
  validateThbAmountField,
} from "./rowValidation.js";
import {
  type HeaderSchemaVersion,
  buildFieldToHeaderMap,
} from "./schemaRegistry.js";

/**
 * Parses and normalizes Lazada order CSV rows.
 * - Lazada exports 1 row per unit (buying 2 items produces 2 rows), so rows are NOT deduplicated
 * - Sets quantity = 1 and unitPriceThb = lineTotalThb (paidPrice)
 * - Quarantines invalid rows cleanly without mutating valid NormalizedOrderLine entries
 */
export function parseLazadaOrders(
  filePath: string,
  products: ReadonlyMap<string, ProductMaster>,
  matchedSchema?: HeaderSchemaVersion,
  options: { excelDateOrder?: ExcelDateOrder } = {}
): PlatformParseResult {
  const schema = resolvePlatformSchema(filePath, "lazada", matchedSchema);
  const fieldToHeader = buildFieldToHeaderMap(schema);
  const fileName = path.basename(filePath);

  const orderIdCol = fieldToHeader.orderId;
  const dateCol = fieldToHeader.orderTimestamp;
  const statusCol = fieldToHeader.rawStatus;
  const skuCol = fieldToHeader.rawSku;
  const nameCol = fieldToHeader.productName;
  const totalCol = fieldToHeader.lineTotalThb;

  if (
    !orderIdCol ||
    !dateCol ||
    !statusCol ||
    !skuCol ||
    !nameCol ||
    !totalCol
  ) {
    throw new Error(
      `Lazada schema "${schema.version}" is missing required field mappings.`
    );
  }

  const rows = readCsvRecords(filePath);
  let unknownSkuCount = 0;
  const lines: NormalizedOrderLine[] = [];
  const rejectedRows: RejectedOrderRow[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const rowNumber = i + 2;
    const issues: RowValidationIssue[] = [];

    const orderId = validateRequiredText(
      row[orderIdCol] ?? "",
      orderIdCol,
      "orderId",
      issues
    );
    const parsedDate = validateDateField(
      "lazada",
      row[dateCol] ?? "",
      dateCol,
      issues,
      options.excelDateOrder
    );
    const rawStatusValue = (row[statusCol] ?? "").trim();
    const status = validateStatusField(
      "lazada",
      row[statusCol] ?? "",
      statusCol,
      issues
    );
    const rawSkuValue = validateRequiredText(
      row[skuCol] ?? "",
      skuCol,
      "rawSku",
      issues
    );
    const sku = rawSkuValue ? normalizeSku(rawSkuValue) : "";
    if (rawSkuValue && !sku) {
      issues.push({
        column: skuCol,
        field: "rawSku",
        code: "EMPTY_REQUIRED_FIELD",
        rawValue: rawSkuValue,
        message: `Column "${skuCol}" contains no alphanumeric SKU characters.`,
      });
    }

    const lineTotalThb = validateThbAmountField(
      row[totalCol] ?? "",
      totalCol,
      "lineTotalThb",
      issues
    );

    if (
      issues.length > 0 ||
      !orderId ||
      !parsedDate ||
      !status ||
      !rawSkuValue ||
      !sku ||
      lineTotalThb === null
    ) {
      rejectedRows.push({
        platform: "lazada",
        fileName,
        rowNumber,
        rawRow: row,
        issues,
      });
      continue;
    }

    const { productName, isUnknownSku } = resolveProductName(
      sku,
      row[nameCol] ?? "",
      products
    );
    if (isUnknownSku) unknownSkuCount++;

    lines.push({
      platform: "lazada",
      orderId,
      orderDate: parsedDate.orderDate,
      orderTimestamp: parsedDate.orderTimestamp,
      rawStatus: rawStatusValue,
      status,
      rawSku: rawSkuValue,
      sku,
      productName,
      quantity: 1,
      unitPriceThb: lineTotalThb,
      lineTotalThb,
    });
  }

  return {
    platform: "lazada",
    filePath,
    fileName,
    schemaVersion: schema.version,
    rawRowCount: rows.length,
    duplicateRowsRemoved: 0,
    unknownSkuCount,
    lines,
    rejectedRows,
  };
}
