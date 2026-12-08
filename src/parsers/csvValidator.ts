import fs from "node:fs";
import path from "node:path";
import { parse } from "csv-parse/sync";
import {
  type DatasetType,
  type HeaderSchemaVersion,
  getKnownHeaders,
  getSchemaVersions,
  normalizeHeaders,
  stripBom,
} from "./schemaRegistry.js";

export type CsvValidationErrorCode =
  | "FILE_NOT_FOUND"
  | "NOT_A_FILE"
  | "INVALID_EXTENSION"
  | "EMPTY_FILE"
  | "BINARY_CONTENT"
  | "INVALID_ENCODING"
  | "MALFORMED_CSV"
  | "MISSING_HEADER_ROW"
  | "DUPLICATE_HEADERS"
  | "SCHEMA_MISMATCH"
  | "STRICT_EXTRA_HEADERS";

export type CsvValidationWarningCode = "EXTRA_HEADERS" | "NO_DATA_ROWS";

export interface CsvValidationIssue {
  code: CsvValidationErrorCode;
  message: string;
}

export interface CsvValidationWarning {
  code: CsvValidationWarningCode;
  message: string;
}

export interface CsvFileInspectionResult {
  ok: boolean;
  filePath: string;
  headers: string[];
  dataRowCount: number;
  errors: CsvValidationIssue[];
  warnings: CsvValidationWarning[];
}

export interface HeaderValidationOptions {
  /**
   * When true, unrecognized extra headers fail validation instead of emitting a warning.
   * Defaults to false (resilient to additive platform export changes).
   */
  strictHeaders?: boolean;
  /** Optional schema versions override (useful for testing v2+ schemas or custom configs). */
  schemas?: readonly HeaderSchemaVersion[];
}

export interface ClosestSchemaDiagnostic {
  dataset: DatasetType;
  version: string;
  missingHeaders: string[];
  extraHeaders: string[];
  matchedRequiredCount: number;
  totalRequiredCount: number;
}

export interface HeaderMatchResult {
  valid: boolean;
  matchedSchema: HeaderSchemaVersion | null;
  missingHeaders: string[];
  extraHeaders: string[];
  closestMatch: ClosestSchemaDiagnostic | null;
  errors: CsvValidationIssue[];
  warnings: CsvValidationWarning[];
}

export interface CsvFileValidationResult {
  valid: boolean;
  filePath: string;
  dataset: DatasetType;
  headers: string[];
  dataRowCount: number;
  matchedSchema: HeaderSchemaVersion | null;
  missingHeaders: string[];
  extraHeaders: string[];
  closestMatch: ClosestSchemaDiagnostic | null;
  errors: CsvValidationIssue[];
  warnings: CsvValidationWarning[];
}

const BINARY_SAMPLE_BYTES = 8192;

function hasPrefix(buffer: Buffer, bytes: readonly number[]): boolean {
  if (buffer.length < bytes.length) return false;
  return bytes.every((b, idx) => buffer[idx] === b);
}

/**
 * Detects common non-CSV binary signatures (e.g. .xlsx/.zip, .xls, .pdf, images)
 * or embedded NUL bytes that never appear in valid UTF-8 CSV files.
 */
export function isBinaryBuffer(buffer: Buffer): boolean {
  // ZIP / XLSX / DOCX magic bytes (PK\x03\x04, PK\x05\x06, PK\x07\x08)
  if (
    hasPrefix(buffer, [0x50, 0x4b, 0x03, 0x04]) ||
    hasPrefix(buffer, [0x50, 0x4b, 0x05, 0x06]) ||
    hasPrefix(buffer, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return true;
  }

  // Legacy Excel .xls (OLE2 compound file)
  if (hasPrefix(buffer, [0xd0, 0xcf, 0x11, 0xe0])) {
    return true;
  }

  // PDF (%PDF-)
  if (hasPrefix(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return true;
  }

  // PNG / JPEG / GIF
  if (
    hasPrefix(buffer, [0x89, 0x50, 0x4e, 0x47]) ||
    hasPrefix(buffer, [0xff, 0xd8, 0xff]) ||
    hasPrefix(buffer, [0x47, 0x49, 0x46, 0x38])
  ) {
    return true;
  }

  // NUL byte check on leading slice
  const sampleLength = Math.min(buffer.length, BINARY_SAMPLE_BYTES);
  for (let i = 0; i < sampleLength; i++) {
    if (buffer[i] === 0x00) {
      return true;
    }
  }

  return false;
}

/**
 * Layer 1: Validates that a path points to a readable, non-empty, valid UTF-8 CSV file
 * and extracts its normalized header row and data row count.
 */
export function inspectCsvFile(filePath: string): CsvFileInspectionResult {
  const baseFailure = (
    code: CsvValidationErrorCode,
    message: string
  ): CsvFileInspectionResult => ({
    ok: false,
    filePath,
    headers: [],
    dataRowCount: 0,
    errors: [{ code, message }],
    warnings: [],
  });

  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return baseFailure("FILE_NOT_FOUND", `File not found: ${filePath}`);
  }

  if (!stat.isFile()) {
    return baseFailure("NOT_A_FILE", `Path is not a file: ${filePath}`);
  }

  const ext = path.extname(filePath).toLowerCase();
  if (ext !== ".csv") {
    return baseFailure(
      "INVALID_EXTENSION",
      `Unsupported file extension "${ext || "(none)"}" for "${path.basename(filePath)}": only .csv files are accepted.`
    );
  }

  const buffer = fs.readFileSync(filePath);
  if (buffer.length === 0) {
    return baseFailure(
      "EMPTY_FILE",
      `CSV file "${path.basename(filePath)}" is empty (0 bytes).`
    );
  }

  if (isBinaryBuffer(buffer)) {
    return baseFailure(
      "BINARY_CONTENT",
      `File "${path.basename(filePath)}" appears to contain binary data (e.g., an .xlsx or non-text file renamed to .csv).`
    );
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return baseFailure(
      "INVALID_ENCODING",
      `File "${path.basename(filePath)}" is not valid UTF-8. If exported from Excel, please save as "CSV UTF-8".`
    );
  }

  const cleanText = stripBom(text);
  if (cleanText.trim().length === 0) {
    return baseFailure(
      "EMPTY_FILE",
      `CSV file "${path.basename(filePath)}" contains only whitespace.`
    );
  }

  let records: string[][];
  try {
    records = parse(cleanText, {
      skip_empty_lines: true,
      relax_column_count: false,
    }) as string[][];
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return baseFailure(
      "MALFORMED_CSV",
      `Malformed CSV in "${path.basename(filePath)}": ${detail}`
    );
  }

  const rawHeaderRow = records[0];
  if (!rawHeaderRow || rawHeaderRow.length === 0) {
    return baseFailure(
      "MISSING_HEADER_ROW",
      `CSV file "${path.basename(filePath)}" does not contain a header row.`
    );
  }

  const headers = normalizeHeaders(rawHeaderRow);
  const nonEmptyHeaders = headers.filter((h) => h.length > 0);
  if (nonEmptyHeaders.length === 0) {
    return baseFailure(
      "MISSING_HEADER_ROW",
      `CSV file "${path.basename(filePath)}" has an empty header row.`
    );
  }

  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const header of nonEmptyHeaders) {
    if (seen.has(header) && !duplicates.includes(header)) {
      duplicates.push(header);
    }
    seen.add(header);
  }

  if (duplicates.length > 0) {
    return baseFailure(
      "DUPLICATE_HEADERS",
      `CSV file "${path.basename(filePath)}" contains duplicate header column(s): ${duplicates.join(", ")}.`
    );
  }

  const dataRowCount = Math.max(0, records.length - 1);
  const warnings: CsvValidationWarning[] = [];
  if (dataRowCount === 0) {
    warnings.push({
      code: "NO_DATA_ROWS",
      message: `CSV file "${path.basename(filePath)}" has a valid header row but 0 data rows.`,
    });
  }

  return {
    ok: true,
    filePath,
    headers,
    dataRowCount,
    errors: [],
    warnings,
  };
}

function isBetterDiagnostic(
  candidate: ClosestSchemaDiagnostic,
  current: ClosestSchemaDiagnostic | null
): boolean {
  if (!current) return true;

  const candidateRatio =
    candidate.totalRequiredCount > 0
      ? candidate.matchedRequiredCount / candidate.totalRequiredCount
      : 0;
  const currentRatio =
    current.totalRequiredCount > 0
      ? current.matchedRequiredCount / current.totalRequiredCount
      : 0;

  if (candidateRatio !== currentRatio) {
    return candidateRatio > currentRatio;
  }
  if (candidate.missingHeaders.length !== current.missingHeaders.length) {
    return candidate.missingHeaders.length < current.missingHeaders.length;
  }
  return candidate.extraHeaders.length < current.extraHeaders.length;
}

/**
 * Layer 2: Matches normalized CSV headers against a prioritized list of versioned schemas.
 * Schemas are checked in array order (put v2 before v1 so newer versions match first).
 */
export function matchHeadersAgainstSchemas(
  rawHeaders: readonly string[],
  schemas: readonly HeaderSchemaVersion[],
  options: { strictHeaders?: boolean } = {}
): HeaderMatchResult {
  const strictHeaders = options.strictHeaders ?? false;
  const headers = normalizeHeaders(rawHeaders);
  const headerSet = new Set(headers);

  let closestMatch: ClosestSchemaDiagnostic | null = null;
  let firstStrictExtraFailure: {
    schema: HeaderSchemaVersion;
    extraHeaders: string[];
  } | null = null;

  for (const schema of schemas) {
    const missingHeaders = schema.requiredHeaders.filter(
      (req) => !headerSet.has(req)
    );
    const knownHeaders = getKnownHeaders(schema);
    const extraHeaders = headers.filter(
      (h) => h.length > 0 && !knownHeaders.has(h)
    );
    const matchedRequiredCount =
      schema.requiredHeaders.length - missingHeaders.length;

    const diagnostic: ClosestSchemaDiagnostic = {
      dataset: schema.dataset,
      version: schema.version,
      missingHeaders,
      extraHeaders,
      matchedRequiredCount,
      totalRequiredCount: schema.requiredHeaders.length,
    };

    if (isBetterDiagnostic(diagnostic, closestMatch)) {
      closestMatch = diagnostic;
    }

    if (missingHeaders.length === 0) {
      if (extraHeaders.length > 0 && strictHeaders) {
        if (!firstStrictExtraFailure) {
          firstStrictExtraFailure = { schema, extraHeaders };
        }
        // Keep checking in case another schema version accepts these headers without extras
        continue;
      }

      const warnings: CsvValidationWarning[] = [];
      if (extraHeaders.length > 0) {
        warnings.push({
          code: "EXTRA_HEADERS",
          message: `Matched ${schema.dataset} (${schema.version}) with unrecognized extra column(s): ${extraHeaders.join(", ")}.`,
        });
      }

      return {
        valid: true,
        matchedSchema: schema,
        missingHeaders: [],
        extraHeaders,
        closestMatch: diagnostic,
        errors: [],
        warnings,
      };
    }
  }

  if (firstStrictExtraFailure) {
    const { schema, extraHeaders } = firstStrictExtraFailure;
    return {
      valid: false,
      matchedSchema: null,
      missingHeaders: [],
      extraHeaders,
      closestMatch,
      errors: [
        {
          code: "STRICT_EXTRA_HEADERS",
          message: `Strict header validation failed for ${schema.dataset} (${schema.version}): unrecognized extra column(s): ${extraHeaders.join(", ")}.`,
        },
      ],
      warnings: [],
    };
  }

  let mismatchMessage = "CSV headers do not match any registered schema version.";
  if (closestMatch) {
    const parts = [
      `closest: ${closestMatch.dataset} ${closestMatch.version}`,
      `missing: [${closestMatch.missingHeaders.join(", ")}]`,
    ];
    if (closestMatch.extraHeaders.length > 0) {
      parts.push(`unrecognized: [${closestMatch.extraHeaders.join(", ")}]`);
    }
    mismatchMessage = `CSV headers do not match any registered schema (${parts.join("; ")}).`;
  }

  return {
    valid: false,
    matchedSchema: null,
    missingHeaders: closestMatch?.missingHeaders ?? [],
    extraHeaders: closestMatch?.extraHeaders ?? [],
    closestMatch,
    errors: [{ code: "SCHEMA_MISMATCH", message: mismatchMessage }],
    warnings: [],
  };
}

/**
 * End-to-end single-file validator combining Layer 1 (File & CSV Guard)
 * and Layer 2 (Versioned Header Matching) for a specific dataset type.
 */
export function validateCsvFile(
  filePath: string,
  dataset: DatasetType,
  options: HeaderValidationOptions = {}
): CsvFileValidationResult {
  const inspection = inspectCsvFile(filePath);
  if (!inspection.ok) {
    return {
      valid: false,
      filePath,
      dataset,
      headers: [],
      dataRowCount: 0,
      matchedSchema: null,
      missingHeaders: [],
      extraHeaders: [],
      closestMatch: null,
      errors: inspection.errors,
      warnings: inspection.warnings,
    };
  }

  const schemas = options.schemas ?? getSchemaVersions(dataset);
  const headerMatch = matchHeadersAgainstSchemas(inspection.headers, schemas, {
    strictHeaders: options.strictHeaders,
  });

  return {
    valid: headerMatch.valid,
    filePath,
    dataset,
    headers: inspection.headers,
    dataRowCount: inspection.dataRowCount,
    matchedSchema: headerMatch.matchedSchema,
    missingHeaders: headerMatch.missingHeaders,
    extraHeaders: headerMatch.extraHeaders,
    closestMatch: headerMatch.closestMatch,
    errors: headerMatch.errors,
    warnings: [...inspection.warnings, ...headerMatch.warnings],
  };
}
