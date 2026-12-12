import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  type MorningBriefContent,
  buildAiPromptContext,
  buildFallbackThaiBrief,
  generateMorningBrief,
  verifyBriefContent,
} from "../src/ai/index.js";
import { buildSalesBriefPayload } from "../src/metrics/index.js";
import { loadSalesData } from "../src/parsers/index.js";
import type { DataQualityReport } from "../src/types/sales.js";

const REAL_DATA_DIR = path.resolve(process.cwd(), "data");

function loadRealDec7Payload() {
  const loaded = loadSalesData(REAL_DATA_DIR);
  if (!loaded.ok) {
    throw new Error("Expected real data/ directory to load cleanly");
  }
  return buildSalesBriefPayload(loaded.lines, loaded.dataQuality, "2026-12-07");
}

function createMockGeminiFetch(
  responses: Array<{ status?: number; body: unknown }>
): {
  fetchImpl: typeof fetch;
  calls: Array<{ url: string; headers: Record<string, string>; body: string }>;
} {
  let index = 0;
  const calls: Array<{
    url: string;
    headers: Record<string, string>;
    body: string;
  }> = [];

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.toString();
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ url, headers, body });

    const next = responses[Math.min(index, responses.length - 1)]!;
    index++;
    const status = next.status ?? 200;

    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => next.body,
    } as Response;
  };

  return { fetchImpl, calls };
}

function geminiJsonEnvelope(content: MorningBriefContent) {
  return {
    candidates: [
      {
        content: {
          parts: [{ text: JSON.stringify(content) }],
        },
      },
    ],
  };
}

describe("buildAiPromptContext", () => {
  it("includes core brief definitions plus lean platformSupport and cancel/return DoD (no bloated derived ratios)", () => {
    const payload = loadRealDec7Payload();
    const ctx = buildAiPromptContext(payload);

    expect(Object.keys(ctx).sort()).toEqual([
      "comparison",
      "metrics",
      "platformSupport",
      "previousDate",
      "targetDate",
    ]);
    expect(Object.keys(ctx.metrics).sort()).toEqual([
      "aovThb",
      "cancelledOrders",
      "date",
      "returnedOrders",
      "salesThb",
      "topProducts",
      "validOrders",
    ]);
    expect(ctx.targetDate).toBe("2026-12-07");
    expect(ctx.previousDate).toBe("2026-12-06");
    expect(ctx.metrics.salesThb).toBe(220970);
    expect(ctx.metrics.validOrders).toBe(151);
    expect(ctx.metrics.aovThb).toBe(1463.38);
    expect(ctx.metrics.cancelledOrders).toBe(14);
    expect(ctx.metrics.returnedOrders).toBe(14);
    expect(ctx.metrics.topProducts).toHaveLength(5);
    expect(ctx.comparison.salesChangePct).toBe(7.71);
    expect(ctx.comparison.ordersChangePct).toBe(7.09);
    expect(ctx.comparison.returnedOrdersChangePct).toBe(133.33);
    expect(ctx.platformSupport).toHaveLength(3);
    expect(
      ctx.platformSupport.find((p) => p.platform === "lazada")?.salesChangePct
    ).toBe(-40.66);
  });
});

describe("verifyBriefContent (Number Verification Guardrail)", () => {
  const payload = loadRealDec7Payload();
  const context = buildAiPromptContext(payload);

  const validBrief: MorningBriefContent = {
    bullets: [
      "ยอดขายวันที่ 7 ธ.ค. 2026 (2569) รวม 220,970 บาท เพิ่มขึ้น 15,810 บาท (+7.71%) จากวันที่ 6 ธ.ค. 2026 (205,160 บาท) โดย Shopee ทำยอดสูงสุด 108,030 บาท (48.89%)",
      "มีออเดอร์ที่นับยอดขาย 151 ออเดอร์ เพิ่มขึ้น 10 ออเดอร์ (+7.09%) เทียบกับวันที่ 6 ธ.ค. 2026 (141 ออเดอร์)",
      "ค่าเฉลี่ยต่อออเดอร์ (AOV) อยู่ที่ 1,463.38 บาท",
      "สินค้าขายดีอันดับ 1 คือ Kitchen Knife Set (5 pcs) (KN0005) ทำยอด 46,440 บาท (36 ชิ้น) และ Insulated Bottle 750 ml (BT0750) 14,160 บาท (24 ชิ้น)",
      "พบออเดอร์ยกเลิก 14 ออเดอร์ และออเดอร์คืนสินค้า 14 ออเดอร์ (เพิ่มขึ้น 8 ออเดอร์ หรือ +133.33% จาก 6 ออเดอร์เมื่อวาน)",
    ],
    watchOut:
      "ยอดขาย Lazada ลดลงแรง -40.66% (ลดลง 17,350 บาท จาก 42,670 เหลือ 25,320 บาท) ขณะที่ยอดคืนสินค้ารวมพุ่งจาก 6 เป็น 14 ออเดอร์ (+133.33%)",
  };

  it("passes a valid Thai brief including exact KPIs, lean platform context, BE/CE dates, and traces every number to its code source", () => {
    const result = verifyBriefContent(validBrief, context);
    expect(result.valid).toBe(true);
    expect(result.structureErrors).toEqual([]);
    expect(result.unauthorizedNumbers).toEqual([]);
    expect(result.checkedNumberCount).toBeGreaterThan(20);
    expect(result.verifiedNumbers).toHaveLength(result.checkedNumberCount);

    const salesTrace = result.verifiedNumbers.find((v) => v.value === 220970);
    expect(salesTrace?.sources).toContain("metrics.salesThb");

    const lazadaDropTrace = result.verifiedNumbers.find(
      (v) => v.value === 40.66
    );
    expect(lazadaDropTrace?.sources).toContain(
      "platformSupport.lazada.salesChangePct"
    );
  });

  it("catches hallucinated, uncomputed derived, or combined numbers not in code-calculated context", () => {
    const hallucinated: MorningBriefContent = {
      bullets: [
        "ยอดขายรวมพุ่งแตะ 250,000 บาท เติบโต +12.5%",
        "Top 5 รวม 148,870 บาท คิดเป็น 67.37% ของยอดขายทั้งหมด",
        validBrief.bullets[2]!,
        validBrief.bullets[3]!,
        "รวมออเดอร์มีปัญหา 28 ออเดอร์ (คิดเป็น 7.82%)",
      ],
      watchOut: validBrief.watchOut,
    };

    const result = verifyBriefContent(hallucinated, context);
    expect(result.valid).toBe(false);
    expect(result.unauthorizedNumbers).toEqual([
      "250,000",
      "12.5",
      "148,870",
      "67.37",
      "28",
      "7.82",
    ]);
  });

  it("catches structural violations (not exactly 5 bullets or empty watchOut)", () => {
    const tooFew: MorningBriefContent = {
      bullets: validBrief.bullets.slice(0, 4),
      watchOut: "   ",
    };

    const result = verifyBriefContent(tooFew, context);
    expect(result.valid).toBe(false);
    expect(result.structureErrors).toHaveLength(2);
  });
});

describe("buildFallbackThaiBrief", () => {
  it("generates a 5-bullet + 1-watchOut Thai brief highlighting real anomalies that passes Number Guard on real data and empty days", () => {
    const realCtx = buildAiPromptContext(loadRealDec7Payload());
    const realFallback = buildFallbackThaiBrief(realCtx);
    const realVerification = verifyBriefContent(realFallback, realCtx);
    expect(realVerification.valid).toBe(true);
    expect(realFallback.bullets).toHaveLength(5);
    expect(realFallback.watchOut.length).toBeGreaterThan(0);
    expect(realFallback.watchOut).toContain("Lazada");
    expect(realFallback.watchOut).toContain("-40.66%");
    expect(realFallback.watchOut).toContain("+133.33%");

    const emptyDq: DataQualityReport = {
      shopeeRawRows: 0,
      shopeeDuplicateRowsRemoved: 0,
      lazadaRawRows: 0,
      tiktokRawRows: 0,
      totalNormalizedRows: 0,
      rejectedRowCount: 0,
      unknownSkuCount: 0,
    };
    const emptyPayload = buildSalesBriefPayload([], emptyDq, "2026-12-07");
    const emptyCtx = buildAiPromptContext(emptyPayload);
    const emptyFallback = buildFallbackThaiBrief(emptyCtx);
    expect(verifyBriefContent(emptyFallback, emptyCtx).valid).toBe(true);
    expect(emptyFallback.watchOut).toContain("ไม่พบออเดอร์ที่นับยอดขาย");

    // Empty target day when previous day had sales (e.g. 2026-12-09 vs 2026-12-08)
    const loaded = loadSalesData(REAL_DATA_DIR);
    if (!loaded.ok) throw new Error("Expected real data/ to load");
    const dec9Payload = buildSalesBriefPayload(
      loaded.lines,
      loaded.dataQuality,
      "2026-12-09"
    );
    const dec9Ctx = buildAiPromptContext(dec9Payload);
    const dec9Fallback = buildFallbackThaiBrief(dec9Ctx);
    expect(verifyBriefContent(dec9Fallback, dec9Ctx).valid).toBe(true);
    expect(dec9Fallback.watchOut).toContain("ไม่พบออเดอร์ที่นับยอดขายในวันที่ 2026-12-09");
  });
});

describe("generateMorningBrief (Gemini API + Guardrail + Retry + Fallback)", () => {
  const payload = loadRealDec7Payload();
  const context = buildAiPromptContext(payload);
  const validBrief = buildFallbackThaiBrief(context);

  it("returns verified Gemini brief on first attempt and sends API key via header (not URL)", async () => {
    const mock = createMockGeminiFetch([
      { body: geminiJsonEnvelope(validBrief) },
    ]);

    const result = await generateMorningBrief(payload, {
      apiKey: "test-secret-key",
      model: "gemini-flash-latest",
      fetchImpl: mock.fetchImpl,
    });

    expect(result.source).toBe("gemini");
    expect(result.model).toBe("gemini-flash-latest");
    expect(result.attempts).toBe(1);
    expect(result.verification.valid).toBe(true);
    expect(mock.calls).toHaveLength(1);
    expect(mock.calls[0]?.headers["x-goog-api-key"]).toBe("test-secret-key");
    expect(mock.calls[0]?.url).not.toContain("test-secret-key");
  });

  it("retries with corrective feedback when attempt 1 hallucinates a number and succeeds on attempt 2", async () => {
    const hallucinated: MorningBriefContent = {
      bullets: [
        "ยอดขายรวมวันนี้คือ 999,999 บาท",
        ...validBrief.bullets.slice(1),
      ],
      watchOut: validBrief.watchOut,
    };

    const mock = createMockGeminiFetch([
      { body: geminiJsonEnvelope(hallucinated) },
      { body: geminiJsonEnvelope(validBrief) },
    ]);

    const result = await generateMorningBrief(payload, {
      apiKey: "test-secret-key",
      maxRetries: 1,
      fetchImpl: mock.fetchImpl,
    });

    expect(result.source).toBe("gemini");
    expect(result.attempts).toBe(2);
    expect(result.verification.valid).toBe(true);
    expect(mock.calls).toHaveLength(2);
    // Second request must feed back the offending number so Gemini corrects it
    expect(mock.calls[1]?.body).toContain("999,999");
  });

  it("falls back safely (or throws when allowFallback=false) if Gemini hallucinates on every attempt", async () => {
    const bad: MorningBriefContent = {
      bullets: ["ยอดขาย 888,888 บาท", ...validBrief.bullets.slice(1)],
      watchOut: validBrief.watchOut,
    };

    const mock1 = createMockGeminiFetch([{ body: geminiJsonEnvelope(bad) }]);
    const fallbackResult = await generateMorningBrief(payload, {
      apiKey: "test-secret-key",
      maxRetries: 1,
      allowFallback: true,
      fetchImpl: mock1.fetchImpl,
    });
    expect(fallbackResult.source).toBe("fallback-template");
    expect(fallbackResult.verification.valid).toBe(true);
    expect(fallbackResult.fallbackReason).toContain("888,888");

    const mock2 = createMockGeminiFetch([{ body: geminiJsonEnvelope(bad) }]);
    await expect(
      generateMorningBrief(payload, {
        apiKey: "test-secret-key",
        maxRetries: 1,
        allowFallback: false,
        fetchImpl: mock2.fetchImpl,
      })
    ).rejects.toThrow(/888,888/);
  });

  it("uses deterministic fallback without calling fetch when apiKey is missing/placeholder or disableAi=true", async () => {
    const mock = createMockGeminiFetch([]);

    const noKey = await generateMorningBrief(payload, {
      apiKey: "your_api_key_here",
      fetchImpl: mock.fetchImpl,
    });
    expect(noKey.source).toBe("fallback-template");
    expect(noKey.attempts).toBe(0);
    expect(mock.calls).toHaveLength(0);

    const disabled = await generateMorningBrief(payload, {
      apiKey: "real-looking-key",
      disableAi: true,
      fetchImpl: mock.fetchImpl,
    });
    expect(disabled.source).toBe("fallback-template");
    expect(disabled.attempts).toBe(0);
    expect(mock.calls).toHaveLength(0);
  });

  it("handles Gemini HTTP errors gracefully with fallback or throws when allowFallback=false", async () => {
    const mock = createMockGeminiFetch([
      { status: 429, body: { error: { code: 429, message: "Rate limit exceeded" } } },
    ]);

    const fallback = await generateMorningBrief(payload, {
      apiKey: "test-secret-key",
      maxRetries: 0,
      allowFallback: true,
      fetchImpl: mock.fetchImpl,
    });
    expect(fallback.source).toBe("fallback-template");
    expect(fallback.fallbackReason).toContain("Rate limit exceeded");

    await expect(
      generateMorningBrief(payload, {
        apiKey: "test-secret-key",
        maxRetries: 0,
        allowFallback: false,
        fetchImpl: mock.fetchImpl,
      })
    ).rejects.toThrow(/Rate limit exceeded/);
  });

  it("automatically fails over to the next Gemini model when the primary model returns HTTP 503", async () => {
    const mock = createMockGeminiFetch([
      {
        status: 503,
        body: { error: { code: 503, message: "This model is currently experiencing high demand." } },
      },
      { body: geminiJsonEnvelope(validBrief) },
    ]);

    const result = await generateMorningBrief(payload, {
      apiKey: "test-secret-key",
      model: "gemini-flash-latest",
      fallbackModels: ["gemini-3.5-flash-lite"],
      fetchImpl: mock.fetchImpl,
    });

    expect(result.source).toBe("gemini");
    expect(result.model).toBe("gemini-3.5-flash-lite");
    expect(result.attempts).toBe(2);
    expect(result.verification.valid).toBe(true);
    expect(mock.calls[0]?.url).toContain("gemini-flash-latest");
    expect(mock.calls[1]?.url).toContain("gemini-3.5-flash-lite");
  });
});
