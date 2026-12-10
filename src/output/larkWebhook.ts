import type { GeneratedBriefResult } from "../ai/index.js";
import type { SalesBriefPayload } from "../types/sales.js";

const DEFAULT_TIMEOUT_MS = 15_000;

export interface SendLarkOptions {
  /** Lark Custom Bot webhook URL (falls back to process.env.LARK_WEBHOOK_URL). */
  webhookUrl?: string;
  /** Custom fetch implementation for offline unit tests. */
  fetchImpl?: typeof fetch;
  /** Request timeout in milliseconds (default: 15000). */
  timeoutMs?: number;
}

export interface SendLarkResult {
  sent: true;
  httpStatus: number;
}

interface LarkWebhookResponseBody {
  code?: number;
  msg?: string;
  StatusCode?: number;
  StatusMessage?: string;
}

function formatThb(amount: number): string {
  return `฿${amount.toLocaleString("en-US", {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatSignedPct(pct: number | null): string {
  if (pct === null) return "N/A";
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(2)}%`;
}

/**
 * Builds a Lark Custom Bot interactive card JSON payload containing
 * the 5 Thai bullets, 1 watch-out, and a compact KPI footer.
 */
export function buildLarkBriefCardPayload(
  payload: SalesBriefPayload,
  brief: GeneratedBriefResult
): Record<string, unknown> {
  const { metrics, comparison } = payload;
  const bulletsMd = brief.content.bullets.map((b) => `• ${b}`).join("\n");
  const sourceTag =
    brief.source === "gemini"
      ? `Gemini (${brief.model})`
      : "Fallback Template";

  return {
    msg_type: "interactive",
    card: {
      config: { wide_screen_mode: true },
      header: {
        template: "blue",
        title: {
          tag: "plain_text",
          content: `📊 สรุปยอดขายประจำวัน — ${payload.targetDate}`,
        },
      },
      elements: [
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: bulletsMd,
          },
        },
        { tag: "hr" },
        {
          tag: "div",
          text: {
            tag: "lark_md",
            content: `**⚠️ ข้อควรระวัง:** ${brief.content.watchOut}`,
          },
        },
        {
          tag: "note",
          elements: [
            {
              tag: "plain_text",
              content: `ยอดขาย ${formatThb(metrics.salesThb)} (${formatSignedPct(comparison.salesChangePct)}) · ${metrics.validOrders} ออเดอร์ · AOV ${formatThb(metrics.aovThb)} · ยกเลิก ${metrics.cancelledOrders} / คืน ${metrics.returnedOrders} · ${sourceTag}`,
            },
          ],
        },
      ],
    },
  };
}

function validateWebhookUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error(
      "ยังไม่ได้ตั้งค่า LARK_WEBHOOK_URL ในไฟล์ .env (จำเป็นเมื่อใช้ --send-lark)"
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("รูปแบบ LARK_WEBHOOK_URL ไม่ถูกต้อง (ต้องเป็น URL ที่ขึ้นต้นด้วย https://)");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("LARK_WEBHOOK_URL ต้องใช้โปรโตคอล https:// หรือ http://");
  }

  return trimmed;
}

/** Sends the verified Morning Sales Brief card to a Lark Custom Bot Webhook. */
export async function sendBriefToLark(
  payload: SalesBriefPayload,
  brief: GeneratedBriefResult,
  options: SendLarkOptions = {}
): Promise<SendLarkResult> {
  const webhookUrl = validateWebhookUrl(
    options.webhookUrl ?? process.env.LARK_WEBHOOK_URL ?? ""
  );
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const cardPayload = buildLarkBriefCardPayload(payload, brief);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cardPayload),
      signal: controller.signal,
    });

    const rawBody = await response.text();
    let parsedBody: LarkWebhookResponseBody | null = null;
    if (rawBody.trim().length > 0) {
      try {
        parsedBody = JSON.parse(rawBody) as LarkWebhookResponseBody;
      } catch {
        // Non-JSON response will be caught by HTTP status check below
      }
    }

    if (!response.ok) {
      const detail =
        parsedBody?.msg || parsedBody?.StatusMessage || `HTTP ${response.status}`;
      throw new Error(`Lark webhook failed (${response.status}): ${detail}`);
    }

    // Lark Custom Bot API returns HTTP 200 even on logical errors (code !== 0 or StatusCode !== 0)
    if (
      parsedBody &&
      ((typeof parsedBody.code === "number" && parsedBody.code !== 0) ||
        (typeof parsedBody.StatusCode === "number" && parsedBody.StatusCode !== 0))
    ) {
      const errCode = parsedBody.code ?? parsedBody.StatusCode;
      const errMsg = parsedBody.msg || parsedBody.StatusMessage || "unknown error";
      throw new Error(`Lark webhook rejected message (code ${errCode}): ${errMsg}`);
    }

    return { sent: true, httpStatus: response.status };
  } finally {
    clearTimeout(timer);
  }
}
