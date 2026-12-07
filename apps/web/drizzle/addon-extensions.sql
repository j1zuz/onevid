-- Extensiones del protocolo Onevid para addons.
-- Las filas existentes no cambian: las columnas nuevas quedan en NULL.

-- Token Bearer del addon, cifrado (formato `v2:` de secret-box).
ALTER TABLE "one_vid_addon"
  ADD COLUMN IF NOT EXISTS "auth_token" text;

-- Bloque `auth` del manifest Onevid. NULL si el addon no usa token.
ALTER TABLE "one_vid_addon"
  ADD COLUMN IF NOT EXISTS "manifest_auth" jsonb;
ALTER TABLE "one_vid_addon" ADD COLUMN IF NOT EXISTS "manifest_checked_at" timestamp;
ALTER TABLE "one_vid_addon" ADD COLUMN IF NOT EXISTS "manifest_ttl_seconds" integer;
