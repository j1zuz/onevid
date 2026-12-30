"use client";

import { Button } from "@workspace/ui/components/button";
import {
  ArrowLeftIcon,
  ChartColumnIcon,
  CheckIcon,
  ChevronRightIcon,
  DownloadIcon,
  GaugeIcon,
  GlobeIcon,
  LockIcon,
  PlusIcon,
  SettingsIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { DataCreditsTip } from "@/components/data-credits-tip";
import {
  type OneVidAddonSummary,
  SetupStepper,
} from "@/components/stepper-onevid";
import {
  FluidHoverItem,
  FluidHoverList,
} from "@/components/stream/fluid-hover-list";
import { SUPPORTED_LANGUAGES, type SupportedLanguage } from "@/lib/languages";
import type { DebridStatus } from "@/lib/debrid";
import type { OneVidFeedRow } from "@/lib/onevid-feed";
import { useTranslation } from "@/lib/onevid-i18n-context";
import { OfflineDownloadsManager } from "./offline-downloads-manager";
import { OneVidProfileAvatar } from "./onevid-profile-avatar";
import { useOneVidProfiles } from "./onevid-profile-context";
import { OneVidQualityOrder } from "./onevid-quality-order";
import { OneVidStats } from "./onevid-stats";
import { OneVidProfileManager } from "./onevid-profile-manager";
import { OneVidThemePicker } from "./onevid-theme-picker";

const NEXT_LOCALE_COOKIE = "NEXT_LOCALE";

function persistLocaleCookie(locale: SupportedLanguage) {
  const maxAge = 60 * 60 * 24 * 365;
  // biome-ignore lint/suspicious/noDocumentCookie: setting the locale cookie is intentional
  document.cookie = `${NEXT_LOCALE_COOKIE}=${locale}; path=/; max-age=${maxAge}; samesite=lax`;
}

export type SettingsView =
  | "account"
  | "profile"
  | "catalog"
  | "downloads"
  | "home"
  | "language"
  | "profiles"
  | "quality";

interface OneVidSettingsPanelProps {
  debrid: DebridStatus;
  discoverRows: OneVidFeedRow[];
  feedConfigured: boolean;
  feedRows: OneVidFeedRow[];
  initialAddons: OneVidAddonSummary[];
  /** Abre directo en una sub-vista (ej. el link "Administrar perfiles" del
   * dropdown del avatar entra derecho a "profiles" en vez de la lista). */
  initialView?: SettingsView;
  setupCompleted: boolean;
  userEmail: string;
  userName: string;
}

function SettingsRow({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      className="flex w-full items-center gap-3 rounded-md border border-transparent px-3 py-2.5 text-left transition-colors hover:bg-transparent"
      data-dpad-focusable
      onClick={onClick}
      type="button"
    >
      {icon}
      <span className="flex-1 text-sm">{label}</span>
      <ChevronRightIcon className="size-4 text-muted-foreground" />
    </button>
  );
}

function InfoRow({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5">
      <span className="text-muted-foreground text-sm">{label}</span>
      <span className="text-sm">{value}</span>
    </div>
  );
}

/**
 * Vista "Cuenta": solo muestra información (nombre, email, estado de
 * proveedores debrid / complementos). Para CONFIGURAR esas mismas cosas está
 * la vista "Catálogo" (el stepper) — separadas porque una es de lectura y la
 * otra de acción.
 */
function AccountInfoView({
  userEmail,
  userName,
}: {
  userEmail: string;
  userName: string;
}) {
  const { t: rawT } = useTranslation();
  const t = (key: string) => rawT(key as never);
  return (
    <div className="flex flex-col gap-1.5">
      <InfoRow label={t("Nombre")} value={userName} />
      <InfoRow label={t("Correo")} value={userEmail} />
    </div>
  );
}

/**
 * Vista "Administrar perfiles": lista los perfiles para elegir cuál editar
 * (igual que antes), más "Agregar perfil". El cambio rápido de perfil (con
 * flujo de PIN) vive en el dropdown del header (onevid-profile-switcher.tsx)
 * y en el gate "¿Quién está viendo?" (onevid-profile-gate.tsx), no acá.
 */
function ProfilesView() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // `?manage=<id>` (ej. llegando desde el dropdown del avatar) abre directo la
  // edición de ese perfil.
  const manageId = searchParams.get("manage");

  return (
    <OneVidProfileManager
      initialEditId={manageId}
      inline
      onOpenChange={(open) => {
        if (!open && manageId) {
          router.replace("/home/account?view=profiles");
        }
      }}
      open
    />
  );
}

function isSettingsView(value: string | null): value is SettingsView {
  return (
    value === "account" ||
    value === "catalog" ||
    value === "downloads" ||
    value === "language" ||
    value === "profile" ||
    value === "profiles" ||
    value === "quality" ||
    value === "home"
  );
}

/**
 * Panel de "Configuración": vive en la página /home/account (no en un Drawer
 * del header). "Cuenta"/"Cerrar sesión" siguen en el dropdown del avatar; acá
 * van perfiles, idioma y cuenta/catálogo — las demás configuraciones que no
 * caben en ese dropdown.
 */
export function OneVidSettingsPanel({
  debrid,
  discoverRows,
  feedConfigured,
  feedRows,
  initialAddons,
  initialView = "home",
  setupCompleted,
  userEmail,
  userName,
}: OneVidSettingsPanelProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const urlView = searchParams.get("view");
  const { language, setLanguage, t: rawT } = useTranslation();
  const t = (key: string) => rawT(key as never);
  const [view, setView] = useState<SettingsView>(initialView);

  // El dropdown del avatar enlaza a la misma página con otro `?view=`; al
  // navegar así no se remonta el panel, hay que seguir el parámetro de la URL
  // para no quedarse en la vista anterior (p. ej. "Administrar perfiles"
  // desde Cuenta cambiaba la URL pero seguía mostrando Cuenta).
  useEffect(() => {
    setView(isSettingsView(urlView) ? urlView : "home");
  }, [urlView]);

  // Mantiene la URL en sincronía con las sub-vistas locales para que los links
  // del dropdown (y atrás/adelante) siempre lleven a la vista correcta.
  const changeView = (next: SettingsView) => {
    setView(next);
    const params = new URLSearchParams(searchParams.toString());
    if (next === "home") {
      params.delete("view");
    } else {
      params.set("view", next);
    }
    if (next !== "profiles") {
      params.delete("manage");
    }
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${pathname}${query ? `?${query}` : ""}${window.location.hash}`
    );
  };

  if (view === "home") {
    return (
      <div className="flex flex-col gap-6">
        <FluidHoverList
          axis="y"
          className="flex flex-col gap-1"
          highlightClassName="rounded-md"
        >
          <FluidHoverItem index={0}>
            <SettingsRow
              icon={<UserIcon className="size-4" />}
              label={t("Cuenta")}
              onClick={() => changeView("account")}
            />
          </FluidHoverItem>
          <FluidHoverItem index={1}>
            <SettingsRow
              icon={<UsersIcon className="size-4" />}
              label={t("Perfiles")}
              onClick={() => changeView("profiles")}
            />
          </FluidHoverItem>
        </FluidHoverList>
        <OneVidThemePicker />
        {/* Créditos y enlaces legales: /home no tiene footer, así que la
            atribución obligatoria de TMDB vive también acá. */}
        <div className="border-t pt-4">
          <div className="flex items-center justify-between gap-3">
            <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
              {t("Acerca de")}
            </p>
            <DataCreditsTip />
          </div>
          <nav className="mt-2 flex items-center gap-3 text-xs">
            <Link
              className="text-muted-foreground transition-colors hover:text-foreground"
              href="/terms"
            >
              {t("Términos")}
            </Link>
            <Link
              className="text-muted-foreground transition-colors hover:text-foreground"
              href="/privacy"
            >
              {t("Privacidad")}
            </Link>
          </nav>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <Button
        className="self-start"
        data-dpad-focusable
        onClick={() => changeView("home")}
        size="sm"
        variant="outline"
      >
        <ArrowLeftIcon className="size-3.5" />
        {t("Volver")}
      </Button>

      {view === "account" && (
        <div className="flex flex-col gap-3">
          <AccountInfoView
            userEmail={userEmail}
            userName={userName}
          />
          {/* La configuración (debrid, complementos y filas del feed) vive
              dentro de Cuenta: era una sección aparte sin motivo. */}
          <div className="mt-2 flex flex-col gap-3">
            <SetupStepper
              debrid={debrid}
              discoverRows={discoverRows}
              feedConfigured={feedConfigured}
              feedRows={feedRows}
              initialAddons={initialAddons}
              setupCompleted={setupCompleted}
            />
          </div>
        </div>
      )}

      {view === "profile" && <OneVidStats />}

      {view === "catalog" && (
        <SetupStepper
          debrid={debrid}
          discoverRows={discoverRows}
          feedConfigured={feedConfigured}
          feedRows={feedRows}
          initialAddons={initialAddons}
          setupCompleted={setupCompleted}
        />
      )}

      {view === "downloads" && <OfflineDownloadsManager />}

      {view === "profiles" && <ProfilesView />}

      {view === "quality" && <OneVidQualityOrder />}

      {view === "language" && (
        <FluidHoverList
          axis="y"
          className="flex flex-col gap-1"
          highlightClassName="rounded-md"
        >
          {SUPPORTED_LANGUAGES.map((lang, index) => (
            <FluidHoverItem index={index} key={lang.code}>
              <button
                className="flex w-full items-center gap-3 rounded-md border border-transparent px-3 py-2 text-left text-sm transition-colors hover:bg-transparent"
                data-dpad-focusable
                onClick={() => {
                  setLanguage(lang.code);
                  persistLocaleCookie(lang.code);
                  // El catálogo de TMDB se resuelve en Server Components leyendo
                  // la cookie NEXT_LOCALE una sola vez por navegación; sin
                  // refresh() el texto de la UI cambia pero los posters siguen
                  // en el idioma viejo.
                  router.refresh();
                }}
                type="button"
              >
                <span className="flex-1">{lang.label}</span>
                {language === lang.code && (
                  <CheckIcon className="size-4 text-primary" />
                )}
              </button>
            </FluidHoverItem>
          ))}
        </FluidHoverList>
      )}
    </div>
  );
}
