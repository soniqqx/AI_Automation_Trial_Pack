import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  inspectCsvFile,
  isBinaryBuffer,
  matchHeadersAgainstSchemas,
  validateCsvFile,
} from "../src/parsers/csvValidator.js";
import {
  type HeaderSchemaVersion,
  getSchemaVersions,
} from "../src/parsers/schemaRegistry.js";

const DATA_DIR = path.resolve(process.cwd(), "data");

describe("Layer 1: inspectCsvFile (File & Format Guard)", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "csv-validator-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("rejects non-existent files with FILE_NOT_FOUND", () => {
    const result = inspectCsvFile(path.join(tmpDir, "missing.csv"));
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.code).toBe("FILE_NOT_FOUND");
  });

  it("rejects directory paths with NOT_A_FILE", () => {
    const result = inspectCsvFile(tmpDir);
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.code).toBe("NOT_A_FILE");
  });

  it("rejects non-.csv file extensions (.xlsx, .txt, .json, no extension)", () => {
    for (const filename of ["orders.xlsx", "notes.txt", "data.json", "noext"]) {
      const filePath = path.join(tmpDir, filename);
      fs.writeFileSync(filePath, "a,b\n1,2\n", "utf8");

      const result = inspectCsvFile(filePath);
      expect(result.ok).toBe(false);
      expect(result.errors[0]?.code).toBe("INVALID_EXTENSION");
    }
  });

  it("rejects empty (0-byte) and whitespace-only .csv files with EMPTY_FILE", () => {
    const emptyPath = path.join(tmpDir, "empty.csv");
    fs.writeFileSync(emptyPath, "", "utf8");
    expect(inspectCsvFile(emptyPath).errors[0]?.code).toBe("EMPTY_FILE");

    const wsPath = path.join(tmpDir, "whitespace.csv");
    fs.writeFileSync(wsPath, "   \r\n  \t \n", "utf8");
    expect(inspectCsvFile(wsPath).errors[0]?.code).toBe("EMPTY_FILE");
  });

  it("rejects binary files (.xlsx/ZIP, .pdf, NUL bytes) disguised with .csv extension", () => {
    const fakeXlsx = path.join(tmpDir, "fake_xlsx.csv");
    fs.writeFileSync(fakeXlsx, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]));
    expect(isBinaryBuffer(fs.readFileSync(fakeXlsx))).toBe(true);
    expect(inspectCsvFile(fakeXlsx).errors[0]?.code).toBe("BINARY_CONTENT");

    const fakePdf = path.join(tmpDir, "fake_pdf.csv");
    fs.writeFileSync(fakePdf, Buffer.from("%PDF-1.7\n1 0 obj\n"));
    expect(inspectCsvFile(fakePdf).errors[0]?.code).toBe("BINARY_CONTENT");

    const nulBinary = path.join(tmpDir, "nul.csv");
    fs.writeFileSync(nulBinary, Buffer.from([0x61, 0x2c, 0x62, 0x00, 0x63]));
    expect(inspectCsvFile(nulBinary).errors[0]?.code).toBe("BINARY_CONTENT");
  });

  it("rejects non-UTF-8 files (e.g. legacy TIS-620 Thai encoding) with INVALID_ENCODING", () => {
    const tis620Path = path.join(tmpDir, "tis620.csv");
    // Raw TIS-620 bytes for Thai characters (invalid UTF-8 byte sequence)
    fs.writeFileSync(tis620Path, Buffer.from([0xcb, 0xc1, 0xd2, 0xc2, 0x2c, 0x31]));
    const result = inspectCsvFile(tis620Path);
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.code).toBe("INVALID_ENCODING");
  });

  it("rejects malformed CSV (unclosed quote or inconsistent column count) with MALFORMED_CSV", () => {
    const unclosedQuote = path.join(tmpDir, "bad_quote.csv");
    fs.writeFileSync(unclosedQuote, 'a,b\n"unterminated,2\n', "utf8");
    expect(inspectCsvFile(unclosedQuote).errors[0]?.code).toBe("MALFORMED_CSV");

    const badColumns = path.join(tmpDir, "bad_cols.csv");
    fs.writeFileSync(badColumns, "a,b\n1,2,3\n", "utf8");
    expect(inspectCsvFile(badColumns).errors[0]?.code).toBe("MALFORMED_CSV");
  });

  it("rejects duplicate header columns with DUPLICATE_HEADERS", () => {
    const dupPath = path.join(tmpDir, "dup_headers.csv");
    fs.writeFileSync(dupPath, "Order ID,Order Status,Order ID\n1,Completed,2\n", "utf8");
    const result = inspectCsvFile(dupPath);
    expect(result.ok).toBe(false);
    expect(result.errors[0]?.code).toBe("DUPLICATE_HEADERS");
  });

  it("strips UTF-8 BOM on Thai CSV headers and extracts data row count accurately", () => {
    const bomPath = path.join(tmpDir, "tiktok_bom.csv");
    fs.writeFileSync(
      bomPath,
      "\uFEFFหมายเลขคำสั่งซื้อ,วันที่สั่งซื้อ,สถานะ,SKU ผู้ขาย,ชื่อสินค้า,จำนวน,ราคารวม\n" +
        "TT001,07/12/2569 10:00,สำเร็จ,BT 0750,Bottle,1,฿590.00\n",
      "utf8"
    );

    const result = inspectCsvFile(bomPath);
    expect(result.ok).toBe(true);
    expect(result.headers[0]).toBe("หมายเลขคำสั่งซื้อ");
    expect(result.dataRowCount).toBe(1);
    expect(result.warnings).toHaveLength(0);
  });

  it("accepts header-only CSV files with a NO_DATA_ROWS warning", () => {
    const headerOnly = path.join(tmpDir, "header_only.csv");
    fs.writeFileSync(headerOnly, "sku,product_name,list_price_thb\n", "utf8");

    const result = inspectCsvFile(headerOnly);
    expect(result.ok).toBe(true);
    expect(result.dataRowCount).toBe(0);
    expect(result.warnings.some((w) => w.code === "NO_DATA_ROWS")).toBe(true);
  });
});

describe("Layer 2: matchHeadersAgainstSchemas (Versioned Header Matching)", () => {
  const shopeeV1 = getSchemaVersions("shopee")[0]!;

  it("matches valid headers regardless of column order and accepts known optional columns cleanly", () => {
    const reordered = [
      "Product Subtotal",
      "Deal Price", // known optional column
      "Quantity",
      "Product Name",
      "SKU Reference No.",
      "Order Status",
      "Order Creation Date",
      "Order ID",
    ];

    const result = matchHeadersAgainstSchemas(reordered, [shopeeV1]);
    expect(result.valid).toBe(true);
    expect(result.matchedSchema?.version).toBe("v1");
    expect(result.extraHeaders).toEqual([]);
    expect(result.warnings).toEqual([]);
  });

  it("passes with EXTRA_HEADERS warning by default when unrecognized columns appear", () => {
    const withExtra = [...shopeeV1.requiredHeaders, "Voucher Code", "Buyer Note"];

    const result = matchHeadersAgainstSchemas(withExtra, [shopeeV1]);
    expect(result.valid).toBe(true);
    expect(result.matchedSchema?.version).toBe("v1");
    expect(result.extraHeaders).toEqual(["Voucher Code", "Buyer Note"]);
    expect(result.warnings.some((w) => w.code === "EXTRA_HEADERS")).toBe(true);
  });

  it("rejects unrecognized extra columns with STRICT_EXTRA_HEADERS when strictHeaders is true", () => {
    const withExtra = [...shopeeV1.requiredHeaders, "Buyer Phone"];

    const result = matchHeadersAgainstSchemas(withExtra, [shopeeV1], {
      strictHeaders: true,
    });
    expect(result.valid).toBe(false);
    expect(result.matchedSchema).toBeNull();
    expect(result.errors[0]?.code).toBe("STRICT_EXTRA_HEADERS");
    expect(result.extraHeaders).toEqual(["Buyer Phone"]);
  });

  it("rejects missing required headers with SCHEMA_MISMATCH and provides closest-match diff", () => {
    // Simulate Shopee renaming "Product Subtotal" -> "Total Amount" before v2 is registered
    const renamedHeaders = shopeeV1.requiredHeaders.map((h) =>
      h === "Product Subtotal" ? "Total Amount" : h
    );

    const result = matchHeadersAgainstSchemas(renamedHeaders, [shopeeV1]);
    expect(result.valid).toBe(false);
    expect(result.errors[0]?.code).toBe("SCHEMA_MISMATCH");
    expect(result.missingHeaders).toEqual(["Product Subtotal"]);
    expect(result.extraHeaders).toEqual(["Total Amount"]);
    expect(result.closestMatch?.dataset).toBe("shopee");
    expect(result.closestMatch?.version).toBe("v1");
  });

  it("supports schema evolution: matches v2 for renamed columns while keeping v1 backward-compatible", () => {
    const shopeeV2: HeaderSchemaVersion = {
      dataset: "shopee",
      version: "v2",
      description: "Shopee v2 with renamed subtotal column",
      requiredHeaders: [
        "Order ID",
        "Order Creation Date",
        "Order Status",
        "SKU Reference No.",
        "Product Name",
        "Quantity",
        "Total Amount",
      ],
      optionalHeaders: ["Deal Price"],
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

    // Newer version listed first
    const versions = [shopeeV2, shopeeV1];

    const v2Result = matchHeadersAgainstSchemas(shopeeV2.requiredHeaders, versions);
    expect(v2Result.valid).toBe(true);
    expect(v2Result.matchedSchema?.version).toBe("v2");
    expect(v2Result.matchedSchema?.columnMapping["Total Amount"]).toBe("lineTotalThb");

    const v1Result = matchHeadersAgainstSchemas(shopeeV1.requiredHeaders, versions);
    expect(v1Result.valid).toBe(true);
    expect(v1Result.matchedSchema?.version).toBe("v1");
    expect(v1Result.matchedSchema?.columnMapping["Product Subtotal"]).toBe("lineTotalThb");
  });

  it("respects priority order when v2 is a superset of v1 (v2 matches first)", () => {
    const shopeeV2Superset: HeaderSchemaVersion = {
      ...shopeeV1,
      version: "v2",
      requiredHeaders: [...shopeeV1.requiredHeaders, "Shopee Coin"],
    };

    const result = matchHeadersAgainstSchemas(
      [...shopeeV1.requiredHeaders, "Shopee Coin"],
      [shopeeV2Superset, shopeeV1]
    );
    expect(result.valid).toBe(true);
    expect(result.matchedSchema?.version).toBe("v2");
    expect(result.warnings).toEqual([]);
  });

  it("falls through to exact v1 match under strictHeaders when v2 has fewer columns", () => {
    const shopeeV2Subset: HeaderSchemaVersion = {
      ...shopeeV1,
      version: "v2",
      optionalHeaders: [], // dropped "Deal Price" in v2
    };

    // A v1 file that still contains "Deal Price" should fail strict check on v2 and match v1 cleanly
    const v1WithDealPrice = [...shopeeV1.requiredHeaders, "Deal Price"];
    const result = matchHeadersAgainstSchemas(
      v1WithDealPrice,
      [shopeeV2Subset, shopeeV1],
      { strictHeaders: true }
    );
    expect(result.valid).toBe(true);
    expect(result.matchedSchema?.version).toBe("v1");
  });
});

describe("End-to-end: validateCsvFile against real project datasets", () => {
  it("validates all 4 real CSV files in data/ as v1 with zero errors and zero warnings", () => {
    const cases = [
      { file: "shopee_orders.csv", dataset: "shopee" as const },
      { file: "lazada_orders.csv", dataset: "lazada" as const },
      { file: "tiktok_orders.csv", dataset: "tiktok" as const },
      { file: "products.csv", dataset: "products" as const },
    ];

    for (const { file, dataset } of cases) {
      const result = validateCsvFile(path.join(DATA_DIR, file), dataset);
      expect(result.valid).toBe(true);
      expect(result.matchedSchema?.dataset).toBe(dataset);
      expect(result.matchedSchema?.version).toBe("v1");
      expect(result.dataRowCount).toBeGreaterThan(0);
      expect(result.errors).toEqual([]);
      expect(result.warnings).toEqual([]);
    }
  });

  it("rejects a swapped platform file (e.g. lazada_orders.csv validated against shopee)", () => {
    const result = validateCsvFile(
      path.join(DATA_DIR, "lazada_orders.csv"),
      "shopee"
    );
    expect(result.valid).toBe(false);
    expect(result.errors[0]?.code).toBe("SCHEMA_MISMATCH");
    expect(result.missingHeaders.length).toBeGreaterThan(0);
  });
});
