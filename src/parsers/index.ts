import type {
  DataQualityReport,
  NormalizedOrderLine,
  ProductMaster,
} from "../types/sales.js";
import {
  type DatasetDetectionResult,
  type DetectDatasetsOptions,
  detectDatasetsInDirectory,
} from "./datasetDetector.js";
import { parseLazadaOrders } from "./lazadaParser.js";
import type { ExcelDateOrder } from "./normalizers.js";
import { loadProductsMaster } from "./productsParser.js";
import {
  type ColumnErrorSummary,
  type PlatformParseResult,
  type RejectedOrderRow,
  summarizeRejectedRows,
} from "./rowValidation.js";
import { parseShopeeOrders } from "./shopeeParser.js";
import { parseTiktokOrders } from "./tiktokParser.js";

export interface LoadSalesDataOptions {
  /** When true, extra unrecognized CSV columns fail detection instead of warning. */
  strictHeaders?: boolean;
  /** Optional schema registry override (useful for testing). */
  registry?: DetectDatasetsOptions["registry"];
  /** Explicit day/month order when reading Excel-reformatted slash dates on Shopee/Lazada. */
  excelDateOrder?: ExcelDateOrder;
}

export interface LoadSalesDataFailure {
  ok: false;
  stage: "dataset_detection" | "products";
  error?: string;
  detection: DatasetDetectionResult;
  products: Map<string, ProductMaster>;
  lines: NormalizedOrderLine[];
  rejectedRows: RejectedOrderRow[];
  rejectedSummary: ColumnErrorSummary[];
  dataQuality: null;
}

export interface LoadSalesDataSuccess {
  ok: true;
  stage: "parsed";
  detection: DatasetDetectionResult;
  products: Map<string, ProductMaster>;
  byPlatform: {
    shopee: PlatformParseResult;
    lazada: PlatformParseResult;
    tiktok: PlatformParseResult;
  };
  /** Unified, clean order lines across Shopee, Lazada, and TikTok sorted deterministically */
  lines: NormalizedOrderLine[];
  /** All quarantined rows across the 3 order platforms */
  rejectedRows: RejectedOrderRow[];
  /** Rejected rows grouped by platform and CSV column for readable reporting */
  rejectedSummary: ColumnErrorSummary[];
  dataQuality: DataQualityReport;
}

export type LoadSalesDataResult = LoadSalesDataFailure | LoadSalesDataSuccess;

function compareNormalizedLines(
  a: NormalizedOrderLine,
  b: NormalizedOrderLine
): number {
  return (
    a.orderTimestamp.localeCompare(b.orderTimestamp) ||
    a.platform.localeCompare(b.platform) ||
    a.orderId.localeCompare(b.orderId) ||
    a.sku.localeCompare(b.sku)
  );
}

/**
 * Unified Phase 2 pipeline loader:
 * 1. Auto-detects and validates all 4 CSV files in dataDir (file guard + versioned headers)
 * 2. Loads the master product catalog
 * 3. Parses and normalizes Shopee, Lazada, and TikTok into one clean NormalizedOrderLine[] table
 * 4. Separates invalid rows into rejectedRows (Quarantine pattern) and builds DataQualityReport
 */
export function loadSalesData(
  dataDir: string,
  options: LoadSalesDataOptions = {}
): LoadSalesDataResult {
  const detection = detectDatasetsInDirectory(dataDir, {
    strictHeaders: options.strictHeaders,
    registry: options.registry,
  });

  if (
    !detection.valid ||
    !detection.datasets.products ||
    !detection.datasets.shopee ||
    !detection.datasets.lazada ||
    !detection.datasets.tiktok
  ) {
    return {
      ok: false,
      stage: "dataset_detection",
      detection,
      products: new Map(),
      lines: [],
      rejectedRows: [],
      rejectedSummary: [],
      dataQuality: null,
    };
  }

  const productsFile = detection.datasets.products;
  const shopeeFile = detection.datasets.shopee;
  const lazadaFile = detection.datasets.lazada;
  const tiktokFile = detection.datasets.tiktok;

  let products: Map<string, ProductMaster>;
  try {
    products = loadProductsMaster(
      productsFile.filePath,
      productsFile.matchedSchema
    );
  } catch (err) {
    return {
      ok: false,
      stage: "products",
      error: err instanceof Error ? err.message : String(err),
      detection,
      products: new Map(),
      lines: [],
      rejectedRows: [],
      rejectedSummary: [],
      dataQuality: null,
    };
  }

  const shopee = parseShopeeOrders(
    shopeeFile.filePath,
    products,
    shopeeFile.matchedSchema,
    { excelDateOrder: options.excelDateOrder }
  );
  const lazada = parseLazadaOrders(
    lazadaFile.filePath,
    products,
    lazadaFile.matchedSchema,
    { excelDateOrder: options.excelDateOrder }
  );
  const tiktok = parseTiktokOrders(
    tiktokFile.filePath,
    products,
    tiktokFile.matchedSchema
  );

  const lines = [...shopee.lines, ...lazada.lines, ...tiktok.lines].sort(
    compareNormalizedLines
  );
  const rejectedRows = [
    ...shopee.rejectedRows,
    ...lazada.rejectedRows,
    ...tiktok.rejectedRows,
  ];
  const rejectedSummary = summarizeRejectedRows(rejectedRows);

  const dataQuality: DataQualityReport = {
    shopeeRawRows: shopee.rawRowCount,
    shopeeDuplicateRowsRemoved: shopee.duplicateRowsRemoved,
    lazadaRawRows: lazada.rawRowCount,
    tiktokRawRows: tiktok.rawRowCount,
    totalNormalizedRows: lines.length,
    rejectedRowCount: rejectedRows.length,
    unknownSkuCount:
      shopee.unknownSkuCount + lazada.unknownSkuCount + tiktok.unknownSkuCount,
  };

  return {
    ok: true,
    stage: "parsed",
    detection,
    products,
    byPlatform: { shopee, lazada, tiktok },
    lines,
    rejectedRows,
    rejectedSummary,
    dataQuality,
  };
}

export {
  detectDatasetsInDirectory,
  isSystemIgnoredFile,
} from "./datasetDetector.js";
export {
  type ExcelDateOrder,
  type ParseDateOptions,
  isCountedAsSale,
  isValidIsoDate,
  normalizeOrderStatus,
  normalizeSku,
  parsePlatformDate,
  parsePositiveInteger,
  parseThbAmount,
  roundThb,
  toSalesCategory,
} from "./normalizers.js";
export { loadProductsMaster } from "./productsParser.js";
export { parseShopeeOrders } from "./shopeeParser.js";
export { parseLazadaOrders } from "./lazadaParser.js";
export { parseTiktokOrders } from "./tiktokParser.js";
export {
  summarizeRejectedRows,
  type ColumnErrorSummary,
  type PlatformParseResult,
  type RejectedOrderRow,
  type RowValidationErrorCode,
  type RowValidationIssue,
} from "./rowValidation.js";
