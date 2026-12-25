/**
 * One walk-through per agent, against the running app and the demo data
 * (reshape plan W5). Five agents, five tests, each the thing the plan says the
 * agent is for -- not its plumbing, which the unit and integration suites and
 * the release gates already cover.
 *
 * Every test skips rather than fails when AI is off on the API it is pointed
 * at. That is deliberate: the suite must pass against a server with no model
 * configured, because that is the state the product has to survive. What AI
 * being off must NOT do is break a screen, and that is checked for real in
 * ai-off.spec.ts rather than skipped.
 *
 * These tests read what the model wrote, so they assert on shape and on facts
 * the model was given -- a card appearing, a figure from the ledger being
 * quoted -- never on wording. With the fake provider the wording is fixed; with
 * a real one it is not, and a test that pins phrasing would fail the moment the
 * demo runs on the real model, which is exactly when it matters most.
 */
import { expect, test, type Page } from "@playwright/test";
import { USERS } from "./users";

/** Open a screen in one language and collect browser errors. */
async function open(page: Page, path: string, lang: "en" | "bn" = "en") {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(
    (l) => localStorage.setItem("erp-lang", l),
    lang,
  );
  await page.goto(path);
  return errors;
}

/**
 * True when this API has the assistant switched on for the demo tenant.
 *
 * The proxy only answers our own pages (x-erp-client: pwa, a CSRF guard), so a
 * call without that header comes back 403 -- which, read as "AI is off", would
 * skip every test in this file on a server where AI is on. Hence the header,
 * and hence the throw rather than a quiet false.
 */
async function aiIsOn(page: Page): Promise<boolean> {
  const res = await page.request.get("/api/erp/ai/status", {
    headers: { "x-erp-client": "pwa" },
  });
  if (res.status() === 403)
    throw new Error(
      "the API proxy refused the status call: the x-erp-client header is missing",
    );
  if (!res.ok()) return false;
  const body = (await res.json()) as { assistant?: { available?: boolean } };
  return body.assistant?.available === true;
}

// --------------------------------------------------------------- front door

test.describe("agent 1: the assistant as the front door (Rafi)", () => {
  test.use({ storageState: USERS.rafi.state });

  test("asks for leave in words and gets a draft to confirm", async ({
    page,
  }) => {
    const errors = await open(page, "/home");
    test.skip(!(await aiIsOn(page)), "AI is switched off on this API");

    const box = page.getByLabel("Type your question");
    await expect(box).toBeVisible({ timeout: 15_000 });
    // The plan's own showcase sentence. It says a weekday rather than a date on
    // purpose: naming the day is how people actually ask, and getting from the
    // day to the date is what the calendar in the prompt is for (assistant-v3).
    await box.fill("I need casual leave this Thursday for a family matter");
    await page.getByRole("button", { name: "Ask" }).click();

    // A draft, and the screen says so: nothing is saved until Confirm. That
    // sentence is the one thing in the card that must never be missing.
    await expect(page.getByText("Nothing has been submitted yet.")).toBeVisible({
      timeout: 45_000,
    });
    await expect(
      page.getByRole("button", { name: "Confirm", exact: true }),
    ).toBeVisible();
    // the card names the leave and a date it worked out, not a date typed in
    await expect(page.getByText(/casual/i).first()).toBeVisible();
    await expect(page.getByText(/Nov|2026-11-/).first()).toBeVisible();
    // and an escape hatch to the ordinary form, pre-filled
    await expect(
      page.getByRole("button", { name: "Edit on the form" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});

// --------------------------------------------------------------- law update

test.describe("agent 2: the law-update agent (owner)", () => {
  test.use({ storageState: USERS.owner.state });

  test("explains what a new rule pack changes, and computes nothing", async ({
    page,
  }) => {
    const errors = await open(page, "/portal/law-updates");
    await expect(
      page.getByRole("heading", { name: /Law updates/i }),
    ).toBeVisible({ timeout: 15_000 });
    test.skip(!(await aiIsOn(page)), "AI is switched off on this API");

    // By version, not by position: the rows are newest first, so .last() picks
    // the oldest pack -- which this company accepted long ago and which
    // therefore has nothing to explain. The seed publishes 2026.4 and leaves it
    // unaccepted precisely so there is always one with something to say (W5).
    const row = page.getByRole("row").filter({ hasText: "2026.4" });
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.getByRole("button", { name: "Review" }).click();

    // the diff: what the pack changes, read off the values in force on a date
    await expect(
      page.getByRole("heading", { name: "What BD-LABOUR 2026.4 changes" }),
    ).toBeVisible({ timeout: 15_000 });

    // the what-if: the same month's payroll re-run with only these rule values
    // changed. Computed by the engine, not written by the agent -- the screen
    // says so itself, and this is the sentence that makes the claim checkable.
    await expect(
      page.getByText(/calculated, not written by AI/i),
    ).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("Employees affected")).toBeVisible();

    await page.getByRole("button", { name: "Explain this change" }).click();
    // the agent explains in words and computes nothing; which numbers it may
    // and may not use is graded case by case in law-update.yaml
    await expect(page.getByText(/taka|BDT|৳/i).first()).toBeVisible({
      timeout: 45_000,
    });
    expect(errors).toEqual([]);
  });
});

// -------------------------------------------------------------- onboarding

test.describe("agent 3: onboarding from a company's own sheet (owner)", () => {
  test.use({ storageState: USERS.owner.state });

  test("reads a sheet whose headings match no template, and proposes the columns", async ({
    page,
  }) => {
    const errors = await open(page, "/portal/onboarding");
    await expect(page.getByRole("heading", { name: /staff list/i })).toBeVisible(
      { timeout: 15_000 },
    );

    // a sheet in the shape a Bangladeshi SME actually keeps: Bangla headings,
    // no employee number, one name column, nothing matching the template
    const sheet = [
      "নাম,পদবি,বিভাগ,মোবাইল,যোগদানের তারিখ,মূল বেতন",
      "মোঃ আব্দুল করিম,হিসাবরক্ষক,হিসাব,01711000001,2024-03-01,28000",
      "রোকেয়া সুলতানা,বিক্রয় প্রতিনিধি,বিক্রয়,01711000002,2025-07-15,22000",
    ].join("\n");
    // by element, not by label: the field is headed "Staff list (.xlsx or
    // .csv)" in English and differently in Bangla, and there is one of them
    await page.locator('input[type="file"]').first().setInputFiles({
      name: "kormi-talika.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(sheet, "utf8"),
    });

    await page.getByRole("button", { name: "Read the columns" }).click();

    // the deterministic pass alone places most of these, so the mapping table
    // must appear whether or not a model was asked -- and it shows the
    // company's own heading, not the template's name for it
    await expect(page.getByText("মূল বেতন")).toBeVisible({ timeout: 45_000 });
    await expect(
      page.getByRole("heading", { name: "What we understood" }),
    ).toBeVisible();
    expect(errors).toEqual([]);
  });
});

// ---------------------------------------------------------- approval brief

test.describe("agent 4: the approval brief (Tanvir)", () => {
  test.use({ storageState: USERS.tanvir.state });

  test("each item in the inbox carries one line, and the row still works without it", async ({
    page,
  }) => {
    const errors = await open(page, "/approvals");
    const item = page.locator('a[href^="/approvals/"]').first();
    await expect(item).toBeVisible({ timeout: 15_000 });
    // the inbox is the inbox with or without a brief: this is asserted before
    // the skip, because it is the part that must hold when AI is off
    await expect(item).toBeEnabled();
    expect(errors).toEqual([]);

    test.skip(!(await aiIsOn(page)), "AI is switched off on this API");
    await expect(
      page.locator("p.italic").first(),
    ).toBeVisible({ timeout: 45_000 });
  });
});

// --------------------------------------------------------- month checklist

test.describe("agent 5: the month checklist (Sujit)", () => {
  test.use({ storageState: USERS.sujit.state });

  test("says where the month stands and what the next step is", async ({
    page,
  }) => {
    const errors = await open(page, "/portal/payroll");
    const panel = page.getByText(/Where this month stands/i);
    await expect(panel).toBeVisible({ timeout: 15_000 });
    test.skip(!(await aiIsOn(page)), "AI is switched off on this API");

    await page.getByRole("button", { name: /Check this month/i }).click();
    // the ticks are computed in code, so they are there regardless
    await expect(page.getByText(/Attendance locked/i)).toBeVisible({
      timeout: 45_000,
    });
    expect(errors).toEqual([]);
  });
});
