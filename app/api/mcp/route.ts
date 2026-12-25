import {
  createMcpHandler,
  McpServer,
} from "@modelcontextprotocol/server";
import { z } from "zod";
import { requireMcpAuth } from "@/lib/mcp/auth";


const handler = createMcpHandler((context) => {
  const userId = context.authInfo?.extra?.userId;

  if (typeof userId !== "string" || !userId) {
    throw new Error("Authenticated user context is missing.");
  }

  const server = new McpServer({
    name: "twiggy-genie",
    version: "1.0.0",
  });

  server.registerTool(
    "health",
    {
      title: "Twiggy Genie Health",
      description: "Check the authenticated Twiggy Genie MCP connection.",
      inputSchema: z.object({}),
    },
    async () => ({
      content: [
        {
          type: "text",
          text: "Twiggy Genie MCP connection is healthy.",
        },
      ],
    })
  );

  return server;
});

export async function POST(request: Request): Promise<Response> {
  const auth = await requireMcpAuth(request);

  if (auth instanceof Response) {
    return auth;
  }

  return handler.fetch(request, {
    authInfo: auth,
  });
}


