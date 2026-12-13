import {
  isCountedAsSale,
  isValidIsoDate,
  roundThb,
  toSalesCategory,
} from "../parsers/normalizers.js";
import type {
  DataQualityReport,
  DayMetrics,
  DayOverDayComparison,
  NormalizedOrderLine,
  Platform,
  PlatformBreakdown,
  PlatformComparison,
  SalesBriefPayload,
  TopProductMetric,
} from "../types/sales.js";
import { selectWatchOutDecision } from "./watchOut.js";

export const PLATFORMS: readonly Platform[] = [
  "shopee",
  "lazada",
  "tiktok",
] as const;

/** Rounds a percentage value to 2 decimal places safely. */
export function roundPercentage(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Returns the previous calendar date (YYYY-MM-DD) using UTC calendar arithmetic
 * so results never drift across local machine timezones or DST boundaries.
 */
export function getPreviousIsoDate(isoDate: string): string {
  const trimmed = isoDate.trim();
  if (!isValidIsoDate(trimmed)) {
    throw new Error(
      `Invalid ISO date "${isoDate}". Expected a valid YYYY-MM-DD calendar date.`
    );
  }

  const [yearStr, monthStr, dayStr] = trimmed.split("-");
  const prev = new Date(
    Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr) - 1)
  );
  const year = String(prev.getUTCFullYear()).padStart(4, "0");
  const month = String(prev.getUTCMonth() + 1).padStart(2, "0");
  const day = String(prev.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * Calculates percentage change ((current - previous) / previous) * 100 rounded to 2 decimals.
 * Returns null when previous === 0 to avoid division by zero.
 */
export function calculatePercentageChange(
  current: number,
  previous: number
): number | null {
  if (previous === 0) return null;
  return roundPercentage(((current - previous) / previous) * 100);
}

/** Computes sales, distinct order counts, AOV, cancellations, and returns for each platform. */
export function calculatePlatformBreakdown(
  dayLines: readonly NormalizedOrderLine[]
): PlatformBreakdown[] {
  return PLATFORMS.map((platform) => {
    const platformLines = dayLines.filter((line) => line.platform === platform);

    let salesThb = 0;
    const validOrderIds = new Set<string>();
    const cancelledOrderIds = new Set<string>();
    const returnedOrderIds = new Set<string>();

    for (const line of platformLines) {
      const category = toSalesCategory(line.status);
      if (category === "valid") {
        salesThb += line.lineTotalThb;
        validOrderIds.add(line.orderId);
      } else if (category === "cancelled") {
        cancelledOrderIds.add(line.orderId);
      } else {
        returnedOrderIds.add(line.orderId);
      }
    }

    const roundedSales = roundThb(salesThb);
    const validOrders = validOrderIds.size;
    const aovThb = validOrders > 0 ? roundThb(roundedSales / validOrders) : 0;

    return {
      platform,
      salesThb: roundedSales,
      validOrders,
      aovThb,
      cancelledOrders: cancelledOrderIds.size,
      returnedOrders: returnedOrderIds.size,
    };
  });
}

/**
 * Ranks top-selling products by valid sales (THB) across all platforms using canonical SKU.
 * Tie-breakers: unitsSold descending, then canonical SKU ascending.
 */
export function calculateTopProducts(
  validLines: readonly NormalizedOrderLine[],
  limit = 5
): TopProductMetric[] {
  const bySku = new Map<
    string,
    { sku: string; productName: string; salesThb: number; unitsSold: number }
  >();

  for (const line of validLines) {
    let entry = bySku.get(line.sku);
    if (!entry) {
      entry = {
        sku: line.sku,
        productName: line.productName,
        salesThb: 0,
        unitsSold: 0,
      };
      bySku.set(line.sku, entry);
    }
    entry.salesThb += line.lineTotalThb;
    entry.unitsSold += line.quantity;
  }

  return [...bySku.values()]
    .map((entry) => ({
      ...entry,
      salesThb: roundThb(entry.salesThb),
    }))
    .sort(
      (a, b) =>
        b.salesThb - a.salesThb ||
        b.unitsSold - a.unitsSold ||
        a.sku.localeCompare(b.sku)
    )
    .slice(0, limit)
    .map((entry, index) => ({
      rank: index + 1,
      sku: entry.sku,
      productName: entry.productName,
      salesThb: entry.salesThb,
      unitsSold: entry.unitsSold,
    }));
}

/** Computes all required daily KPIs for a single Thailand local date (YYYY-MM-DD). */
export function calculateDayMetrics(
  allLines: readonly NormalizedOrderLine[],
  targetDate: string,
  topN = 5
): DayMetrics {
  const trimmedDate = targetDate.trim();
  if (!isValidIsoDate(trimmedDate)) {
    throw new Error(
      `Invalid targetDate "${targetDate}". Expected a valid YYYY-MM-DD calendar date.`
    );
  }

  const dayLines = allLines.filter((line) => line.orderDate === trimmedDate);
  const validLines = dayLines.filter((line) => isCountedAsSale(line.status));
  const byPlatform = calculatePlatformBreakdown(dayLines);

  let totalSales = 0;
  const validOrderKeys = new Set<string>();
  const cancelledOrderKeys = new Set<string>();
  const returnedOrderKeys = new Set<string>();

  for (const line of dayLines) {
    const orderKey = `${line.platform}|${line.orderId}`;
    const category = toSalesCategory(line.status);
    if (category === "valid") {
      totalSales += line.lineTotalThb;
      validOrderKeys.add(orderKey);
    } else if (category === "cancelled") {
      cancelledOrderKeys.add(orderKey);
    } else {
      returnedOrderKeys.add(orderKey);
    }
  }

  const salesThb = roundThb(totalSales);
  const validOrders = validOrderKeys.size;
  const aovThb = validOrders > 0 ? roundThb(salesThb / validOrders) : 0;
  const topProducts = calculateTopProducts(validLines, topN);

  return {
    date: trimmedDate,
    salesThb,
    validOrders,
    aovThb,
    cancelledOrders: cancelledOrderKeys.size,
    returnedOrders: returnedOrderKeys.size,
    topProducts,
    byPlatform,
  };
}

/** Computes Day-over-Day sales, order, return/cancel, and per-platform comparisons. */
export function calculateDayOverDayComparison(
  current: DayMetrics,
  previous: DayMetrics
): DayOverDayComparison {
  const salesChangeThb = roundThb(current.salesThb - previous.salesThb);
  const ordersChange = current.validOrders - previous.validOrders;
  const cancelledOrdersChange =
    current.cancelledOrders - previous.cancelledOrders;
  const returnedOrdersChange = current.returnedOrders - previous.returnedOrders;

  const prevPlatformMap = new Map(
    previous.byPlatform.map((entry) => [entry.platform, entry])
  );

  const byPlatform: PlatformComparison[] = current.byPlatform.map((currPlat) => {
    const prevPlat = prevPlatformMap.get(currPlat.platform);
    const previousSalesThb = prevPlat?.salesThb ?? 0;
    const salesSharePct =
      current.salesThb > 0
        ? roundPercentage((currPlat.salesThb / current.salesThb) * 100)
        : 0;

    return {
      platform: currPlat.platform,
      salesThb: currPlat.salesThb,
      salesSharePct,
      previousSalesThb,
      salesChangeThb: roundThb(currPlat.salesThb - previousSalesThb),
      salesChangePct: calculatePercentageChange(
        currPlat.salesThb,
        previousSalesThb
      ),
      validOrders: currPlat.validOrders,
      cancelledOrders: currPlat.cancelledOrders,
      returnedOrders: currPlat.returnedOrders,
    };
  });

  return {
    previousDate: previous.date,
    previousSalesThb: previous.salesThb,
    previousValidOrders: previous.validOrders,
    salesChangeThb,
    salesChangePct: calculatePercentageChange(
      current.salesThb,
      previous.salesThb
    ),
    ordersChange,
    ordersChangePct: calculatePercentageChange(
      current.validOrders,
      previous.validOrders
    ),
    previousCancelledOrders: previous.cancelledOrders,
    previousReturnedOrders: previous.returnedOrders,
    cancelledOrdersChange,
    returnedOrdersChange,
    returnedOrdersChangePct: calculatePercentageChange(
      current.returnedOrders,
      previous.returnedOrders
    ),
    byPlatform,
  };
}

/**
 * Builds the complete, deterministic SalesBriefPayload for targetDate
 * (including Day-over-Day comparison vs targetDate - 1 day and DataQualityReport).
 */
export function buildSalesBriefPayload(
  allLines: readonly NormalizedOrderLine[],
  dataQuality: DataQualityReport,
  targetDate: string
): SalesBriefPayload {
  const previousDate = getPreviousIsoDate(targetDate);
  const metrics = calculateDayMetrics(allLines, targetDate);
  const previousMetrics = calculateDayMetrics(allLines, previousDate);
  const comparison = calculateDayOverDayComparison(metrics, previousMetrics);
  const watchOutDecision = selectWatchOutDecision(
    allLines,
    metrics,
    previousMetrics,
    comparison
  );

  return {
    targetDate: metrics.date,
    metrics,
    comparison,
    watchOutDecision,
    dataQuality,
  };
}
