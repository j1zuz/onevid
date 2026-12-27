import {
  ONEVID_THEME_STORAGE_KEY,
} from "@/lib/onevid-theme";

/**
 * Aplica el tema guardado en <html data-onevid-theme> antes del primer
 * pintado. Server Component a propósito: un <script> dentro de un componente
 * cliente no se ejecuta al hidratar (mismo patrón que SearchRestoreScript).
 */
export function OneVidThemeScript() {
  const script = `(()=>{try{const t=localStorage.getItem("${ONEVID_THEME_STORAGE_KEY}");document.documentElement.dataset.onevidTheme=t==="blur"?"blur":"default"}catch{document.documentElement.dataset.onevidTheme="default"}})()`;

  return <script dangerouslySetInnerHTML={{ __html: script }} />;
}
