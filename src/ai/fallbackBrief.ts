import { PLATFORM_LABELS } from "../metrics/watchOut.js";
import type { WatchOutDecision } from "../types/sales.js";
import type { MorningBriefContent } from "./numberGuard.js";
import type { AiPromptContext } from "./promptBuilder.js";

function fmtThb(amount: number): string {
  return amount.toLocaleString("en-US", {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

function fmtInt(value: number): string {
  return value.toLocaleString("en-US");
}

function fmtSignedPct(pct: number | null): string {
  if (pct === null) return "ไม่สามารถเทียบ % ได้ (เมื่อวานเป็น 0)";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

function fmtDirection(delta: number): string {
  if (delta > 0) return "เพิ่มขึ้น";
  if (delta < 0) return "ลดลง";
  return "คงที่";
}

function formatWatchOutFromDecision(
  decision: WatchOutDecision,
  targetDate: string,
  previousDate: string
): string {
  const pctPart =
    decision.changePct !== null ? ` (${fmtSignedPct(decision.changePct)})` : "";

  if (decision.ruleId === "no_valid_orders") {
    return `ไม่พบออเดอร์ที่นับยอดขายในวันที่ ${targetDate} (เทียบกับวันที่ ${previousDate} ที่มี ${fmtInt(decision.previousValue)} ออเดอร์) ${decision.suggestedAction}`;
  }

  if (decision.ruleId === "no_alert") {
    const topSkuNote = decision.focusSku
      ? ` โดยสินค้าขายดีอันดับ 1 คือ ${decision.focusSku.productName} (${decision.focusSku.sku}) ยอดขาย ${fmtThb(decision.focusSku.currentValue)} บาท ควรติดตามสต็อกเพื่อป้องกันสินค้าขาดสต็อก`
      : ` ${decision.suggestedAction}`;
    return `ไม่พบตัวชี้วัดที่เปลี่ยนแปลงผิดปกติเกินเกณฑ์เฝ้าระวังเทียบกับวันที่ ${previousDate}${topSkuNote}`;
  }

  if (
    decision.ruleId === "overall_sales_drop" ||
    decision.ruleId === "platform_sales_drop"
  ) {
    const scope = decision.platform
      ? `ยอดขาย ${PLATFORM_LABELS[decision.platform]}`
      : "ยอดขายรวม";
    const sep = /[A-Za-z0-9]$/.test(scope) ? " " : "";
    const orderContext =
      decision.previousOrders !== undefined &&
      decision.currentOrders !== undefined
        ? ` และจำนวนออเดอร์ลดจาก ${fmtInt(decision.previousOrders)} เหลือ ${fmtInt(decision.currentOrders)} ออเดอร์`
        : "";
    const skuContext = decision.focusSku
      ? ` ที่ยอดขายลดลงจาก ${fmtThb(decision.focusSku.previousValue)} เหลือ ${fmtThb(decision.focusSku.currentValue)} บาท (ลดลง ${fmtThb(Math.abs(decision.focusSku.changeValue))} บาท)`
      : "";

    return `${scope}${sep}ลดลง ${fmtThb(Math.abs(decision.changeValue))} บาท${pctPart} จาก ${fmtThb(decision.previousValue)} เหลือ ${fmtThb(decision.currentValue)} บาท${orderContext} ควร${decision.suggestedAction}${skuContext}`;
  }

  // Returns / Cancels spike (per-platform or overall)
  const categoryLabel =
    decision.ruleId === "platform_returns_spike" ||
    decision.ruleId === "overall_returns_spike"
      ? "ออเดอร์คืนสินค้า"
      : "ออเดอร์ยกเลิก";
  const scope = decision.platform
    ? `${categoryLabel}บน ${PLATFORM_LABELS[decision.platform]}`
    : `${categoryLabel}รวม`;
  const sep = /[A-Za-z0-9]$/.test(scope) ? " " : "";

  return `${scope}${sep}เพิ่มขึ้น ${fmtInt(Math.abs(decision.changeValue))} ออเดอร์${pctPart} จาก ${fmtInt(decision.previousValue)} เป็น ${fmtInt(decision.currentValue)} ออเดอร์ ควร${decision.suggestedAction}`;
}

/**
 * Generates a deterministic, 100% number-accurate Thai Morning Brief (5 bullets + 1 watchOut)
 * strictly grounded in the code-calculated AiPromptContext and watchOutDecision.
 */
export function buildFallbackThaiBrief(
  context: AiPromptContext
): MorningBriefContent {
  const { metrics, comparison, watchOutDecision } = context;

  // Bullet 1 (Direct Type A): Total sales + delta + % change vs previous day
  const salesDeltaAbs = Math.abs(comparison.salesChangeThb);
  const bullet1 =
    comparison.salesChangePct !== null
      ? `ยอดขายรวมวันที่ ${context.targetDate} อยู่ที่ ${fmtThb(metrics.salesThb)} บาท ${fmtDirection(comparison.salesChangeThb)} ${fmtThb(salesDeltaAbs)} บาท (${fmtSignedPct(comparison.salesChangePct)}) จากวันที่ ${context.previousDate} (${fmtThb(comparison.previousSalesThb)} บาท)`
      : `ยอดขายรวมวันที่ ${context.targetDate} อยู่ที่ ${fmtThb(metrics.salesThb)} บาท เทียบกับวันที่ ${context.previousDate} (${fmtThb(comparison.previousSalesThb)} บาท)`;

  // Bullet 2: Valid orders + delta + % change vs previous day
  const ordersDeltaAbs = Math.abs(comparison.ordersChange);
  const bullet2 =
    comparison.ordersChangePct !== null
      ? `จำนวนออเดอร์ที่นับยอดขายทั้งหมด ${fmtInt(metrics.validOrders)} ออเดอร์ ${fmtDirection(comparison.ordersChange)} ${fmtInt(ordersDeltaAbs)} ออเดอร์ (${fmtSignedPct(comparison.ordersChangePct)}) จากวันที่ ${context.previousDate} (${fmtInt(comparison.previousValidOrders)} ออเดอร์)`
      : `จำนวนออเดอร์ที่นับยอดขายทั้งหมด ${fmtInt(metrics.validOrders)} ออเดอร์ เทียบกับวันที่ ${context.previousDate} (${fmtInt(comparison.previousValidOrders)} ออเดอร์)`;

  // Bullet 3: Average Order Value (AOV)
  const bullet3 = `ค่าเฉลี่ยต่อออเดอร์ (AOV) อยู่ที่ ${fmtThb(metrics.aovThb)} บาท`;

  // Bullet 4: Top 5 products across all platforms using standard SKUs
  let bullet4: string;
  if (metrics.topProducts.length === 0) {
    bullet4 = `ยังไม่มีรายการสินค้าขายดีในวันที่ ${context.targetDate} เนื่องจากไม่พบออเดอร์ที่นับยอดขาย`;
  } else {
    const rankedList = metrics.topProducts
      .map(
        (item) =>
          `${item.rank}. ${item.productName} (${item.sku}) ${fmtThb(item.salesThb)} บาท (${fmtInt(item.unitsSold)} ชิ้น)`
      )
      .join(", ");
    bullet4 = `สินค้าขายดี ${metrics.topProducts.length} อันดับแรก (รวมทุกแพลตฟอร์ม): ${rankedList}`;
  }

  // Bullet 5: Cancelled & returned orders reported separately (with DoD context)
  const cancelNote =
    comparison.cancelledOrdersChange !== 0
      ? ` (${fmtDirection(comparison.cancelledOrdersChange)} ${Math.abs(comparison.cancelledOrdersChange)} ออเดอร์จาก ${comparison.previousCancelledOrders} ออเดอร์เมื่อวาน)`
      : ` (คงที่จากเมื่อวาน ${comparison.previousCancelledOrders} ออเดอร์)`;
  const returnPctPart =
    comparison.returnedOrdersChangePct !== null
      ? ` หรือ ${fmtSignedPct(comparison.returnedOrdersChangePct)}`
      : "";
  const returnNote =
    comparison.returnedOrdersChange !== 0
      ? ` (${fmtDirection(comparison.returnedOrdersChange)} ${Math.abs(comparison.returnedOrdersChange)} ออเดอร์${returnPctPart} จาก ${comparison.previousReturnedOrders} ออเดอร์เมื่อวาน)`
      : ` (คงที่จากเมื่อวาน ${comparison.previousReturnedOrders} ออเดอร์)`;

  const bullet5 = `ออเดอร์ยกเลิก ${metrics.cancelledOrders} ออเดอร์${cancelNote} และออเดอร์คืนสินค้า ${metrics.returnedOrders} ออเดอร์${returnNote}`;

  // WatchOut: strictly renders the single code-decided WatchOutDecision
  const watchOut = formatWatchOutFromDecision(
    watchOutDecision,
    context.targetDate,
    context.previousDate
  );

  return {
    bullets: [bullet1, bullet2, bullet3, bullet4, bullet5],
    watchOut,
  };
}
