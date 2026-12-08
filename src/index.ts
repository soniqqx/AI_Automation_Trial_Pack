import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type DatasetDetectionResult,
  detectDatasetsInDirectory,
} from "./parsers/datasetDetector.js";
import { DATASET_TYPES } from "./parsers/schemaRegistry.js";

export interface CliOptions {
  targetDate: string;
  dataDir: string;
  outputDir: string;
  sendLark: boolean;
  strictHeaders: boolean;
}

export function parseCliArgs(argv: string[]): CliOptions {
  let targetDate = "2026-12-07";
  let dataDir = process.env.DATA_DIR || "./data";
  let sendLark = false;
  let strictHeaders = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--date" && argv[i + 1]) {
      targetDate = argv[i + 1]!;
      i++;
    } else if (arg === "--data-dir" && argv[i + 1]) {
      dataDir = argv[i + 1]!;
      i++;
    } else if (arg === "--send-lark") {
      sendLark = true;
    } else if (arg === "--strict-headers") {
      strictHeaders = true;
    }
  }

  return {
    targetDate,
    dataDir,
    outputDir: process.env.OUTPUT_DIR || "./output",
    sendLark,
    strictHeaders,
  };
}

export interface CliLogger {
  log: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
}

/**
 * Runs input dataset auto-detection and CSV schema validation for the CLI.
 * Returns the detection result along with the suggested process exit code (0 or 1).
 */
export function runDatasetValidation(
  options: CliOptions,
  logger: CliLogger = console
): { exitCode: number; detection: DatasetDetectionResult } {
  logger.log(
    `Morning Sales Brief Bot (targetDate=${options.targetDate}, dataDir=${options.dataDir}, outputDir=${options.outputDir}, strictHeaders=${options.strictHeaders})`
  );

  const detection = detectDatasetsInDirectory(options.dataDir, {
    strictHeaders: options.strictHeaders,
  });

  if (!detection.valid) {
    logger.error(
      `Dataset validation failed (${detection.errors.length} error(s)):`
    );
    for (const err of detection.errors) {
      const codeLabel = err.causeCode
        ? `${err.code}:${err.causeCode}`
        : err.code;
      logger.error(`  [ERROR] [${codeLabel}] ${err.message}`);
    }
    return { exitCode: 1, detection };
  }

  logger.log("Validated input datasets:");
  for (const dataset of DATASET_TYPES) {
    const file = detection.datasets[dataset];
    if (!file) continue;
    logger.log(
      `  - ${dataset.padEnd(8)} : ${file.fileName} (${file.matchedSchema.version}, ${file.dataRowCount} rows)`
    );
  }

  if (detection.warnings.length > 0) {
    for (const warning of detection.warnings) {
      logger.warn(`  [WARN] [${warning.code}] ${warning.message}`);
    }
  }

  logger.log("Dataset validation passed. Pipeline modules will be wired in Phase 2–5.");
  return { exitCode: 0, detection };
}

function main(): void {
  const options = parseCliArgs(process.argv.slice(2));
  const { exitCode } = runDatasetValidation(options);
  if (exitCode !== 0) {
    process.exitCode = exitCode;
  }
}

function isExecutedDirectly(): boolean {
  const entryArg = process.argv[1];
  if (!entryArg) return false;
  const currentFile = path.resolve(fileURLToPath(import.meta.url));
  const invokedFile = path.resolve(entryArg);
  return process.platform === "win32"
    ? currentFile.toLowerCase() === invokedFile.toLowerCase()
    : currentFile === invokedFile;
}

if (isExecutedDirectly()) {
  main();
}
