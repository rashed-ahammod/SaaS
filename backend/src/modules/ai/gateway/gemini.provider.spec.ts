/**
 * The Gemini provider's translation layer: the gateway's neutral shapes in, the
 * Generative Language API's shapes out, and back. The network is stubbed - what
 * is being tested is the translation, which is where a provider goes wrong.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GeminiProvider,
  nameFromCallId,
  retryDelayMs,
  toOpenApiSchema,
} from './gemini.provider.js';
import type { AiCallRequest } from './provider.js';

const SEARCH_TOOL = {
  name: 'search_policy',
  description: "Searches the company's policy documents.",
  inputSchema: {
    type: 'object',
    properties: { query: { type: 'string', description: 'key words' } },
    required: ['query'],
    additionalProperties: false,
  },
};

const request = (over: Partial<AiCallRequest> = {}): AiCallRequest => ({
  system: 'You are the assistant.',
  messages: [{ role: 'user', text: 'How many casual leave days?' }],
  tools: [SEARCH_TOOL],
  maxTokens: 500,
  language: 'en',
  signal: new AbortController().signal,
  ...over,
});

/** The last request body the provider sent. */
let sent: any;

function reply(body: unknown, ok = true, status = 200) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: any) => {
      sent = JSON.parse(init.body);
      return {
        ok,
        status,
        json: async () => body,
        text: async () => JSON.stringify(body),
      };
    }),
  );
}

const answer = (text: string) => ({
  candidates: [{ content: { parts: [{ text }] }, finishReason: 'STOP' }],
  usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 20 },
});

let provider: GeminiProvider;

beforeEach(() => {
  provider = new GeminiProvider('gemini-3.5-flash-lite', 'test-key');
  sent = undefined;
});
afterEach(() => vi.unstubAllGlobals());

describe('what it sends', () => {
  it('puts the system prompt in systemInstruction, not in the conversation', async () => {
    reply(answer('ten days'));
    await provider.call(request());
    expect(sent.systemInstruction).toEqual({
      parts: [{ text: 'You are the assistant.' }],
    });
    expect(sent.contents).toEqual([
      { role: 'user', parts: [{ text: 'How many casual leave days?' }] },
    ]);
  });

  it('converts the tool schema to the subset Gemini takes', async () => {
    reply(answer('ten days'));
    await provider.call(request());
    const declared = sent.tools[0].functionDeclarations[0];
    expect(declared.name).toBe('search_policy');
    expect(declared.parameters).toEqual({
      type: 'OBJECT',
      properties: { query: { type: 'STRING', description: 'key words' } },
      required: ['query'],
    });
    // additionalProperties is rejected rather than ignored, so it must be gone
    expect(JSON.stringify(declared)).not.toContain('additionalProperties');
  });

  it('sends no tools key at all when there are no tools (the last turn)', async () => {
    reply(answer('ten days'));
    await provider.call(request({ tools: [] }));
    expect(sent.tools).toBeUndefined();
  });

  it("replays the model's own parts, so it sees the call it made", async () => {
    reply(answer('Casual leave is 10 days. (Leave policy — Casual leave)'));
    const modelParts = [
      { functionCall: { name: 'search_policy', args: { query: 'casual' } } },
    ];
    await provider.call(
      request({
        messages: [
          { role: 'user', text: 'How many casual leave days?' },
          { role: 'assistant', text: '', raw: modelParts },
          {
            role: 'tool_results',
            results: [{ callId: '0-search_policy', content: '<document>…' }],
          },
        ],
      }),
    );
    expect(sent.contents[1]).toEqual({ role: 'model', parts: modelParts });
    // a tool result is matched by the function's name, which the id carries
    expect(sent.contents[2]).toEqual({
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: 'search_policy',
            response: { result: '<document>…' },
          },
        },
      ],
    });
  });

  it('marks a failed tool as an error rather than a result', async () => {
    reply(answer('Sorry'));
    await provider.call(
      request({
        messages: [
          { role: 'user', text: 'x' },
          {
            role: 'tool_results',
            results: [
              { callId: '0-get_my_payslips', content: 'denied', isError: true },
            ],
          },
        ],
      }),
    );
    expect(sent.contents[1].parts[0].functionResponse.response).toEqual({
      error: 'denied',
    });
  });

  it('sends a photo or PDF before the question', async () => {
    reply(answer('A bill from Karim Traders'));
    await provider.call(
      request({
        messages: [
          {
            role: 'user',
            text: 'Read this bill',
            files: [{ mediaType: 'image/png', data: Buffer.from('abc') }],
          },
        ],
      }),
    );
    expect(sent.contents[0].parts).toEqual([
      { inlineData: { mimeType: 'image/png', data: 'YWJj' } },
      { text: 'Read this bill' },
    ]);
  });
});

describe('what it makes of the reply', () => {
  it('reads an answer with its token usage', async () => {
    reply(answer('Ten days a year.'));
    const result = await provider.call(request());
    expect(result).toMatchObject({
      stop: 'answer',
      text: 'Ten days a year.',
      toolCalls: [],
      model: 'gemini-3.5-flash-lite',
      usage: { inputTokens: 100, outputTokens: 20 },
    });
  });

  it('counts thinking tokens as output, because they are generated and billed', async () => {
    reply({
      ...answer('Ten days.'),
      usageMetadata: {
        promptTokenCount: 100,
        candidatesTokenCount: 20,
        thoughtsTokenCount: 55,
      },
    });
    expect((await provider.call(request())).usage.outputTokens).toBe(75);
  });

  it('reads a tool call, and puts the function name inside the call id', async () => {
    reply({
      candidates: [
        {
          content: {
            parts: [
              {
                functionCall: {
                  name: 'search_policy',
                  args: { query: 'ছুটি' },
                },
              },
            ],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: { promptTokenCount: 80, candidatesTokenCount: 10 },
    });
    const result = await provider.call(request());
    expect(result.stop).toBe('tool_calls');
    expect(result.toolCalls).toEqual([
      {
        id: '0-search_policy',
        name: 'search_policy',
        input: { query: 'ছুটি' },
      },
    ]);
    expect(nameFromCallId(result.toolCalls[0].id)).toBe('search_policy');
  });

  it('reports a refusal as refused, not as an empty answer', async () => {
    reply({
      candidates: [{ finishReason: 'SAFETY' }],
      usageMetadata: { promptTokenCount: 30 },
    });
    expect((await provider.call(request())).stop).toBe('refused');
  });

  it('reports a prompt blocked before generation as refused', async () => {
    reply({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } });
    const result = await provider.call(request());
    expect(result.stop).toBe('refused');
    expect(result.text).toBe('');
  });

  it('reports hitting the length limit as truncated', async () => {
    reply({
      candidates: [
        {
          content: { parts: [{ text: 'A very long…' }] },
          finishReason: 'MAX_TOKENS',
        },
      ],
      usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 500 },
    });
    expect((await provider.call(request())).stop).toBe('truncated');
  });

  // 429 and 503 are retried first - see the rate limits block below.
  it('throws on an HTTP error, so the gateway falls back to the normal screens', async () => {
    reply({ error: { message: 'bad request' } }, false, 400);
    await expect(provider.call(request())).rejects.toThrow('400');
  });
});

describe('schema conversion', () => {
  it('leaves a tool with no input usable', () => {
    expect(
      toOpenApiSchema({
        type: 'object',
        properties: {},
        required: [],
        additionalProperties: false,
      }),
    ).toEqual({ type: 'OBJECT', properties: {}, required: [] });
  });

  it('converts nested types too', () => {
    expect(
      toOpenApiSchema({
        type: 'object',
        properties: {
          month: { type: 'string' },
          items: { type: 'array', items: { type: 'number' } },
        },
      }),
    ).toEqual({
      type: 'OBJECT',
      properties: {
        month: { type: 'STRING' },
        items: { type: 'ARRAY', items: { type: 'NUMBER' } },
      },
    });
  });
});

describe('rate limits', () => {
  /** Replies with the given statuses in order, one per attempt. */
  function replies(...statuses: Array<[number, unknown]>) {
    let attempt = 0;
    const calls: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const [status, body] = statuses[Math.min(attempt, statuses.length - 1)];
        attempt += 1;
        calls.push(status);
        return {
          ok: status === 200,
          status,
          json: async () => body,
          text: async () => JSON.stringify(body),
        };
      }),
    );
    return calls;
  }

  const tooMany = {
    error: { code: 429, message: 'You exceeded your current quota' },
  };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('retries a 429 and succeeds on the second attempt', async () => {
    const calls = replies([429, tooMany], [200, answer('Ten days.')]);
    const promise = provider.call(request());
    await vi.runAllTimersAsync();
    const result = await promise;
    expect(result.text).toBe('Ten days.');
    expect(calls).toEqual([429, 200]);
  });

  it('gives up after the retry budget and throws', async () => {
    const calls = replies([429, tooMany]);
    const promise = provider.call(request());
    const settled = expect(promise).rejects.toThrow('gemini returned 429');
    await vi.runAllTimersAsync();
    await settled;
    // the first attempt plus MAX_RETRIES
    expect(calls).toHaveLength(3);
  });

  it('retries a 503, because overloaded is temporary too', async () => {
    const calls = replies(
      [503, { error: { message: 'overloaded' } }],
      [200, answer('ok')],
    );
    const promise = provider.call(request());
    await vi.runAllTimersAsync();
    await promise;
    expect(calls).toEqual([503, 200]);
  });

  it('does not retry a 400, because a bad request stays bad', async () => {
    const calls = replies([400, { error: { message: 'bad field' } }]);
    await expect(provider.call(request())).rejects.toThrow(
      'gemini returned 400',
    );
    expect(calls).toEqual([400]);
  });

  it('stops waiting when the gateway deadline passes', async () => {
    replies([429, tooMany]);
    const controller = new AbortController();
    const promise = provider.call(request({ signal: controller.signal }));
    const settled = expect(promise).rejects.toThrow('deadline');
    controller.abort(new Error('deadline'));
    await vi.runAllTimersAsync();
    await settled;
  });
});

describe('the retry delay Google asks for', () => {
  it('reads RetryInfo out of the error body', () => {
    const body = JSON.stringify({
      error: {
        details: [
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '26s' },
        ],
      },
    });
    expect(retryDelayMs(body)).toBe(26_000);
  });

  it('handles a fractional delay', () => {
    expect(retryDelayMs('{"retryDelay":"1.5s"}')).toBe(1500);
  });

  it('returns null when the body carries no RetryInfo', () => {
    expect(retryDelayMs('{"error":{"message":"nope"}}')).toBeNull();
  });
});
