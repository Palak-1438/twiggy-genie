import { NextResponse } from "next/server";
import { AuthError } from "./auth";
import { CommerceError } from "./commerce";

export function jsonError(err: unknown): NextResponse {
  if (err instanceof AuthError) {
    return NextResponse.json(
      { error: err.message, code: err.code },
      { status: err.status }
    );
  }
  if (err instanceof CommerceError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        ...(err.details ? { details: err.details } : {}),
      },
      { status: err.status }
    );
  }
  if (err instanceof SyntaxError) {
    return NextResponse.json(
      { error: "Invalid JSON request body.", code: "INVALID_JSON" },
      { status: 400 }
    );
  }
  const message =
    err instanceof Error ? err.message : "Internal server error";
  return NextResponse.json(
    { error: message, code: "INTERNAL_ERROR" },
    { status: 500 }
  );
}
