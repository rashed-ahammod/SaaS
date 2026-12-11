# MCP usage log

Every real use of an MCP server while building Amar Office. One row per use. Add a row when it happens, not afterwards.

## Used

| Date | Server | Task | What it did | Result / link |
|---|---|---|---|---|
| 2026-12-11 | Figma (claude.ai Figma MCP) | Design the key screens of Amar Office | Authenticated with `whoami`; created a fresh design file (`create_new_file`); opened a session (`create_session`); read Figma's `figma-use` and `figma-generate-design` guidance (`get_figma_skill`); built six frames with `use_figma`; checked each with `get_screenshot`; fixed clipped text and sidebar spacing found in the screenshots; renamed the product and tidied labels | [Figma file](https://www.figma.com/design/zFUTDzwlIi8u9myomenQtO) · frames: 01 Architecture, 02 Home (employee app), 03 Approvals with AI briefs, 04 Law updates, 05 AI actions, 06 Onboarding from Excel |

## Planned, not used yet

These are listed in `docs/build-brief.md` (item B9). Move a row up to "Used" only after the server has actually done the work.

| Server | Intended use |
|---|---|
| Postgres (read-only, local database) | Inspect `audit_log`, RLS policies and the schema before the proposal-ledger migration |
| GitHub | Branches, pull requests and CI results per workstream |
| Playwright or a browser MCP | Walk the demo path as Admin, HR and Employee; reproduce bugs |
