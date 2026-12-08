import { NextResponse } from "next/server";
import { API_URL, apiFetch } from "@/lib/api-url";
import { cookieOptions, visitorAllowed, SHOPPER_COOKIE } from "@/lib/shopper";

/**
 * Try On Me app (product page, try-on.js): passed through to the API's
 * /api/storefront/:handle/apps/try-on/…, with the shopper's address and a
 * random id for their browser (cookie oy_try) for its limits, so shoppers
 * on the same mobile network each get their own, the shopper's store
 * sign-in when there is one (past 3 pictures a day it's needed), and the
 * try-on's private code (x-try-on-token).
 *
 *   POST start              details, consent and photos → { id, token }
 *   GET  :id                how it's going
 *   POST :id/more           side and back
 *   GET  :id/picture/:view  a picture (JPEG, never cached)
 *   POST :id/delete         photos and pictures deleted now
 */
const ID = /^[a-z0-9]{10,40}$/i;
const VISITOR_COOKIE = "oy_try";
const VISITOR = /^[A-Za-z0-9_-]{16,64}$/;
const YEAR = 365 * 24 * 60 * 60;
const VIEWS = ["front", "side", "back", "closeup"];

function allowed(method, path) {
  if (method === "POST" && path.length === 1 && path[0] === "start") return true;
  if (!ID.test(path[0] || "")) return false;
  if (method === "GET") return path.length === 1 || (path.length === 3 && path[1] === "picture" && VIEWS.includes(path[2]));
  return path.length === 2 && ["more", "delete"].includes(path[1]);
}

async function forward(request, { params }, method) {
  const { handle, path = [] } = await params;
  if (!allowed(method, path)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (method === "POST" && path[0] === "start" && !visitorAllowed(request, "try-on-start", { max: 60, windowMs: 60 * 60 * 1000 })) {
    return NextResponse.json({ error: "Lots of try-ons from this connection just now. Please try again in a little while." }, { status: 429 });
  }
  const ip = (request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || "").split(",")[0].trim().slice(0, 64);
  const saved = request.cookies.get(VISITOR_COOKIE)?.value || "";
  const fresh = VISITOR.test(saved) ? null : crypto.randomUUID().replace(/-/g, "");
  const headers = { "x-oy-ip": ip, "x-oy-visitor": fresh || saved, accept: request.headers.get("accept") || "application/json" };
  const signedIn = request.cookies.get(SHOPPER_COOKIE)?.value;
  if (signedIn) headers["x-shopper-token"] = signedIn.slice(0, 2000);
  const token = request.headers.get("x-try-on-token");
  if (token) headers["x-try-on-token"] = token.slice(0, 100);
  let body;
  if (method === "POST") {
    headers["content-type"] = "application/json";
    body = await request.text();
    if (body.length > 16 * 1024 * 1024) return NextResponse.json({ error: "The photos are too large. Please use fewer or smaller photos." }, { status: 413 });
  }
  let res;
  try {
    res = await apiFetch(`${API_URL}/api/storefront/${encodeURIComponent(handle)}/apps/try-on/${path.map(encodeURIComponent).join("/")}`, { method, headers, body, cache: "no-store" });
  } catch {
    return NextResponse.json({ error: "We couldn't reach the store just now. Please try again." }, { status: 503 });
  }
  const type = res.headers.get("content-type") || "application/json";
  // Pictures of the shopper: private to this browser, never stored on the way.
  const out = new NextResponse(res.body, { status: res.status, headers: { "content-type": type, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
  if (fresh) out.cookies.set(VISITOR_COOKIE, fresh, cookieOptions(request, handle, YEAR));
  return out;
}

export async function GET(request, ctx) {
  return forward(request, ctx, "GET");
}

export async function POST(request, ctx) {
  return forward(request, ctx, "POST");
}
