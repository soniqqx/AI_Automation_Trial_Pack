import { describe, expect, it } from "vitest";
import {
  DATASET_TYPES,
  HEADER_SCHEMA_REGISTRY,
  buildFieldToHeaderMap,
  getAllSchemaVersions,
  getKnownHeaders,
  getSchemaVersions,
  normalizeHeader,
  normalizeHeaders,
  stripBom,
} from "../src/parsers/schemaRegistry.js";

describe("HEADER_SCHEMA_REGISTRY", () => {
  it("registers at least a v1 schema for every supported dataset", () => {
    for (const dataset of DATASET_TYPES) {
      const versions = getSchemaVersions(dataset);
      expect(versions.length).toBeGreaterThanOrEqual(1);
      expect(versions.some((s) => s.version === "v1")).toBe(true);
    }
  });

  it("maintains internal consistency for every registered schema version", () => {
    for (const dataset of DATASET_TYPES) {
      const versions = HEADER_SCHEMA_REGISTRY[dataset];
      const seenVersions = new Set<string>();

      for (const schema of versions) {
        expect(schema.dataset).toBe(dataset);
        expect(seenVersions.has(schema.version)).toBe(false);
        seenVersions.add(schema.version);

        // Required headers must be non-empty, normalized, and unique
        const requiredSet = new Set<string>();
        for (const header of schema.requiredHeaders) {
          expect(header.length).toBeGreaterThan(0);
          expect(header).toBe(normalizeHeader(header));
          expect(requiredSet.has(header)).toBe(false);
          requiredSet.add(header);
        }

        // Optional headers must be normalized, unique, and disjoint from required headers
        const optionalSet = new Set<string>();
        for (const header of schema.optionalHeaders) {
          expect(header.length).toBeGreaterThan(0);
          expect(header).toBe(normalizeHeader(header));
          expect(requiredSet.has(header)).toBe(false);
          expect(optionalSet.has(header)).toBe(false);
          optionalSet.add(header);
        }

        // Every required header must map to a canonical field, and all mapped keys must be known
        const knownHeaders = getKnownHeaders(schema);
        for (const req of schema.requiredHeaders) {
          expect(schema.columnMapping[req]).toBeDefined();
        }
        for (const mappedHeader of Object.keys(schema.columnMapping)) {
          expect(knownHeaders.has(mappedHeader)).toBe(true);
        }
      }
    }
  });

  it("keeps v1 header signatures mutually distinguishable across datasets for auto-detection", () => {
    const allSchemas = getAllSchemaVersions();

    for (const candidate of allSchemas) {
      const candidateHeaders = getKnownHeaders(candidate);
      for (const other of allSchemas) {
        if (candidate.dataset === other.dataset) continue;
        const otherFullyMatchesCandidate = other.requiredHeaders.every((h) =>
          candidateHeaders.has(h)
        );
        expect(otherFullyMatchesCandidate).toBe(false);
      }
    }
  });

  it("includes known optional headers in getKnownHeaders and maps Shopee Deal Price to unitPriceThb", () => {
    const shopeeV1 = getSchemaVersions("shopee")[0]!;
    const known = getKnownHeaders(shopeeV1);
    expect(known.has("Deal Price")).toBe(true);
    expect(known.has("Product Subtotal")).toBe(true);
    expect(shopeeV1.columnMapping["Deal Price"]).toBe("unitPriceThb");

    const fieldMap = buildFieldToHeaderMap(shopeeV1);
    expect(fieldMap.unitPriceThb).toBe("Deal Price");
    expect(fieldMap.lineTotalThb).toBe("Product Subtotal");
  });
});

describe("header normalization helpers", () => {
  it("strips a leading UTF-8 BOM without altering normal text", () => {
    expect(stripBom("\uFEFFหมายเลขคำสั่งซื้อ")).toBe("หมายเลขคำสั่งซื้อ");
    expect(stripBom("Order ID")).toBe("Order ID");
    expect(stripBom("")).toBe("");
  });

  it("normalizes single and multiple headers by stripping BOM and trimming whitespace", () => {
    expect(normalizeHeader("\uFEFF หมายเลขคำสั่งซื้อ \t")).toBe("หมายเลขคำสั่งซื้อ");
    expect(
      normalizeHeaders(["\uFEFFOrder ID ", " Order Status", "Quantity  "])
    ).toEqual(["Order ID", "Order Status", "Quantity"]);
  });
});
