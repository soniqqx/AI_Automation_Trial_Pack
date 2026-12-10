import type { SalesBriefPayload } from "../types/sales.js";
import { buildFallbackThaiBrief } from "./fallbackBrief.js";
import {
  type MorningBriefContent,
  type NumberVerificationResult,
  verifyBriefContent,
} from "./numberGuard.js";
import {
  SYSTEM_PROMPT,
  buildAiPromptContext,
  buildUserPrompt,
} from "./promptBuilder.js";

const DEFAULT_GEMINI_MODEL = "gemini-flash-latest";
const DEFAULT_TIMEOUT_MS = 30_000;
const GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export interface GenerateBriefOptions {
  apiKey?: string;
  model?: string;
  /** Number of corrective retries if Gemini fails JSON or Number Guard (default: 1). */
  maxRetries?: number;
  /** When true (default), falls back to deterministic Thai template if API key is missing or Gemini fails. */
  allowFallback?: boolean;
  /** Skip LLM call entirely and use the deterministic Thai template. */
  disableAi?: boolean;
  /** Custom fetch implementation for offline unit testing. */
  fetchImpl?: typeof fetch;
  /** Request timeout in milliseconds (default: 30000). */
  timeoutMs?: number;
}

export interface GeneratedBriefResult {
  content: MorningBriefContent;
  source: "gemini" | "fallback-template";
  model: string | null;
  attempts: number;
  verification: NumberVerificationResult;
  fallbackReason?: string;
}

interface GeminiGenerateContentResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string }>;
    };
  }>;
  error?: {
    code?: number;
    message?: string;
  };
}

const BRIEF_RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    bullets: {
      type: "ARRAY",
      items: { type: "STRING" },
      minItems: 5,
      maxItems: 5,
    },
    watchOut: {
      type: "STRING",
    },
  },
  required: ["bullets", "watchOut"],
} as const;

function isPlaceholderApiKey(key: string): boolean {
  const trimmed = key.trim();
  return (
    trimmed.length === 0 ||
    trimmed === "your_api_key_here" ||
    trimmed.startsWith("your_")
  );
}

function buildRetryFeedback(verification: NumberVerificationResult): string {
  const lines: string[] = [];
  if (verification.structureErrors.length > 0) {
    lines.push(
      `- โครงสร้างไม่ถูกต้อง: ${verification.structureErrors.join("; ")}`
    );
  }
  if (verification.unauthorizedNumbers.length > 0) {
    lines.push(
      `- พบตัวเลขที่ไม่ได้อยู่ในข้อมูล JSON: [${verification.unauthorizedNumbers.join(", ")}] ห้ามคำนวณหรือปัดเศษเอง ให้ใช้ตัวเลขตรงตาม JSON เท่านั้น`
    );
  }
  return lines.join("\n");
}

function parseJsonResponseText(rawText: string): MorningBriefContent {
  // Strip optional markdown code fences if a model wraps JSON despite responseMimeType
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");

  const parsed = JSON.parse(cleaned) as Partial<MorningBriefContent>;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Gemini returned a non-object JSON payload.");
  }

  return {
    bullets: Array.isArray(parsed.bullets)
      ? parsed.bullets.map((b) => String(b).trim())
      : [],
    watchOut: typeof parsed.watchOut === "string" ? parsed.watchOut.trim() : "",
  };
}

async function callGeminiApi(params: {
  apiKey: string;
  model: string;
  userPrompt: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<MorningBriefContent> {
  const url = `${GEMINI_API_BASE}/${encodeURIComponent(params.model)}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);

  try {
    const response = await params.fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": params.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: params.userPrompt }],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: "application/json",
          responseSchema: BRIEF_RESPONSE_SCHEMA,
        },
      }),
      signal: controller.signal,
    });

    const data = (await response.json()) as GeminiGenerateContentResponse;
    if (!response.ok) {
      const apiErr = data?.error?.message || `HTTP ${response.status}`;
      throw new Error(`Gemini API request failed (${response.status}): ${apiErr}`);
    }

    const rawText = data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("")
      .trim();

    if (!rawText) {
      throw new Error("Gemini API returned an empty response.");
    }

    return parseJsonResponseText(rawText);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generates a verified Thai Morning Brief (5 bullets + 1 watchOut) from a SalesBriefPayload.
 * Flow:
 * 1. Builds strictly scoped brief metrics context (AiPromptContext)
 * 2. Calls Gemini Structured JSON API with temperature 0.2
 * 3. Runs Number Verification Guardrail (verifyBriefContent)
 * 4. Retries with explicit corrective feedback if any unauthorized number is detected
 * 5. Falls back to deterministic Thai template if API key is absent or guardrail/API fails (when allowFallback=true)
 */
export async function generateMorningBrief(
  payload: SalesBriefPayload,
  options: GenerateBriefOptions = {}
): Promise<GeneratedBriefResult> {
  const context = buildAiPromptContext(payload);
  const apiKey = options.apiKey ?? process.env.GEMINI_API_KEY ?? "";
  const model =
    options.model ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL;
  const maxRetries = options.maxRetries ?? 1;
  const allowFallback = options.allowFallback ?? true;
  const disableAi = options.disableAi ?? false;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const returnFallback = (reason: string, attempts: number): GeneratedBriefResult => {
    const content = buildFallbackThaiBrief(context);
    const verification = verifyBriefContent(content, context);
    return {
      content,
      source: "fallback-template",
      model: null,
      attempts,
      verification,
      fallbackReason: reason,
    };
  };

  if (disableAi) {
    return returnFallback("AI summary disabled via --no-ai flag.", 0);
  }

  if (isPlaceholderApiKey(apiKey)) {
    const reason =
      "ยังไม่ได้ตั้งค่า GEMINI_API_KEY ในไฟล์ .env (ใช้สรุปเทมเพลตจากตัวเลขโค้ดแทน)";
    if (!allowFallback) {
      throw new Error(reason);
    }
    return returnFallback(reason, 0);
  }

  let lastErrorReason = "";
  let retryFeedback: string | undefined;
  const maxAttempts = maxRetries + 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const userPrompt = buildUserPrompt(context, retryFeedback);
      const content = await callGeminiApi({
        apiKey,
        model,
        userPrompt,
        fetchImpl,
        timeoutMs,
      });

      const verification = verifyBriefContent(content, context);
      if (verification.valid) {
        return {
          content,
          source: "gemini",
          model,
          attempts: attempt,
          verification,
        };
      }

      retryFeedback = buildRetryFeedback(verification);
      lastErrorReason = `AI output failed number/structure verification after ${attempt} attempt(s): ${retryFeedback}`;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      lastErrorReason = detail;
      // Do not retry on hard HTTP/network errors if we are already on the final attempt
      if (attempt < maxAttempts) {
        retryFeedback = `รอบก่อนหน้าเกิดข้อผิดพลาด (${detail}) กรุณาตอบเป็น JSON 5 bullets + 1 watchOut`;
      }
    }
  }

  if (!allowFallback) {
    throw new Error(lastErrorReason);
  }

  return returnFallback(lastErrorReason, maxAttempts);
}
