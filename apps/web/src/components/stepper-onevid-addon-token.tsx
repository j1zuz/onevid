"use client";

import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { LoaderIcon } from "lucide-react";
import { useState } from "react";

interface AddonTokenFieldProps {
  addonId: string;
  /** Página del addon donde el usuario obtiene su token. */
  configUrl?: string;
  hasToken: boolean;
  onSaved: (hasToken: boolean) => void;
}

/**
 * Campo para pegar el token de un addon Onevid. El token solo sale del
 * navegador hacia el servidor: la lista de addons nunca lo trae de vuelta.
 */
export function AddonTokenField({
  addonId,
  configUrl,
  hasToken,
  onSaved,
}: AddonTokenFieldProps) {
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function save(token: string | null) {
    setSaving(true);
    setError("");
    try {
      const res = await fetch(`/api/onevid-addons/${addonId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        hasToken?: boolean;
      };
      if (!res.ok) {
        setError(data.error || "Error al guardar el token");
        return;
      }
      setValue("");
      onSaved(data.hasToken === true);
    } catch {
      setError("Error de conexión");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex gap-2">
        <Input
          aria-label="Token del complemento"
          autoComplete="off"
          className="h-8 text-xs"
          onChange={(e) => setValue(e.target.value)}
          placeholder={hasToken ? "Pega un token nuevo" : "Pega tu token"}
          type="password"
          value={value}
        />
        <Button
          className="btn-primary shrink-0"
          disabled={!value.trim() || saving}
          onClick={() => void save(value.trim())}
          size="sm"
        >
          {saving && <LoaderIcon className="size-3 animate-spin" />}
          Guardar
        </Button>
        {hasToken && (
          <Button
            className="shrink-0"
            disabled={saving}
            onClick={() => void save(null)}
            size="sm"
            variant="outline"
          >
            Quitar
          </Button>
        )}
      </div>
      {configUrl && (
        <a
          className="self-start text-[0.65rem] text-muted-foreground underline underline-offset-2 hover:text-foreground"
          href={configUrl}
          rel="noopener noreferrer"
          target="_blank"
        >
          Obtener el token
        </a>
      )}
      {error && <p className="text-destructive text-xs">{error}</p>}
    </div>
  );
}
