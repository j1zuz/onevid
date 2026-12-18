export interface DocsNavItem {
  id: string;
  label: string;
}

export interface DocsNavGroup {
  label: string;
  items: DocsNavItem[];
}

export const DOCS_NAV: DocsNavGroup[] = [
  {
    label: "Empezar",
    items: [
      { id: "introduccion", label: "Introducción" },
      { id: "primeros-pasos", label: "Primeros pasos" },
      { id: "conceptos", label: "Conceptos clave" },
    ],
  },
  {
    label: "Reproductor",
    items: [
      { id: "catalogo", label: "Catálogo y búsqueda" },
      { id: "reproduccion", label: "Reproducción y fuentes" },
      { id: "formatos", label: "Formatos compatibles" },
      { id: "debrid", label: "Debrid" },
      { id: "watch-party", label: "Watch party" },
    ],
  },
  {
    label: "Funciones",
    items: [
      { id: "live-tv", label: "Live TV y EPG" },
      { id: "sin-conexion", label: "Sin conexión (PWA)" },
      { id: "perfiles", label: "Perfiles y ajustes" },
    ],
  },
  {
    label: "Addons",
    items: [
      { id: "addons", label: "Addons" },
      { id: "protocolo", label: "Protocolo Onevid" },
      { id: "sdk", label: "SDK de addons" },
    ],
  },
  {
    label: "Desarrollo",
    items: [
      { id: "desarrollo-local", label: "Desarrollo local" },
      { id: "arquitectura", label: "Arquitectura" },
      { id: "entorno", label: "Variables de entorno" },
      { id: "seguridad", label: "Seguridad y privacidad" },
      { id: "proyecto", label: "Proyecto y enlaces" },
    ],
  },
];
