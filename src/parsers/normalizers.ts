import type {
  OrderStatus,
  Platform,
  SalesCategory,
} from "../types/sales.js";

export interface ParsedOrderDate {
  /** Thailand local date in YYYY-MM-DD format */
  orderDate: string;
  /** Thailand local timestamp in YYYY-MM-DD HH:mm format */
  orderTimestamp: string;
}

const MONTH_NAME_TO_NUMBER: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

const PLATFORM_STATUS_MAP: Readonly<
  Record<Platform, Readonly<Record<string, OrderStatus>>>
> = {
  shopee: {
    "to ship": "to_ship",
    shipping: "shipping",
    completed: "completed",
    cancelled: "cancelled",
    canceled: "cancelled",
    "return/refund": "returned",
  },
  lazada: {
    ready_to_ship: "to_ship",
    shipped: "shipping",
    delivered: "completed",
    canceled: "cancelled",
    cancelled: "cancelled",
    returned: "returned",
  },
  tiktok: {
    รอจัดส่ง: "to_ship",
    กำลังจัดส่ง: "shipping",
    สำเร็จ: "completed",
    ยกเลิก: "cancelled",
    "คืนเงิน/คืนสินค้า": "returned",
  },
};

const BUDDHIST_ERA_OFFSET = 543;
const MIN_BUDDHIST_ERA_YEAR = 2400;

/**
 * Normalizes a raw SKU into canonical uppercase alphanumeric form.
 * Handles Shopee hyphens ("GC-0640"), Lazada trailing spaces & lowercase ("ss0800 "),
 * and TikTok internal spaces ("BT 0750").
 */
export function normalizeSku(rawSku: string): string {
  return rawSku.trim().replace(/[\s\-_]+/g, "").toUpperCase();
}

/** Rounds a THB numeric amount to 2 decimal places safely. */
export function roundThb(amount: number): number {
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

/**
 * Parses a non-negative THB currency string into a finite number.
 * Supports plain integers ("1290"), decimals ("1290.00"), and Thai Baht formatting ("฿1,180.00").
 */
export function parseThbAmount(rawAmount: string): number {
  const cleaned = rawAmount
    .trim()
    .replace(/฿/g, "")
    .replace(/thb/gi, "")
    .replace(/,/g, "")
    .replace(/\s+/g, "");

  if (!/^\d+(\.\d+)?$/.test(cleaned)) {
    throw new Error(`Invalid THB amount: "${rawAmount}"`);
  }

  const parsed = Number(cleaned);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid THB amount: "${rawAmount}"`);
  }

  return roundThb(parsed);
}

/** Parses a strictly positive integer quantity (>= 1). */
export function parsePositiveInteger(rawQuantity: string): number {
  const cleaned = rawQuantity.trim().replace(/,/g, "");
  if (!/^\d+$/.test(cleaned)) {
    throw new Error(`Invalid positive integer quantity: "${rawQuantity}"`);
  }

  const parsed = Number.parseInt(cleaned, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(`Quantity must be >= 1, got: "${rawQuantity}"`);
  }

  return parsed;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function formatValidatedDateTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  rawInput: string
): ParsedOrderDate {
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour < 0 ||
    hour > 23 ||
    minute < 0 ||
    minute > 59
  ) {
    throw new Error(`Invalid date/time component in "${rawInput}"`);
  }

  // Verify calendar validity (e.g. rejects Feb 30 or Apr 31)
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`Non-existent calendar date in "${rawInput}"`);
  }

  const orderDate = `${String(year).padStart(4, "0")}-${pad2(month)}-${pad2(day)}`;
  const orderTimestamp = `${orderDate} ${pad2(hour)}:${pad2(minute)}`;
  return { orderDate, orderTimestamp };
}

/**
 * Parses platform-specific Thailand local timestamps into standardized
 * YYYY-MM-DD and YYYY-MM-DD HH:mm strings.
 * - shopee: "YYYY-MM-DD HH:mm" (optional ":ss")
 * - lazada: "DD MMM YYYY HH:mm" (optional ":ss")
 * - tiktok: "DD/MM/YYYY HH:mm" in Buddhist Era (BE year - 543)
 */
export function parsePlatformDate(
  platform: Platform,
  rawTimestamp: string
): ParsedOrderDate {
  const trimmed = rawTimestamp.trim();

  if (platform === "shopee") {
    const match = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})(?::\d{2})?$/.exec(
      trimmed
    );
    if (!match) {
      throw new Error(`Invalid Shopee timestamp format: "${rawTimestamp}"`);
    }
    return formatValidatedDateTime(
      Number(match[1]),
      Number(match[2]),
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      rawTimestamp
    );
  }

  if (platform === "lazada") {
    const match =
      /^(\d{1,2})\s+([A-Za-z]{3})\s+(\d{4})\s+(\d{2}):(\d{2})(?::\d{2})?$/.exec(
        trimmed
      );
    if (!match) {
      throw new Error(`Invalid Lazada timestamp format: "${rawTimestamp}"`);
    }
    const monthNum = MONTH_NAME_TO_NUMBER[match[2]!.toLowerCase()];
    if (!monthNum) {
      throw new Error(`Unknown month in Lazada timestamp: "${rawTimestamp}"`);
    }
    return formatValidatedDateTime(
      Number(match[3]),
      monthNum,
      Number(match[1]),
      Number(match[4]),
      Number(match[5]),
      rawTimestamp
    );
  }

  // tiktok (Buddhist Era DD/MM/YYYY HH:mm)
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{2}):(\d{2})(?::\d{2})?$/.exec(
    trimmed
  );
  if (!match) {
    throw new Error(`Invalid TikTok timestamp format: "${rawTimestamp}"`);
  }
  const beYear = Number(match[3]);
  if (beYear < MIN_BUDDHIST_ERA_YEAR) {
    throw new Error(
      `Expected Buddhist Era year (>= ${MIN_BUDDHIST_ERA_YEAR}) in TikTok timestamp: "${rawTimestamp}"`
    );
  }
  return formatValidatedDateTime(
    beYear - BUDDHIST_ERA_OFFSET,
    Number(match[2]),
    Number(match[1]),
    Number(match[4]),
    Number(match[5]),
    rawTimestamp
  );
}

/**
 * Normalizes a platform-specific raw status string into the unified 5-state OrderStatus.
 * Fails fast on unrecognized statuses to avoid silent sales miscounting.
 */
export function normalizeOrderStatus(
  platform: Platform,
  rawStatus: string
): OrderStatus {
  const key = rawStatus.trim().toLowerCase();
  const mapped = PLATFORM_STATUS_MAP[platform][key];
  if (!mapped) {
    throw new Error(`Unknown ${platform} order status: "${rawStatus}"`);
  }
  return mapped;
}

/** Derives the business sales aggregation bucket ("valid" | "cancelled" | "returned") from OrderStatus. */
export function toSalesCategory(status: OrderStatus): SalesCategory {
  if (status === "cancelled") return "cancelled";
  if (status === "returned") return "returned";
  return "valid";
}

/** Returns true when an order status counts toward valid sales and order totals. */
export function isCountedAsSale(status: OrderStatus): boolean {
  return toSalesCategory(status) === "valid";
}
