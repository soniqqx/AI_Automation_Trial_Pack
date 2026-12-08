import fs from "node:fs";
import path from "node:path";
import {
  type CsvValidationErrorCode,
  type CsvValidationWarning,
  inspectCsvFile,
  matchHeadersAgainstSchemas,
} from "./csvValidator.js";
import {
  DATASET_TYPES,
  type DatasetType,
  HEADER_SCHEMA_REGISTRY,
  type HeaderSchemaVersion,
} from "./schemaRegistry.js";

export type DatasetDetectionErrorCode =
  | "DIRECTORY_NOT_FOUND"
  | "NOT_A_DIRECTORY"
  | "INVALID_FILE"
  | "UNRECOGNIZED_DATASET"
  | "AMBIGUOUS_DATASET"
  | "DUPLICATE_DATASET"
  | "MISSING_DATASET";

export interface DatasetDetectionError {
  code: DatasetDetectionErrorCode;
  message: string;
  filePath?: string;
  dataset?: DatasetType;
  causeCode?: CsvValidationErrorCode;
}

export interface DatasetDetectionWarning {
  filePath: string;
  dataset: DatasetType;
  code: CsvValidationWarning["code"];
  message: string;
}

export interface DetectedDatasetFile {
  dataset: DatasetType;
  filePath: string;
  fileName: string;
  matchedSchema: HeaderSchemaVersion;
  headers: string[];
  dataRowCount: number;
  extraHeaders: string[];
  warnings: CsvValidationWarning[];
}

export interface DetectDatasetsOptions {
  /** When true, unrecognized extra columns fail detection instead of emitting a warning (default: false). */
  strictHeaders?: boolean;
  /** Datasets required to be present in the directory (defaults to shopee, lazada, tiktok, products). */
  requiredDatasets?: readonly DatasetType[];
  /** Optional schema registry override (useful for testing custom or v2+ schemas). */
  registry?: Readonly<Record<DatasetType, readonly HeaderSchemaVersion[]>>;
}

export interface DatasetDetectionResult {
  valid: boolean;
  dataDir: string;
  datasets: Partial<Record<DatasetType, DetectedDatasetFile>>;
  ignoredFiles: string[];
  errors: DatasetDetectionError[];
  warnings: DatasetDetectionWarning[];
}

const IGNORED_SYSTEM_FILES = new Set([
  ".ds_store",
  "thumbs.db",
  "desktop.ini",
  ".gitkeep",
]);

/** Returns true for common OS/repository metadata files that should not break dataset scanning. */
export function isSystemIgnoredFile(fileName: string): boolean {
  return IGNORED_SYSTEM_FILES.has(fileName.toLowerCase());
}

/**
 * Scans a data directory and auto-detects each e-commerce dataset (shopee, lazada, tiktok, products)
 * purely from CSV file content and versioned header signatures, independent of filenames.
 */
export function detectDatasetsInDirectory(
  dataDir: string,
  options: DetectDatasetsOptions = {}
): DatasetDetectionResult {
  const strictHeaders = options.strictHeaders ?? false;
  const requiredDatasets = options.requiredDatasets ?? DATASET_TYPES;
  const registry = options.registry ?? HEADER_SCHEMA_REGISTRY;

  const baseFailure = (
    code: DatasetDetectionErrorCode,
    message: string
  ): DatasetDetectionResult => ({
    valid: false,
    dataDir,
    datasets: {},
    ignoredFiles: [],
    errors: [{ code, message }],
    warnings: [],
  });

  let stat: fs.Stats;
  try {
    stat = fs.statSync(dataDir);
  } catch {
    return baseFailure(
      "DIRECTORY_NOT_FOUND",
      `Data directory not found: ${dataDir}`
    );
  }

  if (!stat.isDirectory()) {
    return baseFailure(
      "NOT_A_DIRECTORY",
      `Data path is not a directory: ${dataDir}`
    );
  }

  const entries = fs
    .readdirSync(dataDir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));

  const ignoredFiles: string[] = [];
  const errors: DatasetDetectionError[] = [];
  const warnings: DatasetDetectionWarning[] = [];
  const matchesByDataset = new Map<DatasetType, DetectedDatasetFile[]>();

  const allSchemas: HeaderSchemaVersion[] = DATASET_TYPES.flatMap(
    (dataset) => registry[dataset]
  );

  for (const entry of entries) {
    // Ignore subdirectories (e.g., archive/ or backups/)
    if (entry.isDirectory()) {
      continue;
    }

    if (isSystemIgnoredFile(entry.name)) {
      ignoredFiles.push(entry.name);
      continue;
    }

    const filePath = path.join(dataDir, entry.name);
    const inspection = inspectCsvFile(filePath);
    if (!inspection.ok) {
      for (const issue of inspection.errors) {
        errors.push({
          code: "INVALID_FILE",
          filePath,
          causeCode: issue.code,
          message: issue.message,
        });
      }
      continue;
    }

    const datasetMatches: Array<{
      dataset: DatasetType;
      schema: HeaderSchemaVersion;
      extraHeaders: string[];
      warnings: CsvValidationWarning[];
    }> = [];

    for (const dataset of DATASET_TYPES) {
      const match = matchHeadersAgainstSchemas(
        inspection.headers,
        registry[dataset],
        { strictHeaders }
      );
      if (match.valid && match.matchedSchema) {
        datasetMatches.push({
          dataset,
          schema: match.matchedSchema,
          extraHeaders: match.extraHeaders,
          warnings: match.warnings,
        });
      }
    }

    if (datasetMatches.length === 0) {
      // Run combined diagnostic across all schemas for a clear, actionable error message
      const diagnostic = matchHeadersAgainstSchemas(
        inspection.headers,
        allSchemas,
        { strictHeaders }
      );
      const primaryError = diagnostic.errors[0];
      errors.push({
        code: "UNRECOGNIZED_DATASET",
        filePath,
        causeCode: primaryError?.code,
        message: `File "${entry.name}": ${primaryError?.message ?? "CSV headers do not match any supported dataset."}`,
      });
      continue;
    }

    if (datasetMatches.length > 1) {
      const matchedNames = datasetMatches
        .map((m) => `${m.dataset} (${m.schema.version})`)
        .join(", ");
      errors.push({
        code: "AMBIGUOUS_DATASET",
        filePath,
        message: `File "${entry.name}" ambiguously matched multiple datasets: ${matchedNames}.`,
      });
      continue;
    }

    const winner = datasetMatches[0]!;
    const combinedWarnings = [...inspection.warnings, ...winner.warnings];
    const detected: DetectedDatasetFile = {
      dataset: winner.dataset,
      filePath,
      fileName: entry.name,
      matchedSchema: winner.schema,
      headers: inspection.headers,
      dataRowCount: inspection.dataRowCount,
      extraHeaders: winner.extraHeaders,
      warnings: combinedWarnings,
    };

    const existing = matchesByDataset.get(winner.dataset) ?? [];
    existing.push(detected);
    matchesByDataset.set(winner.dataset, existing);
  }

  const datasets: Partial<Record<DatasetType, DetectedDatasetFile>> = {};

  for (const [dataset, files] of matchesByDataset.entries()) {
    if (files.length > 1) {
      const names = files.map((f) => f.fileName).join(", ");
      errors.push({
        code: "DUPLICATE_DATASET",
        dataset,
        message: `Multiple files matched dataset "${dataset}": ${names}. Keep only one file per platform to avoid double counting.`,
      });
    } else if (files[0]) {
      const file = files[0];
      datasets[dataset] = file;
      for (const warning of file.warnings) {
        warnings.push({
          filePath: file.filePath,
          dataset,
          code: warning.code,
          message: `[${file.fileName}] ${warning.message}`,
        });
      }
    }
  }

  for (const required of requiredDatasets) {
    if (!matchesByDataset.has(required)) {
      errors.push({
        code: "MISSING_DATASET",
        dataset: required,
        message: `Missing required dataset "${required}" in directory "${dataDir}".`,
      });
    }
  }

  return {
    valid: errors.length === 0,
    dataDir,
    datasets,
    ignoredFiles,
    errors,
    warnings,
  };
}
