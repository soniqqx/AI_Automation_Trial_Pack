import path from "node:path";
import type { NormalizedOrderLine, ProductMaster } from "../types/sales.js";
import {
  type ExcelDateOrder,
  normalizeSku,
  roundThb,
} from "./normalizers.js";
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

function buildExactRowFingerprint(row: Readonly<Record<string, string>>): string {
  return Object.keys(row)
    .sort()
    .map((key) => `${key}=${row[key] ?? ""}`)
    .join("\u001F");
}

/**
 * Parses and normalizes Shopee order CSV rows.
 * - Removes exact duplicate rows caused by Shopee export bugs
 * - Cross-checks Quantity * Deal Price === Product Subtotal when Deal Price is present
 * - Quarantines invalid rows without mutating valid NormalizedOrderLine entries
 */
export function parseShopeeOrders(
  filePath: string,
  products: ReadonlyMap<string, ProductMaster>,
  matchedSchema?: HeaderSchemaVersion,
  options: { excelDateOrder?: ExcelDateOrder } = {}
): PlatformParseResult {
  const schema = resolvePlatformSchema(filePath, "shopee", matchedSchema);
  const fieldToHeader = buildFieldToHeaderMap(schema);
  const fileName = path.basename(filePath);

  const orderIdCol = fieldToHeader.orderId;
  const dateCol = fieldToHeader.orderTimestamp;
  const statusCol = fieldToHeader.rawStatus;
  const skuCol = fieldToHeader.rawSku;
  const nameCol = fieldToHeader.productName;
  const qtyCol = fieldToHeader.quantity;
  const unitPriceCol = fieldToHeader.unitPriceThb; // optional ("Deal Price")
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
      `Shopee schema "${schema.version}" is missing required field mappings.`
    );
  }

  const rows = readCsvRecords(filePath);
  const seenExactRows = new Set<string>();
  let duplicateRowsRemoved = 0;
  let unknownSkuCount = 0;

  const lines: NormalizedOrderLine[] = [];
  const rejectedRows: RejectedOrderRow[] = [];

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const rowNumber = i + 2;

    const fingerprint = buildExactRowFingerprint(row);
    if (seenExactRows.has(fingerprint)) {
      duplicateRowsRemoved++;
      continue;
    }
    seenExactRows.add(fingerprint);

    const issues: RowValidationIssue[] = [];

    const orderId = validateRequiredText(
      row[orderIdCol] ?? "",
      orderIdCol,
      "orderId",
      issues
    );
    const parsedDate = validateDateField(
      "shopee",
      row[dateCol] ?? "",
      dateCol,
      issues,
      options.excelDateOrder
    );
    const rawStatusValue = (row[statusCol] ?? "").trim();
    const status = validateStatusField(
      "shopee",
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

    let unitPriceThb: number | null = null;
    if (unitPriceCol && Object.prototype.hasOwnProperty.call(row, unitPriceCol)) {
      const rawUnitPrice = (row[unitPriceCol] ?? "").trim();
      if (rawUnitPrice.length > 0) {
        unitPriceThb = validateThbAmountField(
          rawUnitPrice,
          unitPriceCol,
          "unitPriceThb",
          issues
        );
      }
    }

    // Cross-check Quantity * Deal Price === Product Subtotal when all three are valid
    if (
      quantity !== null &&
      unitPriceThb !== null &&
      lineTotalThb !== null &&
      roundThb(quantity * unitPriceThb) !== roundThb(lineTotalThb)
    ) {
      issues.push({
        column: totalCol,
        field: "lineTotalThb",
        code: "PRICE_MISMATCH",
        rawValue: row[totalCol] ?? "",
        message: `Shopee subtotal mismatch: ${quantity} * ${unitPriceThb} = ${roundThb(quantity * unitPriceThb)}, but "${totalCol}" is ${lineTotalThb}.`,
      });
    }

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
        platform: "shopee",
        fileName,
        rowNumber,
        rawRow: row,
        issues,
      });
      continue;
    }

    const resolvedUnitPrice =
      unitPriceThb !== null ? unitPriceThb : roundThb(lineTotalThb / quantity);
    const { productName, isUnknownSku } = resolveProductName(
      sku,
      row[nameCol] ?? "",
      products
    );
    if (isUnknownSku) unknownSkuCount++;

    lines.push({
      platform: "shopee",
      orderId,
      orderDate: parsedDate.orderDate,
      orderTimestamp: parsedDate.orderTimestamp,
      rawStatus: rawStatusValue,
      status,
      rawSku: rawSkuValue,
      sku,
      productName,
      quantity,
      unitPriceThb: resolvedUnitPrice,
      lineTotalThb,
    });
  }

  return {
    platform: "shopee",
    filePath,
    fileName,
    schemaVersion: schema.version,
    rawRowCount: rows.length,
    duplicateRowsRemoved,
    unknownSkuCount,
    lines,
    rejectedRows,
  };
}
