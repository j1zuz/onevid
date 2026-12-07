-- Protocolo Onevid para addons.
-- Las filas existentes (Stremio y legacy) no cambian: `supports_onevid` queda
-- en false y `capabilities` en NULL.

ALTER TABLE "one_vid_addon"
  ADD COLUMN IF NOT EXISTS "supports_onevid" boolean DEFAULT false NOT NULL;

ALTER TABLE "one_vid_addon"
  ADD COLUMN IF NOT EXISTS "capabilities" jsonb;
