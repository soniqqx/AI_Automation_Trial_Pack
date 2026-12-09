import type { Platform } from "../types/sales.js";

export type DatasetType = Platform | "products";

export const DATASET_TYPES: readonly DatasetType[] = [
  "shopee",
  "lazada",
  "tiktok",
  "products",
] as const;

export type OrderCanonicalField =
  | "orderId"
  | "orderTimestamp"
  | "rawStatus"
  | "rawSku"
  | "productName"
  | "quantity"
  | "unitPriceThb"
  | "lineTotalThb";

export type ProductCanonicalField = "sku" | "productName" | "listPriceThb";

export type CanonicalField = OrderCanonicalField | ProductCanonicalField;

export interface HeaderSchemaVersion {
  dataset: DatasetType;
  version: string;
  description: string;
  /** Normalized CSV column headers required for parsing and metrics calculation */
  requiredHeaders: readonly string[];
  /** Known non-required headers from this export version that should not trigger extra-column warnings */
  optionalHeaders: readonly string[];
  /** Maps raw CSV header names to canonical internal field names */
  columnMapping: Readonly<Record<string, CanonicalField>>;
}

/**
 * Versioned header registry for each supported CSV dataset.
 * Versions are ordered by matching priority (put newer versions first when adding v2+).
 */
export const HEADER_SCHEMA_REGISTRY: Readonly<
  Record<DatasetType, readonly HeaderSchemaVersion[]>
> = {
  shopee: [
    {
      dataset: "shopee",
      version: "v1",
      description: "Shopee order export (English headers)",
      requiredHeaders: [
        "Order ID",
        "Order Creation Date",
        "Order Status",
        "SKU Reference No.",
        "Product Name",
        "Quantity",
        "Product Subtotal",
      ],
      optionalHeaders: ["Deal Price"],
      columnMapping: {
        "Order ID": "orderId",
        "Order Creation Date": "orderTimestamp",
        "Order Status": "rawStatus",
        "SKU Reference No.": "rawSku",
        "Product Name": "productName",
        Quantity: "quantity",
        "Deal Price": "unitPriceThb",
        "Product Subtotal": "lineTotalThb",
      },
    },
  ],
  lazada: [
    {
      dataset: "lazada",
      version: "v1",
      description: "Lazada order export (camelCase English headers, 1 row per unit)",
      requiredHeaders: [
        "orderNumber",
        "createTime",
        "status",
        "sellerSku",
        "itemName",
        "paidPrice",
      ],
      optionalHeaders: [],
      columnMapping: {
        orderNumber: "orderId",
        createTime: "orderTimestamp",
        status: "rawStatus",
        sellerSku: "rawSku",
        itemName: "productName",
        paidPrice: "lineTotalThb",
      },
    },
  ],
  tiktok: [
    {
      dataset: "tiktok",
      version: "v1",
      description: "TikTok Shop order export (Thai headers, Buddhist Era dates)",
      requiredHeaders: [
        "หมายเลขคำสั่งซื้อ",
        "วันที่สั่งซื้อ",
        "สถานะ",
        "SKU ผู้ขาย",
        "ชื่อสินค้า",
        "จำนวน",
        "ราคารวม",
      ],
      optionalHeaders: [],
      columnMapping: {
        หมายเลขคำสั่งซื้อ: "orderId",
        วันที่สั่งซื้อ: "orderTimestamp",
        สถานะ: "rawStatus",
        "SKU ผู้ขาย": "rawSku",
        ชื่อสินค้า: "productName",
        จำนวน: "quantity",
        ราคารวม: "lineTotalThb",
      },
    },
  ],
  products: [
    {
      dataset: "products",
      version: "v1",
      description: "Master product catalog (snake_case headers)",
      requiredHeaders: ["sku", "product_name", "list_price_thb"],
      optionalHeaders: [],
      columnMapping: {
        sku: "sku",
        product_name: "productName",
        list_price_thb: "listPriceThb",
      },
    },
  ],
};

/** Removes a leading UTF-8 BOM (\uFEFF) commonly added by Excel on CSV exports. */
export function stripBom(text: string): string {
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

/** Normalizes a single CSV header name by stripping any leading BOM and trimming whitespace. */
export function normalizeHeader(header: string): string {
  return stripBom(header).trim();
}

/** Normalizes an array of CSV header names. */
export function normalizeHeaders(headers: readonly string[]): string[] {
  return headers.map(normalizeHeader);
}

/** Returns all registered schema versions for a specific dataset type. */
export function getSchemaVersions(
  dataset: DatasetType
): readonly HeaderSchemaVersion[] {
  return HEADER_SCHEMA_REGISTRY[dataset];
}

/** Returns all registered schema versions across every dataset type. */
export function getAllSchemaVersions(): readonly HeaderSchemaVersion[] {
  return DATASET_TYPES.flatMap((dataset) => HEADER_SCHEMA_REGISTRY[dataset]);
}

/** Returns the set of all known (required + optional) headers for a schema version. */
export function getKnownHeaders(schema: HeaderSchemaVersion): Set<string> {
  return new Set([...schema.requiredHeaders, ...schema.optionalHeaders]);
}

/**
 * Inverts a schema's columnMapping into a canonicalField -> rawCsvHeader lookup map
 * so parsers can read values without hardcoding platform column names.
 */
export function buildFieldToHeaderMap(
  schema: HeaderSchemaVersion
): Partial<Record<CanonicalField, string>> {
  const map: Partial<Record<CanonicalField, string>> = {};
  for (const [rawHeader, canonicalField] of Object.entries(
    schema.columnMapping
  )) {
    map[canonicalField] = rawHeader;
  }
  return map;
}
