import { NextResponse } from "next/server";
import { API_URL, apiFetch } from "@/lib/api-url";
import { visitorAllowed } from "@/lib/shopper";

/**
 * Try On Me app (product page, try-on.js): passed through to the API's
 * /api/storefront/:handle/apps/try-on/…, with the shopper's address for
 * its limits and the try-on's private code (x-try-on-token).
 *
 *   POST start              details, consent and photos → { id, token }
 *   GET  :id                how it's going
 *   POST :id/more           side and back
 *   GET  :id/picture/:view  a picture (JPEG, never cached)
 *   POST :id/delete         photos and pictures deleted now
 */
const ID = /^[a-z0-9]{10,40}$/i;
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
  if (method === "POST" && path[0] === "start" && !visitorAllowed(request, "try-on-start", { max: 10, windowMs: 60 * 60 * 1000 })) {
    return NextResponse.json({ error: "You've tried on a few things already. Please try again in an hour." }, { status: 429 });
  }
  const ip = (request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || "").split(",")[0].trim().slice(0, 64);
  const headers = { "x-oy-ip": ip, accept: request.headers.get("accept") || "application/json" };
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
  return new Response(res.body, { status: res.status, headers: { "content-type": type, "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
}

export async function GET(request, ctx) {
  return forward(request, ctx, "GET");
}

export async function POST(request, ctx) {
  return forward(request, ctx, "POST");
}
