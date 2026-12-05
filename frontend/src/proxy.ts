import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  if (host.startsWith("aqua.") && !request.nextUrl.pathname.startsWith("/aqua-live")) {
    const url = request.nextUrl.clone();
    url.pathname = `/aqua-live${url.pathname}`;
    const headers = new Headers(request.headers);
    headers.set("x-aqua-subdomain", "1");
    return NextResponse.rewrite(url, { request: { headers } });
  }
  return NextResponse.next();
}

export const config = {
  matcher: "/:path*",
};

