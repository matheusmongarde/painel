/**
 * Guarda de tamanho para uploads multipart.
 *
 * `request.formData()` bufferiza o corpo inteiro em memória antes de a rota
 * conseguir inspecionar `file.size`. Por isso o `Content-Length` declarado
 * precisa ser recusado antes do parse, e não depois.
 */

/** Folga para boundary e cabeçalhos das partes multipart, além do limite do arquivo. */
export const multipartOverheadBytes = 1024 * 1024;

/**
 * Retorna uma resposta 413 quando o corpo declarado excede `limit`, ou `null`
 * quando o corpo pode ser lido. Requisições sem `Content-Length` (chunked) não
 * permitem verificação prévia e continuam sujeitas ao limite por arquivo da rota.
 */
export function rejectOversizedBody(request: Request, limit: number): Response | null {
  const declared = request.headers.get("content-length");
  if (declared === null) return null;
  const bytes = Number(declared);
  if (!Number.isInteger(bytes) || bytes < 0) return Response.json({ error: "Upload inválido." }, { status: 400 });
  if (bytes <= limit) return null;
  return Response.json(
    { error: `Corpo do upload excede o limite de ${Math.round(limit / 1024 / 1024)} MB.` },
    { status: 413 },
  );
}
