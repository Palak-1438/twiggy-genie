import { NextResponse } from "next/server";
import { requireAuthUser } from "@/lib/auth";
import {
  deleteChatSession,
  GeminiRateLimitError,
  GenieConfigError,
  getChatSession,
  listChatSessions,
  runGenieTurn,
} from "@/lib/genie";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(request: Request) {
  try {
    const user = requireAuthUser(request);
    const { searchParams } = new URL(request.url);
    const sessionId = searchParams.get("session_id");
    if (sessionId) {
      const session = getChatSession(user.id, sessionId);
      if (!session) {
        return NextResponse.json(
          { error: "Chat session not found.", code: "SESSION_NOT_FOUND" },
          { status: 404 }
        );
      }
      return NextResponse.json({ session });
    }
    return NextResponse.json({ sessions: listChatSessions(user.id) });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(request: Request) {
  try {
    const user = requireAuthUser(request);
    const body = (await request.json()) as {
      message?: string;
      session_id?: string;
    };
    const message = body.message?.trim();
    if (!message) {
      return NextResponse.json(
        { error: "message is required.", code: "MISSING_MESSAGE" },
        { status: 400 }
      );
    }
    const result = await runGenieTurn({
      user,
      message,
      sessionId: body.session_id,
    });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof GenieConfigError || err instanceof GeminiRateLimitError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return jsonError(err);
  }
}

export async function DELETE(request: Request) {
  try {
    const user = requireAuthUser(request);
    const { searchParams } = new URL(request.url);
    const sessionId = searchParams.get("session_id");
    if (!sessionId) {
      return NextResponse.json(
        { error: "session_id is required.", code: "MISSING_SESSION_ID" },
        { status: 400 }
      );
    }
    const deleted = deleteChatSession(user.id, sessionId);
    return NextResponse.json({ deleted });
  } catch (err) {
    return jsonError(err);
  }
}
