import { NextResponse, type NextRequest } from "next/server";
import { isCrossSiteWrite } from "@/lib/request-origin";

/**
 * Recusa escrita vinda de outra origem nas rotas /api.
 * Sem isso, qualquer site aberto no navegador do operador consegue criar,
 * publicar ou apagar telas via POST "simples" (text/plain/form-data), que não
 * passa por preflight. Ver lib/request-origin.ts.
 */
export function proxy(request: NextRequest) {
  const crossSite = isCrossSiteWrite({
    method: request.method,
    host: request.headers.get("host"),
    origin: request.headers.get("origin"),
    secFetchSite: request.headers.get("sec-fetch-site"),
    forwardedProto: request.headers.get("x-forwarded-proto"),
  });
  if (crossSite) {
    return NextResponse.json(
      { error: "Requisição de outra origem recusada." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
