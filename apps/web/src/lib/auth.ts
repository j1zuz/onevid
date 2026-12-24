import { apiKey } from "@better-auth/api-key";
import { expo } from "@better-auth/expo";
import { dash } from "@better-auth/infra";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer, deviceAuthorization, magicLink } from "better-auth/plugins";
import {
  DEFAULT_LANGUAGE,
  SUPPORTED_CODES,
  type SupportedLanguage,
} from "@/lib/languages";
import { renderMagicLinkEmail } from "../email/email";
import {
  account,
  accountRelations,
  apikey,
  deviceCode,
  session,
  sessionRelations,
  user,
  userRelations,
  verification,
} from "./auth-schema";
import { getEmailBinding, getEmailFrom } from "./cloudflare-email";
import { db } from "./db";
import { deviceSessionCookie } from "./device-session-cookie";

function parseLocaleFromMagicLinkUrl(url: string): SupportedLanguage {
  try {
    const urlObj = new URL(url);
    const callbackEncoded = urlObj.searchParams.get("callbackURL") ?? "";
    const callbackDecoded = decodeURIComponent(callbackEncoded);
    const qIndex = callbackDecoded.indexOf("?");
    if (qIndex !== -1) {
      const locale =
        new URLSearchParams(callbackDecoded.slice(qIndex + 1)).get("locale") ??
        "";
      if (SUPPORTED_CODES.includes(locale as SupportedLanguage)) {
        return locale as SupportedLanguage;
      }
    }
  } catch {
    /* ignore */
  }
  return DEFAULT_LANGUAGE;
}

export const auth = betterAuth({
  appName: "onevid",
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      account,
      accountRelations,
      apikey,
      deviceCode,
      session,
      sessionRelations,
      user,
      userRelations,
      verification,
    },
  }),
  baseURL: process.env.BASE_URL ?? "",
  trustedOrigins: [
    "https://hackw.tech",
    "https://www.hackw.tech",
    "https://onevid.hackw.tech",
    // Deep links de la app Expo (social sign-in con Google).
    "onevid://",
    "onevid://*",
    "exp+onevid://",
    "exp+onevid://*",
    ...(process.env.NODE_ENV === "development" ? ["exp://**"] : []),
  ],
  // Better Auth desactiva su limitador si NODE_ENV no es "production" al
  // cargar el módulo. El Worker no declara NODE_ENV, así que lo forzamos:
  // las reglas de /sign-in/magic-link (5/60 s) y del resto de /api/auth
  // deben existir siempre. Sigue siendo per-isolate; la regla de borde de
  // Cloudflare es la capa distribuida.
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
  },
  session: {
    // Evita consultar la tabla de sesiones en cada Server Component/navegación:
    // Better Auth guarda una copia firmada en cookie durante 5 min. Un cierre
    // de sesión remoto puede tardar hasta ese margen en reflejarse.
    cookieCache: {
      enabled: true,
      maxAge: 300,
    },
  },
  advanced: {
    ipAddress: {
      ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"],
    },
    // SSO cross-subdominio: comparte la cookie de sesión entre hackw.tech y
    // onevid.hackw.tech. Solo se activa cuando COOKIE_DOMAIN está definido
    // (producción, p.ej. ".hackw.tech"); en local (localhost) se omite para no
    // romper el login, ya que un domain fijo no matchea localhost.
    ...(process.env.COOKIE_DOMAIN
      ? {
          crossSubDomainCookies: {
            enabled: true,
            domain: process.env.COOKIE_DOMAIN,
          },
        }
      : {}),
  },
  socialProviders: {
    apple: {
      clientId: process.env.APPLE_CLIENT_ID ?? "",
      clientSecret: process.env.APPLE_CLIENT_SECRET ?? "",
    },
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    },
  },
  plugins: [
    expo(),
    apiKey(),
    bearer(),
    dash(),
    deviceAuthorization({
      verificationUri: "/device",
      expiresIn: "15m",
      interval: "5s",
      schema: {}, // workaround: better-auth marca `schema` como obligatorio bajo zod v4
    }),
    // Intercambia el Bearer de /device/token por cookie de sesión (login web/TV).
    deviceSessionCookie(),
    magicLink({
      storeToken: "hashed",
      sendMagicLink: async ({ email, url }) => {
        const locale = parseLocaleFromMagicLinkUrl(url);
        const { html, subject } = await renderMagicLinkEmail(
          url,
          email,
          locale
        );
        const from = getEmailFrom();
        const emailBinding = getEmailBinding();
        if (emailBinding) {
          await emailBinding.send({
            from,
            to: email,
            subject,
            html,
          });
          return;
        }
        // Sin binding solo puede ser desarrollo local. Escribir el enlace en
        // consola permite probar el login sin proveedor de correo; en
        // producción es un error de configuración y se falla en voz alta.
        if (process.env.NODE_ENV === "development") {
          console.info(`[onevid] magic link (dev, sin EMAIL binding): ${url}`);
          return;
        }
        throw new Error("EMAIL binding no configurado");
      },
    }),
  ],
});

export type AuthInstance = typeof auth;
