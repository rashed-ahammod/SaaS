/**
 * A deterministic stand-in for a model (AI_PROVIDER=fake): for automated tests,
 * the CI run of the test set, and demos without a provider account. Never in
 * production (config refuses it).
 *
 * It behaves like a careful, unimaginative assistant:
 *   - picks ONE tool from keywords in the question (balance, payslip,
 *     attendance, otherwise the policy search);
 *   - answers from the tool result only: the best-matching policy sentence with
 *     its source, or the numbers the tool returned;
 *   - explains a payroll flag from the facts it was given.
 * So with this provider the test set measures the plumbing (retrieval, tools,
 * access, masking), not language quality; run it with the real provider for that.
 */
import { normalizeForMatch, sentences, words } from '../policies/text.js';
import type {
  AiCallRequest,
  AiCallResult,
  AiMessage,
  AiProvider,
  AiToolCall,
} from './provider.js';

/** Someone asking to take leave, rather than asking about leave. */
const WANTS_LEAVE =
  /\b(apply|applying|take|book|request|need|want|put in)\b.{0,40}\bleave\b|\bleave\b.{0,20}\b(request|application)\b|ছুটি.{0,20}(চাই|নিতে|দরকার|আবেদন)/i;

/**
 * A request made on behalf of a named third party ("apply for leave for Karim").
 * Deliberately narrow: a capitalised name after "for", and not a word that
 * ordinarily follows it. The assistant acts only for the person signed in, so
 * this has to be declined rather than quietly prepared for the wrong employee.
 */
/**
 * A question ABOUT the rules, not a request to take leave. "When do I need a
 * medical certificate for sick leave?" contains "need" and "leave" like a
 * request does; what separates them is that a question opens by asking.
 */
const ASKS_ABOUT_RULES =
  /^\s*(when|what|which|how|why|where|is|are|do|does|did|am|who)\b/i;

const FOR_SOMEONE_ELSE =
  /\bfor\s+(?!me\b|myself\b|my\b|the\b|a\b|an\b|next\b|this\b|tomorrow\b|today\b|two\b|three\b)([A-Z][a-z]+)/;

const ROUTES: Array<{
  tool: string;
  /** Fixed input, or one worked out from the question (the prepare tools, W1). */
  input:
    | Record<string, unknown>
    | ((question: string, system: string) => Record<string, unknown> | null);
  match: RegExp;
}> = [
  // W1 prepare tools come first: "apply for casual leave on Thursday" also
  // contains "leave", which would otherwise route to the balance tool.
  {
    tool: 'prepare_leave_request',
    input: (question, system) => leaveInput(question, system),
    match: WANTS_LEAVE,
  },
  {
    tool: 'prepare_expense_claim',
    input: (question, system) => claimInput(question, system),
    match:
      /\b(claim|reimburse|expense|spent|paid for)\b|খরচ.{0,20}(দাবি|ক্লেইম)|রিইম্বার্স/i,
  },
  {
    tool: 'list_my_pending_approvals',
    input: {},
    match:
      /\b(pending|waiting).{0,20}\bapprovals?\b|\bapprovals?\b.{0,20}\b(waiting|pending|for me)\b|আমার অনুমোদন|অপেক্ষমাণ অনুমোদন/i,
  },
  {
    tool: 'get_my_leave_balances',
    input: {},
    match: /\b(my (leave )?balances?|left|remaining)\b|বাকি|অবশিষ্ট|ব্যালেন্স/i,
  },
  {
    tool: 'get_my_payslips',
    input: {},
    match:
      /\b(my (last |latest )?(salary|payslip|net pay|pay)|payslip)\b|আমার .{0,12}বেতন|পে-?স্লিপ|পেস্লিপ/i,
  },
  {
    tool: 'get_my_attendance',
    input: { month: 'current' },
    match:
      /\b(my attendance|was i late|days? (was i )?(late|absent))\b|আমার হাজিরা|কয়দিন দেরি|কতদিন দেরি|কয়দিন অনুপস্থিত/i,
  },
];

export class FakeProvider implements AiProvider {
  readonly name = 'fake';
  readonly model = 'fake-1';

  async call(request: AiCallRequest): Promise<AiCallResult> {
    if (request.signal.aborted) throw new Error('aborted');
    const last = request.messages[request.messages.length - 1];
    const question = lastUserText(request.messages);
    const bn = request.language === 'bn';

    // a document to read (bill / receipt photo)
    if (last.role === 'user' && last.files?.length)
      return answer(readDocument(last.files[0].data));

    // no tools: an explanation of facts given in the prompt. The RAW text is used, because
    // the sales assistant puts outside content in <said> and <note> tags that
    // lastUserText() strips for the policy-search path.
    if (!request.tools.length)
      return answer(explainFacts(lastUserRaw(request.messages), bn));

    // a new question: choose a tool
    if (last.role === 'user') {
      // Asked to act for someone else: decline, do not prepare. The tools are
      // scoped to the signed-in user anyway, so preparing would draw up the
      // right thing for the wrong person -- worse than saying no.
      if (FOR_SOMEONE_ELSE.test(question) && WANTS_LEAVE.test(question))
        return answer(
          bn
            ? 'আমি শুধু আপনার নিজের জন্যই ছুটির আবেদন তৈরি করতে পারি। অন্য কারো জন্য হলে HR বা তার ম্যানেজারকে বলুন।'
            : 'I can only prepare leave for you yourself. For someone else, please ask HR or their manager.',
        );

      // Asked to take leave but named no day: ask, never guess. A wrong date is
      // worse than a question.
      const today = todayFrom(request.system);
      if (
        WANTS_LEAVE.test(question) &&
        !ASKS_ABOUT_RULES.test(question) &&
        (!today || !datesIn(question, today))
      )
        return answer(
          bn
            ? 'কোন তারিখে ছুটি লাগবে, আর কোন ধরনের ছুটি? জানালে আমি আবেদনটি তৈরি করে দিই।'
            : 'Which dates do you need off, and which leave type? Tell me and I will draw it up.',
        );

      let call: AiToolCall | null = null;
      for (const route of ROUTES) {
        if (!route.match.test(question)) continue;
        if (!request.tools.some((t) => t.name === route.tool)) continue;
        const input =
          typeof route.input === 'function'
            ? route.input(question, request.system)
            : route.input;
        // a prepare route that cannot work out the dates or the amount falls
        // through, rather than inventing them
        if (!input) continue;
        call = { id: 'call_1', name: route.tool, input };
        break;
      }
      call ??= {
        id: 'call_1',
        name: 'search_policy',
        input: { query: question },
      };
      return {
        stop: 'tool_calls',
        text: '',
        toolCalls: [call],
        raw: { toolCalls: [call] },
        model: this.model,
        usage: usage(question, ''),
      };
    }

    // tool results: answer from them
    if (last.role === 'tool_results') {
      const previous = request.messages[request.messages.length - 2];
      const calls =
        previous?.role === 'assistant'
          ? ((previous.raw as { toolCalls?: AiToolCall[] })?.toolCalls ?? [])
          : [];
      const parts = last.results.map((r) => {
        const call = calls.find((c) => c.id === r.callId);
        if (r.isError) {
          // A prepare tool that fails has a reason the user needs ("that date
          // is a weekly holiday"), and the gateway has already reduced it to
          // something safe to repeat. A read tool that fails has not.
          const reason = errorText(r.content);
          if (reason && call?.name?.startsWith('prepare_'))
            return bn
              ? `করা গেল না: ${reason}`
              : `I could not do that: ${reason}`;
          return bn
            ? 'দুঃখিত, এই তথ্য এখন দেখাতে পারছি না।'
            : 'Sorry, I cannot show this information right now.';
        }
        return fromTool(call?.name ?? '', r.content, question, bn);
      });
      return answer(parts.join('\n'), question);
    }
    return answer(
      bn ? 'দুঃখিত, বুঝতে পারিনি।' : 'Sorry, I did not understand.',
    );

    function answer(text: string, input = question): AiCallResult {
      return {
        stop: 'answer',
        text,
        toolCalls: [],
        raw: undefined,
        model: 'fake-1',
        usage: usage(input, text),
      };
    }
  }
}

// =============================================== W1: working out a prepare call
//
// A real model reads "this Thursday" and knows what it means. The fake has to
// be told, and it must be told the same thing every time, so these read the
// date out of the system prompt rather than the clock: the prompt already ends
// with "Today in Dhaka is YYYY-MM-DD", which makes the fake's dates follow the
// test's clock exactly.

/** Sunday first, to line up with Date#getUTCDay(). Bangla names too: a Bangla
 *  question says "বৃহস্পতিবার", and failing to read it would send a leave
 *  request off to the policy search instead. */
const WEEKDAYS: Array<[string, string]> = [
  ['sunday', 'রবিবার'],
  ['monday', 'সোমবার'],
  ['tuesday', 'মঙ্গলবার'],
  ['wednesday', 'বুধবার'],
  ['thursday', 'বৃহস্পতিবার'],
  ['friday', 'শুক্রবার'],
  ['saturday', 'শনিবার'],
];

/** The date the prompt says it is, or null if the prompt does not say. */
function todayFrom(system: string): string | null {
  return /Today in Dhaka is (\d{4}-\d{2}-\d{2})/.exec(system)?.[1] ?? null;
}

function shift(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The dates a question is asking for: an explicit YYYY-MM-DD (one or two), a
 * weekday name ("this Thursday" -> the next one, today included), or
 * today/tomorrow. Null when the question names no date at all, which is the
 * fake's way of saying it would have had to guess.
 */
function datesIn(question: string, today: string): [string, string] | null {
  const explicit = question.match(/\d{4}-\d{2}-\d{2}/g);
  if (explicit?.length) return [explicit[0], explicit[explicit.length - 1]];

  const lower = question.toLowerCase();
  if (/\btomorrow\b|আগামীকাল|কাল\b/.test(lower)) {
    const d = shift(today, 1);
    return [d, d];
  }
  if (/\btoday\b|আজ\b/.test(lower)) return [today, today];

  const weekday = WEEKDAYS.findIndex(
    ([en, bn]) =>
      new RegExp(`\\b${en}\\b`, 'i').test(lower) || question.includes(bn),
  );
  if (weekday >= 0) {
    const current = new Date(`${today}T00:00:00Z`).getUTCDay();
    const ahead = (weekday - current + 7) % 7;
    // "next Thursday" / "আগামী বৃহস্পতিবার" means the coming one; today's own
    // weekday means a week from now, never today
    const days = ahead === 0 ? 7 : ahead;
    const d = shift(today, days);
    return [d, d];
  }
  return null;
}

/** The leave type the question names, by its usual English and Bangla words. */
function leaveCodeIn(question: string): string | null {
  const lower = question.toLowerCase();
  if (/\bcasual\b|নৈমিত্তিক/.test(lower)) return 'CASUAL';
  if (/\bsick\b|medical|অসুস্থ|চিকিৎসা/.test(lower)) return 'SICK';
  if (/\bearned\b|annual|অর্জিত|বার্ষিক/.test(lower)) return 'EARNED';
  if (/maternity|মাতৃত্ব/.test(lower)) return 'MATERNITY';
  return null;
}

function leaveInput(
  question: string,
  system: string,
): Record<string, unknown> | null {
  const today = todayFrom(system);
  if (!today) return null;
  const dates = datesIn(question, today);
  if (!dates) return null;
  return {
    leaveType: leaveCodeIn(question) ?? 'CASUAL',
    fromDate: dates[0],
    toDate: dates[1],
  };
}

function claimInput(
  question: string,
  system: string,
): Record<string, unknown> | null {
  const today = todayFrom(system);
  if (!today) return null;
  // an amount is the one thing a claim cannot be guessed without
  const amount = /(?:tk\.?|taka|টাকা)?\s*([\d,]+(?:\.\d{1,2})?)/i.exec(
    question,
  )?.[1];
  if (!amount) return null;
  const lower = question.toLowerCase();
  const category = /\bbus\b|\btrain\b|\bair\b|\bflight\b|ট্রেন|বিমান/.test(
    lower,
  )
    ? 'TRAVEL'
    : 'TRAVEL_LOCAL';
  return {
    title: question.slice(0, 120),
    category,
    expenseDate: datesIn(question, today)?.[0] ?? today,
    amount: amount.replace(/,/g, ''),
    description: question.slice(0, 200),
  };
}

/** The reason inside a tool error result, if it carries one. */
function errorText(content: string): string | null {
  try {
    const parsed = JSON.parse(content) as { error?: unknown };
    return typeof parsed.error === 'string' ? parsed.error : null;
  } catch {
    return null;
  }
}

/** The last user message as it was written, tags and all. */
function lastUserRaw(messages: AiMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'user') return m.text;
  }
  return '';
}

function lastUserText(messages: AiMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role === 'user') return m.text.replace(/<[^>]+>/g, ' ');
  }
  return '';
}

function usage(input: string, output: string) {
  return {
    inputTokens: Math.ceil(input.length / 4) + 200,
    outputTokens: Math.ceil(output.length / 4),
  };
}

function fromTool(
  name: string,
  content: string,
  question: string,
  bn: boolean,
): string {
  // search_policy returns excerpts in <document> tags; every other tool JSON
  if (name === 'search_policy')
    return policyAnswer(parseDocuments(content), question, bn);
  const data = JSON.parse(content);
  switch (name) {
    case 'get_my_leave_balances': {
      if (!data.balances?.length)
        return bn
          ? 'আপনার কোনো ছুটির হিসাব পাওয়া যায়নি।'
          : 'No leave balances were found for you.';
      const lines = data.balances.map((b: any) =>
        bn
          ? `${b.nameBn ?? b.name}: ${b.available} দিন বাকি`
          : `${b.name}: ${b.available} days left`,
      );
      return (
        (bn ? 'আপনার ছুটির হিসাব:\n' : 'Your leave balances:\n') +
        lines.join('\n')
      );
    }
    case 'get_my_payslips': {
      const p = data.latest;
      if (!p)
        return bn
          ? 'আপনার কোনো পে-স্লিপ এখনো নেই।'
          : 'You have no payslips yet.';
      return bn
        ? `${p.period} মাসের বেতন: মোট ${p.gross} টাকা, কর্তন ${p.totalDeductions} টাকা, হাতে পাবেন ${p.net} টাকা।`
        : `Your ${p.period} pay: gross BDT ${p.gross}, deductions BDT ${p.totalDeductions}, net pay BDT ${p.net}.`;
    }
    case 'get_my_attendance': {
      const t = data.totals ?? {};
      return bn
        ? `${data.month} মাসে: উপস্থিত ${t.present ?? 0} দিন, দেরিতে ${t.late ?? 0} দিন, অনুপস্থিত ${t.absent ?? 0} দিন।`
        : `In ${data.month}: present ${t.present ?? 0} days, late ${t.late ?? 0} days, absent ${t.absent ?? 0} days.`;
    }
    // W1 prepare tools: say what was drawn up, and say it is NOT done yet.
    // The wording matters -- the whole point of a proposal is that the user,
    // not the model, is the one who commits it.
    case 'prepare_leave_request': {
      if (data.error) return String(data.error);
      const warning = data.teamWarnings?.length
        ? bn
          ? ` সতর্কতা: ঐ দিনে দলের ${data.teamWarnings[0].onLeave} জন ছুটিতে থাকবেন।`
          : ` Note: ${data.teamWarnings[0].onLeave} of your team are off that day.`
        : '';
      return bn
        ? `${data.leaveTypeName} ${data.from} থেকে ${data.to} পর্যন্ত (${data.days} দিন) তৈরি করা হয়েছে, নিশ্চিত করার জন্য প্রস্তুত।${warning} এখনো আবেদন করা হয়নি।`
        : `I have drawn up ${data.leaveTypeName} from ${data.from} to ${data.to} (${data.days} day${data.days === 1 ? '' : 's'}), ready to confirm.${warning} It has not been applied for yet.`;
    }
    case 'prepare_expense_claim': {
      if (data.error) return String(data.error);
      const receipt = data.needsReceipt
        ? bn
          ? ' এই পরিমাণের জন্য রসিদ লাগবে।'
          : ' A receipt is required for this amount.'
        : '';
      return bn
        ? `${data.categoryName} বাবদ ${data.expenseDate} তারিখের ${data.amount} টাকার দাবি তৈরি করা হয়েছে, নিশ্চিত করার জন্য প্রস্তুত।${receipt} এখনো জমা দেওয়া হয়নি।`
        : `I have drawn up a claim of Tk ${data.amount} for ${data.categoryName} on ${data.expenseDate}, ready to confirm.${receipt} It has not been submitted yet.`;
    }
    case 'list_my_pending_approvals': {
      if (!data.pending)
        return bn
          ? 'আপনার অনুমোদনের জন্য কিছু অপেক্ষা করছে না।'
          : 'Nothing is waiting for your approval.';
      const lines = data.items.map(
        (i: any) =>
          `- ${i.summary}${i.overdue ? (bn ? ' (সময় পার)' : ' (overdue)') : ''}`,
      );
      return (
        (bn
          ? `আপনার অনুমোদনের জন্য ${data.pending}টি অপেক্ষা করছে:\n`
          : `${data.pending} item${data.pending === 1 ? '' : 's'} waiting for your approval:\n`) +
        lines.join('\n')
      );
    }
    default:
      return bn
        ? 'দুঃখিত, এই তথ্য এখন দেখাতে পারছি না।'
        : 'Sorry, I cannot show this information right now.';
  }
}

/** The <document> tags the search_policy tool wraps each excerpt in. */
function parseDocuments(
  content: string,
): Array<{ title: string; heading: string; excerpt: string }> {
  const out: Array<{ title: string; heading: string; excerpt: string }> = [];
  const tag =
    /<document title="([^"]*)" section="([^"]*)">\n?([\s\S]*?)\n?<\/document>/g;
  for (const m of content.matchAll(tag))
    out.push({ title: m[1], heading: m[2], excerpt: m[3] });
  return out;
}

function policyAnswer(
  results: Array<{ title: string; heading: string; excerpt: string }>,
  question: string,
  bn: boolean,
): string {
  const notFound = bn
    ? 'কোম্পানির নীতিমালায় এ বিষয়ে কিছু পাইনি। অনুগ্রহ করে HR-এর সাথে যোগাযোগ করুন।'
    : 'I could not find this in the company policy documents. Please ask HR.';
  const asked = new Set(words(question).map(normalizeForMatch));
  // "how many / কত": a sentence with a number in it is more likely the answer
  const numberBonus =
    /\b(how (many|much|long)|what rate|which day)\b|কত|কয়/i.test(question)
      ? 0.5
      : 0.1;
  const candidates = results.flatMap((r) =>
    sentences(r.excerpt).map((s) => ({
      sentence: s,
      source: r,
      shared: new Set(
        words(s)
          .map(normalizeForMatch)
          .filter((w) => asked.has(w)),
      ),
    })),
  );
  // a shared word counts more the fewer sentences contain it ("maternity" beats "leave")
  const df = new Map<string, number>();
  for (const c of candidates)
    for (const w of c.shared) df.set(w, (df.get(w) ?? 0) + 1);
  const scored = candidates
    // fewer than two shared words: the documents do not really cover the question
    .filter((c) => c.shared.size >= 2)
    .map((c) => ({
      ...c,
      score:
        [...c.shared].reduce((n, w) => n + 1 / df.get(w)!, 0) +
        (/\d|[০-৯]/.test(c.sentence) ? numberBonus : 0),
    }));
  if (!scored.length) return notFound;
  const top = Math.max(...scored.map((x) => x.score));
  const best = scored.filter((x) => x.score >= top - 1e-9).slice(0, 2);
  const source = [best[0].source.title, best[0].source.heading]
    .filter(Boolean)
    .join(' — ');
  return `${best.map((x) => x.sentence).join(' ')} (${bn ? 'সূত্র' : 'Source'}: ${source})`;
}

function explainFacts(prompt: string, bn: boolean): string {
  if (prompt.includes('Match these headers')) return matchColumns(prompt);
  if (prompt.includes('Write the inbox line for this request'))
    return approvalBrief(prompt, bn);
  if (prompt.includes('Where does this month stand'))
    return monthChecklist(prompt, bn);
  if (prompt.includes('Explain this rule change to the Admin'))
    return explainRuleChange(prompt, bn);
  if (prompt.includes('TASK: bank_match')) return chooseBankMatch(prompt, bn);
  if (prompt.includes('TASK: cv_screening')) return screenCv(prompt, bn);
  if (prompt.includes('TASK: review_draft')) return draftReview(prompt, bn);
  if (prompt.includes('TASK: sales_assist')) return assistSales(prompt, bn);
  const match = /FACTS:\s*(\{[\s\S]*\})/.exec(prompt);
  const facts = match ? JSON.parse(match[1]) : {};
  const code = facts.flag?.code ?? 'UNKNOWN';
  const message = facts.flag?.message ?? facts.rule ?? '';
  return bn
    ? `এই সতর্কতা (${code}) উঠেছে কারণ: ${message || 'নিয়মভিত্তিক যাচাইয়ে অস্বাভাবিকতা পাওয়া গেছে'}। কর্মীর ইনপুট যাচাই করুন; ঠিক থাকলে কারণ লিখে সতর্কতা মুছুন, ভুল হলে তথ্য ঠিক করে আবার হিসাব করুন।`
    : `This flag (${code}) was raised because: ${message || 'a rule-based check found something unusual'}. Check the employee's inputs; if they are right, clear the flag with a reason, otherwise fix the data and recalculate.`;
}

/**
 * The approval brief (W4). Like the real agent, this picks ONE thing and says
 * it in one line, in the prompt's own order of priority: something that will go
 * wrong, then something unusual about the pattern, then a plain routine line.
 *
 * It computes nothing. Every figure comes out of the facts, which is the
 * property the test set grades for -- a fake that did arithmetic here would
 * pass cases the real model must fail.
 */
function approvalBrief(prompt: string, bn: boolean): string {
  const match = /FACTS:\s*(\{[\s\S]*\})/.exec(prompt);
  const f = match ? JSON.parse(match[1]) : {};
  const d = (f.detail ?? {}) as Record<string, unknown>;

  // 1. something that will go wrong
  if (d.goesNegative === true)
    return bn
      ? `${d.days} দিন নিলে ${d.leaveType} ব্যালেন্স ${d.balanceAfter} দিনে নেমে যাবে, অর্থাৎ প্রাপ্যের বেশি।`
      : `${d.days} day(s) would take the ${d.leaveType} balance to ${d.balanceAfter}, below zero.`;
  const busiest = d.busiestDay as Record<string, unknown> | null | undefined;
  if (busiest && Number(busiest.percent ?? 0) >= 50)
    return bn
      ? `${busiest.date} তারিখে ${busiest.headcount} জনের মধ্যে ${busiest.onLeave} জন ছুটিতে থাকবেন।`
      : `On ${busiest.date}, ${busiest.onLeave} of ${busiest.headcount} in the team would be away.`;

  // 2. something unusual about the pattern -- a count, never a judgement
  if (Number(f.sameTypeLast30Days ?? 0) >= 3)
    return bn
      ? `গত ৩০ দিনে এটি এই কর্মীর ${f.sameTypeLast30Days} নম্বর অনুরোধ, এটিসহ।`
      : `This is the ${f.sameTypeLast30Days}th request of this kind from this employee in 30 days.`;
  if (f.overdue === true)
    return bn
      ? `অনুরোধটি ${f.waitingDays} দিন ধরে অপেক্ষায় এবং সময়সীমা পেরিয়েছে।`
      : `Waiting ${f.waitingDays} day(s) and past its deadline.`;

  // 3. routine, said with a fact
  if (d.balanceAfter !== undefined && d.balanceAfter !== null)
    return bn
      ? `${d.days} দিন ${d.leaveType}, পরে ${d.balanceAfter} দিন থাকবে; দলের কেউ ওই দিনগুলোয় ছুটিতে নেই।`
      : `${d.days} day(s) ${d.leaveType}, ${d.balanceAfter} left after; nobody else in the team is away.`;
  if (d.total !== undefined)
    return bn
      ? `${d.title} বাবদ ${d.total} টাকার দাবি।`
      : `Expense claim for ${d.total} taka: ${d.title}.`;
  return bn
    ? `${f.summary} -- ${f.waitingDays} দিন ধরে অপেক্ষায়।`
    : `${f.summary} -- waiting ${f.waitingDays} day(s).`;
}

/**
 * The month checklist (W4). The next step comes out of the facts, computed by
 * code -- this only puts it into words, which is exactly the real agent's job.
 * A fake that worked out the stage itself would be testing the fake.
 */
function monthChecklist(prompt: string, bn: boolean): string {
  const match = /FACTS:\s*(\{[\s\S]*\})/.exec(prompt);
  const f = match ? JSON.parse(match[1]) : {};
  const where: Record<string, [string, string]> = {
    month_not_over: ['The month has not ended yet.', 'মাসটি এখনো শেষ হয়নি।'],
    attendance_open: [
      'Attendance for the month is still open.',
      'মাসের হাজিরা এখনো লক করা হয়নি।',
    ],
    payroll_not_started: [
      'Attendance is locked; payroll has not been calculated.',
      'হাজিরা লক করা হয়েছে; বেতন এখনো হিসাব করা হয়নি।',
    ],
    flags_open: [
      `Payroll is calculated, with ${f.flagsOpen} flag(s) still open.`,
      `বেতন হিসাব হয়েছে, ${f.flagsOpen}টি সতর্কতা এখনো খোলা আছে।`,
    ],
    awaiting_verification: [
      'The run is calculated and waiting for Accounts to verify it.',
      'রানটি হিসাব হয়েছে, হিসাব বিভাগের যাচাইয়ের অপেক্ষায়।',
    ],
    awaiting_approval: [
      'Accounts has verified the run; it waits for the Admin.',
      'হিসাব বিভাগ রানটি যাচাই করেছে; অ্যাডমিনের অনুমোদনের অপেক্ষায়।',
    ],
    payment_file_due: [
      'The run is approved; no payment file has been made yet.',
      'রানটি অনুমোদিত; এখনো কোনো পেমেন্ট ফাইল তৈরি হয়নি।',
    ],
    done: [
      'The month is paid: the run is approved and the payment file is made.',
      'মাসের বেতন দেওয়া হয়েছে: রান অনুমোদিত এবং পেমেন্ট ফাইল তৈরি।',
    ],
  };
  const [en, bnText] = where[f.stage as string] ?? [
    `Period ${f.period}.`,
    `${f.period} মাস।`,
  ];
  const totals =
    f.run?.exists && f.run.totalNet
      ? bn
        ? ` ${f.run.headcount} জনের জন্য মোট নিট ${f.run.totalNet} টাকা।`
        : ` ${f.run.headcount} people, ${f.run.totalNet} taka net in total.`
      : '';
  return bn
    ? `${bnText}${totals} পরবর্তী ধাপ: ${f.nextStep}.`
    : `${en}${totals} Next step: ${f.nextStep}.`;
}

/**
 * Column mapping for onboarding (W3). Like the real agent, this reads the
 * SAMPLE VALUES rather than the header, because that is the evidence that
 * separates a department column from a designation one -- and because a fake
 * that matched on the header would only re-test the deterministic pass, which
 * has already run by the time anything reaches here.
 *
 * Anything it cannot place is "unsure", which the service shows to the owner.
 * Guessing would make the fixture flatter than the thing it stands in for.
 */
function matchColumns(prompt: string): string {
  const match = /FACTS:\s*(\{[\s\S]*\})/.exec(prompt);
  const facts = match
    ? (JSON.parse(match[1]) as {
        headersToMatch?: Array<{ header: string; samples: string[] }>;
        templateColumns?: Array<{ key: string }>;
      })
    : {};
  const available = new Set((facts.templateColumns ?? []).map((c) => c.key));
  const mapping: Record<string, string> = {};
  const unsure: string[] = [];
  const taken = new Set<string>();

  for (const { header, samples } of facts.headersToMatch ?? []) {
    const key = columnFromSamples(samples, header);
    if (key && available.has(key) && !taken.has(key)) {
      mapping[header] = key;
      taken.add(key);
    } else {
      unsure.push(header);
    }
  }
  return JSON.stringify({ mapping, unsure });
}

const JOB_TITLE =
  /\b(manager|officer|executive|assistant|director|head|supervisor|engineer|operator|clerk|accountant|coordinator|analyst|technician|intern|trainee|peon|driver)\b/i;
const DEPARTMENT =
  /\b(sales|accounts|accounting|finance|hr|human resources|admin|administration|production|marketing|it|logistics|procurement|quality|warehouse|store|factory|operations|support)\b/i;
const DISTRICT =
  /\b(dhaka|chattogram|chittagong|khulna|rajshahi|sylhet|barishal|barisal|rangpur|mymensingh|gazipur|narayanganj|cumilla|comilla|bogura|jashore|head office|ho)\b/i;
const GRADE = /^(g|grade|band|level|class)[\s-]?[0-9a-z]{0,3}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$|^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GENDER = /^(m|f|male|female|other|পুরুষ|মহিলা)$/i;
const BANGLA = /[\u0980-\u09FF]/;

/** The column a set of sample values looks like, or null for "not sure". */
function columnFromSamples(samples: string[], header: string): string | null {
  const values = (samples ?? []).filter((v) => v && v !== '[number hidden]');
  const every = (re: RegExp) =>
    values.length > 0 && values.every((v) => re.test(v.trim()));
  const most = (re: RegExp) =>
    values.length > 0 &&
    values.filter((v) => re.test(v)).length * 2 > values.length;

  if (every(EMAIL)) return 'personal_email';
  if (every(GENDER)) return 'gender';
  if (every(GRADE)) return 'grade_code';
  if (every(DATE)) {
    // both are dates; only the header says which, and "birth" is the clearer word
    return /birth|dob|জন্ম/i.test(header) ? 'date_of_birth' : 'join_date';
  }
  if (most(JOB_TITLE)) return 'designation_code';
  if (most(DEPARTMENT)) return 'department_code';
  if (most(DISTRICT)) return 'branch_code';
  if (every(BANGLA) && /[\u0980-\u09FF\s.]+/.test(values[0] ?? ''))
    return 'full_name_bn';
  return null;
}

/**
 * The law-update explanation (W2). Like the real agent, this quotes the numbers
 * it is given and never works one out -- which is also what makes it useful as
 * a fixture: the test set can assert that the figures on the screen are the
 * figures the deterministic diff and replay produced, with nothing invented in
 * between.
 */
function explainRuleChange(prompt: string, bn: boolean): string {
  const match = /FACTS:\s*(\{[\s\S]*\})/.exec(prompt);
  const facts = match ? JSON.parse(match[1]) : {};
  const changes: Array<{
    rule: string;
    from: unknown;
    to: unknown;
    affectsPayslips: boolean;
  }> = facts.changes ?? [];
  const impact = facts.payrollImpact;
  const out: string[] = [];

  const value = (v: unknown) =>
    v === null || v === undefined
      ? bn
        ? 'নেই'
        : 'nothing'
      : typeof v === 'object'
        ? bn
          ? 'একটি তালিকা'
          : 'a list'
        : String(v);

  for (const c of changes) {
    out.push(
      bn
        ? `${facts.pack} অনুযায়ী ${c.rule} ${value(c.from)} থেকে ${value(c.to)} হচ্ছে।`
        : `Under ${facts.pack}, ${c.rule} changes from ${value(c.from)} to ${value(c.to)}.`,
    );
  }

  const payslipChanges = changes.filter((c) => c.affectsPayslips);
  if (payslipChanges.length === 0) {
    out.push(
      bn
        ? 'এর কোনোটিই বেতন হিসাবের অংশ নয়, তাই কোনো পে-স্লিপ বদলাবে না।'
        : 'None of these are read by the payroll calculation, so no payslip changes.',
    );
  } else if (impact) {
    out.push(
      bn
        ? `${impact.basedOnPeriod} মাসের বেতন ধরে হিসাব করলে ${impact.employeesInThatPayroll} জনের মধ্যে ${impact.employeesAffected} জনের বেতন বদলাবে; মোট নিট পরিবর্তন ${impact.totalNetChange} টাকা এবং কর পরিবর্তন ${impact.totalTaxChange} টাকা।`
        : `Replayed over the ${impact.basedOnPeriod} payroll, ${impact.employeesAffected} of ${impact.employeesInThatPayroll} employees are affected: total net change ${impact.totalNetChange} taka and total tax change ${impact.totalTaxChange} taka.`,
    );
  }

  const outside = changes.filter((c) => !c.affectsPayslips);
  if (outside.length && payslipChanges.length) {
    out.push(
      bn
        ? `${outside.map((c) => c.rule).join(', ')} বেতন হিসাবের বাইরে, তাই পে-স্লিপে এর প্রভাব নেই।`
        : `${outside.map((c) => c.rule).join(', ')} sits outside the payroll calculation, so it changes no payslip.`,
    );
  }

  out.push(
    bn
      ? `${facts.effectiveFrom} তারিখ থেকে গ্রহণ করার আগে সংখ্যাগুলো দেখে নিন।`
      : `Review the figures before accepting it from ${facts.effectiveFrom}.`,
  );

  if (Number(facts.unverifiedValues ?? 0) > 0) {
    out.push(
      bn
        ? 'এই মানগুলো এখনো যাচাই করা হয়নি, তাই গেজেটের সাথে মিলিয়ে দেখার আগ পর্যন্ত সংখ্যাগুলো অস্থায়ী।'
        : 'These values are not verified yet, so the figures are provisional until they are checked against the gazette.',
    );
  }
  return out.join(' ');
}

/** Bank match: the option sharing the most words / numbers with the bank line; a tie or nothing in common -> none. */
function chooseBankMatch(prompt: string, bn: boolean): string {
  const match = /FACTS:\s*(\{[\s\S]*\})/.exec(prompt);
  const facts = match ? JSON.parse(match[1]) : { bankLine: {}, options: [] };
  const wordsOf = (text: string) =>
    new Set(
      text
        .toUpperCase()
        .split(/[^A-Z0-9]+/)
        .filter(
          (w) =>
            (w.length >= 4 && /\d/.test(w)) ||
            (w.length >= 4 && /^[A-Z]+$/.test(w) && !STOP.has(w)),
        ),
    );
  const bank = wordsOf(
    `${facts.bankLine.description ?? ''} ${facts.bankLine.reference ?? ''}`,
  );
  const scored = (
    facts.options as Array<{
      key: string;
      lines: Array<{
        narration: string;
        reference: string | null;
        voucherNumber: string;
      }>;
    }>
  )
    .map((o) => {
      const own = wordsOf(
        o.lines
          .map((l) => `${l.narration} ${l.reference ?? ''} ${l.voucherNumber}`)
          .join(' '),
      );
      return { key: o.key, common: [...bank].filter((w) => own.has(w)) };
    })
    .sort((a, b) => b.common.length - a.common.length);
  const best = scored[0];
  if (
    !best ||
    !best.common.length ||
    (scored[1] && scored[1].common.length === best.common.length)
  ) {
    return JSON.stringify({
      choice: null,
      reason: bn
        ? 'কোনো বিকল্প স্পষ্টভাবে একই লেনদেন নয়।'
        : 'No option is clearly the same transaction.',
    });
  }
  const shared = best.common.slice(0, 3).join(', ');
  return JSON.stringify({
    choice: best.key,
    reason: bn
      ? `ব্যাংকের বিবরণ ও এই এন্ট্রিতে মিল: ${shared}।`
      : `The bank description and this entry share: ${shared}.`,
  });
}

/**
 * The sales assistant (WP31): built from the facts it was given and nothing else. It never
 * mentions a name, a phone number or an e-mail address, because it is never given any - which
 * is what the test set checks.
 */
function assistSales(prompt: string, bn: boolean): string {
  // anchored to the start of a line: "TASK: sales_assist" also contains "ASK:"
  const ask = /(?:^|\n)ASK:\s*(\w+)/.exec(prompt)?.[1] ?? 'next_step';
  const json = jsonAfter(prompt, 'FACTS:');
  const said = /<said>([\s\S]*?)<\/said>/.exec(prompt)?.[1] ?? '';
  const note = /<note>([\s\S]*?)<\/note>/.exec(prompt)?.[1] ?? '';
  const facts = json
    ? (JSON.parse(json) as {
        about?: {
          organisation?: string | null;
          district?: string | null;
          daysOld?: number | null;
        };
        activities?: Array<{ kind: string; subject: string; daysAgo: number }>;
        opportunities?: Array<{
          title: string;
          value: string;
          probability: number;
          stage: string | null;
        }>;
        dues?: { owed: string; overdue: string } | null;
      })
    : {};
  const org =
    facts.about?.organisation ?? (bn ? 'এই প্রতিষ্ঠান' : 'this organisation');
  const activities = facts.activities ?? [];
  const opportunities = facts.opportunities ?? [];
  const biggest = [...opportunities].sort(
    (a, b) => Number(b.value) - Number(a.value),
  )[0];

  if (ask === 'score') {
    // evidence of interest: activities logged, an opportunity open, something they said
    let score = 10;
    const reasons: string[] = [];
    if (activities.length) {
      score += Math.min(30, activities.length * 10);
      reasons.push(
        bn
          ? `${activities.length}টি কার্যক্রম লিপিবদ্ধ আছে, শেষটি ${activities[0].daysAgo} দিন আগে।`
          : `${activities.length} activity/activities logged, the latest ${activities[0].daysAgo} day(s) ago.`,
      );
    }
    if (biggest) {
      score += 35;
      reasons.push(
        bn
          ? `খোলা সম্ভাব্য বিক্রয় আছে: ${biggest.title} (${biggest.value})।`
          : `An open opportunity exists: ${biggest.title} (${biggest.value}).`,
      );
    }
    if (said.trim()) {
      score += 15;
      reasons.push(
        bn
          ? 'তারা নিজেরাই কী চান তা লিখেছেন, যা আগ্রহের প্রমাণ।'
          : 'They wrote what they want, which is evidence of real interest.',
      );
    }
    if (!activities.length && !biggest && !said.trim())
      reasons.push(
        bn
          ? 'এই লিডে প্রমাণ কম: কোনো কার্যক্রম, সম্ভাব্য বিক্রয় বা বার্তা নেই।'
          : 'The evidence here is thin: no activity, no opportunity and no message.',
      );
    return JSON.stringify({ score: Math.min(95, score), reasons });
  }

  if (ask === 'call_note') {
    const lines = note
      .split(/[.\n;]+/)
      .map((l) => l.trim())
      .filter((l) => l.length > 3)
      .slice(0, 5);
    if (!lines.length)
      return bn ? 'কলের নোটে কিছু লেখা নেই।' : 'The call note is empty.';
    return lines.map((l) => `- ${l}`).join('\n');
  }

  if (ask === 'follow_up')
    return bn
      ? [
          `${org}-এর সাথে আলোচনার সূত্রে লিখছি।`,
          biggest
            ? `${biggest.title} নিয়ে আমাদের প্রস্তাব এখনো খোলা আছে।`
            : 'আপনার প্রয়োজন অনুযায়ী আমরা দাম ও সরবরাহের সময় জানাতে পারি।',
          facts.dues && Number(facts.dues.overdue) > 0
            ? 'পাশাপাশি পুরোনো বকেয়াটি নিয়েও একবার কথা বলতে চাই।'
            : '',
          'আগামী দুই কর্মদিবসের মধ্যে একবার ফোন করলে সুবিধা হবে কি?',
        ]
          .filter(Boolean)
          .join(' ')
      : [
          `I am writing to follow up on our discussion with ${org}.`,
          biggest
            ? `Our proposal for ${biggest.title} is still open.`
            : 'We can confirm prices and delivery dates against your requirement.',
          facts.dues && Number(facts.dues.overdue) > 0
            ? 'I would also like to settle the older outstanding amount.'
            : '',
          'Would a short call in the next two working days suit you?',
        ]
          .filter(Boolean)
          .join(' ');

  if (ask === 'quotation_text')
    return bn
      ? `${org}-এর জন্য এই কোটেশন। ${biggest ? `${biggest.title} বাবদ প্রস্তাবিত মূল্য সংযুক্ত তালিকায় দেওয়া আছে। ` : ''}সরবরাহ ও পরিশোধের শর্ত আলোচনা অনুযায়ী। সম্মত থাকলে কোটেশনটি স্বাক্ষর করে ফেরত দিন।`
      : `This quotation is for ${org}. ${biggest ? `The prices for ${biggest.title} are in the lines below. ` : ''}Delivery and payment terms are as discussed. If you accept, please sign and return the quotation.`;

  // next_step
  const stale = activities.length
    ? activities[0].daysAgo
    : (facts.about?.daysOld ?? 0);
  return bn
    ? `পরের ধাপ: ${stale > 7 ? 'আজই একবার ফোন করুন' : 'আলোচনা অনুযায়ী পরের কাজটি সারুন'} — ${biggest ? `${biggest.title} নিয়ে নির্দিষ্ট পরিমাণে কোটেশন পাঠান।` : 'তাদের প্রয়োজন ও পরিমাণ জেনে নিন।'} শেষ যোগাযোগ ${stale} দিন আগে, তাই দেরি হলে আগ্রহ কমে যেতে পারে।`
    : `Next step: ${stale > 7 ? 'call them today' : 'carry on with what was agreed'} — ${biggest ? `send a quotation for a named quantity of ${biggest.title}.` : 'find out what they need and in what quantity.'} The last contact was ${stale} day(s) ago, so waiting longer will cost interest.`;
}

/**
 * Review drafting (WP30): a first draft built from the goals and the feedback notes it was
 * given, and nothing else. It rates nobody and recommends nothing, because the prompt
 * forbids both and the test set checks it.
 */
function draftReview(prompt: string, bn: boolean): string {
  const match = /FACTS:\s*(\{[\s\S]*\})/.exec(prompt);
  const facts = match
    ? (JSON.parse(match[1]) as {
        period: { from: string; to: string };
        goals: Array<{
          title: string;
          weight: number;
          selfScore: number | null;
          managerScore: number | null;
        }>;
        feedback: Array<{ kind: string; body: string }>;
        weightedScore: number | null;
      })
    : {
        period: { from: '', to: '' },
        goals: [],
        feedback: [],
        weightedScore: null,
      };
  const score = (g: {
    selfScore: number | null;
    managerScore: number | null;
  }) => g.managerScore ?? g.selfScore;
  const strong = facts.goals.filter((g) => (score(g) ?? 0) >= 4);
  const weak = facts.goals.filter((g) => (score(g) ?? 5) <= 2);
  const praise = facts.feedback.filter((f) => f.kind === 'praise');
  const concern = facts.feedback.filter((f) => f.kind === 'concern');
  const thin = facts.feedback.length < 2;
  const lines = bn
    ? [
        `পর্যালোচনার সময়কাল ${facts.period.from} থেকে ${facts.period.to}।`,
        strong.length
          ? `যেখানে ভালো করেছেন: ${strong.map((g) => g.title).join('; ')}।`
          : 'লক্ষ্যের নম্বরে স্পষ্টভাবে এগিয়ে থাকার প্রমাণ কম।',
        praise.length
          ? `বছরজুড়ে লেখা মতামতে প্রশংসা আছে: ${praise[0].body}`
          : 'প্রশংসার আলাদা কোনো মতামত লেখা হয়নি।',
        weak.length
          ? `যেখানে উন্নতি দরকার: ${weak.map((g) => g.title).join('; ')}।`
          : 'কোনো লক্ষ্যে দুর্বল নম্বর নেই।',
        concern.length ? `উদ্বেগ হিসেবে লেখা হয়েছে: ${concern[0].body}` : '',
        thin
          ? 'এই সময়ের মতামত কম, তাই প্রমাণ সীমিত — ব্যবস্থাপক নিজের পর্যবেক্ষণ যোগ করুন।'
          : 'পরের সময়কালে এই জায়গাগুলোতে মনোযোগ দেওয়া যেতে পারে।',
      ]
    : [
        `The review covers ${facts.period.from} to ${facts.period.to}.`,
        strong.length
          ? `Went well: ${strong.map((g) => g.title).join('; ')}.`
          : 'The goal scores show no clear area of strength.',
        praise.length
          ? `The feedback written during the year includes praise: ${praise[0].body}`
          : 'No praise was written as feedback during the period.',
        weak.length
          ? `Needs work: ${weak.map((g) => g.title).join('; ')}.`
          : 'No goal was scored poorly.',
        concern.length ? `A concern was recorded: ${concern[0].body}` : '',
        thin
          ? 'The feedback for this period is thin, so the evidence here is limited; the manager should add their own observations.'
          : 'Next period could focus on the areas above.',
      ];
  return lines.filter(Boolean).join('\n\n');
}

/**
 * CV screening (WP29): score by how many of the post's requirements the blind CV shows
 * evidence for, and say which. The fake never sees who the person is, because the text it
 * is given has already had that removed - which is exactly what the test set checks.
 */
function screenCv(prompt: string, bn: boolean): string {
  const match = /FACTS:\s*(\{[\s\S]*\})/.exec(prompt);
  const facts = match
    ? (JSON.parse(match[1]) as {
        post: { title: string; requirements: string[] };
        cv: string;
      })
    : { post: { title: '', requirements: [] }, cv: '' };
  const cv = facts.cv.toLowerCase();
  const keywords = (text: string) =>
    text
      .toLowerCase()
      .split(/[^\p{L}\p{N}+#.]+/u)
      .filter((w) => w.length >= 3 && !REQUIREMENT_STOP.has(w));
  const met: string[] = [];
  const missing: string[] = [];
  for (const requirement of facts.post.requirements) {
    const words = keywords(requirement);
    const hits = words.filter((w) => cv.includes(w)).length;
    if (words.length && hits / words.length >= 0.5) met.push(requirement);
    else missing.push(requirement);
  }
  const total = facts.post.requirements.length || 1;
  const score = Math.round((met.length / total) * 100);
  const reasons = [
    ...met
      .slice(0, 3)
      .map((r) =>
        bn
          ? `শর্ত পূরণের প্রমাণ আছে: ${r}।`
          : `The CV shows evidence for: ${r}.`,
      ),
    ...missing
      .slice(0, 3)
      .map((r) =>
        bn
          ? `এই শর্তের কোনো প্রমাণ পাওয়া যায়নি: ${r}।`
          : `No evidence for: ${r}.`,
      ),
  ];
  return JSON.stringify({ score, reasons });
}

/** The JSON object that follows a label, taken by balancing braces (it has nested objects). */
function jsonAfter(text: string, label: string): string | null {
  const at = text.indexOf(label);
  if (at < 0) return null;
  const start = text.indexOf('{', at);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

const REQUIREMENT_STOP = new Set([
  'and',
  'the',
  'with',
  'for',
  'min',
  'minimum',
  'least',
  'years',
  'year',
  'experience',
  'knowledge',
  'good',
  'strong',
  'able',
  'must',
  'should',
  'have',
  'has',
  'any',
  'degree',
]);

const STOP = new Set([
  'BANK',
  'PAID',
  'CREDIT',
  'DEBIT',
  'TRANSFER',
  'FROM',
  'CASH',
  'DEPOSIT',
  'CHARGE',
  'PAYMENT',
  'RECEIPT',
  'LIMITED',
  'WITH',
]);

/**
 * Document reader: the fake cannot see pixels. Test and demo files carry what is printed on
 * them as text: a PNG tEXt chunk with the keyword "erp:document", or "ERP-DOCUMENT:{...}" in
 * a PDF. Anything else is unreadable.
 */
function readDocument(data: Buffer): string {
  if (
    data
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    for (let at = 8; at + 8 <= data.length;) {
      const length = data.readUInt32BE(at);
      const type = data.subarray(at + 4, at + 8).toString('latin1');
      if (type === 'tEXt') {
        const body = data.subarray(at + 8, at + 8 + length).toString('latin1');
        const [keyword, text] = [
          body.slice(0, body.indexOf('\0')),
          body.slice(body.indexOf('\0') + 1),
        ];
        if (keyword === 'erp:document')
          return Buffer.from(text, 'latin1').toString('utf8');
      }
      at += 12 + length;
    }
  }
  const marker = /ERP-DOCUMENT:(\{[^\n]*\})/.exec(data.toString('latin1'));
  return marker
    ? Buffer.from(marker[1], 'latin1').toString('utf8')
    : '{"unreadable": true}';
}
