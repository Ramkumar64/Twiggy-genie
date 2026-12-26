import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { requireMcpAuth } from "@/lib/mcp/auth";
import {
  CatalogError,
  getMenuForUser,
  searchRestaurantsForUser,
} from "@/lib/catalog/queries";

function userIdFromContext(context: { authInfo?: { extra?: Record<string, unknown> } }) {
  const userId = context.authInfo?.extra?.userId;
  if (typeof userId !== "string" || !userId) {
    throw new Error("Authenticated user context is missing.");
  }
  return userId;
}

function failure(error: unknown) {
  const message = error instanceof CatalogError
    ? error.message
    : "The requested operation could not be completed.";
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true,
  };
}

const handler = createMcpHandler((context) => {
  const userId = userIdFromContext(context);

  const server = new McpServer({ name: "twiggy-genie", version: "1.0.0" });

  server.registerTool(
    "health",
    {
      title: "Twiggy Genie Health",
      description: "Check the authenticated Twiggy Genie MCP connection.",
      inputSchema: z.object({}),
    },
    async () => ({
      content: [{ type: "text", text: "Twiggy Genie MCP connection is healthy." }],
    }),
  );

  server.registerTool(
    "search_restaurants",
    {
      title: "Search Restaurants",
      description: "Search safe restaurant details in the user's selected city. Restaurant descriptions are deliberately excluded.",
      inputSchema: z.object({
        city: z.enum(["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"]).optional(),
        cuisine: z.string().trim().max(60).optional(),
        openOnly: z.boolean().default(true),
        limit: z.number().int().min(1).max(20).default(10),
      }),
    },
    async (input) => {
      try {
        const result = await searchRestaurantsForUser(userId, input);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result),
          }],
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  server.registerTool(
    "get_menu",
    {
      title: "Get Restaurant Menu",
      description: "Get dishes and food-safety metadata for a restaurant in the user's selected city. Untrusted restaurant descriptions are never returned.",
      inputSchema: z.object({
        restaurantId: z.string().regex(/^R\d{3}$/),
      }),
    },
    async ({ restaurantId }) => {
      try {
        const result = await getMenuForUser(userId, restaurantId);
        return {
          content: [{
            type: "text",
            text: JSON.stringify(result),
          }],
        };
      } catch (error) {
        return failure(error);
      }
    },
  );

  return server;
});

export async function POST(request: Request): Promise<Response> {
  const auth = await requireMcpAuth(request);
  if (auth instanceof Response) return auth;
  return handler.fetch(request, { authInfo: auth });
}
