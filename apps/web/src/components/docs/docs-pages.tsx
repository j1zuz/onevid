import type { ReactNode } from "react";
import { Badge } from "@workspace/ui/components/badge";
import { DataCredits } from "@/components/data-attribution";
import {
  CodeBlock,
  DocsArticle,
  DocsInternalLink,
  DocsLink,
  DocsList,
  DocsSubheading,
  DocsTable,
  InlineCode,
} from "@/components/docs/docs-ui";
import {
  FormatSupportBadge,
  type FormatSupportValue,
} from "@/components/docs/format-support-badge";
import {
  AndroidIcon,
  ChromeIcon,
  EdgeIcon,
  FirefoxIcon,
  SafariIcon,
} from "@/components/docs/platform-icons";

const FORMAT_PLATFORM_SUPPORT: Array<{
  format: string;
  detail: string;
  android: FormatSupportValue;
  chrome: FormatSupportValue;
  firefox: FormatSupportValue;
  safari: FormatSupportValue;
  edge: FormatSupportValue;
}> = [
  {
    format: "MP4 / M4V",
    detail: "H.264 + AAC",
    android: "yes",
    chrome: "yes",
    firefox: "yes",
    safari: "yes",
    edge: "yes",
  },
  {
    format: "WebM",
    detail: "VP9/AV1 + Opus",
    android: "yes",
    chrome: "yes",
    firefox: "yes",
    safari: {
      level: "partial",
      tooltip:
        "Parcial en Safari: el soporte de WebM, Opus y AV1 varía según la versión de Safari y el dispositivo.",
    },
    edge: "yes",
  },
  {
    format: "MKV",
    detail: "H.264/HEVC; MediaBunny en web",
    android: "yes",
    chrome: "partial",
    firefox: "partial",
    safari: "partial",
    edge: "partial",
  },
  {
    format: "MOV",
    detail: "H.264/HEVC; MediaBunny en web",
    android: "yes",
    chrome: "partial",
    firefox: "partial",
    safari: "partial",
    edge: "partial",
  },
  {
    format: "MPEG-TS (.ts)",
    detail: "H.264/HEVC; MediaBunny en web",
    android: "yes",
    chrome: "partial",
    firefox: "partial",
    safari: "partial",
    edge: "partial",
  },
  {
    format: "HLS (.m3u8)",
    detail: "Nativo / hls.js",
    android: "yes",
    chrome: "yes",
    firefox: "yes",
    safari: "yes",
    edge: "yes",
  },
  {
    format: "AVI, FLV, WMV, OGV",
    detail: "Según libVLC en app",
    android: {
      level: "partial",
      tooltip:
        "Parcial: la app con libVLC reproduce estos contenedores según el dispositivo.",
    },
    chrome: "no",
    firefox: "no",
    safari: "no",
    edge: "no",
  },
  {
    format: "Audio AC-3 / E-AC-3 / DTS / TrueHD",
    detail: "MediaBunny → AAC en web",
    android: "yes",
    chrome: "partial",
    firefox: "partial",
    safari: "partial",
    edge: "partial",
  },
  {
    format: "Audio MP2",
    detail: "Sin decoder en MediaBunny",
    android: "yes",
    chrome: "no",
    firefox: "no",
    safari: "no",
    edge: "no",
  },
  {
    format: "Subtítulos SRT / VTT / ASS (texto)",
    detail: "WebVTT / pistas de texto",
    android: "yes",
    chrome: "yes",
    firefox: "yes",
    safari: "yes",
    edge: "yes",
  },
  {
    format: "Subtítulos PGS / VobSub (imagen)",
    detail: "Imagen; requieren OCR en web",
    android: {
      level: "partial",
      tooltip:
        "Parcial: la app con libVLC puede mostrar subtítulos de imagen incrustados; los navegadores no los muestran sin OCR.",
    },
    chrome: "no",
    firefox: "no",
    safari: "no",
    edge: "no",
  },
];

function PlatformHeader({
  icon,
  label,
}: {
  icon: ReactNode;
  label: string;
}) {
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      {icon}
      <span>{label}</span>
    </span>
  );
}

function IntroduccionContent() {
  return (
    <>
      {/* biome-ignore lint/performance/noImgElement: captura estática local del proyecto */}
      <img
        alt="Interfaz de Onevid con el catálogo de películas y series"
        className="mb-6 aspect-video w-full rounded-xl border border-border/80 object-cover shadow-sm"
        decoding="async"
        height={1080}
        src="/docs-screenshot.webp"
        width={1920}
      />
      <DocsArticle
        badges={
          <>
            <Badge variant="outline">Web</Badge>
            <Badge variant="outline">Android</Badge>
            <Badge variant="outline">TV</Badge>
            <Badge variant="outline">PWA</Badge>
          </>
        }
        title="Introducción"
      >
      <p>
        Onevid es un reproductor de vídeo open source para web, Android y TV.
        Reúne catálogo, addons, fuentes debrid, Live TV, descargas sin conexión
        y salas para ver en grupo en una sola experiencia.
      </p>
      <p>
        Esta guía resume cómo funciona el proyecto y sirve como punto de entrada
        para usuarios, operadores y autores de addons. La especificación
        completa y la documentación técnica viven en el repositorio.
      </p>
      <DocsSubheading>Qué puedes hacer con Onevid</DocsSubheading>
      <DocsTable
        head={["Función", "Qué incluye"]}
        rows={[
          [
            "Catálogo y búsqueda",
            "Metadatos de TMDB, tendencias, Continuar viendo, catálogos de addons y buscador con soporte de enlaces magnet.",
          ],
          [
            "Reproductor",
            "Reproducción progresiva y HLS, cambio de fuente y de servidor, selector de audio, subtítulos y salto de intro.",
          ],
          [
            "Formatos compatibles",
            <DocsInternalLink key="formats" href="/docs/formats">
              MKV, MP4, WebM, MOV, TS y audio AC-3, E-AC-3, DTS y TrueHD
            </DocsInternalLink>,
          ],
          [
            "Debrid",
            "Resolución de magnets con TorBox o Real-Debrid usando tus propias keys.",
          ],
          [
            "Watch party",
            "Salas privadas de hasta 5 personas con chat y reproducción sincronizada.",
          ],
          [
            "Live TV",
            "Listas M3U y Xtream Codes con guía EPG y logos de canal.",
          ],
          [
            "Sin conexión",
            "PWA instalable y descargas OPFS para ver sin internet.",
          ],
          [
            "Perfiles",
            "Hasta 5 perfiles por cuenta, PIN, modo infantil e idioma propio.",
          ],
        ]}
        />
      </DocsArticle>
    </>
  );
}

function PrimerosPasosContent() {
  return (
    <DocsArticle title="Primeros pasos">
      <p>
        Entra a{" "}
        <DocsLink href="https://onevid.hackw.tech">
          onevid.hackw.tech
        </DocsLink>{" "}
        o abre la app en Android o TV. También puedes continuar como visitante
        para explorar el catálogo.
      </p>
      <DocsList
        items={[
          "Crea tu perfil y elige el idioma en Configuración → Perfiles.",
          "Añade tus addons en Configuración → Catálogo.",
          "Opcional: guarda una key de TorBox o Real-Debrid para resolver magnets.",
          "Explora Inicio, Descubrir, Live TV y Biblioteca; tu progreso se guarda en Continuar viendo.",
        ]}
      />
      <p>
        ¿Quieres ejecutar el proyecto en tu equipo o contribuir al código?
        Consulta{" "}
        <DocsInternalLink href="/docs/local-development">
          Desarrollo local
        </DocsInternalLink>
        .
      </p>
    </DocsArticle>
  );
}

function DesarrolloLocalContent() {
  return (
    <DocsArticle title="Desarrollo local">
      <p>
        Onevid es un monorepo gestionado con Bun. Para levantar la web en
        local:
      </p>
      <CodeBlock>{`bun install
bun dev`}</CodeBlock>
      <p>
        La web queda disponible en{" "}
        <InlineCode>http://localhost:3000</InlineCode>. Las variables de
        entorno de desarrollo se leen desde{" "}
        <InlineCode>apps/web/.env.local</InlineCode>; están detalladas en{" "}
        <DocsInternalLink href="/docs/environment">
          Variables de entorno
        </DocsInternalLink>
        .
      </p>
      <DocsTable
        head={["Comando", "Qué hace"]}
        rows={[
          [
            <InlineCode key="dev">bun dev</InlineCode>,
            "Inicia la app web en modo desarrollo.",
          ],
          [
            <InlineCode key="build">bun build</InlineCode>,
            "Compila la app web para producción.",
          ],
          [
            <InlineCode key="start">bun start</InlineCode>,
            "Sirve la compilación web de producción.",
          ],
          [
            <InlineCode key="vinext">bun --filter web dev:vinext</InlineCode>,
            "Desarrollo con vinext y Cloudflare Workers.",
          ],
          [
            <InlineCode key="email">bun --filter web email:dev</InlineCode>,
            "Previsualiza las plantillas de correo.",
          ],
        ]}
      />
    </DocsArticle>
  );
}

function ArquitecturaContent() {
  return (
    <DocsArticle title="Arquitectura">
      <p>
        El repositorio agrupa las aplicaciones y los paquetes compartidos del
        ecosistema Onevid:
      </p>
      <DocsTable
        head={["Ruta", "Qué contiene"]}
        rows={[
          [
            <InlineCode key="web">apps/web</InlineCode>,
            "App web con Next.js 16 y vinext sobre Cloudflare Workers; API, Postgres con Drizzle y PWA.",
          ],
          [
            <InlineCode key="mobile">apps/mobile</InlineCode>,
            "App Android/iOS con Expo 58, expo-router y reproducción con libVLC.",
          ],
          [
            <InlineCode key="tv">apps/tv</InlineCode>,
            "App para LG webOS.",
          ],
          [
            <InlineCode key="tizen">apps/tv-tizen</InlineCode>,
            "App para Samsung Tizen.",
          ],
          [
            <InlineCode key="ui">packages/ui</InlineCode>,
            "Componentes de interfaz compartidos con Base UI y Tailwind v4.",
          ],
          [
            <InlineCode key="sdk">packages/sdk</InlineCode>,
            <>
              SDK <InlineCode>@j1zuz/onevid-sdk</InlineCode> para escribir
              addons Onevid.
            </>,
          ],
          [
            <InlineCode key="create">
              packages/create-onevid-addon
            </InlineCode>,
            "Plantilla para crear addons con npm create onevid-addon.",
          ],
        ]}
      />
    </DocsArticle>
  );
}

function ConceptosContent() {
  return (
    <DocsArticle title="Conceptos clave">
      <DocsTable
        head={["Concepto", "Descripción"]}
        rows={[
          [
            "Catálogo",
            "Metadatos e imágenes de TMDB para películas y series, adaptados al idioma y la región del perfil.",
          ],
          [
            "Addon",
            "Extensión que aporta catálogos, fuentes, subtítulos, Live TV o eventos de telemetría.",
          ],
          [
            "Fuente",
            "Opción reproducible de un título: HTTP directo, HLS, magnet resuelto por debrid o archivo local.",
          ],
          [
            "Debrid",
            "Servicio que resuelve magnets y los convierte en enlaces directos. Onevid soporta TorBox y Real-Debrid.",
          ],
          [
            "Perfil",
            "Identidad dentro de una cuenta con preferencias propias, PIN opcional y modo infantil.",
          ],
          [
            "Superficie",
            "Pestaña principal de /home: Inicio, Descubrir, Live TV o Biblioteca.",
          ],
        ]}
      />
    </DocsArticle>
  );
}

function CatalogoContent() {
  return (
    <DocsArticle title="Catálogo y búsqueda">
      <p>
        La pantalla principal de <InlineCode>/home</InlineCode> se organiza en
        cuatro superficies: Inicio, con hero y filas de tendencias; Descubrir,
        con el catálogo de TMDB; Live TV, con canales y guía; y Biblioteca, con
        el contenido guardado por el usuario.
      </p>
      <DocsList
        items={[
          "Las filas incluyen tendencias, «Continuar viendo» y catálogos aportados por los addons instalados.",
          "El buscador del header consulta el catálogo TMDB, acepta enlaces magnet y, en Live TV, filtra canales.",
          "Los metadatos, logotipos y pósters se piden a TMDB en el idioma y la región configurados.",
          "El progreso de reproducción, favoritos, lista de guardados y perfiles se guardan en Postgres.",
        ]}
      />
    </DocsArticle>
  );
}

function ReproduccionContent() {
  return (
    <DocsArticle title="Reproducción y fuentes">
      <p>
        El reproductor admite reproducción progresiva y HLS. Al abrir un título
        consulta <InlineCode>/api/stream/sources</InlineCode> para reunir las
        fuentes disponibles de los addons y del proveedor debrid activo.
      </p>
      <DocsList
        items={[
          "El selector de medios permite cambiar de fuente y filtrar por servidor, incluida la opción «Todas las fuentes».",
          "El progreso se sincroniza con el perfil y permite retomar la reproducción o saltar al siguiente episodio.",
          "Los subtítulos pueden venir del addon, del archivo o de pistas HLS.",
          "El salto de intro usa IntroDB cuando hay datos disponibles para el episodio.",
          "Desde el reproductor también se puede crear una watch party o guardar una descarga sin conexión.",
        ]}
      />
      <DocsTable
        head={["Tipo de fuente", "Cómo funciona"]}
        rows={[
          [
            "HTTP / HLS",
            "URL entregada por un addon o proveedor; se reproduce directamente en el navegador.",
          ],
          [
            "Magnet",
            "Se reescribe al endpoint del proveedor debrid activo para obtener un enlace directo.",
          ],
          [
            "Addon con debrid propio",
            "El addon devuelve enlaces HTTP directos y no requiere una key propia en Onevid.",
          ],
          [
            "Live TV",
            "Flujo HLS de una fuente M3U o Xtream Codes con guía de programación.",
          ],
          [
            "Sin conexión",
            "Archivo guardado en OPFS y reproducido desde /offline/play sin pedir fuentes al servidor.",
          ],
        ]}
      />
    </DocsArticle>
  );
}

function FormatosContent() {
  return (
    <DocsArticle title="Formatos compatibles">
      <p>
        Onevid reproduce archivos locales, streams HTTP/HLS y fuentes de addons
        o debrid. En el navegador se usa el motor nativo cuando puede y
        MediaBunny (WebCodecs) para abrir o convertir en el propio cliente los
        formatos que el navegador no soporta. En la app móvil se usa libVLC y en
        la TV el decodificador del dispositivo.
      </p>

      <DocsSubheading>Compatibilidad por plataforma</DocsSubheading>
      <p>
        Resumen de qué formatos acepta cada cliente. La columna Android
        corresponde a la app móvil con libVLC; Chrome, Firefox, Safari y Edge
        son los navegadores web. En iPhone/iPad, Safari no dispone de
        MediaSource y se limita a los formatos nativos y HLS.
      </p>
      <DocsTable
        head={[
          "Formato",
          <PlatformHeader
            icon={<AndroidIcon className="h-5 w-auto shrink-0" />}
            key="android"
            label="Android"
          />,
          <PlatformHeader
            icon={<ChromeIcon className="h-5 w-auto shrink-0" />}
            key="chrome"
            label="Chrome"
          />,
          <PlatformHeader
            icon={<FirefoxIcon className="h-5 w-auto shrink-0" />}
            key="firefox"
            label="Firefox"
          />,
          <PlatformHeader
            icon={<SafariIcon className="h-5 w-auto shrink-0" />}
            key="safari"
            label="Safari"
          />,
          <PlatformHeader
            icon={<EdgeIcon className="h-5 w-auto shrink-0" />}
            key="edge"
            label="Edge"
          />,
        ]}
        rows={FORMAT_PLATFORM_SUPPORT.map((row) => [
          <span className="flex flex-col gap-0.5" key="format">
            <span className="font-medium text-foreground">{row.format}</span>
            <span className="text-[11px] leading-4 text-muted-foreground">
              {row.detail}
            </span>
          </span>,
          <FormatSupportBadge key="android" value={row.android} />,
          <FormatSupportBadge key="chrome" value={row.chrome} />,
          <FormatSupportBadge key="firefox" value={row.firefox} />,
          <FormatSupportBadge key="safari" value={row.safari} />,
          <FormatSupportBadge key="edge" value={row.edge} />,
        ])}
      />
      <p className="text-[13px] leading-5">
        <strong className="font-medium text-foreground">✓</strong>: se
        reproduce sin conversión de vídeo/audio (nativo, hls.js o libVLC).{" "}
        <strong className="font-medium text-foreground">●</strong>: se
        reproduce con conversión en el cliente del navegador y puede tener
        limitaciones según el dispositivo; pasa el cursor por el punto para ver
        el detalle.{" "}
        <strong className="font-medium text-foreground">—</strong>: ese cliente
        no acepta el formato.
      </p>
      <p className="text-[13px] leading-5">
        La conversión en web requiere un navegador moderno con{" "}
        <InlineCode>MediaSource</InlineCode> y <InlineCode>WebCodecs</InlineCode>{" "}
        (Chrome/Edge 94+, Firefox 130+, Safari 26+ en escritorio). En Safari de
        iPhone/iPad no hay <InlineCode>MediaSource</InlineCode>, así que solo
        reproduce los formatos nativos y HLS. MKV, MOV y TS en web funcionan con
        vídeo H.264/AVC, y con HEVC, VP9 o AV1 solo si el equipo puede
        decodificarlo; códecs como MPEG-2 o VC-1 no están soportados en la ruta
        web.
      </p>

      <DocsSubheading>Contenedores de vídeo</DocsSubheading>
      <DocsTable
        head={["Contenedor", "Extensiones", "Web / escritorio", "App móvil"]}
        rows={[
          [
            "MP4 / M4V",
            ".mp4, .m4v",
            "Nativo y reproducción progresiva",
            "libVLC",
          ],
          ["WebM", ".webm", "Nativo", "libVLC"],
          [
            "Matroska",
            ".mkv",
            "MediaBunny (remux o transcodificación en el navegador)",
            "libVLC",
          ],
          ["QuickTime", ".mov", "MediaBunny", "libVLC"],
          ["MPEG Transport Stream", ".ts", "MediaBunny", "libVLC"],
          ["HLS", ".m3u8", "hls.js / nativo", "libVLC / nativo"],
          [
            "AVI, FLV, WMV, OGV",
            "—",
            "No garantizado en web",
            "libVLC, según el dispositivo",
          ],
        ]}
      />
      <p>
        La conversión de MediaBunny ocurre en el cliente y necesita{" "}
        <InlineCode>MediaSource</InlineCode> y{" "}
        <InlineCode>WebCodecs</InlineCode>. En iPhone/iPad (Safari sin
        MediaSource) no se transcodifica en el navegador: se reproducen los
        formatos nativos y HLS, y para el resto se recomienda la app móvil.
      </p>

      <DocsSubheading>Códecs de vídeo</DocsSubheading>
      <DocsTable
        head={["Códec", "Soporte en web", "Notas"]}
        rows={[
          [
            "H.264 / AVC",
            "Nativo y passthrough",
            "El códec más compatible en todos los navegadores y equipos.",
          ],
          [
            "H.265 / HEVC",
            "Passthrough según el navegador o equipo",
            "Depende del decodificador del dispositivo; en TV y móvil suele ir por hardware.",
          ],
          [
            "VP9",
            "Nativo y passthrough",
            "Habitual en WebM y HLS.",
          ],
          [
            "AV1",
            "Nativo y passthrough",
            "Depende del decodificador del navegador o del equipo.",
          ],
          [
            "MPEG-2, MPEG-4, VC-1 y otros",
            "Transcodificación a H.264/AVC cuando el cliente puede decodificarlos",
            "En móvil y TV depende de libVLC o del decodificador nativo.",
          ],
        ]}
      />
      <p>
        El protocolo de addons puede declarar metadatos HDR: SDR, HDR10,
        HDR10+, HLG y Dolby Vision. La reproducción HDR final depende de la
        pantalla y del decodificador del dispositivo.
      </p>

      <DocsSubheading>Códecs de audio</DocsSubheading>
      <DocsTable
        head={["Códec", "Web / escritorio", "App móvil", "Notas"]}
        rows={[
          [
            "AAC (incl. HE-AAC)",
            "Nativo; salida AAC-LC al transcodificar",
            "libVLC",
            "En la ruta web se normaliza a AAC-LC de 48 kHz y estéreo.",
          ],
          ["MP3", "Nativo", "libVLC", "Compatible sin conversión."],
          ["Opus", "Nativo", "libVLC", "Compatible en WebM y HLS."],
          ["FLAC", "Nativo / MediaBunny", "libVLC", "Sin pérdida."],
          ["Vorbis", "Nativo / MediaBunny", "libVLC", "Compatible en WebM/Ogg."],
          ["PCM / WAV", "Nativo", "libVLC", "Audio sin comprimir."],
          [
            "AC-3 / Dolby Digital",
            "MediaBunny (WASM) → AAC-LC",
            "libVLC",
            "También se convierte en canales de Live TV.",
          ],
          [
            "E-AC-3 / Dolby Digital Plus (DDP)",
            "MediaBunny (WASM) → AAC-LC",
            "libVLC",
            "Incluye pistas DDP/Atmos que el navegador no decodifica.",
          ],
          [
            "DTS",
            "MediaBunny (WASM) → AAC-LC",
            "libVLC",
            "Se decodifica en el navegador sin servidor intermedio.",
          ],
          [
            "TrueHD",
            "MediaBunny (WASM) → AAC-LC",
            "libVLC",
            "También se convierte en canales de Live TV.",
          ],
          [
            "MP2 (MPEG-1 Layer II)",
            "No en web",
            "libVLC",
            "No hay decoder en MediaBunny; en web cae al reproductor nativo sin audio.",
          ],
        ]}
      />
      <p>
        Si un archivo trae varias pistas de audio, puedes cambiar de idioma
        desde el reproductor. En la ruta web de MediaBunny se reemplaza solo el
        carril de audio sin recargar el vídeo.
      </p>

      <DocsSubheading>Subtítulos</DocsSubheading>
      <DocsTable
        head={["Formato", "Soporte", "Notas"]}
        rows={[
          [
            "WebVTT (.vtt) y SRT (.srt)",
            "Sí",
            "Los SRT externos se convierten a WebVTT en el host.",
          ],
          [
            "ASS / SSA y WebVTT incrustados en MKV",
            "Sí (texto)",
            "Los subtítulos de texto se convierten a WebVTT.",
          ],
          [
            "tx3g y wvtt incrustados en MP4/MOV",
            "Sí",
            "Se extraen de forma progresiva durante la reproducción.",
          ],
          [
            "PGS y VobSub (imagen)",
            "No",
            "Son formatos de imagen que requerirían OCR; se ignoran.",
          ],
        ]}
      />

      <DocsSubheading>Plataformas y motores</DocsSubheading>
      <DocsTable
        head={["Plataforma", "Motor", "Qué implica"]}
        rows={[
          [
            "Web de escritorio",
            "Nativo + hls.js + MediaBunny (WebCodecs)",
            "Reproduce MKV, MOV, TS y audio AC-3/E-AC-3/DTS/TrueHD convirtiendo a MP4/AAC en el navegador.",
          ],
          [
            "Web en iPhone/iPad",
            "Nativo + HLS",
            "Sin transcodificación en navegador; formatos nativos y HLS.",
          ],
          [
            "Android / iOS (app)",
            "libVLC",
            "Amplia compatibilidad de contenedores y códecs según el dispositivo.",
          ],
          [
            "Smart TV (webOS / Tizen)",
            "Decodificador del televisor",
            "MKV, HEVC y AC-3 suelen reproducirse de forma nativa sin MediaBunny.",
          ],
          [
            "Descargas sin conexión",
            "MediaBunny + OPFS",
            "Se guardan como MP4 con audio AAC-LC; el vídeo se conserva si es compatible o se convierte a H.264/AVC.",
          ],
        ]}
      />
      <p>
        Onevid no usa proxy de media ni transcodificación en servidor: el vídeo
        viaja del proveedor al cliente. Si un formato no aparece en las tablas,
        depende del soporte del navegador, del decodificador del equipo o de
        libVLC en móvil.
      </p>
    </DocsArticle>
  );
}

function DebridContent() {
  return (
    <DocsArticle title="Debrid">
      <p>
        Onevid puede resolver magnets con TorBox o Real-Debrid. El usuario
        configura una o las dos keys en Configuración → Catálogo y elige cuál
        resuelve los magnets; la otra queda guardada para alternar sin volver a
        pegar el token.
      </p>
      <DocsTable
        head={["", "TorBox", "Real-Debrid"]}
        rows={[
          ["Key", "torbox.app/settings", "real-debrid.com/apitoken"],
          [
            "Endpoint interno",
            <InlineCode key="tb">/api/torbox/resolve</InlineCode>,
            <InlineCode key="rd">/api/real-debrid/resolve</InlineCode>,
          ],
          [
            "Resolución",
            "createtorrent → mylist → requestdl",
            "addMagnet → selectFiles → torrents/info → unrestrict/link",
          ],
          [
            "Almacenamiento",
            "Key cifrada con AES-256-GCM",
            "Key cifrada con AES-256-GCM y cuenta Premium",
          ],
        ]}
      />
      <p>
        La configuración de debrid es opcional: si todos los addons entregan
        enlaces directos, no hace falta ninguna key. Cuando el proveedor activo
        no tiene key, Onevid cae al que sí la tenga.
      </p>
    </DocsArticle>
  );
}

function WatchPartyContent() {
  return (
    <DocsArticle title="Watch party">
      <p>
        Las salas privadas permiten ver el mismo contenido sincronizado y
        hablar por chat. El límite es de 5 personas por sala.
      </p>
      <DocsList
        items={[
          "El anfitrión crea la sala desde el reproductor con «Ver juntos» y comparte el enlace /watch/<roomId>.",
          "El host controla play, pausa, búsqueda y velocidad; los invitados corrigen su posición con un heartbeat cada 5 segundos.",
          "El chat usa Stream Chat y la sala es efímera: no se guarda historial.",
          "Si el host sale, el host pasa automáticamente a otro miembro; al terminar o salir el último miembro se borran el canal y la sala.",
          "El vídeo nunca pasa por Stream: cada cliente resuelve su propia fuente.",
        ]}
      />
      <p>
        Requiere las credenciales <InlineCode>STREAM_API_KEY</InlineCode> y{" "}
        <InlineCode>STREAM_API_SECRET</InlineCode>.
      </p>
    </DocsArticle>
  );
}

function LiveTvContent() {
  return (
    <DocsArticle title="Live TV y EPG">
      <p>
        Live TV acepta fuentes M3U extendidas y servidores Xtream Codes por
        cuenta, con guía EPG XMLTV o la guía automática de Xtream. Todas las
        URLs de origen, redirección, reproducción, carátulas y guía deben usar
        HTTPS.
      </p>
      <DocsTable
        head={["Límite", "Valor"]}
        rows={[
          ["Fuentes por cuenta", "10"],
          ["Canales por fuente", "5 000"],
          ["Tamaño máximo de playlist M3U", "1 MiB"],
          ["Tamaño máximo de XMLTV", "8 MiB"],
          ["Ventana de guía por lote", "6 horas (hasta 12 canales)"],
          ["Redirecciones", "Máximo 3, validadas de nuevo en cada salto"],
        ]}
      />
      <p>
        El backend valida las URLs contra DNS público y fija la IP validada en
        cada conexión. Si un canal usa audio AC-3, E-AC-3, DTS o TrueHD que el
        navegador no soporta, el reproductor lo recodifica a AAC con MediaBunny
        sin proxy de media.
      </p>
    </DocsArticle>
  );
}

function SinConexionContent() {
  return (
    <DocsArticle title="Sin conexión (PWA)">
      <p>
        La web funciona como PWA instalable y puede abrirse sin internet. El
        service worker cachea el shell de la app y las páginas visitadas; las
        descargas se guardan en OPFS desde el reproductor y se administran en
        Configuración → Descargas sin conexión.
      </p>
      <DocsTable
        head={["Recurso", "Estrategia"]}
        rows={[
          [
            "Navegaciones",
            "Network-first con timeout de 4,5 s → caché → /offline",
          ],
          [
            "Estáticos (_next/static, scripts, estilos, fuentes)",
            "Cache-first con revalidación en segundo plano",
          ],
          [
            "Imágenes remotas de pósters TMDB",
            "Cache-first, tope de 160 entradas",
          ],
          [
            "/api/*, /ingest/*, _next/image y respuestas Range",
            "Nunca se cachean",
          ],
        ]}
      />
      <p>
        <InlineCode>/offline</InlineCode> lista las descargas y{" "}
        <InlineCode>/offline/play?key=…</InlineCode> reproduce el archivo
        guardado con un blob URL. Las descargas pertenecen al dispositivo, no a
        la cuenta.
      </p>
    </DocsArticle>
  );
}

function PerfilesContent() {
  return (
    <DocsArticle title="Perfiles y ajustes">
      <p>
        Una cuenta puede tener varios perfiles (hasta 5), cada uno con su
        nombre, avatar, idioma, PIN opcional y modo infantil. El PIN se valida
        en el servidor mediante un token firmado con HMAC-SHA256 guardado en
        una cookie HttpOnly.
      </p>
      <DocsList
        items={[
          "Configuración vive en /home/account y cubre cuenta, catálogo, perfiles, idioma, calidad, descargas sin conexión e inicio.",
          "El idioma se guarda en la cookie NEXT_LOCALE y se aplica a la interfaz y a los metadatos de TMDB.",
          "La autenticación usa Better Auth con sesiones para web y apps nativas.",
          "El modo infantil filtra el catálogo y las acciones disponibles para el perfil.",
        ]}
      />
    </DocsArticle>
  );
}

function AddonsContent() {
  return (
    <DocsArticle title="Addons">
      <p>
        Los addons amplían el catálogo, las fuentes, los subtítulos, Live TV y
        la telemetría opcional. Onevid es compatible con tres protocolos:
      </p>
      <DocsTable
        head={["Protocolo", "Características"]}
        rows={[
          [
            "Onevid",
            "Protocolo nativo tipado: manifiesto en /v1/manifest, lotes, NDJSON, plazos y errores estructurados.",
          ],
          [
            "Stremio",
            "Compatible con addons existentes del ecosistema Stremio.",
          ],
          [
            "Legacy",
            "Protocolo propio anterior (GET /manifest y GET /streams) que sigue funcionando sin cambios.",
          ],
        ]}
      />
      <p>
        Los addons se instalan desde la interfaz con su URL y, si lo requieren,
        un token Bearer. Los tokens se guardan cifrados y se envían por
        cabecera, nunca en la URL.
      </p>
    </DocsArticle>
  );
}

function ProtocoloContent() {
  return (
    <DocsArticle title="Protocolo Onevid">
      <p>
        El contrato completo está en{" "}
        <InlineCode>docs/onevid-protocol.md</InlineCode>. El transporte exige
        HTTPS, JSON o NDJSON, rutas versionadas bajo{" "}
        <InlineCode>/v1/</InlineCode> y autenticación por cabecera.
      </p>
      <DocsTable
        head={["Método", "Ruta", "Auth", "Uso"]}
        rows={[
          [
            "GET",
            <InlineCode key="manifest">/v1/manifest</InlineCode>,
            "No",
            "Identidad y capacidades del addon",
          ],
          [
            "POST",
            <InlineCode key="streams">/v1/streams</InlineCode>,
            "Opcional",
            "Fuentes por lote y streaming NDJSON",
          ],
          [
            "GET",
            <InlineCode key="catalog">/v1/catalog/{"{type}/{id}"}</InlineCode>,
            "Opcional",
            "Catálogo paginado",
          ],
          [
            "POST",
            <InlineCode key="subtitles">/v1/subtitles</InlineCode>,
            "Opcional",
            "Pistas de subtítulos por lote",
          ],
          [
            "POST",
            <InlineCode key="channels">/v1/live/channels</InlineCode>,
            "Opcional",
            "Canales de Live TV",
          ],
          [
            "POST",
            <InlineCode key="epg">/v1/live/epg</InlineCode>,
            "Opcional",
            "Guía de programación",
          ],
          [
            "POST",
            <InlineCode key="events">/v1/events</InlineCode>,
            "Opcional",
            "Telemetría opt-in del addon",
          ],
        ]}
      />
      <p>
        Principios del protocolo: los datos son tipados o se omiten, el cliente
        no parsea texto de presentación, los secretos nunca van en la URL y
        todo campo desconocido se ignora para permitir evolución sin romper
        clientes antiguos.
      </p>
    </DocsArticle>
  );
}

function SdkContent() {
  return (
    <DocsArticle title="SDK de addons">
      <p>
        Con <InlineCode>@j1zuz/onevid-sdk</InlineCode> escribes un addon con
        datos tipados: el SDK pone las rutas, la validación, los lotes y los
        errores, y tú implementas los handlers. El paquete es solo ESM y
        necesita <InlineCode>zod</InlineCode> 3.25 o superior.
      </p>
      <DocsTable
        head={["Import", "Contenido"]}
        rows={[
          [
            <InlineCode key="server">@j1zuz/onevid-sdk/server</InlineCode>,
            "createAddon, OnevidAddonError y tipos de handlers.",
          ],
          [
            <InlineCode key="testing">@j1zuz/onevid-sdk/testing</InlineCode>,
            "runConformance, formatReport y el comando onevid-check.",
          ],
          [
            <InlineCode key="root">@j1zuz/onevid-sdk</InlineCode>,
            "Tipos, esquemas zod, parsers y listas de valores.",
          ],
          [
            <InlineCode key="client">@j1zuz/onevid-sdk/client</InlineCode>,
            "createClient y OnevidRequestError para hosts.",
          ],
        ]}
      />
      <CodeBlock>{`npm create onevid-addon hello-onevid
cd hello-onevid
npm install
npm run dev`}</CodeBlock>
      <p>
        La guía paso a paso está en{" "}
        <DocsLink href="https://github.com/j1zuz/onevid/blob/main/docs/sdk/inicio-rapido.md">
          docs/sdk/inicio-rapido.md
        </DocsLink>{" "}
        y la referencia de cada handler en{" "}
        <DocsLink href="https://github.com/j1zuz/onevid/blob/main/docs/sdk/referencia.md">
          docs/sdk/referencia.md
        </DocsLink>
        .
      </p>
    </DocsArticle>
  );
}

function EntornoContent() {
  return (
    <DocsArticle title="Variables de entorno">
      <p>
        La web lee variables de entorno desde{" "}
        <InlineCode>apps/web/.env.local</InlineCode> en desarrollo y desde los
        secrets del Worker en producción.
      </p>
      <DocsTable
        head={["Variable", "Uso"]}
        rows={[
          [
            <InlineCode key="db">DATABASE_URL</InlineCode>,
            "Postgres compartida; en Workers se usa el binding HYPERDRIVE.",
          ],
          [
            <InlineCode key="auth">
              BETTER_AUTH_SECRET / AUTH_SECRET
            </InlineCode>,
            "Firma de sesiones y tokens de Better Auth.",
          ],
          [
            <InlineCode key="base">BASE_URL</InlineCode>,
            "URL pública de la app, por ejemplo https://onevid.hackw.tech.",
          ],
          [
            <InlineCode key="secret">ONEVID_SECRET_KEY</InlineCode>,
            "Clave maestra para cifrar keys de debrid y tokens de addons.",
          ],
          [
            <InlineCode key="tmdb">TMDB_APP_READ_TOKEN</InlineCode>,
            "Token de lectura de la API de TMDB.",
          ],
          [
            <InlineCode key="stream">
              STREAM_API_KEY / STREAM_API_SECRET
            </InlineCode>,
            "Credenciales de Stream Chat para watch party.",
          ],
          [
            <InlineCode key="email">RESEND_FROM / EMAIL_FROM</InlineCode>,
            "Remitente de los correos transaccionales.",
          ],
          [
            <InlineCode key="oauth">GOOGLE_* / APPLE_*</InlineCode>,
            "Client ID y secret de los proveedores OAuth opcionales.",
          ],
          [
            <InlineCode key="posthog">NEXT_PUBLIC_POSTHOG_TOKEN</InlineCode>,
            "Token de analítica de producto con PostHog.",
          ],
          [
            <InlineCode key="hyperdrive">CF_HYPERDRIVE_DEV_URL</InlineCode>,
            "Conexión local opcional de Hyperdrive en desarrollo.",
          ],
        ]}
      />
    </DocsArticle>
  );
}

function SeguridadContent() {
  return (
    <DocsArticle title="Seguridad y privacidad">
      <p>
        Resumen de controles activos; el detalle técnico está en{" "}
        <InlineCode>docs/security-hardening.md</InlineCode>.
      </p>
      <DocsTable
        head={["Área", "Control"]}
        rows={[
          [
            "Keys de debrid y addons",
            "Cifradas con AES-256-GCM; nunca se guardan en claro.",
          ],
          [
            "PIN de perfil",
            "Token HMAC-SHA256 en cookie HttpOnly, SameSite=Lax, 30 días, exigido en el servidor.",
          ],
          [
            "Rate limiting",
            "Limitador distribuido en Postgres (rate_limit_bucket) y límites por IP y cuenta.",
          ],
          [
            "Live TV",
            "Solo HTTPS, DNS público fijado por conexión, límites de tamaño y redirecciones acotadas.",
          ],
          [
            "Imágenes",
            "safeImageUrl solo acepta HTTPS y assets locales conocidos.",
          ],
          [
            "Addons",
            "Tokens Bearer cifrados y enviados por cabecera, nunca en paths ni query strings.",
          ],
          [
            "Cookies",
            "Banner de consentimiento con opt-in u opt-out de PostHog.",
          ],
        ]}
      />
    </DocsArticle>
  );
}

function ProyectoContent() {
  return (
    <DocsArticle title="Proyecto y enlaces">
      <p>
        Onevid es un proyecto open source bajo licencia Apache-2.0. El código,
        las guías y la especificación del protocolo están en el repositorio.
      </p>
      <DocsTable
        head={["Recurso", "Dónde encontrarlo"]}
        rows={[
          [
            "Repositorio",
            <DocsLink key="gh" href="https://github.com/j1zuz/onevid">
              github.com/j1zuz/onevid
            </DocsLink>,
          ],
          [
            "Documentación ampliada",
            <DocsLink key="dw" href="https://deepwiki.com/j1zuz/onevid">
              deepwiki.com/j1zuz/onevid
            </DocsLink>,
          ],
          [
            "App web",
            <DocsLink key="web" href="https://onevid.hackw.tech">
              onevid.hackw.tech
            </DocsLink>,
          ],
          [
            "Android",
            <DocsLink
              key="play"
              href="https://play.google.com/store/apps/details?id=tech.hackw.onevid"
            >
              Google Play
            </DocsLink>,
          ],
          [
            "Protocolo de addons",
            <DocsLink
              key="proto"
              href="https://github.com/j1zuz/onevid/blob/main/docs/onevid-protocol.md"
            >
              docs/onevid-protocol.md
            </DocsLink>,
          ],
          [
            "Hardening de seguridad",
            <DocsLink
              key="sec"
              href="https://github.com/j1zuz/onevid/blob/main/docs/security-hardening.md"
            >
              docs/security-hardening.md
            </DocsLink>,
          ],
        ]}
      />
      <h3>Créditos y atribución</h3>
      <DataCredits />
      <p>
        Condiciones del servicio: <DocsLink href="/terms">Términos</DocsLink> ·{" "}
        <DocsLink href="/privacy">Privacidad</DocsLink>.
      </p>
    </DocsArticle>
  );
}

export const DOCS_PAGES = {
  introduction: {
    title: "Introducción",
    description:
      "Guía de Onevid: catálogo, reproductor, debrid, Live TV, PWA sin conexión, addons, protocolo y SDK.",
    Content: IntroduccionContent,
  },
  "getting-started": {
    title: "Primeros pasos",
    description: "Cómo empezar a usar Onevid en web, Android y TV.",
    Content: PrimerosPasosContent,
  },
  "local-development": {
    title: "Desarrollo local",
    description:
      "Cómo ejecutar Onevid en tu equipo, comandos útiles y entorno local.",
    Content: DesarrolloLocalContent,
  },
  architecture: {
    title: "Arquitectura",
    description: "Apps y paquetes que forman el monorepo de Onevid.",
    Content: ArquitecturaContent,
  },
  concepts: {
    title: "Conceptos clave",
    description:
      "Glosario de catálogo, addons, fuentes, debrid, perfiles y superficies.",
    Content: ConceptosContent,
  },
  catalog: {
    title: "Catálogo y búsqueda",
    description: "Catálogo TMDB, superficies de /home y búsqueda.",
    Content: CatalogoContent,
  },
  playback: {
    title: "Reproducción y fuentes",
    description:
      "Reproductor web, tipos de fuentes, subtítulos y progreso.",
    Content: ReproduccionContent,
  },
  formats: {
    title: "Formatos compatibles",
    description:
      "Contenedores, códecs de vídeo y audio, subtítulos y plataformas soportadas por Onevid.",
    Content: FormatosContent,
  },
  debrid: {
    title: "Debrid",
    description:
      "Configuración y diferencias entre TorBox y Real-Debrid.",
    Content: DebridContent,
  },
  "watch-party": {
    title: "Watch party",
    description:
      "Salas privadas sincronizadas con chat y límite de 5 personas.",
    Content: WatchPartyContent,
  },
  "live-tv": {
    title: "Live TV y EPG",
    description:
      "Fuentes M3U y Xtream Codes, EPG y límites de Live TV.",
    Content: LiveTvContent,
  },
  offline: {
    title: "Sin conexión (PWA)",
    description:
      "PWA instalable, service worker y descargas OPFS sin red.",
    Content: SinConexionContent,
  },
  profiles: {
    title: "Perfiles y ajustes",
    description: "Perfiles, PIN, modo infantil y ajustes de la cuenta.",
    Content: PerfilesContent,
  },
  addons: {
    title: "Addons",
    description: "Protocolos y funcionamiento de los addons de Onevid.",
    Content: AddonsContent,
  },
  protocol: {
    title: "Protocolo Onevid",
    description:
      "Endpoints y principios del protocolo de addons Onevid.",
    Content: ProtocoloContent,
  },
  sdk: {
    title: "SDK de addons",
    description: "Paquete @j1zuz/onevid-sdk y creación de addons.",
    Content: SdkContent,
  },
  environment: {
    title: "Variables de entorno",
    description:
      "Variables de entorno para desarrollo y producción.",
    Content: EntornoContent,
  },
  security: {
    title: "Seguridad y privacidad",
    description:
      "Controles de seguridad, cifrado, PIN y rate limiting.",
    Content: SeguridadContent,
  },
  project: {
    title: "Proyecto y enlaces",
    description: "Repositorio, enlaces y documentación ampliada.",
    Content: ProyectoContent,
  },
} as const;

export type DocsSlug = keyof typeof DOCS_PAGES;

export const DOCS_SLUGS = Object.keys(DOCS_PAGES) as DocsSlug[];

// Rutas antiguas en español: se redirigen a las rutas canónicas en inglés.
export const DOCS_LEGACY_SLUGS = {
  introduccion: "introduction",
  "primeros-pasos": "getting-started",
  "desarrollo-local": "local-development",
  arquitectura: "architecture",
  conceptos: "concepts",
  catalogo: "catalog",
  reproduccion: "playback",
  formatos: "formats",
  "sin-conexion": "offline",
  perfiles: "profiles",
  protocolo: "protocol",
  entorno: "environment",
  seguridad: "security",
  proyecto: "project",
} as const satisfies Record<string, DocsSlug>;
