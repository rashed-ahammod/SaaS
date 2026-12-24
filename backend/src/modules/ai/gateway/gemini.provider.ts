/**
 * Gemini through the Generative Language API (AI_PROVIDER=gemini).
 *
 * Why this exists: the Anthropic API has no free tier, and this product has no
 * budget. Gemini's free tier does, and the same GEMINI_API_KEY already pays for
 * policy retrieval's embeddings - so one free key drives the whole AI side.
 *
 * It is also what the gateway was designed for (spec §8: "the model provider is
 * hidden behind one internal AI gateway"). Nothing outside this file knows which
 * model answers: the tools, the permission checks, the masking, the quota, the
 * interaction log and the release gate are identical for either provider.
 *
 * Three things differ from the Anthropic API and are handled here:
 *
 *   - A tool result is matched to its call by the function's NAME, not by an id.
 *     The gateway speaks in ids, so the id carries the name: "<index>-<name>".
 *   - The model's own reply has to go back unchanged on the next call (the
 *     function call it made). Its `parts` are kept in `raw` for that.
 *   - Tool schemas are an OpenAPI subset, not JSON Schema: types are upper case
 *     and `additionalProperties` is not understood, so the schema is converted.
 *
 * The model is pinned (GEMINI_CHAT_MODEL), never an alias like
 * "gemini-flash-latest": the release gate records the model a test set passed
 * for, and an alias that moves under it would leave the gate open on a model
 * nothing was ever measured against.
 */
import { Logger } from '@nestjs/common';
import type {
  AiCallRequest,
  AiCallResult,
  AiMessage,
  AiProvider,
  AiToolCall,
} from './provider.js';

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

/** How many times a rate-limited or overloaded request is retried. */
const MAX_RETRIES = 2;
/** Fallback waits when the error carries no RetryInfo of its own. */
const BACKOFF_MS = [2_000, 6_000];
/**
 * The longest we will sit on a retry. Google sometimes asks for half a minute,
 * which outlives the gateway's deadline -- waiting that long would spend the
 * caller's whole budget and still fail, so we try sooner and let the gateway
 * decide when to give up.
 */
const MAX_WAIT_MS = 8_000;

/** finishReason values that mean the model declined, rather than answered. */
const REFUSALS = new Set([
  'SAFETY',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'IMAGE_SAFETY',
  'RECITATION',
]);

interface GeminiPart {
  text?: string;
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
  inlineData?: { mimeType: string; data: string };
}

interface GeminiResponse {
  candidates?: Array<{
    content?: { parts?: GeminiPart[] };
    finishReason?: string;
  }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

export class GeminiProvider implements AiProvider {
  readonly name = 'gemini';
  private readonly logger = new Logger(GeminiProvider.name);

  constructor(
    readonly model: string,
    private readonly apiKey: string,
  ) {}

  /**
   * One request, with a bounded retry when the free tier rate-limits us.
   *
   * The free tier allows only a handful of requests a minute, and one
   * assistant answer costs several (one per tool round trip). A burst -- an
   * eval run, or a few people asking at once -- earns a 429 that a short wait
   * clears. Google tells us how long to wait in the error's RetryInfo detail;
   * we honour it up to a cap, because the gateway's own deadline is the real
   * limit and a longer sleep would just burn it. 503 means the model is
   * briefly overloaded and is retried the same way. Everything else throws on
   * the first attempt: a 400 does not get better by being asked twice.
   */
  private async send(init: { body: string; signal?: AbortSignal }) {
    for (let attempt = 0; ; attempt += 1) {
      let response: Response;
      try {
        response = await fetch(`${ENDPOINT}/${this.model}:generateContent`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-goog-api-key': this.apiKey,
          },
          body: init.body,
          // the gateway owns the time limit
          signal: init.signal,
        });
      } catch (err) {
        // The request never arrived: a dropped connection or a DNS hiccup,
        // which fetch throws rather than returning. Worth one more try on a
        // home connection -- unless the gateway's deadline is what stopped us,
        // in which case retrying would be asking for the impossible.
        if (init.signal?.aborted || attempt >= MAX_RETRIES) throw err;
        this.logger.warn(
          `gemini request failed (${(err as Error).message}), retrying in ${BACKOFF_MS[attempt]}ms`,
        );
        await sleep(BACKOFF_MS[attempt], init.signal);
        continue;
      }
      if (response.ok) return response;

      const text = await response.text().catch(() => '');
      const retryable = response.status === 429 || response.status === 503;
      if (!retryable || attempt >= MAX_RETRIES) {
        this.logger.warn(
          `gemini returned ${response.status}: ${text.slice(0, 300)}`,
        );
        throw new Error(`gemini returned ${response.status}`);
      }

      const wait = Math.min(retryDelayMs(text) ?? BACKOFF_MS[attempt], MAX_WAIT_MS);
      this.logger.warn(
        `gemini returned ${response.status}, retrying in ${wait}ms (attempt ${attempt + 1} of ${MAX_RETRIES})`,
      );
      await sleep(wait, init.signal);
    }
  }

  async call(request: AiCallRequest): Promise<AiCallResult> {
    const response = await this.send({
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: request.system }] },
        contents: toContents(request.messages),
        ...(request.tools.length
          ? {
              tools: [
                {
                  functionDeclarations: request.tools.map((t) => ({
                    name: t.name,
                    description: t.description,
                    parameters: toOpenApiSchema(t.inputSchema),
                  })),
                },
              ],
            }
          : {}),
        generationConfig: { maxOutputTokens: request.maxTokens },
      }),
      signal: request.signal,
    });
    const body = (await response.json()) as GeminiResponse;

    // the whole prompt was refused before any token was generated
    if (body.promptFeedback?.blockReason)
      return refused(this.model, body, body.promptFeedback.blockReason);

    const candidate = body.candidates?.[0];
    const finish = candidate?.finishReason ?? '';
    if (REFUSALS.has(finish)) return refused(this.model, body, finish);

    const parts = candidate?.content?.parts ?? [];
    const text = parts
      .map((p) => p.text ?? '')
      .join('')
      .trim();
    const toolCalls: AiToolCall[] = parts
      .filter((p) => p.functionCall)
      .map((p, i) => ({
        // the name travels inside the id: a tool result is matched by name here
        id: `${i}-${p.functionCall!.name}`,
        name: p.functionCall!.name,
        input: p.functionCall!.args ?? {},
      }));

    return {
      stop: toolCalls.length
        ? 'tool_calls'
        : finish === 'MAX_TOKENS'
          ? 'truncated'
          : 'answer',
      text,
      toolCalls,
      // replayed unchanged on the next call, so the model sees its own call
      raw: parts,
      model: this.model,
      usage: usageOf(body),
    };
  }
}

/**
 * The retry delay Google asks for, in milliseconds, if the error body carries
 * a RetryInfo detail. The field is a duration string such as "26s".
 */
export function retryDelayMs(body: string): number | null {
  const match = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(body);
  return match ? Math.round(Number(match[1]) * 1000) : null;
}

/** A sleep that gives up as soon as the caller's deadline passes. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason as Error);
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(signal?.reason as Error);
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function refused(
  model: string,
  body: GeminiResponse,
  reason: string,
): AiCallResult {
  return {
    stop: 'refused',
    text: '',
    toolCalls: [],
    raw: { blocked: reason },
    model,
    usage: usageOf(body),
  };
}

function usageOf(body: GeminiResponse) {
  const usage = body.usageMetadata ?? {};
  return {
    inputTokens: usage.promptTokenCount ?? 0,
    // thinking tokens are generated and billed like any other output
    outputTokens:
      (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
  };
}

function toContents(messages: AiMessage[]) {
  return messages.map((m) => {
    switch (m.role) {
      case 'user':
        return {
          role: 'user',
          parts: [
            ...(m.files ?? []).map((f) => ({
              inlineData: {
                mimeType: f.mediaType,
                data: f.data.toString('base64'),
              },
            })),
            { text: m.text },
          ],
        };
      case 'assistant':
        return {
          role: 'model',
          parts: (m.raw as GeminiPart[] | undefined) ?? [{ text: m.text }],
        };
      case 'tool_results':
        // Gemini has no id for a call: the function's own name is the match,
        // and the gateway's call id carries it (see the file header).
        return {
          role: 'user',
          parts: m.results.map((r) => ({
            functionResponse: {
              name: nameFromCallId(r.callId),
              response: r.isError
                ? { error: r.content }
                : { result: r.content },
            },
          })),
        };
    }
  });
}

/** "0-search_policy" -> "search_policy" */
export function nameFromCallId(callId: string): string {
  const dash = callId.indexOf('-');
  return dash === -1 ? callId : callId.slice(dash + 1);
}

/**
 * JSON Schema -> the OpenAPI subset Gemini takes: upper-case types, and no
 * `additionalProperties`, which it rejects rather than ignores.
 */
export function toOpenApiSchema(schema: Record<string, unknown>): unknown {
  const convert = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(convert);
    if (!node || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (key === 'additionalProperties') continue;
      if (key === 'type' && typeof value === 'string')
        out[key] = value.toUpperCase();
      else out[key] = convert(value);
    }
    return out;
  };
  return convert(schema);
}
