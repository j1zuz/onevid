"use client";

import { Button, buttonVariants } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import { Input } from "@workspace/ui/components/input";
import { cn } from "@workspace/ui/lib/utils";
import {
  ArrowLeftRightIcon,
  BoltIcon,
  LockIcon,
  LogOutIcon,
  SettingsIcon,
  UserPlusIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useState } from "react";
import { authClient } from "@/lib/auth-client";
import { useTranslation } from "@/lib/onevid-i18n-context";
import {
  clearPlaybackHandoff,
  clearPwaPageCache,
} from "@/lib/pwa-cache";
import { OneVidProfileAvatar } from "./onevid-profile-avatar";
import {
  type OneVidProfile,
  useOneVidProfiles,
} from "./onevid-profile-context";

/**
 * Único dropdown del header: cambio rápido de perfil (con flujo de PIN) +
 * Configuración/Cerrar sesión. Ya no hay un ícono de engranaje
 * aparte. "Administrar perfiles" vive en /home/account (vista "Perfiles"),
 * no acá.
 */
// Columna fija de 16px para avatares e íconos: el avatar (16px) y el SVG
// del sticker (16px) entran exacto, y los íconos de 14px se centran en la
// misma columna. Así todas las etiquetas arrancan en la misma x.
function LeadingIcon({ children }: { children: ReactNode }) {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {children}
    </span>
  );
}
export function OneVidProfileSwitcher() {
  const router = useRouter();
  const { t: rawT } = useTranslation();
  const t = (key: string, options?: Record<string, unknown>) =>
    rawT(key as never, options as never) as unknown as string;
  const {
    profiles,
    activeProfile,
    activeProfileId,
    exitProfile,
    gateEnabled,
    setActiveProfileId,
    verifyProfilePin,
  } = useOneVidProfiles();
  const [signingOut, setSigningOut] = useState(false);

  // Locked profile pending PIN verification before becoming active.
  const [pendingProfile, setPendingProfile] = useState<OneVidProfile | null>(
    null
  );
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState(false);
  const [verifying, setVerifying] = useState(false);

  const handleSignOut = useCallback(async () => {
    setSigningOut(true);
    await authClient.signOut({
      fetchOptions: {
        onSuccess: () => {
          // Sin esto, una navegación offline después del logout podría servir
          // el HTML cacheado de la cuenta anterior.
          void clearPwaPageCache();
    clearPlaybackHandoff();
          router.push("/home");
          router.refresh();
        },
        onError: () => {
          setSigningOut(false);
        },
      },
    });
  }, [router]);

  function handleExitProfile() {
    exitProfile();
    // Pages with the gate disabled (e.g. /home/account) have nowhere to show
    // it in place, so send the user to one that does.
    if (!gateEnabled) {
      router.push("/home");
    }
  }

  function selectProfile(p: OneVidProfile) {
    if (p.hasPin) {
      setPendingProfile(p);
      setPinInput("");
      setPinError(false);
      return;
    }
    setActiveProfileId(p.id);
  }

  async function confirmPin() {
    if (!pendingProfile) {
      return;
    }
    setVerifying(true);
    const ok = await verifyProfilePin(pendingProfile.id, pinInput);
    setVerifying(false);
    if (ok) {
      setActiveProfileId(pendingProfile.id);
      setPendingProfile(null);
      setPinInput("");
    } else {
      setPinError(true);
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-label={t("Perfil")}
          className={cn(
            buttonVariants({ variant: "outline", size: "icon" }),
            "onevid-glass overflow-hidden rounded-full p-0"
          )}
          data-dpad-focusable
          data-dpad-primary
        >
          {activeProfile ? (
            <OneVidProfileAvatar
              avatar={activeProfile.avatar}
              className="size-full text-xs"
              name={activeProfile.name}
            />
          ) : (
            <UserPlusIcon className="size-4" />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <div className="px-2 py-1.5 text-muted-foreground text-xs">
            {t("Cambiar de perfil")}
          </div>
          {/* Solo los OTROS perfiles: el activo ya es el que se está usando,
              no hace falta listarlo (ni su checkmark) acá. */}
          {profiles
            .filter((p) => p.id !== activeProfileId)
            .map((p) => (
              <DropdownMenuItem
                data-dpad-focusable
                key={p.id}
                onClick={() => selectProfile(p)}
              >
                <LeadingIcon>
                  <OneVidProfileAvatar
                    avatar={p.avatar}
                    className="size-4 text-[0.6rem]"
                    name={p.name}
                  />
                </LeadingIcon>
                <span className="flex-1 truncate">{p.name}</span>
                {p.hasPin && (
                  <LockIcon className="size-3 text-muted-foreground" />
                )}
              </DropdownMenuItem>
            ))}

          <DropdownMenuItem
            data-dpad-focusable
            render={<Link href="/home/account?view=profiles" />}
          >
            <LeadingIcon>
              <SettingsIcon className="size-3.5" />
            </LeadingIcon>
            {t("Administrar perfiles")}
          </DropdownMenuItem>
          <DropdownMenuItem data-dpad-focusable onClick={handleExitProfile}>
            <LeadingIcon>
              <ArrowLeftRightIcon className="size-3.5" />
            </LeadingIcon>
            {t("Salir del perfil")}
          </DropdownMenuItem>

          <DropdownMenuSeparator />

          {/* Idioma/cuenta viven en su propia página, no en un Drawer
              anidado acá: /home/account (onevid-settings-panel.tsx). */}
          <DropdownMenuItem
            data-dpad-focusable
            render={<Link href="/home/account" />}
          >
            <LeadingIcon>
              <BoltIcon className="size-3.5" />
            </LeadingIcon>
            {t("Cuenta")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            data-dpad-focusable
            disabled={signingOut}
            onClick={handleSignOut}
            variant="destructive"
          >
            <LeadingIcon>
              <LogOutIcon className="size-3.5" />
            </LeadingIcon>
            {t("Cerrar sesión")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog
        onOpenChange={(o) => {
          if (!o) {
            setPendingProfile(null);
            setPinInput("");
            setPinError(false);
          }
        }}
        open={pendingProfile !== null}
      >
        <DialogContent className="sm:max-w-xs">
          <DialogHeader>
            <DialogTitle>{t("Perfil bloqueado")}</DialogTitle>
            <DialogDescription>
              {t('Introduce el PIN de "{{name}}" para continuar.', {
                name: pendingProfile?.name,
              })}
            </DialogDescription>
          </DialogHeader>
          <Input
            autoComplete="off"
            autoFocus
            className="text-center tracking-[0.5em]"
            inputMode="numeric"
            maxLength={4}
            onChange={(e) => {
              setPinInput(e.target.value);
              setPinError(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                confirmPin();
              }
            }}
            placeholder="••••"
            type="password"
            value={pinInput}
          />
          {pinError && (
            <p className="text-destructive text-xs">{t("PIN incorrecto")}</p>
          )}
          <DialogFooter>
            <Button
              className="btn-primary"
              disabled={verifying || pinInput.length !== 4}
              onClick={confirmPin}
            >
              {t("Entrar")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
