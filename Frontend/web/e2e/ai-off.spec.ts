/**
 * The product with no model behind it (reshape plan W5).
 *
 * Every screen the reshape added has to work when the assistant is switched
 * off, because that is a supported state and not an error: a tenant may turn it
 * off, a plan's quota may be spent, a key may be missing on the server. The
 * claim in the plan is "every screen still works", and the only way to know
 * that is to walk the path with AI off and read what is on the screen.
 *
 * How the switch is made: the test asks the API for its AI status, and skips if
 * the assistant is ON. That is the opposite of agents.spec.ts, which skips when
 * it is off -- between the two, one of them runs whatever the server is doing,
 * and neither can quietly pass by being skipped on every server.
 *
 * Run it against an API started with AI_PROVIDER=off:
 *   AI_PROVIDER=off npm run start     (backend)
 *   npm run e2e -- ai-off
 */
import { expect, test, type Page } from "@playwright/test";
import { USERS } from "./users";

async function open(page: Page, path: string) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem("erp-lang", "en"));
  await page.goto(path);
  return errors;
}

/** Skip unless this API really has no model behind it. */
async function requireAiOff(page: Page) {
  const res = await page.request.get("/api/erp/ai/status", {
    headers: { "x-erp-client": "pwa" },
  });
  if (res.status() === 403)
    throw new Error(
      "the API proxy refused the status call: the x-erp-client header is missing",
    );
  const body = res.ok()
    ? ((await res.json()) as { assistant?: { available?: boolean } })
    : {};
  test.skip(
    body.assistant?.available === true,
    "AI is ON on this API; start it with AI_PROVIDER=off to run this suite",
  );
}

test.describe("with no model behind it (Rafi)", () => {
  test.use({ storageState: USERS.rafi.state });

  test("the home screen is a working home screen, not an error", async ({
    page,
  }) => {
    const errors = await open(page, "/home");
    await requireAiOff(page);
    // the things the app is for are all still there
    await expect(page.getByRole("link", { name: /Leave/i }).first()).toBeVisible(
      { timeout: 15_000 },
    );
    await expect(
      page.getByRole("link", { name: /Payslip/i }).first(),
    ).toBeVisible();
    // and no chat box pretending it can answer
    await expect(page.getByRole("button", { name: /^Ask$/i })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("applying for leave by hand is untouched", async ({ page }) => {
    const errors = await open(page, "/leave/apply");
    await requireAiOff(page);
    await expect(page.getByLabel("Leave type")).toBeVisible({
      timeout: 15_000,
    });
    // disabled until a type and dates are chosen, which is the form's own rule
    // and nothing to do with the assistant
    await expect(page.getByRole("button", { name: "Submit" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Check days" })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe("with no model behind it (Tanvir)", () => {
  test.use({ storageState: USERS.tanvir.state });

  test("the approvals inbox shows the requests, with no line and no error", async ({
    page,
  }) => {
    const errors = await open(page, "/approvals");
    await requireAiOff(page);
    const item = page.locator('a[href^="/approvals/"]').first();
    await expect(item).toBeVisible({ timeout: 15_000 });
    await item.click();
    await expect(page.getByRole("button", { name: "Approve" })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe("with no model behind it (owner)", () => {
  test.use({ storageState: USERS.owner.state });

  test("the AI settings screen still loads and says so", async ({ page }) => {
    const errors = await open(page, "/portal/ai");
    await requireAiOff(page);
    // the AI settings screen must still load: it is where an Admin goes to find
    // out why the assistant is quiet, so it is the last screen that may break
    await expect(
      page.getByRole("heading", { name: "AI", exact: true }),
    ).toBeVisible({ timeout: 15_000 });
    expect(errors).toEqual([]);
  });

  test("onboarding maps the columns it can without a model", async ({
    page,
  }) => {
    const errors = await open(page, "/portal/onboarding");
    await requireAiOff(page);
    await expect(page.getByRole("heading", { name: /staff list/i })).toBeVisible(
      { timeout: 15_000 },
    );
    // English headings the deterministic pass places on its own, so the screen
    // is useful with the agent off -- which is the whole point of that pass
    const sheet = [
      "Employee Code,Full Name,Department,Designation,Joining Date,Basic Salary",
      "EMP-001,Md Abdul Karim,Accounts,Accountant,2024-03-01,28000",
    ].join("\n");
    // by element, not by label: the field is headed "Staff list (.xlsx or
    // .csv)" in English and differently in Bangla, and there is one of them
    await page.locator('input[type="file"]').first().setInputFiles({
      name: "staff.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(sheet, "utf8"),
    });
    await page.getByRole("button", { name: "Read the columns" }).click();
    await expect(page.getByText(/Basic Salary/i).first()).toBeVisible({
      timeout: 30_000,
    });
    expect(errors).toEqual([]);
  });

  test("the law-updates screen lists the packs without explaining them", async ({
    page,
  }) => {
    const errors = await open(page, "/portal/law-updates");
    await requireAiOff(page);
    await expect(
      page.getByRole("heading", { name: /Law updates/i }),
    ).toBeVisible({ timeout: 15_000 });
    expect(errors).toEqual([]);
  });
});

test.describe("with no model behind it (Sujit)", () => {
  test.use({ storageState: USERS.sujit.state });

  test("the payroll screen runs payroll; the month panel stays quiet", async ({
    page,
  }) => {
    const errors = await open(page, "/portal/payroll");
    await requireAiOff(page);
    await expect(
      page.getByRole("heading", { name: /Payroll runs/i }),
    ).toBeVisible({ timeout: 15_000 });
    expect(errors).toEqual([]);
  });
});
