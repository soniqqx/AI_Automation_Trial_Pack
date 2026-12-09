import path from "node:path";
import type { NormalizedOrderLine, ProductMaster } from "../types/sales.js";
import { normalizeSku, roundThb } from "./normalizers.js";
import {
  type PlatformParseResult,
  type RejectedOrderRow,
  type RowValidationIssue,
  readCsvRecords,
  resolvePlatformSchema,
  resolveProductName,
  validateDateField,
  validatePositiveIntField,
  validateRequiredText,
  validateStatusField,
  validateThbAmountField,
} from "./rowValidation.js";
import {
  type HeaderSchemaVersion,
  buildFieldToHeaderMap,
} from "./schemaRegistry.js";

/**
 * Parses and normalizes TikTok Shop order CSV rows.
 * - Converts Buddhist Era (พ.ศ.) dates to CE ISO dates
 * - Parses Thai Baht currency strings (e.g. "฿1,180.00")
 * - Derives unitPriceThb = roundThb(lineTotalThb / quantity) while keeping lineTotalThb as source of truth
 * - Quarantines invalid rows cleanly without mutating valid NormalizedOrderLine entries
 */
export function parseTiktokOrders(
  filePath: string,
  products: ReadonlyMap<string, ProductMaster>,
  matchedSchema?: HeaderSchemaVersion
): PlatformParseResult {
  const schema = resolvePlatformSchema(filePath, "tiktok", matchedSchema);
  const fieldToHeader = buildFieldToHeaderMap(schema);
  const fileName = path.basename(filePath);

  const orderIdCol = fieldToHeader.orderId;
  const dateCol = fieldToHeader.orderTimestamp;
  const statusCol = fieldToHeader.rawStatus;
  const skuCol = fieldToHeader.rawSku;
  const nameCol = fieldToHeader.productName;
  const qtyCol = fieldToHeader.quantity;
  const totalCol = fieldToHeader.lineTotalThb;

  if (
    !orderIdCol ||
    !dateCol ||
    !statusCol ||
    !skuCol ||
    !nameCol ||
    !qtyCol ||
    !totalCol
  ) {
    throw new Error(
      `TikTok schema "${schema.version}" is missing required field mappings.`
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
      "tiktok",
      row[dateCol] ?? "",
      dateCol,
      issues
    );
    const rawStatusValue = (row[statusCol] ?? "").trim();
    const status = validateStatusField(
      "tiktok",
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

    const quantity = validatePositiveIntField(
      row[qtyCol] ?? "",
      qtyCol,
      "quantity",
      issues
    );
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
      quantity === null ||
      lineTotalThb === null
    ) {
      rejectedRows.push({
        platform: "tiktok",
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
      platform: "tiktok",
      orderId,
      orderDate: parsedDate.orderDate,
      orderTimestamp: parsedDate.orderTimestamp,
      rawStatus: rawStatusValue,
      status,
      rawSku: rawSkuValue,
      sku,
      productName,
      quantity,
      unitPriceThb: roundThb(lineTotalThb / quantity),
      lineTotalThb,
    });
  }

  return {
    platform: "tiktok",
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
