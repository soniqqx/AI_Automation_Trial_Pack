import { calculatePercentageChange } from "../metrics/calculator.js";
import type {
  Platform,
  PlatformComparison,
  SalesBriefPayload,
  TopProductMetric,
} from "../types/sales.js";

const PLATFORM_LABELS: Readonly<Record<Platform, string>> = {
  shopee: "Shopee",
  lazada: "Lazada",
  tiktok: "TikTok Shop",
};

export type WatchOutSignalKind =
  | "no_valid_orders"
  | "platform_sales_drop"
  | "overall_sales_drop"
  | "overall_orders_drop"
  | "returned_orders_increase"
  | "cancelled_orders_increase";

/**
 * Deterministic, threshold-free statistical movement ranked by magnitude of Day-over-Day change.
 * Used to ground watchOut in objective facts without arbitrary business thresholds or speculation.
 */
export interface WatchOutSignal {
  rank: number;
  kind: WatchOutSignalKind;
  label: string;
  platform?: Platform;
  unit: "thb" | "orders";
  previousValue: number;
  currentValue: number;
  changeValue: number;
  changePct: number | null;
}

/**
 * Core daily metrics matching the 7 definitions in the Trial Task Brief:
 * - Total Sales (THB, excluding cancelled & returned)
 * - Valid Orders (distinct order count, same condition as sales)
 * - AOV (Sales / Valid Orders)
 * - Top 5 Products (ranked by sales across all platforms using canonical SKU)
 * - Cancelled Orders & Returned Orders (reported separately)
 * - Day-over-Day comparison vs previous date (% change in Sales and Valid Orders)
 */
export interface AiBriefMetrics {
  date: string;
  salesThb: number;
  validOrders: number;
  aovThb: number;
  cancelledOrders: number;
  returnedOrders: number;
  topProducts: TopProductMetric[];
}

export interface AiOverallComparison {
  previousDate: string;
  previousSalesThb: number;
  previousValidOrders: number;
  salesChangeThb: number;
  salesChangePct: number | null;
  ordersChange: number;
  ordersChangePct: number | null;
  previousCancelledOrders: number;
  previousReturnedOrders: number;
  cancelledOrdersChange: number;
  cancelledOrdersChangePct: number | null;
  returnedOrdersChange: number;
  returnedOrdersChangePct: number | null;
}

export interface AiPromptContext {
  targetDate: string;
  previousDate: string;
  /** Core KPIs strictly following the 7 definitions in the Trial Task Brief */
  metrics: AiBriefMetrics;
  /** Overall Day-over-Day comparison (core Sales/Orders DoD + Cancelled/Returned DoD) */
  comparison: AiOverallComparison;
  /**
   * Lean per-platform breakdown calculated with the exact same brief definitions.
   */
  platformSupport: PlatformComparison[];
  /**
   * Top adverse Day-over-Day statistical movements ranked purely by magnitude (no hardcoded thresholds).
   * Source of Truth for the watchOut section so AI reports facts rather than guessing business priorities.
   */
  watchOutSignals: WatchOutSignal[];
}

/**
 * Ranks adverse Day-over-Day statistical movements purely by relative magnitude (no arbitrary thresholds).
 * Returns up to `maxSignals` (default: 2) top movers so watchOut stays concise and strictly data-driven.
 */
export function buildWatchOutSignals(
  payload: SalesBriefPayload,
  maxSignals = 2
): WatchOutSignal[] {
  const { metrics, comparison } = payload;

  if (metrics.validOrders === 0) {
    return [
      {
        rank: 1,
        kind: "no_valid_orders",
        label: "จำนวนออเดอร์ที่นับยอดขาย",
        unit: "orders",
        previousValue: comparison.previousValidOrders,
        currentValue: 0,
        changeValue: comparison.ordersChange,
        changePct: comparison.ordersChangePct,
      },
    ];
  }

  const candidates: Array<Omit<WatchOutSignal, "rank">> = [];

  // 1. Per-platform sales drops (salesChangeThb < 0)
  const platformDrops = comparison.byPlatform.filter(
    (p) => p.salesChangeThb < 0
  );
  for (const plat of platformDrops) {
    candidates.push({
      kind: "platform_sales_drop",
      label: `ยอดขาย ${PLATFORM_LABELS[plat.platform]}`,
      platform: plat.platform,
      unit: "thb",
      previousValue: plat.previousSalesThb,
      currentValue: plat.salesThb,
      changeValue: plat.salesChangeThb,
      changePct: plat.salesChangePct,
    });
  }

  // 2. Overall sales drop (skip if identical to a single platform drop to avoid redundancy)
  const isDuplicateOfSinglePlatformDrop =
    platformDrops.length === 1 &&
    platformDrops[0]?.salesChangeThb === comparison.salesChangeThb &&
    platformDrops[0]?.salesChangePct === comparison.salesChangePct;

  if (comparison.salesChangeThb < 0 && !isDuplicateOfSinglePlatformDrop) {
    candidates.push({
      kind: "overall_sales_drop",
      label: "ยอดขายรวม",
      unit: "thb",
      previousValue: comparison.previousSalesThb,
      currentValue: metrics.salesThb,
      changeValue: comparison.salesChangeThb,
      changePct: comparison.salesChangePct,
    });
  }

  // 3. Overall valid orders drop
  if (comparison.ordersChange < 0) {
    candidates.push({
      kind: "overall_orders_drop",
      label: "จำนวนออเดอร์ที่นับยอดขาย",
      unit: "orders",
      previousValue: comparison.previousValidOrders,
      currentValue: metrics.validOrders,
      changeValue: comparison.ordersChange,
      changePct: comparison.ordersChangePct,
    });
  }

  // 4. Overall returned orders increase
  if (comparison.returnedOrdersChange > 0) {
    candidates.push({
      kind: "returned_orders_increase",
      label: "ออเดอร์คืนสินค้ารวม",
      unit: "orders",
      previousValue: comparison.previousReturnedOrders,
      currentValue: metrics.returnedOrders,
      changeValue: comparison.returnedOrdersChange,
      changePct: comparison.returnedOrdersChangePct,
    });
  }

  // 5. Overall cancelled orders increase
  if (comparison.cancelledOrdersChange > 0) {
    candidates.push({
      kind: "cancelled_orders_increase",
      label: "ออเดอร์ยกเลิกรวม",
      unit: "orders",
      previousValue: comparison.previousCancelledOrders,
      currentValue: metrics.cancelledOrders,
      changeValue: comparison.cancelledOrdersChange,
      changePct: calculatePercentageChange(
        metrics.cancelledOrders,
        comparison.previousCancelledOrders
      ),
    });
  }

  // Deterministic ranking: largest finite |changePct| first; null-% (from 0 baseline) sorted by |changeValue|
  candidates.sort((a, b) => {
    const aHasPct = a.changePct !== null;
    const bHasPct = b.changePct !== null;
    if (aHasPct && bHasPct) {
      const pctDiff = Math.abs(b.changePct!) - Math.abs(a.changePct!);
      if (pctDiff !== 0) return pctDiff;
    } else if (aHasPct !== bHasPct) {
      return aHasPct ? -1 : 1;
    }
    const absDiff = Math.abs(b.changeValue) - Math.abs(a.changeValue);
    if (absDiff !== 0) return absDiff;
    return a.kind.localeCompare(b.kind);
  });

  return candidates.slice(0, maxSignals).map((item, idx) => ({
    rank: idx + 1,
    ...item,
  }));
}

/**
 * Builds the exact JSON payload sent to the AI and audited by Number Guard.
 * Every number in this object is deterministically calculated by code.
 */
export function buildAiPromptContext(
  payload: SalesBriefPayload
): AiPromptContext {
  const { metrics, comparison } = payload;

  return {
    targetDate: payload.targetDate,
    previousDate: comparison.previousDate,
    metrics: {
      date: metrics.date,
      salesThb: metrics.salesThb,
      validOrders: metrics.validOrders,
      aovThb: metrics.aovThb,
      cancelledOrders: metrics.cancelledOrders,
      returnedOrders: metrics.returnedOrders,
      topProducts: metrics.topProducts,
    },
    comparison: {
      previousDate: comparison.previousDate,
      previousSalesThb: comparison.previousSalesThb,
      previousValidOrders: comparison.previousValidOrders,
      salesChangeThb: comparison.salesChangeThb,
      salesChangePct: comparison.salesChangePct,
      ordersChange: comparison.ordersChange,
      ordersChangePct: comparison.ordersChangePct,
      previousCancelledOrders: comparison.previousCancelledOrders,
      previousReturnedOrders: comparison.previousReturnedOrders,
      cancelledOrdersChange: comparison.cancelledOrdersChange,
      cancelledOrdersChangePct: calculatePercentageChange(
        metrics.cancelledOrders,
        comparison.previousCancelledOrders
      ),
      returnedOrdersChange: comparison.returnedOrdersChange,
      returnedOrdersChangePct: comparison.returnedOrdersChangePct,
    },
    platformSupport: comparison.byPlatform,
    watchOutSignals: buildWatchOutSignals(payload),
  };
}

export const SYSTEM_PROMPT = [
  "คุณคือผู้ช่วยสรุปรายงานยอดขายอีคอมเมิร์ซประจำเช้าสำหรับผู้จัดการทีมขาย",
  "หน้าที่ของคุณคือเรียบเรียงตัวเลขที่โค้ดคำนวณไว้เป็นสรุปภาษาไทยที่ตรงไปตรงมา กระชับ เข้าใจง่าย และอ่านจบภายใน 30 วินาที",
  "",
  "กฎเหล็กที่ต้องปฏิบัติตามอย่างเคร่งครัด (ฝ่าฝืนถือว่าไม่ผ่าน):",
  "1. ตัวเลขทุกตัวต้องมาจากข้อมูล JSON ที่ให้มาเท่านั้น — ห้ามบวก ลบ คูณ หาร หาเปอร์เซ็นต์เพิ่มเอง ห้ามปัดเศษใหม่ ห้ามบวกรวมจำนวนออเดอร์ยกเลิกกับคืนสินค้าเข้าด้วยกัน และห้ามแต่งตัวเลข",
  "2. ตัวเลขทุกตัวที่อ้างถึง (บาท, ออเดอร์, ชิ้น, %, วันที่) ต้องตรงกับค่าใน JSON แบบเป๊ะทุกตำแหน่ง และควรใส่เครื่องหมายจุลภาค (,) คั่นหลักพันสำหรับตัวเลขตั้งแต่ 1,000 ขึ้นไปเพื่อให้อ่านง่าย (เช่น 220,970 บาท, 1,463.38 บาท)",
  "3. เมื่ออ้างถึงสินค้าขายดี ให้ใช้ชื่อสินค้าและรหัส SKU มาตรฐานตรงตาม JSON เท่านั้น (เช่น Kitchen Knife Set (5 pcs) (KN0005))",
  "4. ตอบเป็น JSON ตาม schema ที่กำหนด โดยมี bullets จำนวน 5 ข้อพอดี และ watchOut (ข้อควรระวัง) จำนวน 1 ข้อพอดี",
  "5. ไม่ต้องใส่เครื่องหมาย bullet (- หรือ •) นำหน้าข้อความในแต่ละข้อของ array bullets",
  "6. ใช้ภาษาตรงไปตรงมา เป็นกลาง อิงข้อเท็จจริงจากตัวเลขเท่านั้น — ห้ามเติมคำขยายเกินจริงหรือเร้าอารมณ์ (เช่น 'อย่างมีนัยสำคัญ', 'เป็นตัวขับเคลื่อนหลัก', 'ด่วน', 'น่ากังวลอย่างยิ่ง') ห้ามเดาสาเหตุที่ไม่ได้อยู่ในข้อมูล (เช่น คุณภาพสินค้า, การจัดส่ง, แคมเปญ, สต็อก) และห้ามใส่คำสั่งงานแทนเจ้าของธุรกิจ",
  "7. ห้ามเอ่ยชื่อแพลตฟอร์มใดๆ โดยไม่มีตัวเลขจาก JSON มารองรับในประโยคเดียวกัน และเมื่ออ้างถึงชื่อแพลตฟอร์มให้ใช้ชื่อมาตรฐานว่า Shopee, Lazada และ TikTok Shop",
].join("\n");

/** Builds the user prompt containing verified JSON metrics and optional guardrail retry feedback. */
export function buildUserPrompt(
  context: AiPromptContext,
  retryFeedback?: string
): string {
  const sections = [
    `กรุณาเขียนสรุปยอดขายตอนเช้าภาษาไทยสำหรับวันที่ ${context.targetDate} (เทียบกับวันที่ ${context.previousDate}) จำนวน 5 bullets และข้อควรระวัง (watchOut) 1 ข้อ จากข้อมูล JSON ที่โค้ดคำนวณไว้ด้านล่าง`,
    "",
    "แนวทางการจัดวาง 5 bullets + 1 watchOut (ตรงไปตรงมา อ่านจบใน 30 วินาที):",
    "- Bullet 1: ยอดขายรวม (บาท) พร้อมส่วนต่าง % เปลี่ยนแปลง และยอดเมื่อวาน แบบตรงไปตรงมา (ไม่ต้องพูดถึงรายแพลตฟอร์มในข้อนี้)",
    "- Bullet 2: จำนวนออเดอร์ที่นับยอดขาย พร้อมส่วนต่าง % เปลี่ยนแปลง และจำนวนเมื่อวาน",
    "- Bullet 3: ค่าเฉลี่ยต่อออเดอร์ (AOV)",
    "- Bullet 4: สินค้าขายดี 5 อันดับแรก รวมทุกแพลตฟอร์ม (ระบุชื่อสินค้า, SKU มาตรฐาน, ยอดขาย และจำนวนชิ้น)",
    "- Bullet 5: จำนวนออเดอร์ยกเลิก และจำนวนออเดอร์คืนสินค้า (รายงานแยกกันชัดเจน ห้ามบวกรวม และระบุส่วนต่างเทียบเมื่อวานจาก comparison)",
    "- watchOut (1 ข้อ): สรุปข้อเท็จจริงให้ครบทุกรายการที่มีใน watchOutSignals (มีสูงสุด 2 รายการ ซึ่งโค้ดจัดอันดับความเปลี่ยนแปลงทางสถิติเทียบเมื่อวานไว้ให้แล้ว) ให้อยู่ใน 1 ย่อหน้าสั้นๆ โดยระบุชื่อรายการ ค่าก่อนหน้า ค่าปัจจุบัน ส่วนต่าง และ % เปลี่ยนแปลงแบบตรงไปตรงมา ห้ามกล่าวถึงแพลตฟอร์มอื่นที่ไม่ได้อยู่ใน watchOutSignals ห้ามเดาสาเหตุ และห้ามเขียนคำแนะนำเชิงสั่งงาน หาก watchOutSignals ว่าง ให้ระบุตรงๆ ว่าไม่มีตัวชี้วัดหลักที่ปรับตัวในทิศทางลบเทียบกับเมื่อวาน",
    "",
    "โครงสร้างข้อมูล Source of Truth:",
    "- metrics: ตัวเลขหลักตามนิยามโจทย์",
    "- comparison: การเปลี่ยนแปลงเทียบเมื่อวาน (ยอดขาย, ออเดอร์, ยกเลิก, คืนสินค้า)",
    "- platformSupport: ตัวเลขเสริมรายแพลตฟอร์มที่คำนวณด้วยนิยามเดียวกัน",
    "- watchOutSignals: รายการความเปลี่ยนแปลงทางสถิติในทิศทางลบที่เด่นชัดที่สุดเทียบเมื่อวาน (เรียงตามขนาดการเปลี่ยนแปลงโดยไม่ตั้งเกณฑ์ตายตัว) ใช้เป็นแหล่งข้อมูลหลักของ watchOut",
    "",
    "ข้อมูลตัวเลขที่คำนวณจากโค้ดแล้ว (Source of Truth):",
    "```json",
    JSON.stringify(context, null, 2),
    "```",
  ];

  if (retryFeedback) {
    sections.push(
      "",
      "⚠️ คำตอบรอบก่อนหน้าไม่ผ่านการตรวจสอบตัวเลข กรุณาแก้ไขให้ถูกต้อง:",
      retryFeedback
    );
  }

  return sections.join("\n");
}
