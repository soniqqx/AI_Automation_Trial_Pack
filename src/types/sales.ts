export type Platform = "shopee" | "lazada" | "tiktok";

/** Unified fulfillment status across all e-commerce platforms */
export type OrderStatus =
  | "to_ship"
  | "shipping"
  | "completed"
  | "cancelled"
  | "returned";

/** Business aggregation bucket derived from OrderStatus */
export type SalesCategory = "valid" | "cancelled" | "returned";

export interface ProductMaster {
  sku: string;
  productName: string;
  listPriceThb: number;
}

export interface NormalizedOrderLine {
  platform: Platform;
  orderId: string;
  /** Thailand local date in YYYY-MM-DD format */
  orderDate: string;
  /** Thailand local timestamp in YYYY-MM-DD HH:mm format */
  orderTimestamp: string;
  /** Original unedited status string from source CSV for auditability */
  rawStatus: string;
  /** Unified cross-platform order status */
  status: OrderStatus;
  rawSku: string;
  sku: string;
  productName: string;
  quantity: number;
  /** Unit price in THB (from Deal Price / paidPrice / derived as lineTotalThb / quantity) */
  unitPriceThb: number;
  /** Source-of-truth line total in THB used for all sales calculations */
  lineTotalThb: number;
}

export interface DataQualityReport {
  shopeeRawRows: number;
  shopeeDuplicateRowsRemoved: number;
  lazadaRawRows: number;
  tiktokRawRows: number;
  totalNormalizedRows: number;
  rejectedRowCount: number;
  unknownSkuCount: number;
}

export interface TopProductMetric {
  rank: number;
  sku: string;
  productName: string;
  salesThb: number;
  unitsSold: number;
}

export interface PlatformBreakdown {
  platform: Platform;
  salesThb: number;
  validOrders: number;
  aovThb: number;
  cancelledOrders: number;
  returnedOrders: number;
}

export interface DayMetrics {
  date: string;
  salesThb: number;
  validOrders: number;
  aovThb: number;
  cancelledOrders: number;
  returnedOrders: number;
  topProducts: TopProductMetric[];
  byPlatform: PlatformBreakdown[];
}

export interface PlatformComparison {
  platform: Platform;
  salesThb: number;
  /** Share of total daily valid sales (0-100, rounded to 2 decimals) */
  salesSharePct: number;
  previousSalesThb: number;
  salesChangeThb: number;
  salesChangePct: number | null;
  validOrders: number;
  cancelledOrders: number;
  returnedOrders: number;
}

export interface DayOverDayComparison {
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
  returnedOrdersChange: number;
  returnedOrdersChangePct: number | null;
  byPlatform: PlatformComparison[];
}

export interface SalesBriefPayload {
  targetDate: string;
  metrics: DayMetrics;
  comparison: DayOverDayComparison;
  dataQuality: DataQualityReport;
}
