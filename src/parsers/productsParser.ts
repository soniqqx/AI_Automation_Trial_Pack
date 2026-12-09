import fs from "node:fs";
import { parse } from "csv-parse/sync";
import type { ProductMaster } from "../types/sales.js";
import { validateCsvFile } from "./csvValidator.js";
import { normalizeSku, parseThbAmount } from "./normalizers.js";
import {
  type HeaderSchemaVersion,
  buildFieldToHeaderMap,
  normalizeHeader,
  stripBom,
} from "./schemaRegistry.js";

/**
 * Reads and parses the master products CSV into a Map keyed by canonical normalized SKU.
 * Uses the matched schema's columnMapping so v2+ header renames work without parser edits.
 */
export function loadProductsMaster(
  filePath: string,
  matchedSchema?: HeaderSchemaVersion
): Map<string, ProductMaster> {
  let schema = matchedSchema;
  if (!schema) {
    const validation = validateCsvFile(filePath, "products");
    if (!validation.valid || !validation.matchedSchema) {
      const reasons = validation.errors.map((e) => e.message).join("; ");
      throw new Error(`Invalid products CSV (${filePath}): ${reasons}`);
    }
    schema = validation.matchedSchema;
  }

  const fieldToHeader = buildFieldToHeaderMap(schema);
  const skuCol = fieldToHeader.sku;
  const nameCol = fieldToHeader.productName;
  const priceCol = fieldToHeader.listPriceThb;

  if (!skuCol || !nameCol || !priceCol) {
    throw new Error(
      `Products schema "${schema.version}" is missing required field mappings.`
    );
  }

  const rawText = stripBom(fs.readFileSync(filePath, "utf8"));
  const rows = parse(rawText, {
    columns: (headers: string[]) => headers.map(normalizeHeader),
    skip_empty_lines: true,
    relax_column_count: false,
  }) as Record<string, string>[];

  const products = new Map<string, ProductMaster>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    const rowNum = i + 2; // 1-based CSV line including header

    const rawSku = row[skuCol] ?? "";
    const sku = normalizeSku(rawSku);
    if (!sku) {
      throw new Error(`Products CSV row ${rowNum}: empty SKU.`);
    }

    if (products.has(sku)) {
      throw new Error(
        `Products CSV row ${rowNum}: duplicate normalized SKU "${sku}".`
      );
    }

    const productName = (row[nameCol] ?? "").trim();
    if (!productName) {
      throw new Error(
        `Products CSV row ${rowNum} (SKU ${sku}): empty product name.`
      );
    }

    const rawPrice = row[priceCol] ?? "";
    let listPriceThb: number;
    try {
      listPriceThb = parseThbAmount(rawPrice);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(
        `Products CSV row ${rowNum} (SKU ${sku}): ${detail}`
      );
    }

    products.set(sku, { sku, productName, listPriceThb });
  }

  return products;
}
