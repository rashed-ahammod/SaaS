#!/usr/bin/env node
/**
 * Amar Office operations MCP server (stdio).
 *
 * Start it from an MCP client such as Claude Desktop or Claude Code with the
 * environment variables listed in README.md. It signs in as one real user and
 * can only do what that user may do. It has no confirm tool by design.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { AmarApi, ApiError, configFromEnv } from './api.js';
import { buildTools } from './tools.js';

const api = new AmarApi(configFromEnv());
const server = new McpServer({ name: 'amar-office-operations', version: '0.1.0' });

for (const tool of buildTools(api)) {
  server.registerTool(
    tool.name,
    {
      title: tool.title,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args: Record<string, unknown>) => {
      try {
        const result = await tool.run(args);
        return { content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
      } catch (e) {
        const message =
          e instanceof ApiError
            ? `${e.message} (${e.code}${e.status === 403 ? ': this user is not allowed to do that' : ''})`
            : e instanceof Error
              ? e.message
              : 'Unexpected error';
        return { isError: true, content: [{ type: 'text' as const, text: message }] };
      }
    },
  );
}

await server.connect(new StdioServerTransport());
