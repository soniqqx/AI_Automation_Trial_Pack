import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  isCountedAsSale,
  normalizeOrderStatus,
  normalizeSku,
  parsePlatformDate,
  parsePositiveInteger,
  parseThbAmount,
  toSalesCategory,
} from "../src/parsers/normalizers.js";
import { loadProductsMaster } from "../src/parsers/productsParser.js";
import type { HeaderSchemaVersion } from "../src/parsers/schemaRegistry.js";
import type { OrderStatus } from "../src/types/sales.js";

const REAL_PRODUCTS_PATH = path.resolve(process.cwd(), "data/products.csv");

describe("normalizeSku", () => {
  it("normalizes Shopee hyphens, Lazada lowercase/trailing spaces, and TikTok spaces", () => {
    expect(normalizeSku("GC-0640")).toBe("GC0640");
    expect(normalizeSku("ss0800 ")).toBe("SS0800");
    expect(normalizeSku("  tm0600  ")).toBe("TM0600");
    expect(normalizeSku("BT 0750")).toBe("BT0750");
    expect(normalizeSku("kn_0005")).toBe("KN0005");
  });
});

describe("parseThbAmount & parsePositiveInteger", () => {
  it("parses plain integers, decimals, and Thai Baht comma-formatted strings", () => {
    expect(parseThbAmount("1290")).toBe(1290);
    expect(parseThbAmount("1290.00")).toBe(1290);
    expect(parseThbAmount("฿870.00")).toBe(870);
    expect(parseThbAmount("฿1,180.00")).toBe(1180);
    expect(parseThbAmount(" THB 2,450.50 ")).toBe(2450.5);
    expect(parseThbAmount("0")).toBe(0);
  });

  it("rejects invalid or negative THB amounts", () => {
    for (const bad of ["", "abc", "-100", "฿-50.00", "12.34.56", "100abc"]) {
      expect(() => parseThbAmount(bad)).toThrow();
    }
  });

  it("parses valid positive integer quantities and rejects zero, negative, or fractional values", () => {
    expect(parsePositiveInteger("1")).toBe(1);
    expect(parsePositiveInteger(" 12 ")).toBe(12);
    expect(parsePositiveInteger("1,000")).toBe(1000);

    for (const bad of ["0", "-1", "1.5", "", "two"]) {
      expect(() => parsePositiveInteger(bad)).toThrow();
    }
  });
});

describe("parsePlatformDate", () => {
  it("parses Shopee ISO-like timestamps", () => {
    expect(parsePlatformDate("shopee", "2026-12-06 20:37")).toEqual({
      orderDate: "2026-12-06",
      orderTimestamp: "2026-12-06 20:37",
    });
    expect(parsePlatformDate("shopee", "2026-12-07 08:28:59")).toEqual({
      orderDate: "2026-12-07",
      orderTimestamp: "2026-12-07 08:28",
    });
  });

  it("parses Lazada 'DD MMM YYYY HH:mm' timestamps", () => {
    expect(parsePlatformDate("lazada", "05 Dec 2026 23:49")).toEqual({
      orderDate: "2026-12-05",
      orderTimestamp: "2026-12-05 23:49",
    });
    expect(parsePlatformDate("lazada", "7 JAN 2026 09:05")).toEqual({
      orderDate: "2026-01-07",
      orderTimestamp: "2026-01-07 09:05",
    });
  });

  it("parses TikTok Buddhist Era 'DD/MM/YYYY HH:mm' timestamps to CE (-543 years)", () => {
    expect(parsePlatformDate("tiktok", "05/12/2569 23:25")).toEqual({
      orderDate: "2026-12-05",
      orderTimestamp: "2026-12-05 23:25",
    });
    expect(parsePlatformDate("tiktok", "07/12/2569 01:05")).toEqual({
      orderDate: "2026-12-07",
      orderTimestamp: "2026-12-07 01:05",
    });
  });

  it("parses unambiguous year-first Shopee timestamps and single-digit hours across platforms", () => {
    expect(parsePlatformDate("shopee", "2026-12-7 8:28")).toEqual({
      orderDate: "2026-12-07",
      orderTimestamp: "2026-12-07 08:28",
    });
    expect(parsePlatformDate("shopee", "2026/12/07 8:28:15")).toEqual({
      orderDate: "2026-12-07",
      orderTimestamp: "2026-12-07 08:28",
    });
    expect(parsePlatformDate("shopee", "2026-12-07T08:28:00")).toEqual({
      orderDate: "2026-12-07",
      orderTimestamp: "2026-12-07 08:28",
    });
    expect(parsePlatformDate("lazada", "7 Dec 2026 8:05")).toEqual({
      orderDate: "2026-12-07",
      orderTimestamp: "2026-12-07 08:05",
    });
    expect(parsePlatformDate("tiktok", "7/12/2569 8:05")).toEqual({
      orderDate: "2026-12-07",
      orderTimestamp: "2026-12-07 08:05",
    });
  });

  it("rejects ambiguous Excel slash dates on Shopee/Lazada by default with an actionable hint", () => {
    expect(() => parsePlatformDate("shopee", "6/12/2026 20:37")).toThrow(
      /--excel-date-order dmy\|mdy/
    );
    expect(() => parsePlatformDate("lazada", "12/6/2026 8:28")).toThrow(
      /likely reformatted by Excel/i
    );
  });

  it("parses Excel slash dates on Shopee/Lazada when excelDateOrder is explicitly set", () => {
    expect(
      parsePlatformDate("shopee", "6/12/2026 20:37", { excelDateOrder: "dmy" })
    ).toEqual({
      orderDate: "2026-12-06",
      orderTimestamp: "2026-12-06 20:37",
    });
    expect(
      parsePlatformDate("shopee", "12/6/2026 8:28", { excelDateOrder: "mdy" })
    ).toEqual({
      orderDate: "2026-12-06",
      orderTimestamp: "2026-12-06 08:28",
    });
    expect(
      parsePlatformDate("lazada", "7/12/2026 9:05", { excelDateOrder: "dmy" })
    ).toEqual({
      orderDate: "2026-12-07",
      orderTimestamp: "2026-12-07 09:05",
    });
    expect(() =>
      parsePlatformDate("shopee", "6/12/2569 20:37", { excelDateOrder: "dmy" })
    ).toThrow(/Expected CE year/i);
  });

  it("rejects invalid formats, non-existent calendar dates, and non-BE TikTok years", () => {
    expect(() => parsePlatformDate("shopee", "2026-02-30 10:00")).toThrow();
    expect(() => parsePlatformDate("shopee", "2026-12-07 25:00")).toThrow();
    expect(() => parsePlatformDate("lazada", "07 Foo 2026 10:00")).toThrow();
    expect(() => parsePlatformDate("tiktok", "07/12/2026 10:00")).toThrow();
    expect(() => parsePlatformDate("tiktok", "31/02/2569 10:00")).toThrow();
  });
});

describe("normalizeOrderStatus & sales category helpers (Solution 2)", () => {
  it("maps all 5 statuses uniformly across Shopee, Lazada, and TikTok", () => {
    // Shopee
    expect(normalizeOrderStatus("shopee", "To ship")).toBe("to_ship");
    expect(normalizeOrderStatus("shopee", "Shipping")).toBe("shipping");
    expect(normalizeOrderStatus("shopee", "Completed")).toBe("completed");
    expect(normalizeOrderStatus("shopee", "Cancelled")).toBe("cancelled");
    expect(normalizeOrderStatus("shopee", "Return/Refund")).toBe("returned");

    // Lazada
    expect(normalizeOrderStatus("lazada", "ready_to_ship")).toBe("to_ship");
    expect(normalizeOrderStatus("lazada", "shipped")).toBe("shipping");
    expect(normalizeOrderStatus("lazada", "delivered")).toBe("completed");
    expect(normalizeOrderStatus("lazada", "canceled")).toBe("cancelled");
    expect(normalizeOrderStatus("lazada", "returned")).toBe("returned");

    // TikTok
    expect(normalizeOrderStatus("tiktok", "รอจัดส่ง")).toBe("to_ship");
    expect(normalizeOrderStatus("tiktok", "กำลังจัดส่ง")).toBe("shipping");
    expect(normalizeOrderStatus("tiktok", "สำเร็จ")).toBe("completed");
    expect(normalizeOrderStatus("tiktok", "ยกเลิก")).toBe("cancelled");
    expect(normalizeOrderStatus("tiktok", "คืนเงิน/คืนสินค้า")).toBe("returned");
  });

  it("fails fast on unrecognized order statuses", () => {
    expect(() => normalizeOrderStatus("shopee", "Pending Payment")).toThrow();
    expect(() => normalizeOrderStatus("lazada", "unknown_state")).toThrow();
    expect(() => normalizeOrderStatus("tiktok", "รอชำระเงิน")).toThrow();
  });

  it("derives sales category and isCountedAsSale cleanly from OrderStatus", () => {
    const validStatuses: OrderStatus[] = ["to_ship", "shipping", "completed"];
    for (const s of validStatuses) {
      expect(toSalesCategory(s)).toBe("valid");
      expect(isCountedAsSale(s)).toBe(true);
    }

    expect(toSalesCategory("cancelled")).toBe("cancelled");
    expect(isCountedAsSale("cancelled")).toBe(false);

    expect(toSalesCategory("returned")).toBe("returned");
    expect(isCountedAsSale("returned")).toBe(false);
  });
});

describe("loadProductsMaster", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "products-parser-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("loads all 12 products from the real data/products.csv file", () => {
    const products = loadProductsMaster(REAL_PRODUCTS_PATH);

    expect(products.size).toBe(12);
    expect(products.get("BT0750")).toEqual({
      sku: "BT0750",
      productName: "Insulated Bottle 750 ml",
      listPriceThb: 590,
    });
    expect(products.get("KN0005")).toEqual({
      sku: "KN0005",
      productName: "Kitchen Knife Set (5 pcs)",
      listPriceThb: 1290,
    });
  });

  it("rejects duplicate normalized SKUs and invalid prices in products CSV", () => {
    const dupFile = path.join(tmpDir, "dup_products.csv");
    fs.writeFileSync(
      dupFile,
      "sku,product_name,list_price_thb\nBT0750,Bottle A,590\nbt-0750,Bottle B,590\n",
      "utf8"
    );
    expect(() => loadProductsMaster(dupFile)).toThrow(/duplicate normalized SKU/i);

    const badPriceFile = path.join(tmpDir, "bad_price.csv");
    fs.writeFileSync(
      badPriceFile,
      "sku,product_name,list_price_thb\nBT0750,Bottle A,free\n",
      "utf8"
    );
    expect(() => loadProductsMaster(badPriceFile)).toThrow(/Invalid THB amount/i);
  });

  it("supports a v2 products schema via matchedSchema columnMapping", () => {
    const v2Schema: HeaderSchemaVersion = {
      dataset: "products",
      version: "v2",
      description: "Products v2 with renamed columns",
      requiredHeaders: ["SKU Code", "Title", "Retail Price"],
      optionalHeaders: [],
      columnMapping: {
        "SKU Code": "sku",
        Title: "productName",
        "Retail Price": "listPriceThb",
      },
    };

    const v2File = path.join(tmpDir, "products_v2.csv");
    fs.writeFileSync(
      v2File,
      "SKU Code,Title,Retail Price\nGC-1000,Glass Food Container 1000 ml,฿290.00\n",
      "utf8"
    );

    const products = loadProductsMaster(v2File, v2Schema);
    expect(products.get("GC1000")).toEqual({
      sku: "GC1000",
      productName: "Glass Food Container 1000 ml",
      listPriceThb: 290,
    });
  });
});
