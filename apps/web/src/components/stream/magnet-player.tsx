"use client";

import { useCallback, useState } from "react";
import {
  MagnetConsentGate,
  type MagnetGateError,
} from "@/components/stream/magnet-consent-gate";
import { StreamOnevid } from "@/components/stream/stream-onevid";

/**
 * Magnet pegado en el buscador: junta la puerta de consentimiento con el
 * reproductor. El cartel de consentimiento se mantiene encima con un spinner
 * hasta que el player tiene imagen (o falla), para no dejar la pantalla negra
 * mientras se resuelve el torrent en el debrid.
 */
export function MagnetPlayer({
  contentId,
  displayName,
  error,
  probeUrl,
  resolveUrl,
}: {
  contentId: string;
  displayName: string;
  error?: MagnetGateError | null;
  /** Mismo endpoint que `resolveUrl`, en modo JSON (`redirect=0`). */
  probeUrl: string;
  /** Endpoint de debrid que resuelve el magnet. */
  resolveUrl: string;
}) {
  const [confirmed, setConfirmed] = useState(false);
  const [ready, setReady] = useState(false);
  const [probing, setProbing] = useState(false);
  const [fileName, setFileName] = useState<string | undefined>(undefined);
  const handleReady = useCallback(() => setReady(true), []);
  const showGate = !confirmed || (!ready && !error);

  /**
   * Antes de montar el player se le pregunta al debrid el nombre real del
   * archivo. La URL de reproducción es nuestro endpoint `/api/…/resolve`, que
   * no tiene extensión: sin el nombre, el reproductor no reconoce el formato y
   * manda el magnet a transcodificar en el navegador aunque sea mp4/H.264
   * (arranque lento y, sin WebCodecs, fallo directo). Si la consulta falla se
   * monta igual que antes y el player decide con la URL.
   */
  const confirm = useCallback(async () => {
    setProbing(true);
    try {
      const res = await fetch(probeUrl, {
        headers: { accept: "application/json" },
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          fileName?: unknown;
        } | null;
        if (typeof data?.fileName === "string" && data.fileName.trim()) {
          setFileName(data.fileName.trim());
        }
      }
    } catch {
      /* sin nombre: el player decide con la URL, como antes */
    } finally {
      setProbing(false);
      setConfirmed(true);
    }
  }, [probeUrl]);

  return (
    <>
      {confirmed && !error ? (
        <StreamOnevid
          contentId={contentId}
          contentTitle={displayName}
          contentType="movie"
          directSource={{
            addonId: "magnet",
            addonName: "Magnet link",
            fileName,
            sourceIndex: 0,
            title: displayName,
            url: resolveUrl,
          }}
          key={resolveUrl}
          onReady={handleReady}
          rawId={contentId}
        />
      ) : null}
      {showGate ? (
        <MagnetConsentGate
          error={error}
          loading={probing || (confirmed && !error)}
          onConfirm={confirm}
          title={displayName}
        />
      ) : null}
    </>
  );
}
