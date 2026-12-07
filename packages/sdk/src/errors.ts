import type { OnevidError, OnevidErrorCode } from "./schemas";

/** Código HTTP de una respuesta de error completa (`{ error }`). */
export const ERROR_HTTP_STATUS: Record<OnevidErrorCode, number> = {
  AUTH_REQUIRED: 401,
  BAD_REQUEST: 400,
  DEADLINE_EXCEEDED: 504,
  INTERNAL: 500,
  MAINTENANCE: 503,
  NOT_FOUND: 404,
  PROVIDER_ERROR: 502,
  PROVIDER_TIMEOUT: 504,
  RATE_LIMITED: 429,
};

const RETRYABLE_CODES: ReadonlySet<OnevidErrorCode> = new Set([
  "DEADLINE_EXCEEDED",
  "MAINTENANCE",
  "PROVIDER_ERROR",
  "PROVIDER_TIMEOUT",
  "RATE_LIMITED",
]);

/** Valor de `retryable` cuando el error no lo dice. */
export function isRetryableCode(code: OnevidErrorCode): boolean {
  return RETRYABLE_CODES.has(code);
}

/** Un dato no cumple el protocolo: manifest, respuesta o definición de addon. */
export class OnevidProtocolError extends Error {
  readonly issues: string[];

  constructor(message: string, issues: string[] = []) {
    super(issues.length > 0 ? `${message}: ${issues.join("; ")}` : message);
    this.name = "OnevidProtocolError";
    this.issues = issues;
  }
}

export interface OnevidAddonErrorOptions {
  provider?: string;
  retryAfterMs?: number;
  retryable?: boolean;
}

/**
 * Error que lanza un handler del addon. Dentro de un pedido por lotes afecta
 * solo a su ítem; los demás ítems siguen.
 */
export class OnevidAddonError extends Error {
  readonly code: OnevidErrorCode;
  readonly provider?: string;
  readonly retryAfterMs?: number;
  readonly retryable: boolean;

  constructor(
    code: OnevidErrorCode,
    message?: string,
    options: OnevidAddonErrorOptions = {}
  ) {
    super(message ?? code);
    this.name = "OnevidAddonError";
    this.code = code;
    this.provider = options.provider;
    this.retryAfterMs = options.retryAfterMs;
    this.retryable = options.retryable ?? isRetryableCode(code);
  }

  toProtocolError(): OnevidError {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.provider !== undefined && { provider: this.provider }),
      ...(this.retryAfterMs !== undefined && {
        retryAfterMs: this.retryAfterMs,
      }),
    };
  }
}
