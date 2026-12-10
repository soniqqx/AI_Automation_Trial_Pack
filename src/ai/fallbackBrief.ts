import type { Platform } from "../types/sales.js";
import type { MorningBriefContent } from "./numberGuard.js";
import type { AiPromptContext } from "./promptBuilder.js";

const PLATFORM_LABELS: Readonly<Record<Platform, string>> = {
  shopee: "Shopee",
  lazada: "Lazada",
  tiktok: "TikTok Shop",
};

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

/**
 * Generates a deterministic, 100% number-accurate Thai Morning Brief (5 bullets + 1 watchOut)
 * strictly grounded in the code-calculated AiPromptContext.
 */
export function buildFallbackThaiBrief(
  context: AiPromptContext
): MorningBriefContent {
  const { metrics, comparison, platformSupport } = context;

  // Bullet 1: Total sales + % change vs previous day (+ top channel context when available)
  const salesDeltaAbs = Math.abs(comparison.salesChangeThb);
  const topChannel = [...platformSupport]
    .filter((p) => p.salesThb > 0)
    .sort((a, b) => b.salesThb - a.salesThb)[0];
  const channelNote = topChannel
    ? ` โดยมี ${PLATFORM_LABELS[topChannel.platform]} นำสูงสุดที่ ${fmtThb(topChannel.salesThb)} บาท (${topChannel.salesSharePct.toFixed(2)}%)`
    : "";

  const bullet1 =
    comparison.salesChangePct !== null
      ? `ยอดขายรวมวันที่ ${context.targetDate} อยู่ที่ ${fmtThb(metrics.salesThb)} บาท ${fmtDirection(comparison.salesChangeThb)} ${fmtThb(salesDeltaAbs)} บาท (${fmtSignedPct(comparison.salesChangePct)}) เทียบกับวันที่ ${context.previousDate} (${fmtThb(comparison.previousSalesThb)} บาท)${channelNote}`
      : `ยอดขายรวมวันที่ ${context.targetDate} อยู่ที่ ${fmtThb(metrics.salesThb)} บาท เทียบกับวันที่ ${context.previousDate} (${fmtThb(comparison.previousSalesThb)} บาท)${channelNote}`;

  // Bullet 2: Valid orders + % change vs previous day
  const ordersDeltaAbs = Math.abs(comparison.ordersChange);
  const bullet2 =
    comparison.ordersChangePct !== null
      ? `จำนวนออเดอร์ที่นับยอดขายทั้งหมด ${metrics.validOrders} ออเดอร์ ${fmtDirection(comparison.ordersChange)} ${ordersDeltaAbs} ออเดอร์ (${fmtSignedPct(comparison.ordersChangePct)}) เทียบกับวันที่ ${context.previousDate} (${comparison.previousValidOrders} ออเดอร์)`
      : `จำนวนออเดอร์ที่นับยอดขายทั้งหมด ${metrics.validOrders} ออเดอร์ เทียบกับวันที่ ${context.previousDate} (${comparison.previousValidOrders} ออเดอร์)`;

  // Bullet 3: Average Order Value (AOV)
  const bullet3 = `ค่าเฉลี่ยต่อออเดอร์ (AOV) อยู่ที่ ${fmtThb(metrics.aovThb)} บาท (คำนวณจากยอดขาย ${fmtThb(metrics.salesThb)} บาท และ ${metrics.validOrders} ออเดอร์)`;

  // Bullet 4: Top 5 products across all platforms using standard SKUs
  let bullet4: string;
  if (metrics.topProducts.length === 0) {
    bullet4 = `ยังไม่มีรายการสินค้าขายดีในวันที่ ${context.targetDate} เนื่องจากไม่พบออเดอร์ที่นับยอดขาย`;
  } else {
    const rankedList = metrics.topProducts
      .map(
        (item) =>
          `#${item.rank} ${item.productName} (${item.sku}) ${fmtThb(item.salesThb)} บาท (${item.unitsSold} ชิ้น)`
      )
      .join(", ");
    bullet4 = `สินค้าขายดี ${metrics.topProducts.length} อันดับแรก (รวมทุกแพลตฟอร์ม): ${rankedList}`;
  }

  // Bullet 5: Cancelled & returned orders reported separately (with DoD context on returns)
  const returnTrendNote =
    comparison.returnedOrdersChange > 0 &&
    comparison.returnedOrdersChangePct !== null
      ? ` (คืนสินค้าเพิ่มขึ้น ${comparison.returnedOrdersChange} ออเดอร์ หรือ ${fmtSignedPct(comparison.returnedOrdersChangePct)} จาก ${comparison.previousReturnedOrders} ออเดอร์เมื่อวาน)`
      : "";
  const bullet5 = `พบออเดอร์ยกเลิก ${metrics.cancelledOrders} ออเดอร์ และออเดอร์คืนสินค้า ${metrics.returnedOrders} ออเดอร์ (แยกกัน และไม่นับรวมในยอดขาย)${returnTrendNote}`;

  // Watch-out: prioritize sharp single-platform drop, return spike, or overall decline
  const sharpestDrop = [...platformSupport]
    .filter((p) => p.salesChangePct !== null && p.salesChangePct <= -15)
    .sort((a, b) => (a.salesChangePct ?? 0) - (b.salesChangePct ?? 0))[0];

  const hasReturnSpike =
    comparison.returnedOrdersChange > 0 &&
    comparison.returnedOrdersChangePct !== null &&
    comparison.returnedOrdersChangePct >= 50;

  let watchOut: string;
  if (sharpestDrop && hasReturnSpike) {
    watchOut = `ยอดขาย ${PLATFORM_LABELS[sharpestDrop.platform]} ลดลงแรง ${fmtSignedPct(sharpestDrop.salesChangePct)} (ลดลง ${fmtThb(Math.abs(sharpestDrop.salesChangeThb))} บาท จาก ${fmtThb(sharpestDrop.previousSalesThb)} เหลือ ${fmtThb(sharpestDrop.salesThb)} บาท) ขณะที่ออเดอร์คืนสินค้ารวมพุ่งจาก ${comparison.previousReturnedOrders} เป็น ${metrics.returnedOrders} ออเดอร์ (${fmtSignedPct(comparison.returnedOrdersChangePct)}) ควรเร่งตรวจสอบสาเหตุทั้งสองจุดทันที`;
  } else if (sharpestDrop) {
    watchOut = `ยอดขาย ${PLATFORM_LABELS[sharpestDrop.platform]} ลดลงแรง ${fmtSignedPct(sharpestDrop.salesChangePct)} (ลดลง ${fmtThb(Math.abs(sharpestDrop.salesChangeThb))} บาท จาก ${fmtThb(sharpestDrop.previousSalesThb)} เหลือ ${fmtThb(sharpestDrop.salesThb)} บาท) ควรตรวจสอบแคมเปญและสต็อกของช่องทางนี้ทันที`;
  } else if (hasReturnSpike) {
    watchOut = `ออเดอร์คืนสินค้าพุ่งขึ้นจาก ${comparison.previousReturnedOrders} เป็น ${metrics.returnedOrders} ออเดอร์ (${fmtSignedPct(comparison.returnedOrdersChangePct)}) ควรตรวจสอบปัญหาคุณภาพสินค้าหรือการจัดส่งโดยด่วน`;
  } else if (metrics.cancelledOrders > 0 || metrics.returnedOrders > 0) {
    watchOut = `ควรติดตามและตรวจสอบสาเหตุของออเดอร์ยกเลิก ${metrics.cancelledOrders} ออเดอร์ และออเดอร์คืนสินค้า ${metrics.returnedOrders} ออเดอร์ เพื่อลดการสูญเสียยอดขายในวันถัดไป`;
  } else if (
    comparison.salesChangePct !== null &&
    comparison.salesChangePct < 0
  ) {
    watchOut = `ยอดขายรวมลดลง ${fmtSignedPct(comparison.salesChangePct)} เทียบกับวันที่ ${context.previousDate} ควรติดตามแนวโน้มคำสั่งซื้ออย่างใกล้ชิด`;
  } else if (metrics.topProducts.length > 0) {
    const top1 = metrics.topProducts[0]!;
    watchOut = `ควรติดตามสต็อกสินค้าขายดีอันดับ 1 คือ ${top1.productName} (${top1.sku}) ซึ่งทำยอดขาย ${fmtThb(top1.salesThb)} บาท (${top1.unitsSold} ชิ้น) เพื่อป้องกันสินค้าขาดสต็อก`;
  } else {
    watchOut = `ไม่พบออเดอร์ที่นับยอดขายในวันที่ ${context.targetDate} ควรตรวจสอบความครบถ้วนของไฟล์นำเข้าประจำวัน`;
  }

  return {
    bullets: [bullet1, bullet2, bullet3, bullet4, bullet5],
    watchOut,
  };
}
