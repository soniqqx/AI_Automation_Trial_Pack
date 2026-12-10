import fs from "node:fs";
import path from "node:path";
import type { GeneratedBriefResult } from "../ai/index.js";
import type { Platform, SalesBriefPayload } from "../types/sales.js";

const PLATFORM_LABELS: Readonly<Record<Platform, string>> = {
  shopee: "Shopee",
  lazada: "Lazada",
  tiktok: "TikTok Shop",
};

function formatThb(amount: number): string {
  return `฿${amount.toLocaleString("en-US", {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedThb(delta: number): string {
  if (delta > 0) return `+${formatThb(delta)}`;
  if (delta < 0) return `-${formatThb(Math.abs(delta))}`;
  return formatThb(0);
}

function formatSignedInt(delta: number): string {
  return delta > 0 ? `+${delta}` : String(delta);
}

function formatSignedPct(pct: number | null): string {
  if (pct === null) return "N/A";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

function formatDoDCell(
  pct: number | null,
  deltaText: string,
  previousText: string
): string {
  return `${formatSignedPct(pct)} (${deltaText} จาก ${previousText})`;
}

/**
 * Renders the complete Morning Sales Brief Markdown document.
 *
 * Layout is intentionally split into two clear parts:
 * 1. Top: 5 Thai bullets + 1 watch-out (manager reads in 30 seconds)
 * 2. Bottom: Code-calculated tables + Number Guard trace (auditor verifies every number)
 */
export function renderBriefMarkdown(
  payload: SalesBriefPayload,
  brief: GeneratedBriefResult
): string {
  const { metrics, comparison, dataQuality } = payload;
  const sourceLabel =
    brief.source === "gemini"
      ? `Gemini (\`${brief.model}\`, attempt ${brief.attempts})`
      : "Fallback Template (deterministic code)";

  const lines: string[] = [
    `# สรุปยอดขายประจำวัน (Morning Sales Brief) — ${payload.targetDate}`,
    "",
    `> เทียบกับวันที่ \`${comparison.previousDate}\` · สรุปโดย: ${sourceLabel} · ตรวจตัวเลขแล้ว ${brief.verification.checkedNumberCount} จุด (${brief.verification.valid ? "ผ่าน 100%" : "พบข้อผิดพลาด"})`,
    "",
  ];

  if (brief.fallbackReason) {
    lines.push(`> หมายเหตุ: ${brief.fallbackReason}`, "");
  }

  // --- Part 1: 30-second Manager Summary ---
  lines.push("## สรุปสำคัญ 5 ข้อ", "");
  for (const bullet of brief.content.bullets) {
    lines.push(`- ${bullet}`);
  }

  lines.push(
    "",
    "## ⚠️ ข้อควรระวัง",
    "",
    `> ${brief.content.watchOut}`,
    "",
    "---",
    "",
    "## ตัวเลขที่คำนวณจากโค้ด (Source of Truth)",
    "",
    "_ตัวเลขทุกตัวด้านล่างคำนวณจากโค้ดแบบ deterministic ทั้งหมด — AI มีหน้าที่เฉพาะเรียบเรียงคำบรรยายด้านบนและผ่านการตรวจสอบย้อนกลับด้วย Number Guard_",
    "",
    "### 1. ตัวเลขหลักตามนิยามโจทย์ (Core Metrics)",
    "",
    "| ตัวชี้วัด | วันที่ " + payload.targetDate + " | เทียบเมื่อวาน (" + comparison.previousDate + ") |",
    "| :--- | ---: | ---: |",
    `| ยอดขายรวม (ไม่นับยกเลิก/คืนสินค้า) | ${formatThb(metrics.salesThb)} | ${formatDoDCell(comparison.salesChangePct, formatSignedThb(comparison.salesChangeThb), formatThb(comparison.previousSalesThb))} |`,
    `| จำนวนออเดอร์ (นับออเดอร์ละ 1 ครั้ง) | ${metrics.validOrders.toLocaleString("en-US")} | ${formatDoDCell(comparison.ordersChangePct, formatSignedInt(comparison.ordersChange), comparison.previousValidOrders.toLocaleString("en-US"))} |`,
    `| ค่าเฉลี่ยต่อออเดอร์ (AOV) | ${formatThb(metrics.aovThb)} | — |`,
    `| ออเดอร์ยกเลิก (แยกต่างหาก) | ${metrics.cancelledOrders.toLocaleString("en-US")} | ${formatSignedInt(comparison.cancelledOrdersChange)} (จาก ${comparison.previousCancelledOrders.toLocaleString("en-US")}) |`,
    `| ออเดอร์คืนสินค้า (แยกต่างหาก) | ${metrics.returnedOrders.toLocaleString("en-US")} | ${formatDoDCell(comparison.returnedOrdersChangePct, formatSignedInt(comparison.returnedOrdersChange), comparison.previousReturnedOrders.toLocaleString("en-US"))} |`,
    "",
    "### 2. สินค้าขายดี 5 อันดับแรก (Top 5 Products — รวมทุกแพลตฟอร์ม)",
    ""
  );

  if (metrics.topProducts.length === 0) {
    lines.push("_ไม่พบออเดอร์ที่นับยอดขายในวันที่ระบุ_", "");
  } else {
    lines.push(
      "| อันดับ | SKU มาตรฐาน | ชื่อสินค้า | ยอดขาย | จำนวน (ชิ้น) |",
      "| :---: | :--- | :--- | ---: | ---: |"
    );
    for (const item of metrics.topProducts) {
      lines.push(
        `| #${item.rank} | \`${item.sku}\` | ${item.productName} | ${formatThb(item.salesThb)} | ${item.unitsSold.toLocaleString("en-US")} |`
      );
    }
    lines.push("");
  }

  lines.push(
    "### 3. ตัวเลขประกอบรายแพลตฟอร์ม (Supporting Breakdown — คำนวณจากโค้ด)",
    "",
    "_คำนวณด้วยนิยามเดียวกับ Core Metrics เพื่อช่วยให้ข้อควรระวังชี้จุดผิดปกติรายช่องทางได้แม่นยำโดยไม่ให้ AI คำนวณเอง_",
    "",
    "| แพลตฟอร์ม | ยอดขาย | สัดส่วน | เทียบเมื่อวาน | ออเดอร์ | ยกเลิก | คืนสินค้า |",
    "| :--- | ---: | ---: | ---: | ---: | ---: | ---: |"
  );

  for (const plat of comparison.byPlatform) {
    lines.push(
      `| ${PLATFORM_LABELS[plat.platform]} | ${formatThb(plat.salesThb)} | ${plat.salesSharePct.toFixed(2)}% | ${formatDoDCell(plat.salesChangePct, formatSignedThb(plat.salesChangeThb), formatThb(plat.previousSalesThb))} | ${plat.validOrders} | ${plat.cancelledOrders} | ${plat.returnedOrders} |`
    );
  }

  lines.push(
    "",
    "### 4. คุณภาพข้อมูลและการตรวจสอบตัวเลข (Data Quality & Number Guard)",
    "",
    `- **แถวข้อมูลทั้งหมดหลังรวมและทำความสะอาด:** ${dataQuality.totalNormalizedRows.toLocaleString("en-US")} แถว (Shopee ดิบ ${dataQuality.shopeeRawRows} แถว / ลบแถวซ้ำ ${dataQuality.shopeeDuplicateRowsRemoved} แถว · Lazada ${dataQuality.lazadaRawRows} แถว · TikTok ${dataQuality.tiktokRawRows} แถว)`,
    `- **แถวที่ถูกคัดออก (Quarantined):** ${dataQuality.rejectedRowCount} แถว · **SKU นอกรายการหลัก:** ${dataQuality.unknownSkuCount} แถว`,
    `- **Number Guard:** ตรวจสอบตัวเลขทั้งหมด ${brief.verification.checkedNumberCount} จุดในข้อความสรุป — ${brief.verification.valid ? "ทุกตัวเลขตรงกับค่าที่โค้ดคำนวณ 100%" : `พบตัวเลขไม่ได้รับอนุญาต: ${brief.verification.unauthorizedNumbers.join(", ")}`}`
  );

  if (brief.verification.verifiedNumbers.length > 0) {
    lines.push(
      "",
      "<details>",
      `<summary>ดูหลักฐานการตรวจสอบตัวเลขย้อนกลับ (${brief.verification.verifiedNumbers.length} จุด)</summary>`,
      "",
      "| ตัวเลขในข้อความสรุป | แหล่งที่มาใน JSON ที่โค้ดคำนวณ |",
      "| :--- | :--- |"
    );
    for (const trace of brief.verification.verifiedNumbers) {
      lines.push(`| \`${trace.raw}\` | \`${trace.sources.join("`, `")}\` |`);
    }
    lines.push("", "</details>");
  }

  lines.push("");
  return lines.join("\n");
}

/** Builds the standard output file path: `<outputDir>/brief-<targetDate>.md`. */
export function getBriefOutputFilePath(
  outputDir: string,
  targetDate: string
): string {
  return path.join(outputDir, `brief-${targetDate}.md`);
}

/** Ensures outputDir exists and writes the rendered Markdown brief to `brief-<targetDate>.md`. */
export function writeBriefMarkdownReport(
  outputDir: string,
  payload: SalesBriefPayload,
  brief: GeneratedBriefResult
): { filePath: string; markdown: string } {
  fs.mkdirSync(outputDir, { recursive: true });
  const filePath = getBriefOutputFilePath(outputDir, payload.targetDate);
  const markdown = renderBriefMarkdown(payload, brief);
  fs.writeFileSync(filePath, markdown, "utf8");
  return { filePath, markdown };
}
