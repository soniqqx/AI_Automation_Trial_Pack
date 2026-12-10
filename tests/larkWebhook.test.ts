import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { generateMorningBrief } from "../src/ai/index.js";
import { buildSalesBriefPayload } from "../src/metrics/index.js";
import {
  buildLarkBriefCardPayload,
  sendBriefToLark,
} from "../src/output/larkWebhook.js";
import { loadSalesData } from "../src/parsers/index.js";

const REAL_DATA_DIR = path.resolve(process.cwd(), "data");

async function loadRealPayloadAndBrief() {
  const loaded = loadSalesData(REAL_DATA_DIR);
  if (!loaded.ok) throw new Error("Failed to load real dataset");
  const payload = buildSalesBriefPayload(
    loaded.lines,
    loaded.dataQuality,
    "2026-12-07"
  );
  const brief = await generateMorningBrief(payload, { disableAi: true });
  return { payload, brief };
}

describe("Lark webhook notifier", () => {
  it("builds a Lark interactive card containing all 5 bullets, watch-out, and KPI footer", async () => {
    const { payload, brief } = await loadRealPayloadAndBrief();
    const cardPayload = buildLarkBriefCardPayload(payload, brief);
    const serialized = JSON.stringify(cardPayload);

    expect(cardPayload.msg_type).toBe("interactive");
    expect(serialized).toContain("2026-12-07");
    for (const bullet of brief.content.bullets) {
      expect(serialized).toContain(bullet);
    }
    expect(serialized).toContain(brief.content.watchOut);
    expect(serialized).toContain("฿220,970");
  });

  it("posts the card to Lark webhook and succeeds on code 0 response", async () => {
    const { payload, brief } = await loadRealPayloadAndBrief();
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ code: 0, msg: "success" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );

    const result = await sendBriefToLark(payload, brief, {
      webhookUrl: "https://open.larksuite.com/open-apis/bot/v2/hook/test-token",
      fetchImpl: mockFetch,
    });

    expect(result).toEqual({ sent: true, httpStatus: 200 });
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe("https://open.larksuite.com/open-apis/bot/v2/hook/test-token");
    expect(init?.method).toBe("POST");
  });

  it("throws a clear error when LARK_WEBHOOK_URL is missing", async () => {
    const { payload, brief } = await loadRealPayloadAndBrief();
    await expect(
      sendBriefToLark(payload, brief, { webhookUrl: "" })
    ).rejects.toThrow(/LARK_WEBHOOK_URL/);
  });

  it("throws when Lark returns HTTP 200 with non-zero logical error code", async () => {
    const { payload, brief } = await loadRealPayloadAndBrief();
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({ code: 19024, msg: "Key Words Not Found" }),
        { status: 200 }
      )
    );

    await expect(
      sendBriefToLark(payload, brief, {
        webhookUrl: "https://open.larksuite.com/open-apis/bot/v2/hook/test-token",
        fetchImpl: mockFetch,
      })
    ).rejects.toThrow(/19024/);
  });
});
