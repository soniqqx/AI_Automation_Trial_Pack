import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  detectDatasetsInDirectory,
  isSystemIgnoredFile,
} from "../src/parsers/datasetDetector.js";
import {
  HEADER_SCHEMA_REGISTRY,
  type HeaderSchemaVersion,
} from "../src/parsers/schemaRegistry.js";

const REAL_DATA_DIR = path.resolve(process.cwd(), "data");

function copyRealDatasetsWithCustomNames(
  targetDir: string,
  nameMap: Partial<Record<"shopee" | "lazada" | "tiktok" | "products", string>>
): void {
  const sourceMap = {
    shopee: "shopee_orders.csv",
    lazada: "lazada_orders.csv",
    tiktok: "tiktok_orders.csv",
    products: "products.csv",
  };

  for (const [dataset, targetName] of Object.entries(nameMap)) {
    if (!targetName) continue;
    const src = path.join(
      REAL_DATA_DIR,
      sourceMap[dataset as keyof typeof sourceMap]
    );
    fs.copyFileSync(src, path.join(targetDir, targetName));
  }
}

describe("isSystemIgnoredFile", () => {
  it("recognizes OS and repository metadata files case-insensitively", () => {
    expect(isSystemIgnoredFile(".DS_Store")).toBe(true);
    expect(isSystemIgnoredFile("Thumbs.db")).toBe(true);
    expect(isSystemIgnoredFile("desktop.ini")).toBe(true);
    expect(isSystemIgnoredFile(".gitkeep")).toBe(true);
    expect(isSystemIgnoredFile("orders.csv")).toBe(false);
    expect(isSystemIgnoredFile("orders.xlsx")).toBe(false);
  });
});

describe("detectDatasetsInDirectory", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dataset-detector-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("detects all 4 real datasets in the project data/ directory as v1", () => {
    const result = detectDatasetsInDirectory(REAL_DATA_DIR);

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.datasets.shopee?.fileName).toBe("shopee_orders.csv");
    expect(result.datasets.lazada?.fileName).toBe("lazada_orders.csv");
    expect(result.datasets.tiktok?.fileName).toBe("tiktok_orders.csv");
    expect(result.datasets.products?.fileName).toBe("products.csv");
    expect(result.datasets.shopee?.matchedSchema.version).toBe("v1");
    expect(result.datasets.tiktok?.matchedSchema.version).toBe("v1");
  });

  it("auto-detects all 4 datasets even when filenames are completely arbitrary or swapped", () => {
    // Deliberately use realistic/messy filenames (even swapped platform names!)
    copyRealDatasetsWithCustomNames(tmpDir, {
      shopee: "Order.all.20261207.csv",
      lazada: "shopee_wrong_name.csv",
      tiktok: "รายงานยอดขาย_07122569.csv",
      products: "master_sku_list_final_v2.csv",
    });

    // Also add OS/repo system files and a subdirectory that should be safely ignored
    fs.writeFileSync(path.join(tmpDir, ".DS_Store"), "ignored");
    fs.writeFileSync(path.join(tmpDir, "Thumbs.db"), "ignored");
    fs.writeFileSync(path.join(tmpDir, ".gitkeep"), "");
    fs.mkdirSync(path.join(tmpDir, "archive"));

    const result = detectDatasetsInDirectory(tmpDir);

    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.ignoredFiles).toEqual([".DS_Store", ".gitkeep", "Thumbs.db"]);
    expect(result.datasets.shopee?.fileName).toBe("Order.all.20261207.csv");
    expect(result.datasets.lazada?.fileName).toBe("shopee_wrong_name.csv");
    expect(result.datasets.tiktok?.fileName).toBe("รายงานยอดขาย_07122569.csv");
    expect(result.datasets.products?.fileName).toBe("master_sku_list_final_v2.csv");
  });

  it("fails with DIRECTORY_NOT_FOUND or NOT_A_DIRECTORY for invalid dataDir paths", () => {
    const missing = detectDatasetsInDirectory(path.join(tmpDir, "nope"));
    expect(missing.valid).toBe(false);
    expect(missing.errors[0]?.code).toBe("DIRECTORY_NOT_FOUND");

    const filePath = path.join(tmpDir, "not_a_dir.csv");
    fs.writeFileSync(filePath, "a,b\n1,2\n", "utf8");
    const notDir = detectDatasetsInDirectory(filePath);
    expect(notDir.valid).toBe(false);
    expect(notDir.errors[0]?.code).toBe("NOT_A_DIRECTORY");
  });

  it("fails with INVALID_FILE when non-CSV or fake binary Excel files are placed in the directory", () => {
    copyRealDatasetsWithCustomNames(tmpDir, {
      shopee: "s.csv",
      lazada: "l.csv",
      tiktok: "t.csv",
      products: "p.csv",
    });

    // Real .xlsx extension and fake renamed .xlsx -> .csv
    fs.writeFileSync(path.join(tmpDir, "manual_report.xlsx"), "not csv");
    fs.writeFileSync(
      path.join(tmpDir, "renamed_excel.csv"),
      Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])
    );

    const result = detectDatasetsInDirectory(tmpDir);

    expect(result.valid).toBe(false);
    expect(
      result.errors.some(
        (e) =>
          e.code === "INVALID_FILE" &&
          e.causeCode === "INVALID_EXTENSION" &&
          e.filePath?.endsWith("manual_report.xlsx")
      )
    ).toBe(true);
    expect(
      result.errors.some(
        (e) =>
          e.code === "INVALID_FILE" &&
          e.causeCode === "BINARY_CONTENT" &&
          e.filePath?.endsWith("renamed_excel.csv")
      )
    ).toBe(true);
  });

  it("fails with UNRECOGNIZED_DATASET when a CSV file does not match any known schema", () => {
    copyRealDatasetsWithCustomNames(tmpDir, {
      shopee: "s.csv",
      lazada: "l.csv",
      tiktok: "t.csv",
      products: "p.csv",
    });
    fs.writeFileSync(
      path.join(tmpDir, "mystery.csv"),
      "foo,bar,baz\n1,2,3\n",
      "utf8"
    );

    const result = detectDatasetsInDirectory(tmpDir);

    expect(result.valid).toBe(false);
    expect(
      result.errors.some(
        (e) =>
          e.code === "UNRECOGNIZED_DATASET" &&
          e.causeCode === "SCHEMA_MISMATCH" &&
          e.filePath?.endsWith("mystery.csv")
      )
    ).toBe(true);
  });

  it("fails with DUPLICATE_DATASET when multiple files match the same platform", () => {
    copyRealDatasetsWithCustomNames(tmpDir, {
      shopee: "shopee_morning.csv",
      lazada: "l.csv",
      tiktok: "t.csv",
      products: "p.csv",
    });
    fs.copyFileSync(
      path.join(REAL_DATA_DIR, "shopee_orders.csv"),
      path.join(tmpDir, "shopee_afternoon.csv")
    );

    const result = detectDatasetsInDirectory(tmpDir);

    expect(result.valid).toBe(false);
    const dupErr = result.errors.find((e) => e.code === "DUPLICATE_DATASET");
    expect(dupErr?.dataset).toBe("shopee");
    expect(dupErr?.message).toContain("shopee_afternoon.csv");
    expect(dupErr?.message).toContain("shopee_morning.csv");
  });

  it("fails with MISSING_DATASET when one or more required datasets are absent", () => {
    copyRealDatasetsWithCustomNames(tmpDir, {
      shopee: "s.csv",
      tiktok: "t.csv",
      products: "p.csv",
    });

    const result = detectDatasetsInDirectory(tmpDir);

    expect(result.valid).toBe(false);
    const missingErr = result.errors.find((e) => e.code === "MISSING_DATASET");
    expect(missingErr?.dataset).toBe("lazada");
  });

  it("handles extra columns as warnings by default and rejects them when strictHeaders is true", () => {
    copyRealDatasetsWithCustomNames(tmpDir, {
      lazada: "l.csv",
      tiktok: "t.csv",
      products: "p.csv",
    });

    // Add an extra column to Shopee CSV
    fs.writeFileSync(
      path.join(tmpDir, "shopee_plus.csv"),
      "Order ID,Order Creation Date,Order Status,SKU Reference No.,Product Name,Quantity,Deal Price,Product Subtotal,Voucher Code\n" +
        "SP001,2026-12-07 10:00,Completed,BT-0750,Bottle,1,590,590,DEC12\n",
      "utf8"
    );

    const relaxed = detectDatasetsInDirectory(tmpDir);
    expect(relaxed.valid).toBe(true);
    expect(relaxed.datasets.shopee?.extraHeaders).toEqual(["Voucher Code"]);
    expect(relaxed.warnings.some((w) => w.code === "EXTRA_HEADERS")).toBe(true);

    const strict = detectDatasetsInDirectory(tmpDir, { strictHeaders: true });
    expect(strict.valid).toBe(false);
    expect(
      strict.errors.some(
        (e) =>
          e.code === "UNRECOGNIZED_DATASET" &&
          e.causeCode === "STRICT_EXTRA_HEADERS"
      )
    ).toBe(true);
  });

  it("fails with AMBIGUOUS_DATASET if a CSV matches more than one dataset schema", () => {
    const overlappingSchema: HeaderSchemaVersion = {
      dataset: "lazada",
      version: "v-overlap",
      description: "Test schema overlapping with products",
      requiredHeaders: ["sku", "product_name"],
      optionalHeaders: [],
      columnMapping: {
        sku: "rawSku",
        product_name: "productName",
      },
    };

    const customRegistry = {
      ...HEADER_SCHEMA_REGISTRY,
      lazada: [overlappingSchema, ...HEADER_SCHEMA_REGISTRY.lazada],
    };

    copyRealDatasetsWithCustomNames(tmpDir, {
      shopee: "s.csv",
      tiktok: "t.csv",
      products: "p.csv",
    });

    const result = detectDatasetsInDirectory(tmpDir, {
      registry: customRegistry,
    });

    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === "AMBIGUOUS_DATASET")).toBe(true);
  });
});
