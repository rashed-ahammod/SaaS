/**
 * No raw keys on any screen (reshape plan W5).
 *
 * translate() falls back to the key itself when it knows no better, which is
 * the right thing for a missing translation -- the screen stays usable -- and
 * the wrong thing to ship, because what the user reads is "common.saving". That
 * is not a crash, no type checks it, and no other test notices: the sign-up
 * button said exactly that until this test was written.
 *
 * So this reads the source of every screen and component, collects the literal
 * keys they ask for, and resolves each one in both languages. Keys built at run
 * time (`p.home.setup.${step.key}`) cannot be checked this way; the prefixes
 * below pin the ones whose values come from the API, because those are the
 * pairs that break when a server adds a case the app has no word for.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { translate } from "./i18n";

/** Every .ts/.tsx under src, except the dictionaries and the tests. */
function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      out.push(...sourceFiles(path));
      continue;
    }
    if (!/\.tsx?$/.test(entry)) continue;
    if (/\.test\.tsx?$/.test(entry)) continue;
    if (path.includes(join("lib", "portal-text"))) continue;
    if (entry === "i18n.tsx") continue;
    out.push(path);
  }
  return out;
}

/**
 * The `t("…")` calls, and not `post("…")`: without the boundary the regex
 * matches the t of post, get and fetch, and the check drowns in URLs.
 */
const LITERAL = /(?<![A-Za-z0-9_.$])t\(\s*"([^"]+)"/g;

function keysIn(source: string): string[] {
  return [...source.matchAll(LITERAL)].map((m) => m[1]);
}

describe("text keys", () => {
  const files = sourceFiles("src");

  it("reads the screens at all", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("every key a screen asks for has English and Bangla", () => {
    const missing: string[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const key of new Set(keysIn(source))) {
        // a key with no translation comes back as itself, in both languages
        if (translate("en", key) === key) missing.push(`${file}: ${key} (en)`);
        if (translate("bn", key) === key) missing.push(`${file}: ${key} (bn)`);
      }
    }
    expect(missing).toEqual([]);
  });

  /**
   * Keys whose last part is a value from the API. A screen that renders one of
   * these for a state the dictionary has no word for shows the raw key, and the
   * type system cannot see it coming because the value arrives as a string.
   */
  it("every state and kind the API can send has a word", () => {
    const cases: Array<[string, string[]]> = [
      // the RunState union in backend/src/platform/db/schema.ts, in full
      [
        "p.run.state.",
        [
          "draft",
          "calculated",
          "in_approval",
          "verified",
          "approved",
          "disbursed",
          "cancelled",
        ],
      ],
      ["p.run.type.", ["regular", "bonus", "final_settlement"]],
      ["ai.proposal.", ["leave_request", "expense_claim"]],
      [
        "appr.type.",
        ["leave_request", "expense_claim", "expense_advance"],
      ],
      // the four jobs of the first-run checklist, and the go-live gate (W5)
      [
        "p.home.milestone.",
        ["company", "staff", "policy", "firstRun", "goLive"],
      ],
      // every setup step the portal overview can return
      [
        "p.home.setup.",
        [
          "branches",
          "departments",
          "designations",
          "grades",
          "shifts",
          "holidays",
          "leaveTypes",
          "employees",
          "structures",
          "salaries",
          "users",
          "firstRun",
          "gate1",
        ],
      ],
      ["ob.kind.", ["branch", "department", "designation", "grade"]],
    ];
    const missing: string[] = [];
    for (const [prefix, values] of cases)
      for (const value of values) {
        const key = `${prefix}${value}`;
        if (translate("en", key) === key) missing.push(`${key} (en)`);
        if (translate("bn", key) === key) missing.push(`${key} (bn)`);
      }
    expect(missing).toEqual([]);
  });
});
