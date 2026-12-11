import "dotenv/config";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import {
  type GeneratedBriefResult,
  generateMorningBrief,
} from "./ai/index.js";
import { buildSalesBriefPayload } from "./metrics/index.js";
import {
  describeColumnIssue,
  formatBriefSummaryLines,
  formatDatasetError,
  formatFullPlatformAbortLines,
  formatMetricsSummaryLines,
  formatRowPreview,
  getDatasetLabel,
  hasExcelDateIssue,
  sendBriefToLark,
  writeBriefMarkdownReport,
  writeMetricsJsonReport,
  writeNormalizedOrdersCsv,
} from "./output/index.js";
import {
  type ExcelDateOrder,
  type LoadSalesDataResult,
  isValidIsoDate,
  loadSalesData,
} from "./parsers/index.js";
import { DATASET_TYPES } from "./parsers/schemaRegistry.js";
import type { SalesBriefPayload } from "./types/sales.js";

export interface CliOptions {
  targetDate: string;
  dataDir: string;
  outputDir: string;
  sendLark: boolean;
  strictHeaders: boolean;
  skipInvalidRows: boolean;
  noAi: boolean;
  excelDateOrder?: ExcelDateOrder;
}

export function parseCliArgs(argv: string[]): CliOptions {
  let targetDate = "2026-12-07";
  let dataDir = process.env.DATA_DIR || "./data";
  let outputDir = process.env.OUTPUT_DIR || "./output";
  let sendLark = false;
  let strictHeaders = false;
  let skipInvalidRows = false;
  let noAi = false;
  let excelDateOrder: ExcelDateOrder | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--date") {
      const rawDate = argv[i + 1] ?? "";
      if (!isValidIsoDate(rawDate)) {
        throw new Error(
          `รูปแบบวันที่ (--date) ไม่ถูกต้อง: "${rawDate}" — กรุณาระบุเป็น YYYY-MM-DD เช่น npm run brief -- --date 2026-12-07`
        );
      }
      targetDate = rawDate.trim();
      i++;
    } else if (arg === "--data-dir" && argv[i + 1]) {
      dataDir = argv[i + 1]!;
      i++;
    } else if (arg === "--output-dir" && argv[i + 1]) {
      outputDir = argv[i + 1]!;
      i++;
    } else if (arg === "--send-lark") {
      sendLark = true;
    } else if (arg === "--strict-headers") {
      strictHeaders = true;
    } else if (arg === "--skip-invalid-rows") {
      skipInvalidRows = true;
    } else if (arg === "--no-ai") {
      noAi = true;
    } else if (arg === "--excel-date-order") {
      const rawValue = argv[i + 1] ?? "";
      const normalized = rawValue.toLowerCase();
      if (normalized !== "dmy" && normalized !== "mdy") {
        throw new Error(
          `ค่า --excel-date-order ไม่ถูกต้อง: "${rawValue}" — รองรับเฉพาะ "dmy" (วัน/เดือน/ปี) หรือ "mdy" (เดือน/วัน/ปี)`
        );
      }
      excelDateOrder = normalized;
      i++;
    }
  }

  return {
    targetDate,
    dataDir,
    outputDir,
    sendLark,
    strictHeaders,
    skipInvalidRows,
    noAi,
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
  geminiApiKey?: string;
  larkWebhookUrl?: string;
  fetchImpl?: typeof fetch;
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
): Promise<{
  exitCode: number;
  loaded: LoadSalesDataResult;
  payload: SalesBriefPayload | null;
  brief: GeneratedBriefResult | null;
  outputFilePath: string | null;
  metricsFilePath: string | null;
  normalizedCsvPath: string | null;
  larkSent: boolean;
}> {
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
      logger.error("❌ ข้อมูลในไฟล์รายการสินค้าหลัก (products.csv) ไม่ถูกต้อง");
      logger.error(`  รายละเอียด: ${loaded.error ?? "ไม่ทราบสาเหตุ"}`);
      logger.error(
        "  → ตรวจสอบว่าไม่มี SKU ซ้ำ ชื่อสินค้าไม่ว่าง และราคาเป็นตัวเลขที่ถูกต้อง"
      );
      return {
        exitCode: 1,
        loaded,
        payload: null,
        brief: null,
        outputFilePath: null,
        metricsFilePath: null,
        normalizedCsvPath: null,
        larkSent: false,
      };
    }

    logger.error(
      `❌ ไม่สามารถเริ่มทำงานได้ (พบปัญหาไฟล์นำเข้า ${loaded.detection.errors.length} รายการ)`
    );
    loaded.detection.errors.forEach((err, index) => {
      const { problem, fix } = formatDatasetError(err);
      logger.error("");
      logger.error(`  ${index + 1}. ${problem}`);
      logger.error(`     → ${fix}`);
    });
    return {
        exitCode: 1,
        loaded,
        payload: null,
        brief: null,
        outputFilePath: null,
        metricsFilePath: null,
        normalizedCsvPath: null,
        larkSent: false,
      };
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
    logger.warn(`  ⚠️  ${warning.message}`);
  }

  if (loaded.rejectedRows.length > 0) {
    logger.warn("");
    logger.warn(
      `⚠️  พบข้อมูลที่ไม่ถูกต้อง ${loaded.rejectedRows.length} แถว (ไม่สามารถนำไปคำนวณได้)`
    );
    for (const summary of loaded.rejectedSummary) {
      logger.warn("");
      logger.warn(
        `  • ${getDatasetLabel(summary.platform)} (${summary.fileName}) — คอลัมน์ "${summary.column}"`
      );
      logger.warn(
        `    พบ ${summary.affectedRowCount} แถว (${formatRowPreview(summary.rowNumbers)})`
      );
      logger.warn(`    สาเหตุ: ${describeColumnIssue(summary)}`);
    }

    // Fail-fast if an entire platform had every row rejected (systemic file/format error)
    const fullyRejectedPlatforms = Object.values(loaded.byPlatform).filter(
      (p) => p.rawRowCount > 0 && p.lines.length === 0
    );
    if (fullyRejectedPlatforms.length > 0) {
      const abortLines = formatFullPlatformAbortLines(
        fullyRejectedPlatforms,
        hasExcelDateIssue(loaded.rejectedSummary)
      );
      for (const line of abortLines) {
        logger.error(line);
      }
      return {
        exitCode: 1,
        loaded,
        payload: null,
        brief: null,
        outputFilePath: null,
        metricsFilePath: null,
        normalizedCsvPath: null,
        larkSent: false,
      };
    }

    if (options.skipInvalidRows) {
      logger.warn("");
      logger.warn(
        `⚠️  กำลังดำเนินการต่อโดยข้าม ${loaded.rejectedRows.length} แถวที่มีปัญหา (--skip-invalid-rows)`
      );
    } else if (isInteractive) {
      const proceed = await confirmContinue(
        `\nต้องการข้าม ${loaded.rejectedRows.length} แถวที่มีปัญหา แล้วคำนวณยอดขายต่อหรือไม่? [y/N] `
      );
      if (!proceed) {
        logger.error(
          "❌ ยกเลิกการทำงานตามที่ผู้ใช้เลือก กรุณาแก้ไขข้อมูลในไฟล์ CSV แล้วลองใหม่อีกครั้ง"
        );
        return {
        exitCode: 1,
        loaded,
        payload: null,
        brief: null,
        outputFilePath: null,
        metricsFilePath: null,
        normalizedCsvPath: null,
        larkSent: false,
      };
      }
    } else {
      logger.error("");
      logger.error("❌ หยุดการทำงานเพื่อป้องกันยอดขายไม่ครบถ้วน");
      logger.error(
        "  → แก้ไขข้อมูลในไฟล์ CSV หรือรันใหม่พร้อมข้ามแถวที่เสียด้วยคำสั่ง:"
      );
      logger.error("    npm run brief -- --skip-invalid-rows");
      return {
        exitCode: 1,
        loaded,
        payload: null,
        brief: null,
        outputFilePath: null,
        metricsFilePath: null,
        normalizedCsvPath: null,
        larkSent: false,
      };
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

  const payload = buildSalesBriefPayload(
    loaded.lines,
    loaded.dataQuality,
    options.targetDate
  );

  for (const line of formatMetricsSummaryLines(payload)) {
    logger.log(line);
  }

  const brief = await generateMorningBrief(payload, {
    disableAi: options.noAi,
    apiKey: deps.geminiApiKey,
    fetchImpl: deps.fetchImpl,
  });

  for (const line of formatBriefSummaryLines(brief)) {
    logger.log(line);
  }

  const { filePath: outputFilePath } = writeBriefMarkdownReport(
    options.outputDir,
    payload,
    brief
  );
  const { filePath: metricsFilePath } = writeMetricsJsonReport(
    options.outputDir,
    payload,
    brief
  );
  const { filePath: normalizedCsvPath, rowCount: normalizedRowCount } =
    writeNormalizedOrdersCsv(options.outputDir, loaded.lines);

  logger.log("");
  logger.log(`✅ บันทึกไฟล์สรุปเรียบร้อยแล้ว: ${outputFilePath}`);
  logger.log(`✅ บันทึกตัวเลข Source of Truth: ${metricsFilePath}`);
  logger.log(
    `✅ บันทึกตารางข้อมูลรวม (เปิดใน Excel ได้ทันที): ${normalizedCsvPath} (${normalizedRowCount} rows)`
  );

  let larkSent = false;
  if (options.sendLark) {
    try {
      await sendBriefToLark(payload, brief, {
        webhookUrl: deps.larkWebhookUrl,
        fetchImpl: deps.fetchImpl,
      });
      larkSent = true;
      logger.log("✅ ส่งสรุปเข้า Lark ผ่าน webhook เรียบร้อยแล้ว");
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      logger.error(`❌ ส่งเข้า Lark ไม่สำเร็จ: ${detail}`);
      return {
        exitCode: 1,
        loaded,
        payload,
        brief,
        outputFilePath,
        metricsFilePath,
        normalizedCsvPath,
        larkSent: false,
      };
    }
  }

  return {
    exitCode: 0,
    loaded,
    payload,
    brief,
    outputFilePath,
    metricsFilePath,
    normalizedCsvPath,
    larkSent,
  };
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
    console.error(`❌ ${message}`);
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
