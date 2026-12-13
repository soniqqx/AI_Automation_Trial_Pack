import type { AiPromptContext } from "./promptBuilder.js";

export interface MorningBriefContent {
  bullets: string[];
  watchOut: string;
}

export interface VerifiedNumberTrace {
  raw: string;
  value: number;
  sources: string[];
}

export interface NumberVerificationResult {
  valid: boolean;
  structureErrors: string[];
  unauthorizedNumbers: string[];
  checkedNumberCount: number;
  verifiedNumbers: VerifiedNumberTrace[];
}

const FLOAT_EPSILON = 1e-9;
const BUDDHIST_ERA_OFFSET = 543;

function registerNumber(
  registry: Map<number, string[]>,
  value: number | null,
  sourcePath: string
): void {
  if (value === null || !Number.isFinite(value)) return;
  const addEntry = (num: number) => {
    const existing = registry.get(num);
    if (!existing) {
      registry.set(num, [sourcePath]);
    } else if (!existing.includes(sourcePath)) {
      existing.push(sourcePath);
    }
  };
  addEntry(value);
  addEntry(Math.abs(value));
}

function registerIsoDateNumbers(
  registry: Map<number, string[]>,
  isoDate: string,
  sourcePrefix: string
): void {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (Number.isFinite(year)) {
    registerNumber(registry, year, `${sourcePrefix}.yearCE`);
    registerNumber(
      registry,
      year + BUDDHIST_ERA_OFFSET,
      `${sourcePrefix}.yearBE`
    );
  }
  if (Number.isFinite(month)) {
    registerNumber(registry, month, `${sourcePrefix}.month`);
  }
  if (Number.isFinite(day)) {
    registerNumber(registry, day, `${sourcePrefix}.day`);
  }
}

/**
 * Builds an auditable source-traced registry mapping every allowed numeric value
 * to the exact code-calculated field path(s) in AiPromptContext.
 */
export function collectAllowedNumberSources(
  context: AiPromptContext
): Map<number, string[]> {
  const registry = new Map<number, string[]>();
  const { metrics, comparison, watchOutDecision } = context;

  // Dates (CE year, BE year, month, day)
  registerIsoDateNumbers(registry, context.targetDate, "meta.targetDate");
  registerIsoDateNumbers(registry, context.previousDate, "meta.previousDate");

  // Structural counts (e.g. "5 อันดับ", "3 แพลตฟอร์ม")
  registerNumber(registry, metrics.topProducts.length, "meta.topProductsCount");
  registerNumber(registry, 5, "meta.topProductsLimit");
  registerNumber(registry, 3, "meta.platformCount");

  // Core brief metrics (exact 7 definitions)
  registerNumber(registry, metrics.salesThb, "metrics.salesThb");
  registerNumber(registry, metrics.validOrders, "metrics.validOrders");
  registerNumber(registry, metrics.aovThb, "metrics.aovThb");
  registerNumber(registry, metrics.cancelledOrders, "metrics.cancelledOrders");
  registerNumber(registry, metrics.returnedOrders, "metrics.returnedOrders");

  // Overall Day-over-Day comparison
  registerNumber(
    registry,
    comparison.previousSalesThb,
    "comparison.previousSalesThb"
  );
  registerNumber(
    registry,
    comparison.previousValidOrders,
    "comparison.previousValidOrders"
  );
  registerNumber(
    registry,
    comparison.salesChangeThb,
    "comparison.salesChangeThb"
  );
  registerNumber(
    registry,
    comparison.salesChangePct,
    "comparison.salesChangePct"
  );
  registerNumber(registry, comparison.ordersChange, "comparison.ordersChange");
  registerNumber(
    registry,
    comparison.ordersChangePct,
    "comparison.ordersChangePct"
  );
  registerNumber(
    registry,
    comparison.previousCancelledOrders,
    "comparison.previousCancelledOrders"
  );
  registerNumber(
    registry,
    comparison.previousReturnedOrders,
    "comparison.previousReturnedOrders"
  );
  registerNumber(
    registry,
    comparison.cancelledOrdersChange,
    "comparison.cancelledOrdersChange"
  );
  registerNumber(
    registry,
    comparison.cancelledOrdersChangePct,
    "comparison.cancelledOrdersChangePct"
  );
  registerNumber(
    registry,
    comparison.returnedOrdersChange,
    "comparison.returnedOrdersChange"
  );
  registerNumber(
    registry,
    comparison.returnedOrdersChangePct,
    "comparison.returnedOrdersChangePct"
  );

  // Top 5 products across all platforms
  for (const item of metrics.topProducts) {
    const prefix = `metrics.topProducts[${item.sku}]`;
    registerNumber(registry, item.rank, `${prefix}.rank`);
    registerNumber(registry, item.salesThb, `${prefix}.salesThb`);
    registerNumber(registry, item.unitsSold, `${prefix}.unitsSold`);
  }

  // Single code-decided WatchOut decision (including optional order context and focus SKU drill-down)
  registerNumber(
    registry,
    watchOutDecision.previousValue,
    "watchOutDecision.previousValue"
  );
  registerNumber(
    registry,
    watchOutDecision.currentValue,
    "watchOutDecision.currentValue"
  );
  registerNumber(
    registry,
    watchOutDecision.changeValue,
    "watchOutDecision.changeValue"
  );
  registerNumber(
    registry,
    watchOutDecision.changePct,
    "watchOutDecision.changePct"
  );
  if (watchOutDecision.previousOrders !== undefined) {
    registerNumber(
      registry,
      watchOutDecision.previousOrders,
      "watchOutDecision.previousOrders"
    );
  }
  if (watchOutDecision.currentOrders !== undefined) {
    registerNumber(
      registry,
      watchOutDecision.currentOrders,
      "watchOutDecision.currentOrders"
    );
  }
  if (watchOutDecision.ordersChange !== undefined) {
    registerNumber(
      registry,
      watchOutDecision.ordersChange,
      "watchOutDecision.ordersChange"
    );
  }
  if (watchOutDecision.focusSku) {
    const skuPrefix = `watchOutDecision.focusSku[${watchOutDecision.focusSku.sku}]`;
    registerNumber(
      registry,
      watchOutDecision.focusSku.previousValue,
      `${skuPrefix}.previousValue`
    );
    registerNumber(
      registry,
      watchOutDecision.focusSku.currentValue,
      `${skuPrefix}.currentValue`
    );
    registerNumber(
      registry,
      watchOutDecision.focusSku.changeValue,
      `${skuPrefix}.changeValue`
    );
    registerNumber(
      registry,
      watchOutDecision.focusSku.changePct,
      `${skuPrefix}.changePct`
    );
  }

  return registry;
}

/**
 * Builds the exact whitelist of numeric values grounded in the code-calculated brief metrics.
 * Any number appearing in AI prose that is not in this set (after masking SKUs/product names)
 * is flagged as an unauthorized/hallucinated number.
 */
export function collectAllowedNumbers(context: AiPromptContext): Set<number> {
  return new Set(collectAllowedNumberSources(context).keys());
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Extracts numeric tokens from prose after masking exact SKU codes and product names
 * (so numbers like "750 ml", "5 pcs", or "26 cm" inside real product titles are not false positives).
 */
export function extractNumericTokens(
  text: string,
  knownMasks: readonly string[]
): Array<{ raw: string; value: number }> {
  let sanitized = text;

  // Mask longest strings first so full product names are stripped before shorter substrings
  const sortedMasks = [...new Set(knownMasks)]
    .filter((m) => m.trim().length > 0)
    .sort((a, b) => b.length - a.length);

  for (const mask of sortedMasks) {
    sanitized = sanitized.replace(new RegExp(escapeRegExp(mask), "gi"), " ");
  }

  // Replace ISO dates (YYYY-MM-DD) with space-separated parts so hyphens aren't mistaken for minus signs
  sanitized = sanitized.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, "$1 $2 $3");

  const tokenRegex =
    /(?<![A-Za-z0-9])\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?<![A-Za-z0-9])\d+(?:\.\d+)?/g;
  const tokens: Array<{ raw: string; value: number }> = [];

  for (const match of sanitized.matchAll(tokenRegex)) {
    const raw = match[0];
    const value = Number(raw.replace(/,/g, ""));
    if (Number.isFinite(value)) {
      tokens.push({ raw, value });
    }
  }

  return tokens;
}

function lookupAllowedSources(
  value: number,
  registry: ReadonlyMap<number, string[]>
): string[] | null {
  const direct = registry.get(value);
  if (direct) return direct;
  for (const [candidate, sources] of registry.entries()) {
    if (Math.abs(candidate - value) <= FLOAT_EPSILON) {
      return sources;
    }
  }
  return null;
}

/**
 * Enforces the brief's Golden Rule:
 * - Exact structure: 5 non-empty bullets + 1 non-empty watchOut
 * - Every number cited in the text must come strictly from the code-calculated brief metrics
 * - Records the exact source path(s) of every verified number for reviewer auditability
 */
export function verifyBriefContent(
  content: MorningBriefContent,
  context: AiPromptContext
): NumberVerificationResult {
  const structureErrors: string[] = [];

  if (!Array.isArray(content.bullets) || content.bullets.length !== 5) {
    structureErrors.push(
      `Expected exactly 5 bullets, got ${Array.isArray(content.bullets) ? content.bullets.length : "non-array"}.`
    );
  } else {
    content.bullets.forEach((bullet, idx) => {
      if (typeof bullet !== "string" || bullet.trim().length === 0) {
        structureErrors.push(`Bullet #${idx + 1} is empty.`);
      }
    });
  }

  if (
    typeof content.watchOut !== "string" ||
    content.watchOut.trim().length === 0
  ) {
    structureErrors.push("watchOut must be a non-empty string.");
  }

  const allowedRegistry = collectAllowedNumberSources(context);
  const knownMasks = [
    ...context.metrics.topProducts.flatMap((p) => [p.productName, p.sku]),
    ...(context.watchOutDecision.focusSku
      ? [
          context.watchOutDecision.focusSku.productName,
          context.watchOutDecision.focusSku.sku,
        ]
      : []),
  ];

  const allTexts = [
    ...(Array.isArray(content.bullets) ? content.bullets : []),
    typeof content.watchOut === "string" ? content.watchOut : "",
  ];

  const unauthorizedNumbers: string[] = [];
  const verifiedNumbers: VerifiedNumberTrace[] = [];
  let checkedNumberCount = 0;

  for (const text of allTexts) {
    const tokens = extractNumericTokens(text, knownMasks);
    for (const token of tokens) {
      checkedNumberCount++;
      const sources = lookupAllowedSources(token.value, allowedRegistry);
      if (sources) {
        verifiedNumbers.push({
          raw: token.raw,
          value: token.value,
          sources,
        });
      } else if (!unauthorizedNumbers.includes(token.raw)) {
        unauthorizedNumbers.push(token.raw);
      }
    }
  }

  return {
    valid: structureErrors.length === 0 && unauthorizedNumbers.length === 0,
    structureErrors,
    unauthorizedNumbers,
    checkedNumberCount,
    verifiedNumbers,
  };
}
