import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseLazadaOrders } from "../src/parsers/lazadaParser.js";
import { loadProductsMaster } from "../src/parsers/productsParser.js";
import { summarizeRejectedRows } from "../src/parsers/rowValidation.js";
import type { HeaderSchemaVersion } from "../src/parsers/schemaRegistry.js";
import { parseShopeeOrders } from "../src/parsers/shopeeParser.js";
import { parseTiktokOrders } from "../src/parsers/tiktokParser.js";

const DATA_DIR = path.resolve(process.cwd(), "data");
const products = loadProductsMaster(path.join(DATA_DIR, "products.csv"));

describe("Real dataset parsing (Shopee, Lazada, TikTok)", () => {
  it("parses data/shopee_orders.csv, removes 4 exact duplicates, and validates all 261 clean rows", () => {
    const result = parseShopeeOrders(
      path.join(DATA_DIR, "shopee_orders.csv"),
      products
    );

    expect(result.platform).toBe("shopee");
    expect(result.schemaVersion).toBe("v1");
    expect(result.rawRowCount).toBe(265);
    expect(result.duplicateRowsRemoved).toBe(4);
    expect(result.lines).toHaveLength(261);
    expect(result.rejectedRows).toEqual([]);
    expect(result.unknownSkuCount).toBe(0);

    const first = result.lines[0]!;
    expect(first).toEqual({
      platform: "shopee",
      orderId: "SP2612060055",
      orderDate: "2026-12-06",
      orderTimestamp: "2026-12-06 20:37",
      rawStatus: "To ship",
      status: "to_ship",
      rawSku: "GC-0640",
      sku: "GC0640",
      productName: "Glass Food Container 640 ml",
      quantity: 3,
      unitPriceThb: 220,
      lineTotalThb: 660,
    });
  });

  it("parses data/lazada_orders.csv without deduplicating multi-unit rows and normalizes SKUs/names", () => {
    const result = parseLazadaOrders(
      path.join(DATA_DIR, "lazada_orders.csv"),
      products
    );

    expect(result.platform).toBe("lazada");
    expect(result.schemaVersion).toBe("v1");
    expect(result.rawRowCount).toBe(185);
    expect(result.duplicateRowsRemoved).toBe(0);
    expect(result.lines).toHaveLength(185);
    expect(result.rejectedRows).toEqual([]);
    expect(result.unknownSkuCount).toBe(0);

    // Order LZ2612050000 bought 3 units of ss0800 -> must stay as 3 separate lines (quantity = 1 each)
    const ss0800Lines = result.lines.filter(
      (l) => l.orderId === "LZ2612050000" && l.sku === "SS0800"
    );
    expect(ss0800Lines).toHaveLength(3);
    for (const line of ss0800Lines) {
      expect(line.quantity).toBe(1);
      expect(line.unitPriceThb).toBe(450);
      expect(line.lineTotalThb).toBe(450);
      expect(line.productName).toBe("Stainless Lunch Box 800 ml");
      expect(line.status).toBe("completed");
      expect(line.rawStatus).toBe("delivered");
      expect(line.orderDate).toBe("2026-12-05");
    }
  });

  it("parses data/tiktok_orders.csv, converts BE dates to CE, parses Baht currency, and cleans product names", () => {
    const result = parseTiktokOrders(
      path.join(DATA_DIR, "tiktok_orders.csv"),
      products
    );

    expect(result.platform).toBe("tiktok");
    expect(result.schemaVersion).toBe("v1");
    expect(result.rawRowCount).toBe(204);
    expect(result.duplicateRowsRemoved).toBe(0);
    expect(result.lines).toHaveLength(204);
    expect(result.rejectedRows).toEqual([]);
    expect(result.unknownSkuCount).toBe(0);

    const first = result.lines[0]!;
    expect(first).toEqual({
      platform: "tiktok",
      orderId: "TT2612050000",
      orderDate: "2026-12-05",
      orderTimestamp: "2026-12-05 23:25",
      rawStatus: "รอจัดส่ง",
      status: "to_ship",
      rawSku: "BT 0750",
      sku: "BT0750",
      productName: "Insulated Bottle 750 ml",
      quantity: 2,
      unitPriceThb: 590,
      lineTotalThb: 1180,
    });
  });
});

describe("Row-level validation & Quarantine behavior", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "order-parsers-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("quarantines Shopee rows with unknown status, invalid date, empty fields, negative values, and price mismatch", () => {
    const csvPath = path.join(tmpDir, "shopee_dirty.csv");
    fs.writeFileSync(
      csvPath,
      [
        "Order ID,Order Creation Date,Order Status,SKU Reference No.,Product Name,Quantity,Deal Price,Product Subtotal",
        // Row 2: Valid row
        "SP001,2026-12-07 10:00,Completed,BT-0750,Insulated Bottle 750 ml,2,590,1180",
        // Row 3: Unknown status
        "SP002,2026-12-07 10:05,Pending Payment,BT-0750,Insulated Bottle 750 ml,1,590,590",
        // Row 4: Invalid date + negative quantity + negative subtotal (multi-error row)
        "SP003,2026-02-30 10:10,To ship,BT-0750,Insulated Bottle 750 ml,-2,590,-1180",
        // Row 5: Empty Order ID & empty SKU
        ",2026-12-07 10:15,Completed,,Insulated Bottle 750 ml,1,590,590",
        // Row 6: Price mismatch (2 * 590 != 999)
        "SP005,2026-12-07 10:20,Completed,BT-0750,Insulated Bottle 750 ml,2,590,999",
        // Row 7: Non-numeric price
        "SP006,2026-12-07 10:25,Completed,BT-0750,Insulated Bottle 750 ml,1,590,N/A",
      ].join("\n"),
      "utf8"
    );

    const result = parseShopeeOrders(csvPath, products);

    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]?.orderId).toBe("SP001");
    expect(result.rejectedRows).toHaveLength(5);

    // Row 3: UNKNOWN_STATUS
    const row3 = result.rejectedRows.find((r) => r.rowNumber === 3)!;
    expect(row3.issues.map((i) => i.code)).toEqual(["UNKNOWN_STATUS"]);
    expect(row3.issues[0]?.column).toBe("Order Status");

    // Row 4: collects ALL 3 errors on the same row
    const row4 = result.rejectedRows.find((r) => r.rowNumber === 4)!;
    expect(row4.issues.map((i) => i.code)).toEqual([
      "INVALID_DATE",
      "NEGATIVE_VALUE",
      "NEGATIVE_VALUE",
    ]);

    // Row 5: EMPTY_REQUIRED_FIELD on Order ID and SKU Reference No.
    const row5 = result.rejectedRows.find((r) => r.rowNumber === 5)!;
    expect(row5.issues.map((i) => i.column)).toEqual([
      "Order ID",
      "SKU Reference No.",
    ]);
    expect(row5.issues.every((i) => i.code === "EMPTY_REQUIRED_FIELD")).toBe(
      true
    );

    // Row 6: PRICE_MISMATCH
    const row6 = result.rejectedRows.find((r) => r.rowNumber === 6)!;
    expect(row6.issues.map((i) => i.code)).toEqual(["PRICE_MISMATCH"]);

    // Row 7: INVALID_NUMBER
    const row7 = result.rejectedRows.find((r) => r.rowNumber === 7)!;
    expect(row7.issues.map((i) => i.code)).toEqual(["INVALID_NUMBER"]);

    // Column error summary aggregates cleanly
    const summary = summarizeRejectedRows(result.rejectedRows);
    const subtotalSummary = summary.find(
      (s) => s.column === "Product Subtotal"
    )!;
    expect(subtotalSummary.affectedRowCount).toBe(3);
    expect(subtotalSummary.rowNumbers).toEqual([4, 6, 7]);
    expect(subtotalSummary.codes).toEqual({
      NEGATIVE_VALUE: 1,
      PRICE_MISMATCH: 1,
      INVALID_NUMBER: 1,
    });
  });

  it("quarantines Lazada and TikTok invalid rows cleanly while preserving valid rows", () => {
    const lazadaCsv = path.join(tmpDir, "lazada_dirty.csv");
    fs.writeFileSync(
      lazadaCsv,
      [
        "orderNumber,createTime,status,sellerSku,itemName,paidPrice",
        "LZ001,07 Dec 2026 09:00,delivered,bt0750,BOTTLE,590.00",
        "LZ002,07 Dec 2026 09:05,pending_cod,bt0750,BOTTLE,-590.00",
      ].join("\n"),
      "utf8"
    );

    const lazadaRes = parseLazadaOrders(lazadaCsv, products);
    expect(lazadaRes.lines).toHaveLength(1);
    expect(lazadaRes.rejectedRows).toHaveLength(1);
    expect(lazadaRes.rejectedRows[0]?.issues.map((i) => i.code)).toEqual([
      "UNKNOWN_STATUS",
      "NEGATIVE_VALUE",
    ]);

    const tiktokCsv = path.join(tmpDir, "tiktok_dirty.csv");
    fs.writeFileSync(
      tiktokCsv,
      [
        "หมายเลขคำสั่งซื้อ,วันที่สั่งซื้อ,สถานะ,SKU ผู้ขาย,ชื่อสินค้า,จำนวน,ราคารวม",
        'TT001,07/12/2569 10:00,สำเร็จ,BT 0750,Bottle,2,"฿1,180.00"',
        'TT002,07/12/2026 10:05,รอชำระเงิน,BT 0750,Bottle,0,"฿-590.00"',
      ].join("\n"),
      "utf8"
    );

    const tiktokRes = parseTiktokOrders(tiktokCsv, products);
    expect(tiktokRes.lines).toHaveLength(1);
    expect(tiktokRes.rejectedRows).toHaveLength(1);
    expect(tiktokRes.rejectedRows[0]?.issues.map((i) => i.code)).toEqual([
      "INVALID_DATE",
      "UNKNOWN_STATUS",
      "INVALID_NUMBER",
      "NEGATIVE_VALUE",
    ]);
  });

  it("tracks unknown SKUs gracefully and falls back to raw product name", () => {
    const csvPath = path.join(tmpDir, "lazada_unknown_sku.csv");
    fs.writeFileSync(
      csvPath,
      [
        "orderNumber,createTime,status,sellerSku,itemName,paidPrice",
        "LZ900,07 Dec 2026 11:00,delivered,NEW-9999,Limited Mug,750.00",
      ].join("\n"),
      "utf8"
    );

    const result = parseLazadaOrders(csvPath, products);
    expect(result.rejectedRows).toEqual([]);
    expect(result.unknownSkuCount).toBe(1);
    expect(result.lines[0]?.sku).toBe("NEW9999");
    expect(result.lines[0]?.productName).toBe("Limited Mug");
  });

  it("parses a Shopee v2 schema with renamed subtotal column and without optional Deal Price", () => {
    const shopeeV2: HeaderSchemaVersion = {
      dataset: "shopee",
      version: "v2",
      description: "Shopee v2 without Deal Price",
      requiredHeaders: [
        "Order ID",
        "Order Creation Date",
        "Order Status",
        "SKU Reference No.",
        "Product Name",
        "Quantity",
        "Total Amount",
      ],
      optionalHeaders: [],
      columnMapping: {
        "Order ID": "orderId",
        "Order Creation Date": "orderTimestamp",
        "Order Status": "rawStatus",
        "SKU Reference No.": "rawSku",
        "Product Name": "productName",
        Quantity: "quantity",
        "Total Amount": "lineTotalThb",
      },
    };

    const csvPath = path.join(tmpDir, "shopee_v2.csv");
    fs.writeFileSync(
      csvPath,
      [
        "Order ID,Order Creation Date,Order Status,SKU Reference No.,Product Name,Quantity,Total Amount",
        "SP200,2026-12-07 14:00,Completed,BT-0750,Bottle,2,1180",
      ].join("\n"),
      "utf8"
    );

    const result = parseShopeeOrders(csvPath, products, shopeeV2);
    expect(result.schemaVersion).toBe("v2");
    expect(result.rejectedRows).toEqual([]);
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]?.unitPriceThb).toBe(590);
    expect(result.lines[0]?.lineTotalThb).toBe(1180);
  });
});
