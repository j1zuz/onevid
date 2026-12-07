import { readAddonToken } from "@/lib/secret-box";
import type { OnevidAuth } from "./types";

const MAX_TOKEN_LENGTH = 4096;
// Caracteres visibles de ASCII, sin espacios: lo que cabe en una cabecera.
const TOKEN_RE = /^[\x21-\x7e]+$/;

/** Lo que el navegador sabe del token de un addon. El token no está aquí. */
export interface AddonAuthSummary {
  /** Lo que el manifest declara. Ausente si el addon no usa token. */
  auth?: { configUrl?: string; required: boolean };
  hasToken: boolean;
}

export function summarizeAddonAuth(row: {
  authToken: string | null;
  manifestAuth: OnevidAuth | null;
}): AddonAuthSummary {
  return {
    ...(row.manifestAuth && {
      auth: {
        ...(row.manifestAuth.configUrl && {
          configUrl: row.manifestAuth.configUrl,
        }),
        required: row.manifestAuth.required === true,
      },
    }),
    hasToken: readAddonToken(row.authToken) !== null,
  };
}

/**
 * Cambia la columna cifrada por el token listo para usar. Solo para código del
 * servidor: el resultado no debe llegar a un componente de cliente.
 */
export function withAddonToken<T extends { authToken: string | null }>(
  row: T
): Omit<T, "authToken"> & { token: string | null } {
  const { authToken, ...rest } = row;
  return { ...rest, token: readAddonToken(authToken) };
}

/**
 * Valida el token que pegó el usuario. `null` y el texto vacío borran el
 * token. Devuelve `undefined` si el valor no es un token válido.
 */
export function parseAddonTokenInput(value: unknown): string | null | undefined {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    return;
  }
  const token = value.trim();
  if (!token) {
    return null;
  }
  return token.length <= MAX_TOKEN_LENGTH && TOKEN_RE.test(token)
    ? token
    : undefined;
}
