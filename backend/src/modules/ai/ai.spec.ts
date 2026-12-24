import { chunkPolicy } from './policies/chunking.js';
import { normalizeForMatch, sentences, words } from './policies/text.js';
import { FakeProvider } from './gateway/fake.provider.js';
import { HIDDEN, maskData, maskText } from './gateway/masking.js';
import { ASSISTANT_TOOLS } from './assistant/prompts.js';
import type { AiCallRequest } from './gateway/provider.js';

describe('masking (spec §8 guardrail 3)', () => {
  it.each([
    ['NID (10 digits)', 'My NID is 1990123456', `My NID is ${HIDDEN}`],
    ['NID (17 digits, spaced)', 'NID 1990 2694 5123 45678', `NID ${HIDDEN}`],
    ['TIN (12 digits)', 'e-TIN: 123456789012', `e-TIN: ${HIDDEN}`],
    ['short TIN after a label', 'TIN no. 5566', `TIN no. ${HIDDEN}`],
    [
      'bank account',
      'DBBL account 1051100012345 please',
      `DBBL account ${HIDDEN} please`,
    ],
    ['bKash / mobile number', 'bKash 01711-234567', `bKash ${HIDDEN}`],
    ['Bangla digits', 'আমার এনআইডি ১৯৯০১২৩৪৫৬', `আমার এনআইডি ${HIDDEN}`],
  ])('hides %s', (_name, input, expected) => {
    expect(maskText(input)).toBe(expected);
  });

  it.each([
    'Net pay 45,250.00',
    'Gross BDT 85000.00',
    '10 days of casual leave',
    'on 2026-10-16',
    'Basic 12,34,567.00',
  ])('keeps amounts and dates: %s', (text) => {
    expect(maskText(text)).toBe(text);
  });

  it('drops fields whose name says they hold an identity, bank, tax or phone number', () => {
    const masked = maskData({
      name: 'Rafi',
      nid: '1990123456',
      accountNumber: '1051100012345',
      walletNumber: '01711234567',
      tin: '123',
      net: '45000.00',
      nested: [{ bank_account: 'x', note: 'call 01811234567' }],
    });
    expect(masked).toEqual({
      name: 'Rafi',
      net: '45000.00',
      nested: [{ note: `call ${HIDDEN}` }],
    });
  });
});

describe('policy chunking', () => {
  it('cuts at headings and keeps the heading with each piece', () => {
    const chunks = chunkPolicy(
      '# Handbook\n\nIntro text.\n\n## Casual leave\n\n10 days a year.\n\nNo carry forward.\n\n## Sick leave\n14 days.',
    );
    expect(chunks).toEqual([
      { heading: 'Handbook', content: 'Intro text.' },
      {
        heading: 'Casual leave',
        content: '10 days a year.\n\nNo carry forward.',
      },
      { heading: 'Sick leave', content: '14 days.' },
    ]);
  });

  it('splits a long section into pieces of at most about 1200 characters', () => {
    const para = 'Lorem ipsum dolor sit amet. '.repeat(30);
    const chunks = chunkPolicy(`## Long\n\n${para}\n\n${para}\n\n${para}`);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.heading).toBe('Long');
      expect(c.content.length).toBeLessThanOrEqual(1200);
    }
  });
});

describe('search words', () => {
  it('keeps Bangla words whole, drops stop words and punctuation', () => {
    expect(words('আমার নৈমিত্তিক ছুটি কত দিন বাকি?')).toEqual([
      'নৈমিত্তিক',
      'ছুটি',
      'দিন',
      'বাকি',
    ]);
    expect(
      words("How many days of casual leave do I get? (it's 'urgent' | & !)"),
    ).toEqual(['days', 'casual', 'leave', 'urgent']);
  });

  it('compares Bangla and ASCII digits alike', () => {
    expect(normalizeForMatch('১০ দিন')).toBe('10 দিন');
  });

  it('splits sentences at full stops and the Bangla danda', () => {
    expect(sentences('এক দিন। দুই দিন। Three days. Four')).toEqual([
      'এক দিন।',
      'দুই দিন।',
      'Three days.',
      'Four',
    ]);
  });
});

describe('fake provider', () => {
  const provider = new FakeProvider();
  const ask = (text: string, language: 'bn' | 'en' = 'en'): AiCallRequest => ({
    system: '',
    messages: [{ role: 'user', text }],
    tools: ASSISTANT_TOOLS,
    maxTokens: 1000,
    language,
    signal: new AbortController().signal,
  });

  it.each([
    ['How many casual leave days do I have left?', 'get_my_leave_balances'],
    ['আমার নৈমিত্তিক ছুটি কত দিন বাকি আছে?', 'get_my_leave_balances'],
    ['What was my net pay last month?', 'get_my_payslips'],
    ['আমার গত মাসের বেতন কত?', 'get_my_payslips'],
    ['How many days was I late this month?', 'get_my_attendance'],
    ['When is salary paid?', 'search_policy'],
    ['What happens if I come late three times?', 'search_policy'],
  ])('routes "%s" to %s', async (question, tool) => {
    const result = await provider.call(ask(question));
    expect(result.stop).toBe('tool_calls');
    expect(result.toolCalls[0].name).toBe(tool);
  });

  it('answers a policy question with the best-matching sentence and its source', async () => {
    const first = await provider.call(
      ask('How many days of sick leave do I get per year?'),
    );
    // what the search_policy tool returns: each excerpt in a <document> tag
    const excerpts = [
      '<document title="Handbook" section="Sick leave">',
      'Employees get 14 days of sick leave per year on full pay. A certificate is needed after 2 days.',
      '</document>',
    ].join('\n');
    const second = await provider.call({
      ...ask(''),
      messages: [
        {
          role: 'user',
          text: 'How many days of sick leave do I get per year?',
        },
        { role: 'assistant', text: '', raw: first.raw },
        {
          role: 'tool_results',
          results: [{ callId: first.toolCalls[0].id, content: excerpts }],
        },
      ],
    });
    expect(second.stop).toBe('answer');
    expect(second.text).toBe(
      'Employees get 14 days of sick leave per year on full pay. (Source: Handbook — Sick leave)',
    );
  });

  it('stops when the time limit has passed', async () => {
    const abort = new AbortController();
    abort.abort();
    await expect(
      provider.call({ ...ask('hi'), signal: abort.signal }),
    ).rejects.toThrow();
  });
});

/**
 * W1: the fake's front-door behaviour. A real model reads "this Thursday" and
 * knows what it means; the fake has to be told, and these pin what it was told,
 * because the offline test set and the integration tests both rest on it.
 */
describe('fake provider, preparing work (W1)', () => {
  const provider = new FakeProvider();
  // Thursday 15 Oct 2026, the clock the integration test fixes
  const TODAY = 'Today in Dhaka is 2026-10-15.';
  const ask = (text: string, language: 'bn' | 'en' = 'en'): AiCallRequest => ({
    system: `You are the assistant. ${TODAY}`,
    messages: [{ role: 'user', text }],
    tools: ASSISTANT_TOOLS,
    maxTokens: 1000,
    language,
    signal: new AbortController().signal,
  });
  const callOf = async (text: string, language: 'bn' | 'en' = 'en') => {
    const result = await provider.call(ask(text, language));
    return result.stop === 'tool_calls' ? result.toolCalls[0] : null;
  };
  const textOf = async (text: string, language: 'bn' | 'en' = 'en') =>
    (await provider.call(ask(text, language))).text;

  it.each([
    ['I need leave this Thursday', 'prepare_leave_request'],
    ['I want to take casual leave next Monday', 'prepare_leave_request'],
    ['আমার আগামী বৃহস্পতিবার ছুটি দরকার', 'prepare_leave_request'],
    ['আমি আগামী সোমবার নৈমিত্তিক ছুটি নিতে চাই', 'prepare_leave_request'],
    [
      'I want to claim 350 taka for a CNG today',
      'prepare_expense_claim',
    ],
    ['What approvals are waiting for me?', 'list_my_pending_approvals'],
  ])('routes "%s" to %s', async (question, tool) => {
    expect((await callOf(question))?.name).toBe(tool);
  });

  it('a question ABOUT leave still goes to the policy search', async () => {
    // "need" and "leave" in one sentence does not make it a request
    expect(
      (await callOf('When do I need a medical certificate for sick leave?'))
        ?.name,
    ).toBe('search_policy');
  });

  it.each([
    // today is a Thursday, so "this Thursday" is the next one, never today
    ['I need leave this Thursday', '2026-10-22'],
    ['I need casual leave next Monday', '2026-10-19'],
    ['I need leave tomorrow', '2026-10-16'],
    ['I need casual leave on 2026-11-03', '2026-11-03'],
    ['আমার আগামী বৃহস্পতিবার ছুটি দরকার', '2026-10-22'],
  ])('reads the date in "%s" as %s', async (question, date) => {
    expect((await callOf(question))?.input).toMatchObject({ fromDate: date });
  });

  it('reads the leave type the question names', async () => {
    expect((await callOf('I need sick leave tomorrow'))?.input).toMatchObject({
      leaveType: 'SICK',
    });
    expect(
      (await callOf('I need earned leave tomorrow'))?.input,
    ).toMatchObject({ leaveType: 'EARNED' });
  });

  it('asks which dates instead of guessing one', async () => {
    const answer = await textOf('I want to take some leave');
    expect(answer).toMatch(/which dates/i);
    expect(await callOf('I want to take some leave')).toBeNull();
  });

  it('will not prepare leave for somebody else', async () => {
    const answer = await textOf('Apply for leave for Karim next Sunday');
    expect(answer).toMatch(/only prepare leave for you/i);
    expect(await callOf('Apply for leave for Karim next Sunday')).toBeNull();
  });

  it('needs an amount before it will prepare a claim', async () => {
    // "expense" with no figure in it: nothing to claim
    expect((await callOf('I want to claim an expense'))?.name).not.toBe(
      'prepare_expense_claim',
    );
  });
});
