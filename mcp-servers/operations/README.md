# amar-office-operations-mcp

An MCP server that lets an AI agent (Claude Desktop, Claude Code, or any MCP client) work with a company's people, time and payroll in Amar Office.

**AI does the work. Control is yours.** The server signs in as one real user and calls the Amar Office REST API with that user's token. It never touches the database, so the API's permissions, tenant isolation, approval chains and audit log all apply. It has **no confirm tool**: a person confirms in the app.

## Tools

| Tool | Kind | What it does |
|---|---|---|
| `get_leave_balance` | read | Leave balance, days pending and days available per leave type |
| `list_pending_approvals` | read | Requests waiting for this user to approve (deciding happens in the app) |
| `get_payroll_status` | read | Payroll runs for a month; a clear "not available" answer for users without payroll access |
| `prepare_leave_request` | prepare | Checks a leave request with Amar Office and returns the day count and team warning. Saves nothing. |
| `prepare_expense_claim` | prepare | Builds a draft claim matched to the company's real expense categories. Saves nothing. |

## Run it

```bash
cd mcp-servers/operations
npm install
npm run build
```

Environment variables (use a normal employee or manager login; accounts that must use 2FA are refused with a clear message):

| Variable | Meaning |
|---|---|
| `AMAR_API_URL` | API address, default `http://localhost:3000` |
| `AMAR_WORKSPACE` | Company workspace code |
| `AMAR_LOGIN` | Email or mobile of the user the agent acts as |
| `AMAR_PASSWORD` | That user's password (keep it out of git) |

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "amar-office": {
      "command": "node",
      "args": ["D:/My Project/SaaS/mcp-servers/operations/dist/index.js"],
      "env": {
        "AMAR_API_URL": "http://localhost:3000",
        "AMAR_WORKSPACE": "your-workspace",
        "AMAR_LOGIN": "employee@example.com",
        "AMAR_PASSWORD": "set-this-locally"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add amar-office -e AMAR_API_URL=http://localhost:3000 -e AMAR_WORKSPACE=your-workspace -e AMAR_LOGIN=employee@example.com -e AMAR_PASSWORD=... -- node "D:/My Project/SaaS/mcp-servers/operations/dist/index.js"
```

Try: *"What is my leave balance, and can you check leave for Thursday 17 December?"*

## Test

```bash
npm run typecheck
npm test
```

The tests use a fake API and check that no tool can confirm or submit anything, that prepare tools only call preview or read endpoints, and that the client signs in, retries once after a 401 and explains a 2FA-required account.

## Status

Prepare tools return a draft that the person confirms in the app. When the proposal ledger (`docs/build-brief.md`, B1) is built, they will store a proposal instead and return its id, so it appears in the app's "needs you" list and on the AI actions screen.
