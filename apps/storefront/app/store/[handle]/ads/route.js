import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { API_URL, VISITOR_COOKIE } from "@/lib/render";
import { apiFetch } from "@/lib/api-url";

const NONE = () => NextResponse.json({ ads: [] }, { headers: { "cache-control": "no-store" } });

/**
 * Sponsored ads for one slot on this page (the store turned them on in
 * Online Store ▸ Sponsored ads). The API asks Oyklane Ads within 300 ms;
 * anything slow or failing is just no ad. Never cached across visitors.
 */
export async function GET(request, { params }) {
  const { handle } = await params;
  const url = new URL(request.url);
  const slot = url.searchParams.get("slot") || "";
  if (!["sponsored_products", "search", "banner"].includes(slot)) return NONE();
  const jar = await cookies();
  const visitorId = jar.get(VISITOR_COOKIE)?.value || "";
  const token = jar.get("sc_customer")?.value;
  const q = new URLSearchParams({ slot, ...(url.searchParams.get("kw") && { kw: url.searchParams.get("kw").slice(0, 120) }), ...(visitorId && { v: visitorId.slice(0, 64) }) });
  try {
    const res = await apiFetch(`${API_URL}/api/storefront/${encodeURIComponent(handle)}/ads?${q}`, {
      headers: {
        ...(token && { "x-shopper-token": token }),
        "x-oy-ip": (request.headers.get("x-forwarded-for") || request.headers.get("x-real-ip") || "").split(",")[0].trim().slice(0, 64),
      },
      cache: "no-store",
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) return NONE();
    return NextResponse.json(await res.json(), { headers: { "cache-control": "no-store" } });
  } catch {
    return NONE();
  }
}
