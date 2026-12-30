-- Cumplimiento de los Términos de la API de TMDB (§1.C): el contenido de TMDB
-- no puede cachearse más de 6 meses. Estas columnas marcan cuándo se releyó
-- por última vez la metadata de una fila guardada.

ALTER TABLE "onevid_profile_saved"
  ADD COLUMN IF NOT EXISTS "metadata_refreshed_at" timestamp with time zone
  DEFAULT now() NOT NULL;

ALTER TABLE "onevid_profile_progress"
  ADD COLUMN IF NOT EXISTS "metadata_refreshed_at" timestamp with time zone
  DEFAULT now() NOT NULL;
