import type { MorningBriefContent } from "./numberGuard.js";
import type { AiPromptContext, WatchOutSignal } from "./promptBuilder.js";

function fmtThb(amount: number): string {
  return amount.toLocaleString("en-US", {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  });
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

function fmtSignalValue(value: number, unit: WatchOutSignal["unit"]): string {
  return unit === "thb" ? fmtThb(value) : value.toLocaleString("en-US");
}

function fmtWatchOutSignal(signal: WatchOutSignal): string {
  const unitLabel = signal.unit === "thb" ? "บาท" : "ออเดอร์";
  const absDelta = fmtSignalValue(Math.abs(signal.changeValue), signal.unit);
  const prevStr = fmtSignalValue(signal.previousValue, signal.unit);
  const currStr = fmtSignalValue(signal.currentValue, signal.unit);
  const pctPart =
    signal.changePct !== null ? ` (${fmtSignedPct(signal.changePct)})` : "";
  const separator = /[A-Za-z0-9]$/.test(signal.label) ? " " : "";

  return `${signal.label}${separator}${fmtDirection(signal.changeValue)} ${absDelta} ${unitLabel}${pctPart} จาก ${prevStr} เป็น ${currStr} ${unitLabel}`;
}

/**
 * Generates a deterministic, 100% number-accurate Thai Morning Brief (5 bullets + 1 watchOut)
 * strictly grounded in the code-calculated AiPromptContext (direct, fact-only, threshold-free).
 */
export function buildFallbackThaiBrief(
  context: AiPromptContext
): MorningBriefContent {
  const { metrics, comparison, watchOutSignals } = context;

  // Bullet 1 (Direct Type A): Total sales + delta + % change vs previous day (no platform filler)
  const salesDeltaAbs = Math.abs(comparison.salesChangeThb);
  const bullet1 =
    comparison.salesChangePct !== null
      ? `ยอดขายรวมวันที่ ${context.targetDate} อยู่ที่ ${fmtThb(metrics.salesThb)} บาท ${fmtDirection(comparison.salesChangeThb)} ${fmtThb(salesDeltaAbs)} บาท (${fmtSignedPct(comparison.salesChangePct)}) จากวันที่ ${context.previousDate} (${fmtThb(comparison.previousSalesThb)} บาท)`
      : `ยอดขายรวมวันที่ ${context.targetDate} อยู่ที่ ${fmtThb(metrics.salesThb)} บาท เทียบกับวันที่ ${context.previousDate} (${fmtThb(comparison.previousSalesThb)} บาท)`;

  // Bullet 2: Valid orders + delta + % change vs previous day
  const ordersDeltaAbs = Math.abs(comparison.ordersChange);
  const bullet2 =
    comparison.ordersChangePct !== null
      ? `จำนวนออเดอร์ที่นับยอดขายทั้งหมด ${metrics.validOrders.toLocaleString("en-US")} ออเดอร์ ${fmtDirection(comparison.ordersChange)} ${ordersDeltaAbs.toLocaleString("en-US")} ออเดอร์ (${fmtSignedPct(comparison.ordersChangePct)}) จากวันที่ ${context.previousDate} (${comparison.previousValidOrders.toLocaleString("en-US")} ออเดอร์)`
      : `จำนวนออเดอร์ที่นับยอดขายทั้งหมด ${metrics.validOrders.toLocaleString("en-US")} ออเดอร์ เทียบกับวันที่ ${context.previousDate} (${comparison.previousValidOrders.toLocaleString("en-US")} ออเดอร์)`;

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
          `${item.rank}. ${item.productName} (${item.sku}) ${fmtThb(item.salesThb)} บาท (${item.unitsSold.toLocaleString("en-US")} ชิ้น)`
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

  // Watch-out (Rank-based Top Movers, no hardcoded thresholds, no guessed causes)
  let watchOut: string;
  if (watchOutSignals.length === 0) {
    watchOut = `ไม่มีตัวชี้วัดหลักที่ปรับตัวในทิศทางลบเทียบกับวันที่ ${context.previousDate}`;
  } else if (watchOutSignals[0]?.kind === "no_valid_orders") {
    watchOut = `ไม่พบออเดอร์ที่นับยอดขายในวันที่ ${context.targetDate} (เทียบกับวันที่ ${context.previousDate} ที่มี ${comparison.previousValidOrders.toLocaleString("en-US")} ออเดอร์)`;
  } else {
    const formattedSignals = watchOutSignals
      .map(fmtWatchOutSignal)
      .join(" และ");
    watchOut = `ความเปลี่ยนแปลงในทิศทางลบที่เด่นชัดที่สุดเทียบกับวันที่ ${context.previousDate}: ${formattedSignals}`;
  }

  return {
    bullets: [bullet1, bullet2, bullet3, bullet4, bullet5],
    watchOut,
  };
}
