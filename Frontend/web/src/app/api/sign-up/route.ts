/**
 * Opening a workspace (reshape plan W3).
 *
 *   GET  /api/sign-up   { open }  - whether this server offers sign-up at all
 *   POST /api/sign-up   { inviteCode, workspace, companyName, email, password }
 *                       -> sets the session cookie, exactly as login does
 *
 * The API answers a sign-up with the same body as a login, so the same helper
 * stores the token: a company that has just typed a password is signed in, not
 * sent to a login form to type it again.
 */
import { NextResponse, type NextRequest } from "next/server";
import {
  backendDown,
  backendUrl,
  CLIENT_HEADER,
  forwardRequestHeaders,
} from "@/lib/server/backend";
import { signIn } from "@/lib/server/sign-in";

// GET /api/sign-up
export async function GET(request: NextRequest) {
  try {
    const res = await fetch(backendUrl("/auth/sign-up"), {
      headers: forwardRequestHeaders(request.headers),
      cache: "no-store",
    });
    return NextResponse.json(await res.json().catch(() => ({ open: false })), {
      status: res.status,
    });
  } catch {
    return backendDown();
  }
}

// POST /api/sign-up
export async function POST(request: NextRequest) {
  if (request.headers.get(CLIENT_HEADER) !== "pwa")
    return NextResponse.json({ code: "FORBIDDEN" }, { status: 403 });
  return signIn(request, "/auth/sign-up");
}
