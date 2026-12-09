import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadSalesData } from "../src/parsers/index.js";

const REAL_DATA_DIR = path.resolve(process.cwd(), "data");

describe("loadSalesData (Unified Phase 2 Loader)", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "load-sales-data-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("loads and normalizes all 4 real files in data/ into 650 sorted order lines", () => {
    const result = loadSalesData(REAL_DATA_DIR);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.products.size).toBe(12);
    expect(result.lines).toHaveLength(650);
    expect(result.rejectedRows).toEqual([]);
    expect(result.rejectedSummary).toEqual([]);
    expect(result.dataQuality).toEqual({
      shopeeRawRows: 265,
      shopeeDuplicateRowsRemoved: 4,
      lazadaRawRows: 185,
      tiktokRawRows: 204,
      totalNormalizedRows: 650,
      rejectedRowCount: 0,
      unknownSkuCount: 0,
    });

    // Verify deterministic chronological sorting across platforms
    for (let i = 1; i < result.lines.length; i++) {
      const prev = result.lines[i - 1]!;
      const curr = result.lines[i]!;
      expect(prev.orderTimestamp.localeCompare(curr.orderTimestamp)).toBeLessThanOrEqual(
        0
      );
    }
  });

  it("loads all 650 lines accurately even when all 4 CSV filenames are completely renamed", () => {
    fs.copyFileSync(
      path.join(REAL_DATA_DIR, "shopee_orders.csv"),
      path.join(tmpDir, "Order.all.20261207.csv")
    );
    fs.copyFileSync(
      path.join(REAL_DATA_DIR, "lazada_orders.csv"),
      path.join(tmpDir, "export_01.csv")
    );
    fs.copyFileSync(
      path.join(REAL_DATA_DIR, "tiktok_orders.csv"),
      path.join(tmpDir, "ยอดขาย_tiktok.csv")
    );
    fs.copyFileSync(
      path.join(REAL_DATA_DIR, "products.csv"),
      path.join(tmpDir, "catalog.csv")
    );

    const result = loadSalesData(tmpDir);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.lines).toHaveLength(650);
    expect(result.dataQuality.shopeeDuplicateRowsRemoved).toBe(4);
    expect(result.dataQuality.rejectedRowCount).toBe(0);
  });

  it("quarantines dirty rows across platforms without polluting lines[] and reports them in dataQuality", () => {
    fs.copyFileSync(
      path.join(REAL_DATA_DIR, "products.csv"),
      path.join(tmpDir, "products.csv")
    );
    fs.writeFileSync(
      path.join(tmpDir, "shopee.csv"),
      [
        "Order ID,Order Creation Date,Order Status,SKU Reference No.,Product Name,Quantity,Deal Price,Product Subtotal",
        "SP001,2026-12-07 10:00,Completed,BT-0750,Bottle,1,590,590",
        "SP002,2026-12-07 10:05,Pending Payment,BT-0750,Bottle,1,590,590",
      ].join("\n"),
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmpDir, "lazada.csv"),
      [
        "orderNumber,createTime,status,sellerSku,itemName,paidPrice",
        "LZ001,07 Dec 2026 11:00,delivered,bt0750,BOTTLE,590.00",
      ].join("\n"),
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmpDir, "tiktok.csv"),
      [
        "หมายเลขคำสั่งซื้อ,วันที่สั่งซื้อ,สถานะ,SKU ผู้ขาย,ชื่อสินค้า,จำนวน,ราคารวม",
        'TT001,07/12/2569 12:00,สำเร็จ,BT 0750,Bottle,1,"฿590.00"',
        'TT002,07/12/2569 12:05,สำเร็จ,BT 0750,Bottle,1,"฿-590.00"',
      ].join("\n"),
      "utf8"
    );

    const result = loadSalesData(tmpDir);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.lines).toHaveLength(3);
    expect(result.rejectedRows).toHaveLength(2);
    expect(result.dataQuality.totalNormalizedRows).toBe(3);
    expect(result.dataQuality.rejectedRowCount).toBe(2);
    expect(result.rejectedSummary).toHaveLength(2);
    expect(
      result.rejectedSummary.some(
        (s) => s.platform === "shopee" && s.column === "Order Status"
      )
    ).toBe(true);
    expect(
      result.rejectedSummary.some(
        (s) => s.platform === "tiktok" && s.column === "ราคารวม"
      )
    ).toBe(true);
  });

  it("fails at dataset_detection stage when a non-CSV file is present", () => {
    fs.writeFileSync(path.join(tmpDir, "bad.xlsx"), "not a csv", "utf8");

    const result = loadSalesData(tmpDir);
    expect(result.ok).toBe(false);
    expect(result.stage).toBe("dataset_detection");
    expect(result.dataQuality).toBeNull();
  });

  it("returns a structured products failure instead of throwing when products.csv has invalid data", () => {
    fs.writeFileSync(
      path.join(tmpDir, "products.csv"),
      "sku,product_name,list_price_thb\nBT0750,Bottle,free\n",
      "utf8"
    );
    fs.copyFileSync(
      path.join(REAL_DATA_DIR, "shopee_orders.csv"),
      path.join(tmpDir, "shopee_orders.csv")
    );
    fs.copyFileSync(
      path.join(REAL_DATA_DIR, "lazada_orders.csv"),
      path.join(tmpDir, "lazada_orders.csv")
    );
    fs.copyFileSync(
      path.join(REAL_DATA_DIR, "tiktok_orders.csv"),
      path.join(tmpDir, "tiktok_orders.csv")
    );

    const result = loadSalesData(tmpDir);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.stage).toBe("products");
    expect(result.error).toMatch(/Invalid THB amount/i);
    expect(result.dataQuality).toBeNull();
  });
});
