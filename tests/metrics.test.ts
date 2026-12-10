import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildSalesBriefPayload,
  calculateDayMetrics,
  calculateDayOverDayComparison,
  calculatePercentageChange,
  calculateTopProducts,
  getPreviousIsoDate,
} from "../src/metrics/index.js";
import { loadSalesData } from "../src/parsers/index.js";
import type {
  DataQualityReport,
  NormalizedOrderLine,
} from "../src/types/sales.js";

const REAL_DATA_DIR = path.resolve(process.cwd(), "data");

function makeLine(
  overrides: Partial<NormalizedOrderLine> = {}
): NormalizedOrderLine {
  return {
    platform: "shopee",
    orderId: "ORD001",
    orderDate: "2026-12-07",
    orderTimestamp: "2026-12-07 10:00",
    rawStatus: "Completed",
    status: "completed",
    rawSku: "BT-0750",
    sku: "BT0750",
    productName: "Insulated Bottle 750 ml",
    quantity: 1,
    unitPriceThb: 590,
    lineTotalThb: 590,
    ...overrides,
  };
}

const EMPTY_DQ: DataQualityReport = {
  shopeeRawRows: 0,
  shopeeDuplicateRowsRemoved: 0,
  lazadaRawRows: 0,
  tiktokRawRows: 0,
  totalNormalizedRows: 0,
  rejectedRowCount: 0,
  unknownSkuCount: 0,
};

describe("getPreviousIsoDate & calculatePercentageChange", () => {
  it("computes previous calendar date accurately across month, leap-year, and year boundaries", () => {
    expect(getPreviousIsoDate("2026-12-07")).toBe("2026-12-06");
    expect(getPreviousIsoDate("2026-03-01")).toBe("2026-02-28");
    expect(getPreviousIsoDate("2024-03-01")).toBe("2024-02-29");
    expect(getPreviousIsoDate("2026-01-01")).toBe("2025-12-31");
  });

  it("throws on invalid ISO dates", () => {
    expect(() => getPreviousIsoDate("2026-02-30")).toThrow();
    expect(() => getPreviousIsoDate("07-12-2026")).toThrow();
  });

  it("calculates percentage change rounded to 2 decimals and returns null when previous is 0", () => {
    expect(calculatePercentageChange(220970, 205160)).toBe(7.71);
    expect(calculatePercentageChange(90, 100)).toBe(-10);
    expect(calculatePercentageChange(100, 100)).toBe(0);
    expect(calculatePercentageChange(500, 0)).toBeNull();
    expect(calculatePercentageChange(0, 0)).toBeNull();
  });
});

describe("Synthetic metrics calculations & business rules", () => {
  it("counts multi-line orders once, includes all valid statuses, and separates cancelled vs returned", () => {
    const lines: NormalizedOrderLine[] = [
      // Lazada order with 3 rows (1 unit each) -> 1 valid order, 3 units, 1350 THB
      makeLine({
        platform: "lazada",
        orderId: "LZ001",
        status: "completed",
        sku: "SS0800",
        productName: "Stainless Lunch Box 800 ml",
        quantity: 1,
        unitPriceThb: 450,
        lineTotalThb: 450,
      }),
      makeLine({
        platform: "lazada",
        orderId: "LZ001",
        status: "completed",
        sku: "SS0800",
        productName: "Stainless Lunch Box 800 ml",
        quantity: 1,
        unitPriceThb: 450,
        lineTotalThb: 450,
      }),
      makeLine({
        platform: "lazada",
        orderId: "LZ001",
        status: "completed",
        sku: "SS0800",
        productName: "Stainless Lunch Box 800 ml",
        quantity: 1,
        unitPriceThb: 450,
        lineTotalThb: 450,
      }),
      // Shopee order in "to_ship" (valid) with 2 different SKUs -> 1 valid order
      makeLine({
        platform: "shopee",
        orderId: "SP001",
        status: "to_ship",
        sku: "KN0005",
        productName: "Kitchen Knife Set (5 pcs)",
        quantity: 1,
        unitPriceThb: 1290,
        lineTotalThb: 1290,
      }),
      makeLine({
        platform: "shopee",
        orderId: "SP001",
        status: "to_ship",
        sku: "BT0750",
        productName: "Insulated Bottle 750 ml",
        quantity: 2,
        unitPriceThb: 590,
        lineTotalThb: 1180,
      }),
      // TikTok order in "shipping" (valid) -> 1 valid order
      makeLine({
        platform: "tiktok",
        orderId: "TT001",
        status: "shipping",
        sku: "BT0750",
        productName: "Insulated Bottle 750 ml",
        quantity: 1,
        unitPriceThb: 590,
        lineTotalThb: 590,
      }),
      // Cancelled order with 2 lines -> excluded from sales, counted once in cancelledOrders
      makeLine({
        platform: "shopee",
        orderId: "SP_CANCEL",
        status: "cancelled",
        sku: "KN0005",
        lineTotalThb: 1290,
      }),
      makeLine({
        platform: "shopee",
        orderId: "SP_CANCEL",
        status: "cancelled",
        sku: "BT0750",
        lineTotalThb: 590,
      }),
      // Returned order -> excluded from sales, counted once in returnedOrders
      makeLine({
        platform: "tiktok",
        orderId: "TT_RET",
        status: "returned",
        sku: "WK0026",
        lineTotalThb: 690,
      }),
      // Different date -> ignored for 2026-12-07
      makeLine({
        platform: "shopee",
        orderId: "SP_OLD",
        orderDate: "2026-12-06",
        status: "completed",
        lineTotalThb: 9999,
      }),
    ];

    const metrics = calculateDayMetrics(lines, "2026-12-07");

    // Valid sales: 1350 (LZ001) + 2470 (SP001) + 590 (TT001) = 4410 across 3 valid orders
    expect(metrics.salesThb).toBe(4410);
    expect(metrics.validOrders).toBe(3);
    expect(metrics.aovThb).toBe(1470);
    expect(metrics.cancelledOrders).toBe(1);
    expect(metrics.returnedOrders).toBe(1);

    // Top products aggregate across platforms (BT0750 sold on both Shopee & TikTok = 1770, 3 units)
    expect(metrics.topProducts).toEqual([
      {
        rank: 1,
        sku: "BT0750",
        productName: "Insulated Bottle 750 ml",
        salesThb: 1770,
        unitsSold: 3,
      },
      {
        rank: 2,
        sku: "SS0800",
        productName: "Stainless Lunch Box 800 ml",
        salesThb: 1350,
        unitsSold: 3,
      },
      {
        rank: 3,
        sku: "KN0005",
        productName: "Kitchen Knife Set (5 pcs)",
        salesThb: 1290,
        unitsSold: 1,
      },
    ]);

    // Platform breakdown
    const shopee = metrics.byPlatform.find((p) => p.platform === "shopee")!;
    const lazada = metrics.byPlatform.find((p) => p.platform === "lazada")!;
    const tiktok = metrics.byPlatform.find((p) => p.platform === "tiktok")!;

    expect(shopee).toEqual({
      platform: "shopee",
      salesThb: 2470,
      validOrders: 1,
      aovThb: 2470,
      cancelledOrders: 1,
      returnedOrders: 0,
    });
    expect(lazada).toEqual({
      platform: "lazada",
      salesThb: 1350,
      validOrders: 1,
      aovThb: 1350,
      cancelledOrders: 0,
      returnedOrders: 0,
    });
    expect(tiktok).toEqual({
      platform: "tiktok",
      salesThb: 590,
      validOrders: 1,
      aovThb: 590,
      cancelledOrders: 0,
      returnedOrders: 1,
    });
  });

  it("caps top products at 5 and applies deterministic tie-breaking (sales DESC, units DESC, sku ASC)", () => {
    const lines: NormalizedOrderLine[] = [
      makeLine({ sku: "SKU_B", productName: "B", quantity: 2, lineTotalThb: 1000 }),
      makeLine({ sku: "SKU_A", productName: "A", quantity: 2, lineTotalThb: 1000 }),
      makeLine({ sku: "SKU_C", productName: "C", quantity: 5, lineTotalThb: 1000 }),
      makeLine({ sku: "SKU_D", productName: "D", quantity: 1, lineTotalThb: 2000 }),
      makeLine({ sku: "SKU_E", productName: "E", quantity: 1, lineTotalThb: 500 }),
      makeLine({ sku: "SKU_F", productName: "F", quantity: 1, lineTotalThb: 100 }),
    ];

    const top = calculateTopProducts(lines, 5);
    expect(top.map((t) => t.sku)).toEqual([
      "SKU_D", // 2000
      "SKU_C", // 1000, 5 units
      "SKU_A", // 1000, 2 units, SKU_A < SKU_B
      "SKU_B", // 1000, 2 units
      "SKU_E", // 500
    ]);
    expect(top.map((t) => t.rank)).toEqual([1, 2, 3, 4, 5]);
  });

  it("handles an empty day cleanly without NaN or Infinity", () => {
    const payload = buildSalesBriefPayload([], EMPTY_DQ, "2026-12-07");

    expect(payload.metrics.salesThb).toBe(0);
    expect(payload.metrics.validOrders).toBe(0);
    expect(payload.metrics.aovThb).toBe(0);
    expect(payload.metrics.topProducts).toEqual([]);
    expect(payload.metrics.byPlatform).toHaveLength(3);
    expect(payload.comparison.salesChangePct).toBeNull();
    expect(payload.comparison.ordersChangePct).toBeNull();
  });

  it("computes Day-over-Day comparison accurately including negative changes", () => {
    const prev = calculateDayMetrics(
      [makeLine({ orderDate: "2026-12-06", orderId: "O1", lineTotalThb: 1000 })],
      "2026-12-06"
    );
    const curr = calculateDayMetrics(
      [makeLine({ orderDate: "2026-12-07", orderId: "O2", lineTotalThb: 750 })],
      "2026-12-07"
    );

    const cmp = calculateDayOverDayComparison(curr, prev);
    expect(cmp).toMatchObject({
      previousDate: "2026-12-06",
      previousSalesThb: 1000,
      previousValidOrders: 1,
      salesChangeThb: -250,
      salesChangePct: -25,
      ordersChange: 0,
      ordersChangePct: 0,
      previousCancelledOrders: 0,
      previousReturnedOrders: 0,
      cancelledOrdersChange: 0,
      returnedOrdersChange: 0,
      returnedOrdersChangePct: null,
    });
    expect(cmp.byPlatform).toEqual([
      {
        platform: "shopee",
        salesThb: 750,
        salesSharePct: 100,
        previousSalesThb: 1000,
        salesChangeThb: -250,
        salesChangePct: -25,
        validOrders: 1,
        cancelledOrders: 0,
        returnedOrders: 0,
      },
      {
        platform: "lazada",
        salesThb: 0,
        salesSharePct: 0,
        previousSalesThb: 0,
        salesChangeThb: 0,
        salesChangePct: null,
        validOrders: 0,
        cancelledOrders: 0,
        returnedOrders: 0,
      },
      {
        platform: "tiktok",
        salesThb: 0,
        salesSharePct: 0,
        previousSalesThb: 0,
        salesChangeThb: 0,
        salesChangePct: null,
        validOrders: 0,
        cancelledOrders: 0,
        returnedOrders: 0,
      },
    ]);
  });
});

describe("Real dataset metrics verification (2026-12-07 vs 2026-12-06)", () => {
  it("produces verified exact KPIs, Top 5 products, platform totals, and DoD comparison for 2026-12-07", () => {
    const loaded = loadSalesData(REAL_DATA_DIR);
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const payload = buildSalesBriefPayload(
      loaded.lines,
      loaded.dataQuality,
      "2026-12-07"
    );

    // Core KPIs for 2026-12-07
    expect(payload.targetDate).toBe("2026-12-07");
    expect(payload.metrics.salesThb).toBe(220970);
    expect(payload.metrics.validOrders).toBe(151);
    expect(payload.metrics.aovThb).toBe(1463.38);
    expect(payload.metrics.cancelledOrders).toBe(14);
    expect(payload.metrics.returnedOrders).toBe(14);

    // Top 5 products across all 3 platforms
    expect(payload.metrics.topProducts).toEqual([
      {
        rank: 1,
        sku: "KN0005",
        productName: "Kitchen Knife Set (5 pcs)",
        salesThb: 46440,
        unitsSold: 36,
      },
      {
        rank: 2,
        sku: "VC0001",
        productName: "Vacuum Seal Container Set",
        salesThb: 39600,
        unitsSold: 40,
      },
      {
        rank: 3,
        sku: "WK0026",
        productName: "Non-stick Wok 26 cm",
        salesThb: 27600,
        unitsSold: 40,
      },
      {
        rank: 4,
        sku: "BT0500",
        productName: "Insulated Bottle 500 ml",
        salesThb: 21070,
        unitsSold: 43,
      },
      {
        rank: 5,
        sku: "BT0750",
        productName: "Insulated Bottle 750 ml",
        salesThb: 14160,
        unitsSold: 24,
      },
    ]);

    // Platform breakdown sums must reconcile exactly with overall totals
    const sumSales = payload.metrics.byPlatform.reduce(
      (s, p) => s + p.salesThb,
      0
    );
    const sumOrders = payload.metrics.byPlatform.reduce(
      (s, p) => s + p.validOrders,
      0
    );
    const sumCancelled = payload.metrics.byPlatform.reduce(
      (s, p) => s + p.cancelledOrders,
      0
    );
    const sumReturned = payload.metrics.byPlatform.reduce(
      (s, p) => s + p.returnedOrders,
      0
    );
    expect(sumSales).toBe(payload.metrics.salesThb);
    expect(sumOrders).toBe(payload.metrics.validOrders);
    expect(sumCancelled).toBe(payload.metrics.cancelledOrders);
    expect(sumReturned).toBe(payload.metrics.returnedOrders);

    // Day-over-Day comparison vs 2026-12-06 (overall + lean per-platform support)
    expect(payload.comparison).toEqual({
      previousDate: "2026-12-06",
      previousSalesThb: 205160,
      previousValidOrders: 141,
      salesChangeThb: 15810,
      salesChangePct: 7.71,
      ordersChange: 10,
      ordersChangePct: 7.09,
      previousCancelledOrders: 13,
      previousReturnedOrders: 6,
      cancelledOrdersChange: 1,
      returnedOrdersChange: 8,
      returnedOrdersChangePct: 133.33,
      byPlatform: [
        {
          platform: "shopee",
          salesThb: 108030,
          salesSharePct: 48.89,
          previousSalesThb: 90610,
          salesChangeThb: 17420,
          salesChangePct: 19.23,
          validOrders: 71,
          cancelledOrders: 8,
          returnedOrders: 6,
        },
        {
          platform: "lazada",
          salesThb: 25320,
          salesSharePct: 11.46,
          previousSalesThb: 42670,
          salesChangeThb: -17350,
          salesChangePct: -40.66,
          validOrders: 25,
          cancelledOrders: 2,
          returnedOrders: 3,
        },
        {
          platform: "tiktok",
          salesThb: 87620,
          salesSharePct: 39.65,
          previousSalesThb: 71880,
          salesChangeThb: 15740,
          salesChangePct: 21.9,
          validOrders: 55,
          cancelledOrders: 4,
          returnedOrders: 5,
        },
      ],
    });
  });
});
