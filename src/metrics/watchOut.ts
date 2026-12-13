import { isCountedAsSale, roundThb, toSalesCategory } from "../parsers/normalizers.js";
import type {
  DayMetrics,
  DayOverDayComparison,
  NormalizedOrderLine,
  Platform,
  SalesCategory,
  WatchOutDecision,
  WatchOutFocusSku,
} from "../types/sales.js";
import { calculatePercentageChange } from "./calculator.js";

export const PLATFORM_LABELS: Readonly<Record<Platform, string>> = {
  shopee: "Shopee",
  lazada: "Lazada",
  tiktok: "TikTok Shop",
};

/**
 * Dual-gate alert thresholds requiring BOTH a meaningful percentage swing
 * AND meaningful actual volume (THB / orders) to prevent small-sample false alarms
 * (e.g. 1 -> 2 returned orders is +100% but only +1 order).
 */
export interface WatchOutThresholds {
  overallSalesDropPct: number;
  overallSalesDropThb: number;
  minPrevOrdersForSalesDrop: number;
  platformSalesDropPct: number;
  platformSalesDropThb: number;
  minPrevPlatformOrdersForDrop: number;
  platformSpikePct: number;
  platformSpikeMinDeltaOrders: number;
  platformSpikeMinCurrentOrders: number;
  overallSpikePct: number;
  overallSpikeMinDeltaOrders: number;
  overallSpikeMinCurrentOrders: number;
}

export const DEFAULT_WATCHOUT_THRESHOLDS: Readonly<WatchOutThresholds> = {
  overallSalesDropPct: -15,
  overallSalesDropThb: 10_000,
  minPrevOrdersForSalesDrop: 10,
  platformSalesDropPct: -20,
  platformSalesDropThb: 10_000,
  minPrevPlatformOrdersForDrop: 10,
  platformSpikePct: 100,
  platformSpikeMinDeltaOrders: 4,
  platformSpikeMinCurrentOrders: 5,
  overallSpikePct: 50,
  overallSpikeMinDeltaOrders: 5,
  overallSpikeMinCurrentOrders: 8,
};

function findBiggestSalesDropSku(
  allLines: readonly NormalizedOrderLine[],
  targetDate: string,
  previousDate: string,
  platform?: Platform
): WatchOutFocusSku | undefined {
  const bySku = new Map<
    string,
    { sku: string; productName: string; prev: number; curr: number }
  >();

  for (const line of allLines) {
    if (line.orderDate !== targetDate && line.orderDate !== previousDate) continue;
    if (platform && line.platform !== platform) continue;
    if (!isCountedAsSale(line.status)) continue;

    let entry = bySku.get(line.sku);
    if (!entry) {
      entry = { sku: line.sku, productName: line.productName, prev: 0, curr: 0 };
      bySku.set(line.sku, entry);
    }
    if (line.orderDate === targetDate) {
      entry.curr += line.lineTotalThb;
    } else {
      entry.prev += line.lineTotalThb;
    }
  }

  const drops = [...bySku.values()]
    .map((entry) => {
      const previousValue = roundThb(entry.prev);
      const currentValue = roundThb(entry.curr);
      const changeValue = roundThb(currentValue - previousValue);
      return {
        sku: entry.sku,
        productName: entry.productName,
        previousValue,
        currentValue,
        changeValue,
        changePct: calculatePercentageChange(currentValue, previousValue),
      };
    })
    .filter((entry) => entry.changeValue < 0)
    .sort(
      (a, b) =>
        a.changeValue - b.changeValue || a.sku.localeCompare(b.sku)
    );

  const worst = drops[0];
  if (!worst) return undefined;

  return {
    ...worst,
    metricUnit: "thb",
  };
}

function findTopCategorySku(
  allLines: readonly NormalizedOrderLine[],
  targetDate: string,
  previousDate: string,
  category: Exclude<SalesCategory, "valid">,
  platform?: Platform
): WatchOutFocusSku | undefined {
  const bySku = new Map<
    string,
    {
      sku: string;
      productName: string;
      prevOrders: Set<string>;
      currOrders: Set<string>;
    }
  >();

  for (const line of allLines) {
    if (line.orderDate !== targetDate && line.orderDate !== previousDate) continue;
    if (platform && line.platform !== platform) continue;
    if (toSalesCategory(line.status) !== category) continue;

    let entry = bySku.get(line.sku);
    if (!entry) {
      entry = {
        sku: line.sku,
        productName: line.productName,
        prevOrders: new Set(),
        currOrders: new Set(),
      };
      bySku.set(line.sku, entry);
    }
    const orderKey = `${line.platform}|${line.orderId}`;
    if (line.orderDate === targetDate) {
      entry.currOrders.add(orderKey);
    } else {
      entry.prevOrders.add(orderKey);
    }
  }

  const ranked = [...bySku.values()]
    .map((entry) => {
      const previousValue = entry.prevOrders.size;
      const currentValue = entry.currOrders.size;
      const changeValue = currentValue - previousValue;
      return {
        sku: entry.sku,
        productName: entry.productName,
        previousValue,
        currentValue,
        changeValue,
        changePct: calculatePercentageChange(currentValue, previousValue),
      };
    })
    .filter((entry) => entry.currentValue > 0)
    .sort(
      (a, b) =>
        b.currentValue - a.currentValue ||
        b.changeValue - a.changeValue ||
        a.sku.localeCompare(b.sku)
    );

  const top = ranked[0];
  if (!top) return undefined;

  return {
    ...top,
    metricUnit: "orders",
  };
}

function evaluateOrderCategorySpike(params: {
  allLines: readonly NormalizedOrderLine[];
  current: DayMetrics;
  previous: DayMetrics;
  category: "returned" | "cancelled";
  thresholds: Readonly<WatchOutThresholds>;
}): WatchOutDecision | null {
  const { allLines, current, previous, category, thresholds } = params;
  const labelTh = category === "returned" ? "ออเดอร์คืนสินค้า" : "ออเดอร์ยกเลิก";
  const prevByPlatform = new Map(
    previous.byPlatform.map((p) => [p.platform, p])
  );

  // 1) Check per-platform spikes first (more specific & actionable for manager)
  const platformSpikes = current.byPlatform
    .map((currPlat) => {
      const prevPlat = prevByPlatform.get(currPlat.platform);
      const currCount =
        category === "returned"
          ? currPlat.returnedOrders
          : currPlat.cancelledOrders;
      const prevCount =
        category === "returned"
          ? (prevPlat?.returnedOrders ?? 0)
          : (prevPlat?.cancelledOrders ?? 0);
      const delta = currCount - prevCount;
      const pct = calculatePercentageChange(currCount, prevCount);
      const pctTriggered =
        prevCount === 0
          ? currCount >= thresholds.platformSpikeMinCurrentOrders
          : pct !== null && pct >= thresholds.platformSpikePct;

      const passes =
        pctTriggered &&
        delta >= thresholds.platformSpikeMinDeltaOrders &&
        currCount >= thresholds.platformSpikeMinCurrentOrders;

      return {
        platform: currPlat.platform,
        prevCount,
        currCount,
        delta,
        pct,
        passes,
      };
    })
    .filter((item) => item.passes)
    .sort(
      (a, b) =>
        b.delta - a.delta ||
        b.currCount - a.currCount ||
        a.platform.localeCompare(b.platform)
    );

  if (platformSpikes[0]) {
    const winner = platformSpikes[0];
    const platName = PLATFORM_LABELS[winner.platform];
    const focusSku = findTopCategorySku(
      allLines,
      current.date,
      previous.date,
      category,
      winner.platform
    );
    const skuNote = focusSku
      ? ` โดยเฉพาะสินค้า ${focusSku.productName} (${focusSku.sku}) ที่มี ${focusSku.currentValue} ออเดอร์`
      : "";

    return {
      ruleId:
        category === "returned"
          ? "platform_returns_spike"
          : "platform_cancels_spike",
      triggered: true,
      subject: `${labelTh}บน ${platName} เพิ่มสูงขึ้น`,
      platform: winner.platform,
      metricUnit: "orders",
      previousValue: winner.prevCount,
      currentValue: winner.currCount,
      changeValue: winner.delta,
      changePct: winner.pct,
      focusSku,
      suggestedAction: `ตรวจสอบสาเหตุของ${labelTh}บน ${platName}${skuNote}`,
      thresholdApplied: `รายแพลตฟอร์มเพิ่ม >= ${thresholds.platformSpikePct}% และ >= ${thresholds.platformSpikeMinDeltaOrders} ออเดอร์ (วันนี้ >= ${thresholds.platformSpikeMinCurrentOrders} ออเดอร์)`,
    };
  }

  // 2) Check overall cross-platform spike
  const currTotal =
    category === "returned" ? current.returnedOrders : current.cancelledOrders;
  const prevTotal =
    category === "returned"
      ? previous.returnedOrders
      : previous.cancelledOrders;
  const totalDelta = currTotal - prevTotal;
  const totalPct = calculatePercentageChange(currTotal, prevTotal);
  const totalPctTriggered =
    prevTotal === 0
      ? currTotal >= thresholds.overallSpikeMinCurrentOrders
      : totalPct !== null && totalPct >= thresholds.overallSpikePct;

  if (
    totalPctTriggered &&
    totalDelta >= thresholds.overallSpikeMinDeltaOrders &&
    currTotal >= thresholds.overallSpikeMinCurrentOrders
  ) {
    const focusSku = findTopCategorySku(
      allLines,
      current.date,
      previous.date,
      category
    );
    const skuNote = focusSku
      ? ` โดยเฉพาะสินค้า ${focusSku.productName} (${focusSku.sku}) ที่มี ${focusSku.currentValue} ออเดอร์`
      : "";

    return {
      ruleId:
        category === "returned"
          ? "overall_returns_spike"
          : "overall_cancels_spike",
      triggered: true,
      subject: `${labelTh}รวมทุกแพลตฟอร์มเพิ่มสูงขึ้น`,
      metricUnit: "orders",
      previousValue: prevTotal,
      currentValue: currTotal,
      changeValue: totalDelta,
      changePct: totalPct,
      focusSku,
      suggestedAction: `ตรวจสอบสาเหตุของ${labelTh}รวมประจำวัน${skuNote}`,
      thresholdApplied: `รวมทุกช่องทางเพิ่ม >= ${thresholds.overallSpikePct}% และ >= ${thresholds.overallSpikeMinDeltaOrders} ออเดอร์ (วันนี้ >= ${thresholds.overallSpikeMinCurrentOrders} ออเดอร์)`,
    };
  }

  return null;
}

/**
 * Deterministically decides the single most actionable WatchOut for the sales manager
 * using dual-gate thresholds (% change + actual volume) and strict business priority:
 * 1. Zero valid orders today
 * 2. Overall sales drop (<= -15% AND >= 10,000 THB, base >= 10 orders)
 * 3. Single-platform sales drop (<= -20% AND >= 10,000 THB, base >= 10 orders) + worst SKU
 * 4. Returned orders spike (per-platform or overall) + top returned SKU
 * 5. Cancelled orders spike (per-platform or overall) + top cancelled SKU
 * 6. No alert triggered -> routine top-SKU stock watch
 */
export function selectWatchOutDecision(
  allLines: readonly NormalizedOrderLine[],
  current: DayMetrics,
  previous: DayMetrics,
  comparison: DayOverDayComparison,
  thresholds: Readonly<WatchOutThresholds> = DEFAULT_WATCHOUT_THRESHOLDS
): WatchOutDecision {
  // Priority 1: No valid orders today
  if (current.validOrders === 0) {
    return {
      ruleId: "no_valid_orders",
      triggered: true,
      subject: "ไม่พบออเดอร์ที่นับยอดขาย",
      metricUnit: "orders",
      previousValue: previous.validOrders,
      currentValue: 0,
      changeValue: comparison.ordersChange,
      changePct: comparison.ordersChangePct,
      suggestedAction:
        "ตรวจสอบความครบถ้วนและช่วงวันที่ของไฟล์นำเข้าจากทั้ง 3 แพลตฟอร์ม",
      thresholdApplied: "จำนวนออเดอร์ที่นับยอดขาย = 0",
    };
  }

  // Priority 2: Overall sales drop (both % and THB impact on non-trivial volume day)
  if (
    comparison.salesChangePct !== null &&
    comparison.salesChangePct <= thresholds.overallSalesDropPct &&
    Math.abs(comparison.salesChangeThb) >= thresholds.overallSalesDropThb &&
    previous.validOrders >= thresholds.minPrevOrdersForSalesDrop
  ) {
    const focusSku = findBiggestSalesDropSku(
      allLines,
      current.date,
      previous.date
    );
    const skuNote = focusSku
      ? ` โดยเฉพาะสินค้า ${focusSku.productName} (${focusSku.sku})`
      : "";

    return {
      ruleId: "overall_sales_drop",
      triggered: true,
      subject: "ยอดขายรวมลดลงเกินเกณฑ์เฝ้าระวัง",
      metricUnit: "thb",
      previousValue: previous.salesThb,
      currentValue: current.salesThb,
      changeValue: comparison.salesChangeThb,
      changePct: comparison.salesChangePct,
      previousOrders: previous.validOrders,
      currentOrders: current.validOrders,
      ordersChange: comparison.ordersChange,
      focusSku,
      suggestedAction: `ตรวจสอบแคมเปญ ช่องทางขาย และสต็อกสินค้า${skuNote}`,
      thresholdApplied: `ยอดขายรวมลดลง >= ${Math.abs(thresholds.overallSalesDropPct)}% และ >= ${thresholds.overallSalesDropThb.toLocaleString("en-US")} บาท (ฐานเมื่อวาน >= ${thresholds.minPrevOrdersForSalesDrop} ออเดอร์)`,
    };
  }

  // Priority 3: Single-platform sales drop (both % and THB impact on non-trivial channel volume)
  const prevByPlatform = new Map(
    previous.byPlatform.map((p) => [p.platform, p])
  );
  const platformDrops = comparison.byPlatform
    .map((platCmp) => {
      const prevPlat = prevByPlatform.get(platCmp.platform);
      const prevOrders = prevPlat?.validOrders ?? 0;
      const passes =
        platCmp.salesChangePct !== null &&
        platCmp.salesChangePct <= thresholds.platformSalesDropPct &&
        Math.abs(platCmp.salesChangeThb) >= thresholds.platformSalesDropThb &&
        prevOrders >= thresholds.minPrevPlatformOrdersForDrop;

      return { platCmp, prevOrders, passes };
    })
    .filter((item) => item.passes)
    .sort(
      (a, b) =>
        a.platCmp.salesChangeThb - b.platCmp.salesChangeThb ||
        (a.platCmp.salesChangePct ?? 0) - (b.platCmp.salesChangePct ?? 0)
    );

  if (platformDrops[0]) {
    const { platCmp, prevOrders } = platformDrops[0];
    const platName = PLATFORM_LABELS[platCmp.platform];
    const focusSku = findBiggestSalesDropSku(
      allLines,
      current.date,
      previous.date,
      platCmp.platform
    );
    const skuNote = focusSku
      ? ` โดยเฉพาะสินค้า ${focusSku.productName} (${focusSku.sku})`
      : "";

    return {
      ruleId: "platform_sales_drop",
      triggered: true,
      subject: `ยอดขาย ${platName} ลดลงแรง`,
      platform: platCmp.platform,
      metricUnit: "thb",
      previousValue: platCmp.previousSalesThb,
      currentValue: platCmp.salesThb,
      changeValue: platCmp.salesChangeThb,
      changePct: platCmp.salesChangePct,
      previousOrders: prevOrders,
      currentOrders: platCmp.validOrders,
      ordersChange: platCmp.validOrders - prevOrders,
      focusSku,
      suggestedAction: `ตรวจสอบหน้าร้าน โปรโมชัน และสต็อกบน ${platName}${skuNote}`,
      thresholdApplied: `ยอดขายรายแพลตฟอร์มลดลง >= ${Math.abs(thresholds.platformSalesDropPct)}% และ >= ${thresholds.platformSalesDropThb.toLocaleString("en-US")} บาท (ฐานเมื่อวาน >= ${thresholds.minPrevPlatformOrdersForDrop} ออเดอร์)`,
    };
  }

  // Priority 4: Returned orders spike (per-platform or overall)
  const returnSpike = evaluateOrderCategorySpike({
    allLines,
    current,
    previous,
    category: "returned",
    thresholds,
  });
  if (returnSpike) return returnSpike;

  // Priority 5: Cancelled orders spike (per-platform or overall)
  const cancelSpike = evaluateOrderCategorySpike({
    allLines,
    current,
    previous,
    category: "cancelled",
    thresholds,
  });
  if (cancelSpike) return cancelSpike;

  // Priority 6: No alert exceeded thresholds -> routine top-product stock check
  const top1 = current.topProducts[0];
  if (top1) {
    const prevTop1Sales = roundThb(
      allLines
        .filter(
          (l) =>
            l.orderDate === previous.date &&
            l.sku === top1.sku &&
            isCountedAsSale(l.status)
        )
        .reduce((sum, l) => sum + l.lineTotalThb, 0)
    );
    const top1Change = roundThb(top1.salesThb - prevTop1Sales);

    return {
      ruleId: "no_alert",
      triggered: false,
      subject: "ไม่พบความผิดปกติเกินเกณฑ์เฝ้าระวัง",
      metricUnit: "thb",
      previousValue: previous.salesThb,
      currentValue: current.salesThb,
      changeValue: comparison.salesChangeThb,
      changePct: comparison.salesChangePct,
      focusSku: {
        sku: top1.sku,
        productName: top1.productName,
        metricUnit: "thb",
        previousValue: prevTop1Sales,
        currentValue: top1.salesThb,
        changeValue: top1Change,
        changePct: calculatePercentageChange(top1.salesThb, prevTop1Sales),
      },
      suggestedAction: `ติดตามสต็อกสินค้าขายดีอันดับ 1 คือ ${top1.productName} (${top1.sku}) เพื่อป้องกันสินค้าขาดสต็อก`,
      thresholdApplied: "ไม่มีตัวชี้วัดใดเข้าเกณฑ์แจ้งเตือนทั้ง % และจำนวนจริง",
    };
  }

  return {
    ruleId: "no_alert",
    triggered: false,
    subject: "ไม่พบความผิดปกติเกินเกณฑ์เฝ้าระวัง",
    metricUnit: "thb",
    previousValue: previous.salesThb,
    currentValue: current.salesThb,
    changeValue: comparison.salesChangeThb,
    changePct: comparison.salesChangePct,
    suggestedAction: "ติดตามยอดขายประจำวันตามปกติ",
    thresholdApplied: "ไม่มีตัวชี้วัดใดเข้าเกณฑ์แจ้งเตือนทั้ง % และจำนวนจริง",
  };
}
