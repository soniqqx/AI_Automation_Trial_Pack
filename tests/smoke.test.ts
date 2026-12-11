import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type CliLogger,
  parseCliArgs,
  runCliPipeline,
} from "../src/index.js";

const REAL_DATA_DIR = path.resolve(process.cwd(), "data");

function createCaptureLogger(): {
  logger: CliLogger;
  logs: string[];
  warns: string[];
  errors: string[];
} {
  const logs: string[] = [];
  const warns: string[] = [];
  const errors: string[] = [];
  return {
    logs,
    warns,
    errors,
    logger: {
      log: (msg) => logs.push(msg),
      warn: (msg) => warns.push(msg),
      error: (msg) => errors.push(msg),
    },
  };
}

function seedDirtyDatasetDir(targetDir: string): void {
  fs.copyFileSync(
    path.join(REAL_DATA_DIR, "products.csv"),
    path.join(targetDir, "products.csv")
  );
  fs.writeFileSync(
    path.join(targetDir, "shopee.csv"),
    [
      "Order ID,Order Creation Date,Order Status,SKU Reference No.,Product Name,Quantity,Deal Price,Product Subtotal",
      "SP001,2026-12-07 10:00,Completed,BT-0750,Bottle,1,590,590",
      "SP002,2026-12-07 10:05,Unknown Status,BT-0750,Bottle,1,590,590",
    ].join("\n"),
    "utf8"
  );
  fs.writeFileSync(
    path.join(targetDir, "lazada.csv"),
    [
      "orderNumber,createTime,status,sellerSku,itemName,paidPrice",
      "LZ001,07 Dec 2026 11:00,delivered,bt0750,BOTTLE,590.00",
    ].join("\n"),
    "utf8"
  );
  fs.writeFileSync(
    path.join(targetDir, "tiktok.csv"),
    [
      "หมายเลขคำสั่งซื้อ,วันที่สั่งซื้อ,สถานะ,SKU ผู้ขาย,ชื่อสินค้า,จำนวน,ราคารวม",
      'TT001,07/12/2569 12:00,สำเร็จ,BT 0750,Bottle,1,"฿590.00"',
    ].join("\n"),
    "utf8"
  );
}

describe("CLI argument parsing", () => {
  it("uses default options when no flags are provided", () => {
    const opts = parseCliArgs([]);
    expect(opts.targetDate).toBe("2026-12-07");
    expect(opts.sendLark).toBe(false);
    expect(opts.strictHeaders).toBe(false);
    expect(opts.skipInvalidRows).toBe(false);
    expect(opts.noAi).toBe(false);
  });

  it("parses custom --date, --data-dir, --output-dir, --strict-headers, --skip-invalid-rows, --no-ai, --excel-date-order, and --send-lark flags", () => {
    const opts = parseCliArgs([
      "--date",
      "2026-12-06",
      "--data-dir",
      "./custom-data",
      "--output-dir",
      "./custom-output",
      "--strict-headers",
      "--skip-invalid-rows",
      "--no-ai",
      "--excel-date-order",
      "DMY",
      "--send-lark",
    ]);
    expect(opts.targetDate).toBe("2026-12-06");
    expect(opts.dataDir).toBe("./custom-data");
    expect(opts.outputDir).toBe("./custom-output");
    expect(opts.strictHeaders).toBe(true);
    expect(opts.skipInvalidRows).toBe(true);
    expect(opts.noAi).toBe(true);
    expect(opts.excelDateOrder).toBe("dmy");
    expect(opts.sendLark).toBe(true);
  });

  it("throws on invalid --excel-date-order values", () => {
    expect(() => parseCliArgs(["--excel-date-order", "ymd"])).toThrow(
      /--excel-date-order/
    );
  });

  it("throws on invalid --date formats or non-existent calendar dates", () => {
    for (const bad of ["07-12-2026", "2026-02-30", "abc", ""]) {
      expect(() => parseCliArgs(["--date", bad])).toThrow(/--date/);
    }
    expect(() => parseCliArgs(["--date"])).toThrow(/--date/);
  });
});

describe("CLI Phase 1–2 pipeline integration", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cli-pipeline-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("returns exitCode 0, writes brief-2026-12-07.md, and reports 650 normalized rows, daily metrics, and verified Thai brief for the real data/ directory", async () => {
    const capture = createCaptureLogger();
    const outDir = path.join(tmpDir, "out");
    const opts = parseCliArgs([
      "--data-dir",
      REAL_DATA_DIR,
      "--output-dir",
      outDir,
      "--no-ai",
    ]);

    const {
      exitCode,
      loaded,
      payload,
      brief,
      outputFilePath,
      metricsFilePath,
      normalizedCsvPath,
      larkSent,
    } = await runCliPipeline(opts, {
      logger: capture.logger,
      isInteractive: false,
      geminiApiKey: "",
    });

    expect(exitCode).toBe(0);
    expect(loaded.ok).toBe(true);
    expect(payload).not.toBeNull();
    expect(payload?.metrics.salesThb).toBe(220970);
    expect(payload?.metrics.validOrders).toBe(151);
    expect(brief).not.toBeNull();
    expect(brief?.content.bullets).toHaveLength(5);
    expect(brief?.verification.valid).toBe(true);
    expect(larkSent).toBe(false);
    expect(outputFilePath).toBe(path.join(outDir, "brief-2026-12-07.md"));
    expect(metricsFilePath).toBe(path.join(outDir, "metrics-2026-12-07.json"));
    expect(normalizedCsvPath).toBe(path.join(outDir, "normalized-orders.csv"));
    expect(fs.existsSync(outputFilePath!)).toBe(true);
    expect(fs.existsSync(metricsFilePath!)).toBe(true);
    expect(fs.existsSync(normalizedCsvPath!)).toBe(true);
    const savedMd = fs.readFileSync(outputFilePath!, "utf8");
    expect(savedMd).toContain("220,970");
    expect(savedMd).toContain("## สรุปสำคัญ 5 ข้อ");
    expect(capture.errors).toEqual([]);
    expect(
      capture.logs.some((l) => l.includes("650 normalized lines"))
    ).toBe(true);
    expect(
      capture.logs.some((l) => l.includes("Sales Metrics (2026-12-07"))
    ).toBe(true);
    expect(
      capture.logs.some((l) => l.includes("Thai Morning Brief"))
    ).toBe(true);
  });

  it("sends brief card to Lark webhook when --send-lark is enabled", async () => {
    const capture = createCaptureLogger();
    const outDir = path.join(tmpDir, "out-lark");
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ code: 0, msg: "ok" }), { status: 200 })
    );

    const opts = parseCliArgs([
      "--data-dir",
      REAL_DATA_DIR,
      "--output-dir",
      outDir,
      "--no-ai",
      "--send-lark",
    ]);

    const result = await runCliPipeline(opts, {
      logger: capture.logger,
      isInteractive: false,
      geminiApiKey: "",
      larkWebhookUrl: "https://open.larksuite.com/open-apis/bot/v2/hook/demo",
      fetchImpl: mockFetch,
    });

    expect(result.exitCode).toBe(0);
    expect(result.larkSent).toBe(true);
    expect(result.outputFilePath).toBe(path.join(outDir, "brief-2026-12-07.md"));
    expect(fs.existsSync(result.outputFilePath!)).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("returns exitCode 1 when a non-CSV file is placed in dataDir", async () => {
    fs.writeFileSync(path.join(tmpDir, "wrong.xlsx"), "not a csv", "utf8");

    const capture = createCaptureLogger();
    const opts = parseCliArgs([
      "--data-dir",
      tmpDir,
      "--output-dir",
      path.join(tmpDir, "out"),
    ]);

    const { exitCode, loaded } = await runCliPipeline(opts, {
      logger: capture.logger,
      isInteractive: false,
      geminiApiKey: "",
    });

    expect(exitCode).toBe(1);
    expect(loaded.ok).toBe(false);
    expect(
      capture.errors.some(
        (e) => e.includes('ไฟล์ "wrong.xlsx"') && e.includes(".csv")
      )
    ).toBe(true);
  });

  it("aborts in non-interactive mode when invalid rows exist without --skip-invalid-rows", async () => {
    seedDirtyDatasetDir(tmpDir);
    const capture = createCaptureLogger();
    const opts = parseCliArgs([
      "--data-dir",
      tmpDir,
      "--output-dir",
      path.join(tmpDir, "out"),
    ]);

    const { exitCode } = await runCliPipeline(opts, {
      logger: capture.logger,
      isInteractive: false,
    });

    expect(exitCode).toBe(1);
    expect(
      capture.warns.some((w) => w.includes('คอลัมน์ "Order Status"'))
    ).toBe(true);
    expect(
      capture.errors.some((e) => e.includes("--skip-invalid-rows"))
    ).toBe(true);
  });

  it("proceeds in non-interactive mode when --skip-invalid-rows is provided", async () => {
    seedDirtyDatasetDir(tmpDir);
    const capture = createCaptureLogger();
    const opts = parseCliArgs([
      "--data-dir",
      tmpDir,
      "--output-dir",
      path.join(tmpDir, "out"),
      "--skip-invalid-rows",
    ]);

    const { exitCode, loaded } = await runCliPipeline(opts, {
      logger: capture.logger,
      isInteractive: false,
      geminiApiKey: "",
    });

    expect(exitCode).toBe(0);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.lines).toHaveLength(3);
      expect(loaded.rejectedRows).toHaveLength(1);
    }
  });

  it("prompts the user in interactive mode and respects both No (abort) and Yes (continue)", async () => {
    seedDirtyDatasetDir(tmpDir);
    const opts = parseCliArgs([
      "--data-dir",
      tmpDir,
      "--output-dir",
      path.join(tmpDir, "out"),
    ]);

    // User declines -> abort with exitCode 1
    const declineCapture = createCaptureLogger();
    const declined = await runCliPipeline(opts, {
      logger: declineCapture.logger,
      isInteractive: true,
      confirmContinue: async () => false,
    });
    expect(declined.exitCode).toBe(1);
    expect(
      declineCapture.errors.some((e) => e.includes("ยกเลิกการทำงาน"))
    ).toBe(true);

    // User confirms -> continue with exitCode 0 excluding the invalid row
    const acceptCapture = createCaptureLogger();
    const accepted = await runCliPipeline(opts, {
      logger: acceptCapture.logger,
      isInteractive: true,
      confirmContinue: async () => true,
      geminiApiKey: "",
    });
    expect(accepted.exitCode).toBe(0);
    expect(
      acceptCapture.logs.some((l) => l.includes("3 normalized lines | 1 rejected"))
    ).toBe(true);
  });

  it("reports an actionable Excel date reason by default and succeeds when --excel-date-order dmy is set", async () => {
    fs.copyFileSync(
      path.join(REAL_DATA_DIR, "products.csv"),
      path.join(tmpDir, "products.csv")
    );
    fs.writeFileSync(
      path.join(tmpDir, "shopee_excel.csv"),
      [
        "Order ID,Order Creation Date,Order Status,SKU Reference No.,Product Name,Quantity,Deal Price,Product Subtotal",
        "SP001,6/12/2026 20:37,To ship,GC-0640,Glass Food Container 640 ml,3,220,660",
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
      ].join("\n"),
      "utf8"
    );

    // Without --excel-date-order -> aborts immediately without prompting even in interactive mode or with --skip-invalid-rows
    let promptCalled = false;
    const defaultCapture = createCaptureLogger();
    const withoutFlag = await runCliPipeline(
      parseCliArgs(["--data-dir", tmpDir, "--skip-invalid-rows"]),
      {
        logger: defaultCapture.logger,
        isInteractive: true,
        confirmContinue: async () => {
          promptCalled = true;
          return true;
        },
      }
    );
    expect(withoutFlag.exitCode).toBe(1);
    expect(promptCalled).toBe(false);
    expect(
      defaultCapture.warns.some((w) => w.includes("Excel"))
    ).toBe(true);
    expect(
      defaultCapture.errors.some((e) =>
        e.includes("Shopee (shopee_excel.csv)")
      )
    ).toBe(true);
    expect(
      defaultCapture.errors.some((e) =>
        e.includes("--excel-date-order dmy")
      )
    ).toBe(true);

    // With --excel-date-order dmy -> parses cleanly as 2026-12-06
    const explicitCapture = createCaptureLogger();
    const withFlag = await runCliPipeline(
      parseCliArgs([
        "--data-dir",
        tmpDir,
        "--output-dir",
        path.join(tmpDir, "out"),
        "--excel-date-order",
        "dmy",
      ]),
      { logger: explicitCapture.logger, isInteractive: false, geminiApiKey: "" }
    );
    expect(withFlag.exitCode).toBe(0);
    expect(withFlag.loaded.ok).toBe(true);
    if (withFlag.loaded.ok) {
      const shopeeLine = withFlag.loaded.byPlatform.shopee.lines[0];
      expect(shopeeLine?.orderDate).toBe("2026-12-06");
      expect(shopeeLine?.orderTimestamp).toBe("2026-12-06 20:37");
    }
  });

  it("returns exitCode 1 with a clean error message when products.csv fails validation", async () => {
    seedDirtyDatasetDir(tmpDir);
    fs.writeFileSync(
      path.join(tmpDir, "products.csv"),
      "sku,product_name,list_price_thb\nBT0750,Bottle,not-a-price\n",
      "utf8"
    );

    const capture = createCaptureLogger();
    const { exitCode, loaded } = await runCliPipeline(
      parseCliArgs(["--data-dir", tmpDir]),
      { logger: capture.logger, isInteractive: false }
    );

    expect(exitCode).toBe(1);
    expect(loaded.ok).toBe(false);
    expect(
      capture.errors.some((e) => e.includes("products.csv"))
    ).toBe(true);
  });
});
