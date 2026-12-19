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
      { id: "introduction", label: "Introducción" },
      { id: "getting-started", label: "Primeros pasos" },
      { id: "concepts", label: "Conceptos clave" },
    ],
  },
  {
    label: "Reproductor",
    items: [
      { id: "catalog", label: "Catálogo y búsqueda" },
      { id: "playback", label: "Reproducción y fuentes" },
      { id: "formats", label: "Formatos compatibles" },
      { id: "debrid", label: "Debrid" },
      { id: "watch-party", label: "Watch party" },
    ],
  },
  {
    label: "Funciones",
    items: [
      { id: "live-tv", label: "Live TV y EPG" },
      { id: "offline", label: "Sin conexión (PWA)" },
      { id: "profiles", label: "Perfiles y ajustes" },
    ],
  },
  {
    label: "Addons",
    items: [
      { id: "addons", label: "Addons" },
      { id: "protocol", label: "Protocolo Onevid" },
      { id: "sdk", label: "SDK de addons" },
    ],
  },
  {
    label: "Desarrollo",
    items: [
      { id: "local-development", label: "Desarrollo local" },
      { id: "architecture", label: "Arquitectura" },
      { id: "environment", label: "Variables de entorno" },
      { id: "security", label: "Seguridad y privacidad" },
      { id: "project", label: "Proyecto y enlaces" },
    ],
  },
];
