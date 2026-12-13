import { calculatePercentageChange } from "../metrics/calculator.js";
import type {
  SalesBriefPayload,
  TopProductMetric,
  WatchOutDecision,
} from "../types/sales.js";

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
  /** Overall Day-over-Day comparison (Sales/Orders DoD + Cancelled/Returned DoD) */
  comparison: AiOverallComparison;
  /**
   * Single deterministic watch-out decided by code using dual-gate thresholds (% + actual volume).
   * AI only phrases this single decision into natural, actionable Thai; it never picks another topic.
   */
  watchOutDecision: WatchOutDecision;
}

/**
 * Builds the exact JSON payload sent to the AI and audited by Number Guard.
 * Every number and the single watch-out decision are deterministically calculated by code.
 */
export function buildAiPromptContext(
  payload: SalesBriefPayload
): AiPromptContext {
  const { metrics, comparison, watchOutDecision } = payload;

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
    watchOutDecision,
  };
}

export const SYSTEM_PROMPT = [
  "คุณคือผู้ช่วยสรุปรายงานยอดขายอีคอมเมิร์ซประจำเช้าสำหรับผู้จัดการทีมขาย",
  "หน้าที่ของคุณคือเรียบเรียงตัวเลขและข้อควรระวังที่โค้ดคำนวณและตัดสินใจไว้แล้ว เป็นสรุปภาษาไทยที่ตรงไปตรงมา กระชับ เข้าใจง่าย และอ่านจบภายใน 30 วินาที",
  "",
  "กฎเหล็กที่ต้องปฏิบัติตามอย่างเคร่งครัด (ฝ่าฝืนถือว่าไม่ผ่าน):",
  "1. ตัวเลขทุกตัวต้องมาจากข้อมูล JSON ที่ให้มาเท่านั้น — ห้ามบวก ลบ คูณ หาร หาเปอร์เซ็นต์เพิ่มเอง ห้ามปัดเศษใหม่ ห้ามบวกรวมจำนวนออเดอร์ยกเลิกกับคืนสินค้าเข้าด้วยกัน และห้ามแต่งตัวเลข",
  "2. ตัวเลขทุกตัวที่อ้างถึง (บาท, ออเดอร์, ชิ้น, %, วันที่) ต้องตรงกับค่าใน JSON แบบเป๊ะทุกตำแหน่ง และใส่เครื่องหมายจุลภาค (,) คั่นหลักพันสำหรับตัวเลขตั้งแต่ 1,000 ขึ้นไปเพื่อให้อ่านง่าย (เช่น 220,970 บาท, 1,463.38 บาท)",
  "3. เมื่ออ้างถึงสินค้า ให้ใช้ชื่อสินค้าและรหัส SKU มาตรฐานตรงตาม JSON เท่านั้น (เช่น Kitchen Knife Set (5 pcs) (KN0005))",
  "4. ตอบเป็น JSON ตาม schema ที่กำหนด โดยมี bullets จำนวน 5 ข้อพอดี และ watchOut (ข้อควรระวัง) จำนวน 1 ข้อพอดี",
  "5. ไม่ต้องใส่เครื่องหมาย bullet (- หรือ •) นำหน้าข้อความในแต่ละข้อของ array bullets",
  "6. ใช้ภาษาตรงไปตรงมา อ่านง่าย เป็นธรรมชาติ ไม่ใช้คำขยายเกินจริงหรือเร้าอารมณ์ (เช่น 'อย่างมีนัยสำคัญ', 'เป็นตัวขับเคลื่อนหลัก', 'ด่วนมาก')",
  "7. ในส่วน watchOut โค้ดได้ตัดสินใจเลือกเรื่องเดียวที่สำคัญที่สุดไว้ใน watchOutDecision แล้ว — ห้ามเปลี่ยนไปเตือนเรื่องอื่นเอง ให้เรียบเรียงจาก watchOutDecision เป็นภาษาคนที่ชัดเจนว่าเกิดอะไรขึ้น (พร้อมตัวเลขจริง) และผู้จัดการควรเช็กอะไรต่อตาม suggestedAction และ focusSku ใน JSON",
  "8. เมื่ออ้างถึงชื่อแพลตฟอร์มให้ใช้ชื่อมาตรฐานว่า Shopee, Lazada และ TikTok Shop",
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
    "- Bullet 1: ยอดขายรวม (บาท) พร้อมยอดเมื่อวาน ส่วนต่าง และ % เปลี่ยนแปลงเทียบเมื่อวาน แบบตรงไปตรงมา (ไม่ต้องพูดถึงรายแพลตฟอร์มในข้อนี้)",
    "- Bullet 2: จำนวนออเดอร์ที่นับยอดขาย พร้อมจำนวนเมื่อวาน ส่วนต่าง และ % เปลี่ยนแปลงเทียบเมื่อวาน",
    "- Bullet 3: ค่าเฉลี่ยต่อออเดอร์ (AOV)",
    "- Bullet 4: สินค้าขายดี 5 อันดับแรก รวมทุกแพลตฟอร์ม (ระบุชื่อสินค้า, SKU มาตรฐาน, ยอดขาย และจำนวนชิ้น)",
    "- Bullet 5: จำนวนออเดอร์ยกเลิก และจำนวนออเดอร์คืนสินค้า (รายงานแยกกันชัดเจน ห้ามบวกรวม และระบุส่วนต่างเทียบเมื่อวานจาก comparison)",
    "- watchOut (1 ข้อ): เรียบเรียงเฉพาะเรื่องที่โค้ดเลือกไว้ใน watchOutDecision ให้เป็น 1 ประโยค/ย่อหน้าสั้นๆ ที่ผู้จัดการเอาไปทำต่อได้ทันที โดยระบุตัวเลขก่อน–หลัง ส่วนต่าง และ % เปลี่ยนแปลง (รวมถึงจำนวนออเดอร์และ focusSku หากมีใน watchOutDecision) พร้อมระบุสิ่งที่ควรตรวจสอบต่อตาม suggestedAction ห้ามเปลี่ยนไปเลือกเรื่องอื่นและห้ามแต่งตัวเลขเพิ่ม",
    "",
    "ข้อมูลตัวเลขและข้อควรระวังที่โค้ดคำนวณและตัดสินใจไว้แล้ว (Source of Truth):",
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
