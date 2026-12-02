/**
 * What went wrong with a Workers AI call, as a code the rest of the system can
 * act on and a log line with the provider's own status and message. A thrown
 * error is never the same thing as a call that succeeded and returned no text.
 */

export type AiFailureCode = "AI_QUOTA_EXHAUSTED" | "AI_MODEL_UNAVAILABLE" | "AI_REQUEST_FAILED" | "MODEL_CALL_TIMEOUT" | "MODEL_RESPONSE_EMPTY";
export interface AiFailure { code: AiFailureCode; /** The provider's numeric error code, when its message carries one. */ status?: number; /** The provider's message, shortened. It describes the account or the model, never the request text. */ detail: string }

const QUOTA_STATUSES = new Set([4006, 429, 3036]);
const MODEL_STATUSES = new Set([5007, 5018, 5028, 404, 410]);

export function classifyAiError(error: unknown): AiFailure {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (message === "MODEL_CALL_TIMEOUT") return { code: "MODEL_CALL_TIMEOUT", detail: "The call did not answer in time." };
  if (message === "MODEL_RESPONSE_EMPTY") return { code: "MODEL_RESPONSE_EMPTY", detail: "The call succeeded and returned no text." };
  const leading = message.match(/^\s*(\d{3,5})\s*:/)?.[1];
  const status = leading ? Number(leading) : typeof (error as { status?: unknown } | undefined)?.status === "number" ? (error as { status: number }).status : undefined;
  const detail = message.replace(/\s+/g, " ").trim().slice(0, 240) || "No message.";
  if ((status !== undefined && QUOTA_STATUSES.has(status)) || /daily free allocation|used up your|quota|rate limit|too many requests|neurons?.{0,40}(?:limit|exceeded)/i.test(message)) return { code: "AI_QUOTA_EXHAUSTED", status, detail };
  if ((status !== undefined && MODEL_STATUSES.has(status)) || /was deprecated|no such model|model not found|unknown model|not available on your plan|requires a paid/i.test(message)) return { code: "AI_MODEL_UNAVAILABLE", status, detail };
  return { code: "AI_REQUEST_FAILED", status, detail };
}

/** One log line for a failed call. Status, code and the provider's message. No prompt, draft or output text. */
export function logAiFailure(purpose: string, failure: AiFailure): void {
  console.error(JSON.stringify({ message: "Workers AI call failed", purpose, code: failure.code, status: failure.status ?? null, detail: failure.detail }));
}

/** Which single code describes a run in which no call produced anything. Quota and a missing model outrank a generic failure. */
export function dominantFailure(failures: Partial<Record<AiFailureCode, number>>): AiFailureCode {
  if (failures.AI_QUOTA_EXHAUSTED) return "AI_QUOTA_EXHAUSTED";
  if (failures.AI_MODEL_UNAVAILABLE) return "AI_MODEL_UNAVAILABLE";
  if (failures.AI_REQUEST_FAILED || failures.MODEL_CALL_TIMEOUT) return "AI_REQUEST_FAILED";
  return "MODEL_RESPONSE_EMPTY";
}

export const AI_FAILURE_MESSAGES: Record<AiFailureCode, string> = {
  AI_QUOTA_EXHAUSTED: "TracerText has used up its AI allowance for now. Your draft is unchanged. The allowance renews daily, so please try again later.",
  AI_MODEL_UNAVAILABLE: "The AI model TracerText uses is not available right now. Your draft is unchanged. Please try again later.",
  AI_REQUEST_FAILED: "The AI service did not answer. Your draft is unchanged. Please try again in a few minutes.",
  MODEL_CALL_TIMEOUT: "The AI service did not answer. Your draft is unchanged. Please try again in a few minutes.",
  MODEL_RESPONSE_EMPTY: "The AI service answered with no text. Your draft is unchanged. Please try again.",
};
