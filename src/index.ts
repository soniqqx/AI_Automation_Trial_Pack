import "dotenv/config";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import {
  type ExcelDateOrder,
  type LoadSalesDataResult,
  isValidIsoDate,
  loadSalesData,
} from "./parsers/index.js";
import { DATASET_TYPES } from "./parsers/schemaRegistry.js";

export interface CliOptions {
  targetDate: string;
  dataDir: string;
  outputDir: string;
  sendLark: boolean;
  strictHeaders: boolean;
  skipInvalidRows: boolean;
  excelDateOrder?: ExcelDateOrder;
}

export function parseCliArgs(argv: string[]): CliOptions {
  let targetDate = "2026-12-07";
  let dataDir = process.env.DATA_DIR || "./data";
  let sendLark = false;
  let strictHeaders = false;
  let skipInvalidRows = false;
  let excelDateOrder: ExcelDateOrder | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--date") {
      const rawDate = argv[i + 1] ?? "";
      if (!isValidIsoDate(rawDate)) {
        throw new Error(
          `Invalid --date value "${rawDate}". Expected a valid calendar date in YYYY-MM-DD format.`
        );
      }
      targetDate = rawDate.trim();
      i++;
    } else if (arg === "--data-dir" && argv[i + 1]) {
      dataDir = argv[i + 1]!;
      i++;
    } else if (arg === "--send-lark") {
      sendLark = true;
    } else if (arg === "--strict-headers") {
      strictHeaders = true;
    } else if (arg === "--skip-invalid-rows") {
      skipInvalidRows = true;
    } else if (arg === "--excel-date-order") {
      const rawValue = argv[i + 1] ?? "";
      const normalized = rawValue.toLowerCase();
      if (normalized !== "dmy" && normalized !== "mdy") {
        throw new Error(
          `Invalid --excel-date-order value "${rawValue}". Expected "dmy" or "mdy".`
        );
      }
      excelDateOrder = normalized;
      i++;
    }
  }

  return {
    targetDate,
    dataDir,
    outputDir: process.env.OUTPUT_DIR || "./output",
    sendLark,
    strictHeaders,
    skipInvalidRows,
    excelDateOrder,
  };
}

export interface CliLogger {
  log: (message: string) => void;
  warn: (message: string) => void;
  error: (message: string) => void;
}

export interface CliRuntimeDeps {
  logger?: CliLogger;
  isInteractive?: boolean;
  confirmContinue?: (promptMessage: string) => Promise<boolean>;
}

async function defaultConfirmContinue(promptMessage: string): Promise<boolean> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    const answer = (await rl.question(promptMessage)).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

/**
 * Executes the CLI data ingestion & validation pipeline (Phases 1–2).
 * Handles file/header errors fail-fast and applies the quarantine policy for invalid rows:
 * - --skip-invalid-rows: proceeds excluding invalid rows from metrics
 * - interactive TTY: prints column-level summary and prompts user [y/N]
 * - non-interactive without flag: aborts safely for Cron/CI reliability
 */
export async function runCliPipeline(
  options: CliOptions,
  deps: CliRuntimeDeps = {}
): Promise<{ exitCode: number; loaded: LoadSalesDataResult }> {
  const logger = deps.logger ?? console;
  const isInteractive =
    deps.isInteractive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const confirmContinue = deps.confirmContinue ?? defaultConfirmContinue;

  logger.log(
    `Morning Sales Brief Bot (targetDate=${options.targetDate}, dataDir=${options.dataDir}, outputDir=${options.outputDir}, strictHeaders=${options.strictHeaders})`
  );

  const loaded = loadSalesData(options.dataDir, {
    strictHeaders: options.strictHeaders,
    excelDateOrder: options.excelDateOrder,
  });

  if (!loaded.ok) {
    if (loaded.stage === "products") {
      logger.error(
        `Products catalog validation failed: ${loaded.error ?? "Unknown products CSV error."}`
      );
      return { exitCode: 1, loaded };
    }

    logger.error(
      `Dataset validation failed (${loaded.detection.errors.length} error(s)):`
    );
    for (const err of loaded.detection.errors) {
      const codeLabel = err.causeCode
        ? `${err.code}:${err.causeCode}`
        : err.code;
      logger.error(`  [ERROR] [${codeLabel}] ${err.message}`);
    }
    return { exitCode: 1, loaded };
  }

  logger.log("Validated input datasets:");
  for (const dataset of DATASET_TYPES) {
    const file = loaded.detection.datasets[dataset];
    if (!file) continue;
    logger.log(
      `  - ${dataset.padEnd(8)} : ${file.fileName} (${file.matchedSchema.version}, ${file.dataRowCount} rows)`
    );
  }

  for (const warning of loaded.detection.warnings) {
    logger.warn(`  [WARN] [${warning.code}] ${warning.message}`);
  }

  if (loaded.rejectedRows.length > 0) {
    logger.warn(
      `[WARN] Detected ${loaded.rejectedRows.length} invalid row(s) excluded from normalized lines:`
    );
    for (const summary of loaded.rejectedSummary) {
      const codeDetail = Object.entries(summary.codes)
        .map(([code, count]) => `${code}: ${count}`)
        .join(", ");
      const rowPreview =
        summary.rowNumbers.length <= 5
          ? summary.rowNumbers.join(", ")
          : `${summary.rowNumbers.slice(0, 5).join(", ")}, ...`;
      logger.warn(
        `  - ${summary.platform} (${summary.fileName}) | column "${summary.column}": ${summary.affectedRowCount} row(s) [${codeDetail}] (rows: ${rowPreview})`
      );
      logger.warn(`    Reason: ${summary.sampleMessage}`);
    }

    // Fail-fast if an entire platform had every row rejected (systemic file/format error)
    const fullyRejectedPlatforms = Object.values(loaded.byPlatform).filter(
      (p) => p.rawRowCount > 0 && p.lines.length === 0
    );
    if (fullyRejectedPlatforms.length > 0) {
      const detail = fullyRejectedPlatforms
        .map((p) => `${p.platform} (${p.fileName})`)
        .join(", ");
      logger.error(
        `Aborting: all rows were rejected for ${detail} (0 valid rows remaining). Fix the input file or re-run with the suggested option above.`
      );
      return { exitCode: 1, loaded };
    }

    if (options.skipInvalidRows) {
      logger.warn(
        `Proceeding with --skip-invalid-rows: ${loaded.rejectedRows.length} invalid row(s) will be excluded from metrics.`
      );
    } else if (isInteractive) {
      const proceed = await confirmContinue(
        `Continue excluding ${loaded.rejectedRows.length} invalid row(s) from metrics? [y/N] `
      );
      if (!proceed) {
        logger.error("Aborted by user due to invalid rows.");
        return { exitCode: 1, loaded };
      }
    } else {
      logger.error(
        "Aborting in non-interactive mode because invalid rows were detected. Fix the CSV or re-run with --skip-invalid-rows."
      );
      return { exitCode: 1, loaded };
    }
  }

  const dq = loaded.dataQuality;
  const shopeeClean = loaded.byPlatform.shopee.lines.length;
  const lazadaClean = loaded.byPlatform.lazada.lines.length;
  const tiktokClean = loaded.byPlatform.tiktok.lines.length;

  logger.log("Normalized sales data ready:");
  logger.log(
    `  - Shopee   : ${dq.shopeeRawRows} raw -> ${shopeeClean} clean (${dq.shopeeDuplicateRowsRemoved} duplicate(s) removed)`
  );
  logger.log(`  - Lazada   : ${dq.lazadaRawRows} raw -> ${lazadaClean} clean`);
  logger.log(`  - TikTok   : ${dq.tiktokRawRows} raw -> ${tiktokClean} clean`);
  logger.log(
    `  - Total    : ${dq.totalNormalizedRows} normalized lines | ${dq.rejectedRowCount} rejected | ${dq.unknownSkuCount} unknown SKU(s)`
  );
  logger.log("Pipeline Phase 3–5 (metrics, AI brief, output) will be wired next.");

  return { exitCode: 0, loaded };
}

async function main(): Promise<void> {
  try {
    const options = parseCliArgs(process.argv.slice(2));
    const { exitCode } = await runCliPipeline(options);
    if (exitCode !== 0) {
      process.exitCode = exitCode;
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[ERROR] ${message}`);
    process.exitCode = 1;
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
  void main();
}
