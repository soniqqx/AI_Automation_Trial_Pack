export type Platform = "shopee" | "lazada" | "tiktok";

export type CanonicalStatus = "valid" | "cancelled" | "returned";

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
  rawStatus: string;
  status: CanonicalStatus;
  rawSku: string;
  sku: string;
  productName: string;
  quantity: number;
  lineTotalThb: number;
}

export interface DataQualityReport {
  shopeeRawRows: number;
  shopeeDuplicateRowsRemoved: number;
  lazadaRawRows: number;
  tiktokRawRows: number;
  totalNormalizedRows: number;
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

export interface DayOverDayComparison {
  previousDate: string;
  previousSalesThb: number;
  previousValidOrders: number;
  salesChangeThb: number;
  salesChangePct: number | null;
  ordersChange: number;
  ordersChangePct: number | null;
}

export interface SalesBriefPayload {
  targetDate: string;
  metrics: DayMetrics;
  comparison: DayOverDayComparison;
  dataQuality: DataQualityReport;
}
