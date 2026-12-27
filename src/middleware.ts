import { NextResponse, type NextRequest } from "next/server";

function getCorsHeaders(): Record<string, string> {
  const origin = process.env.CORS_ORIGIN?.trim() || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Authorization, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID, x-eval-secret",
    "Access-Control-Expose-Headers": "Mcp-Session-Id, Content-Type",
    "Access-Control-Max-Age": "86400",
  };
}

export function middleware(request: NextRequest) {
  const corsHeaders = getCorsHeaders();

  if (request.method === "OPTIONS") {
    return new NextResponse(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  const response = NextResponse.next();
  for (const [key, value] of Object.entries(corsHeaders)) {
    response.headers.set(key, value);
  }
  return response;
}

export const config = {
  matcher: ["/api/:path*", "/mcp"],
};
