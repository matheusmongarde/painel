/**
 * Trava de origem para rotas administrativas.
 *
 * As rotas do Painel não têm login (ver SECURITY.md), então qualquer página web
 * aberta no mesmo navegador consegue disparar POST/DELETE contra
 * http://<ip-da-lan>:3000. Requisições "simples" (text/plain, form-data) nem
 * passam por preflight, e as rotas leem o corpo mesmo com Content-Type errado:
 * um site externo cria, publica ou apaga telas sem o operador perceber.
 *
 * Regra: métodos que mudam estado só passam quando o navegador confirma que a
 * requisição é da mesma origem (Origin igual ao Host, ou Sec-Fetch-Site
 * same-origin). Clientes que não são navegador (Player, curl, scripts) não
 * mandam nenhum dos dois cabeçalhos e continuam funcionando.
 */

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export type OriginCheckInput = {
  method: string;
  host: string | null;
  origin?: string | null;
  secFetchSite?: string | null;
  forwardedProto?: string | null;
};

/** Origens aceitas para este Host: http e https (o proxy pode terminar o TLS). */
function hostMatches(origin: string, host: string): boolean {
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

/**
 * true quando a requisição muda estado e veio de outra origem.
 * Navegadores sempre mandam `Origin` em POST; `Sec-Fetch-Site` é o reforço
 * para navegadores antigos que omitem o header em alguns casos.
 */
export function isCrossSiteWrite(input: OriginCheckInput): boolean {
  if (SAFE_METHODS.has(input.method.toUpperCase())) return false;
  const site = input.secFetchSite?.toLowerCase();
  if (site === "cross-site") return true;
  if (!input.origin) return false;
  if (!input.host) return true;
  if (input.origin === "null") return true;
  return !hostMatches(input.origin, input.host);
}

/** Protocolo efetivo da requisição, para montar a origem esperada em logs/testes. */
export function expectedOrigin(host: string, forwardedProto?: string | null): string {
  const proto = forwardedProto?.split(",")[0]?.trim() || "http";
  return `${proto}://${host}`;
}
