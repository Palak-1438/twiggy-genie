import crypto from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AuthError, requireAuthUser } from "@/lib/auth";
import { createTwiggyMcpServer } from "@/lib/mcp-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface McpSessionEntry {
  userId: string;
  server: McpServer;
  transport: WebStandardStreamableHTTPServerTransport;
  createdAt: number;
}

declare global {
  // eslint-disable-next-line no-var
  var __twiggyMcpSessions: Map<string, McpSessionEntry> | undefined;
}

function getSessionStore(): Map<string, McpSessionEntry> {
  if (!globalThis.__twiggyMcpSessions) {
    globalThis.__twiggyMcpSessions = new Map<string, McpSessionEntry>();
  }
  return globalThis.__twiggyMcpSessions;
}

function unauthorizedResponse(err: unknown): Response {
  const message =
    err instanceof AuthError ? err.message : "Unauthorized MCP request.";
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: {
        code: -32001,
        message,
      },
      id: null,
    }),
    {
      status: 401,
      headers: {
        "Content-Type": "application/json",
        "WWW-Authenticate": 'Bearer realm="twiggy-genie-mcp"',
      },
    }
  );
}

function jsonRpcError(status: number, code: number, message: string): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code, message },
      id: null,
    }),
    {
      status,
      headers: { "Content-Type": "application/json" },
    }
  );
}

function isInitializeMessage(body: unknown): boolean {
  if (Array.isArray(body)) {
    return body.some(
      (msg) =>
        typeof msg === "object" &&
        msg !== null &&
        (msg as { method?: string }).method === "initialize"
    );
  }
  return (
    typeof body === "object" &&
    body !== null &&
    (body as { method?: string }).method === "initialize"
  );
}

export async function POST(request: Request): Promise<Response> {
  let user;
  try {
    user = requireAuthUser(request);
  } catch (err) {
    return unauthorizedResponse(err);
  }

  const sessions = getSessionStore();
  const sessionId = request.headers.get("mcp-session-id");

  if (sessionId) {
    const existing = sessions.get(sessionId);
    if (!existing) {
      return jsonRpcError(404, -32001, "MCP session not found.");
    }
    if (existing.userId !== user.id) {
      return jsonRpcError(
        403,
        -32001,
        "Forbidden: MCP session belongs to another user."
      );
    }
    return existing.transport.handleRequest(request);
  }

  // Parse body to check whether this is a session initialization or stateless call
  let parsedBody: unknown;
  try {
    parsedBody = await request.json();
  } catch {
    return jsonRpcError(400, -32700, "Parse error: Invalid JSON body.");
  }

  if (isInitializeMessage(parsedBody)) {
    const server = createTwiggyMcpServer(user);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (sid) => {
        sessions.set(sid, {
          userId: user.id,
          server,
          transport,
          createdAt: Date.now(),
        });
      },
      onsessionclosed: async (sid) => {
        const entry = sessions.get(sid);
        sessions.delete(sid);
        if (entry) {
          await entry.server.close().catch(() => {});
        }
      },
    });
    await server.connect(transport);
    return transport.handleRequest(request, { parsedBody });
  }

  // Stateless JSON-RPC fallback when client omits mcp-session-id and calls tools directly
  const server = createTwiggyMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request, { parsedBody });
  } finally {
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

export async function GET(request: Request): Promise<Response> {
  let user;
  try {
    user = requireAuthUser(request);
  } catch (err) {
    return unauthorizedResponse(err);
  }

  const sessions = getSessionStore();
  const sessionId = request.headers.get("mcp-session-id");
  if (!sessionId) {
    return jsonRpcError(
      400,
      -32000,
      "Bad Request: Mcp-Session-Id header is required for GET SSE stream."
    );
  }

  const existing = sessions.get(sessionId);
  if (!existing) {
    return jsonRpcError(404, -32001, "MCP session not found.");
  }
  if (existing.userId !== user.id) {
    return jsonRpcError(
      403,
      -32001,
      "Forbidden: MCP session belongs to another user."
    );
  }

  return existing.transport.handleRequest(request);
}

export async function DELETE(request: Request): Promise<Response> {
  let user;
  try {
    user = requireAuthUser(request);
  } catch (err) {
    return unauthorizedResponse(err);
  }

  const sessions = getSessionStore();
  const sessionId = request.headers.get("mcp-session-id");
  if (!sessionId) {
    return jsonRpcError(
      400,
      -32000,
      "Bad Request: Mcp-Session-Id header is required for DELETE."
    );
  }

  const existing = sessions.get(sessionId);
  if (!existing) {
    return jsonRpcError(404, -32001, "MCP session not found.");
  }
  if (existing.userId !== user.id) {
    return jsonRpcError(
      403,
      -32001,
      "Forbidden: MCP session belongs to another user."
    );
  }

  const response = await existing.transport.handleRequest(request);
  sessions.delete(sessionId);
  await existing.server.close().catch(() => {});
  return response;
}
