-- Preferencias por perfil: idioma propio y orden de calidad propio.
ALTER TABLE "onevid_profile"
  ADD COLUMN IF NOT EXISTS "language" text;

ALTER TABLE "onevid_profile"
  ADD COLUMN IF NOT EXISTS "stream_quality_order" jsonb;
