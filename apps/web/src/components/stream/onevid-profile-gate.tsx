"use client";

import { Button } from "@workspace/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@workspace/ui/components/dialog";
import { Input } from "@workspace/ui/components/input";
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@workspace/ui/components/input-otp";
import { Label } from "@workspace/ui/components/label";
import { REGEXP_ONLY_DIGITS } from "input-otp";
import { Loader, LockIcon } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "@/lib/onevid-i18n-context";
import { OneVidProfileAvatar } from "./onevid-profile-avatar";
import {
  type OneVidProfile,
  useOneVidProfiles,
} from "./onevid-profile-context";

/**
 * Full-screen "¿Quién está viendo?" gate, rendered by OneVidProfileProvider
 * in place of its children whenever the active profile is locked and hasn't
 * been PIN-verified in this browser session yet.
 *
 * Si el usuario olvidó el PIN, el propio diálogo ofrece "¿Olvidaste tu PIN?":
 * manda un código al correo de la cuenta y lo pide en dos pasos —primero el
 * código y, solo cuando es válido, el PIN nuevo— como "Editar PIN" de Netflix.
 * Administrar los perfiles ya no vive aquí: está en el menú del avatar y en
 * /home/account.
 */
export function OneVidProfileGate() {
  const { t: rawT } = useTranslation();
  const t = (key: string, options?: Record<string, unknown>) =>
    rawT(key as never, options as never) as unknown as string;
  const {
    profiles,
    setActiveProfileId,
    verifyProfilePin,
    requestProfilePinReset,
    verifyProfilePinResetCode,
    confirmProfilePinReset,
  } = useOneVidProfiles();
  const [pendingProfile, setPendingProfile] = useState<OneVidProfile | null>(
    null
  );
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState(false);
  const [verifying, setVerifying] = useState(false);
  // Flujo "¿Olvidaste tu PIN?": paso "code" (OTP del correo) → "pin" (PIN nuevo).
  const [resetStep, setResetStep] = useState<"idle" | "code" | "pin">("idle");
  const [resetCode, setResetCode] = useState("");
  const [newPin, setNewPin] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  // En desarrollo no hay proveedor de correo: la API devuelve el código y lo
  // mostramos en el diálogo para poder completar el flujo.
  const [devCode, setDevCode] = useState<string | null>(null);
  const newPinId = useId();

  function resetDialog() {
    setPendingProfile(null);
    setPinInput("");
    setPinError(false);
    setResetStep("idle");
    setResetCode("");
    setNewPin("");
    setResetBusy(false);
    setResetError(null);
    setDevCode(null);
  }

  function pinResetError(error: string | undefined, status?: number): string {
    if (status === 429) {
      return t("Demasiadas solicitudes. Inténtalo más tarde.");
    }
    switch (error) {
      case "code_invalid":
        return t("Código incorrecto o expirado");
      case "no_email":
        return t("Tu cuenta no tiene correo");
      case "email_failed":
        return t("No se pudo enviar el correo");
      case "no_pin":
        return t("Este perfil no tiene PIN");
      default:
        return t("Ocurrió un error");
    }
  }

  function selectProfile(p: OneVidProfile) {
    if (p.hasPin) {
      setPendingProfile(p);
      setPinInput("");
      setPinError(false);
      setResetStep("idle");
      setResetCode("");
      setNewPin("");
      setResetError(null);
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
      resetDialog();
    } else {
      setPinError(true);
    }
  }

  async function requestReset() {
    if (!pendingProfile) {
      return;
    }
    setResetBusy(true);
    const result = await requestProfilePinReset(pendingProfile.id);
    setResetBusy(false);
    if (result.ok) {
      setResetStep("code");
      setResetCode("");
      setResetError(null);
      setDevCode(result.devCode ?? null);
    } else {
      setResetError(pinResetError(result.error, result.status));
    }
  }

  // Al completar los 6 dígitos se comprueba el código sin consumirlo: así el
  // campo del PIN nuevo no aparece hasta que el código sea válido.
  async function verifyResetCode(code: string) {
    if (!pendingProfile || resetBusy) {
      return;
    }
    setResetBusy(true);
    const result = await verifyProfilePinResetCode(pendingProfile.id, code);
    setResetBusy(false);
    if (result.ok) {
      setResetStep("pin");
      setResetError(null);
    } else {
      setResetCode("");
      setResetError(pinResetError(result.error, result.status));
    }
  }

  async function saveNewPin() {
    if (!pendingProfile) {
      return;
    }
    setResetBusy(true);
    const result = await confirmProfilePinReset(
      pendingProfile.id,
      resetCode,
      newPin
    );
    setResetBusy(false);
    if (result.ok) {
      // La respuesta ya dejó el token firmado del perfil: solo falta marcar la
      // elección en la UI y entrar.
      const id = pendingProfile.id;
      resetDialog();
      setActiveProfileId(id);
    } else {
      // Código caducado o ya usado: se vuelve a pedirlo.
      setResetStep("code");
      setResetCode("");
      setNewPin("");
      setResetError(pinResetError(result.error, result.status));
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-10 bg-background px-6">
      <div className="flex flex-col items-center gap-4">
        <h1 className="font-semibold text-2xl">{t("¿Quién está viendo?")}</h1>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-8">
        {profiles.map((p) => (
          <button
            className="flex flex-col items-center gap-2"
            data-dpad-focusable
            key={p.id}
            onClick={() => selectProfile(p)}
            type="button"
          >
            <span className="relative inline-flex">
              <OneVidProfileAvatar
                avatar={p.avatar}
                className="size-24 text-lg"
                name={p.name}
              />
            </span>
            <span className="flex items-center gap-1 text-sm">
              {p.name}
              {p.hasPin && (
                <LockIcon className="size-3 text-muted-foreground" />
              )}
            </span>
          </button>
        ))}
      </div>

      <Dialog
        onOpenChange={(o) => {
          if (!o) {
            resetDialog();
          }
        }}
        open={pendingProfile !== null}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {resetStep === "idle"
                ? t("Perfil bloqueado")
                : t("Restablecer PIN")}
            </DialogTitle>
            <DialogDescription>
              {resetStep === "code"
                ? t(
                    "Te enviamos un código al correo de tu cuenta."
                  )
                : resetStep === "pin"
                  ? t("Código verificado. Elige tu PIN nuevo.")
                  : t('Introduce el PIN de "{{name}}" para continuar.', {
                      name: pendingProfile?.name,
                    })}
            </DialogDescription>
          </DialogHeader>

          {resetStep === "code" ? (
            <>
              <div className="flex flex-col items-center gap-2">
                <InputOTP
                  autoFocus
                  disabled={resetBusy}
                  maxLength={6}
                  onChange={(value) => {
                    setResetCode(value);
                    setResetError(null);
                    if (value.length === 6) {
                      void verifyResetCode(value);
                    }
                  }}
                  pattern={REGEXP_ONLY_DIGITS}
                  value={resetCode}
                >
                  <InputOTPGroup>
                    {Array.from({ length: 6 }).map((_, i) => (
                      <InputOTPSlot
                        className="size-10 text-base"
                        index={i}
                        key={`code-${i.toString()}`}
                      />
                    ))}
                  </InputOTPGroup>
                </InputOTP>
                {resetBusy && (
                  <span className="flex items-center gap-2 text-muted-foreground text-xs">
                    <Loader className="size-3.5 animate-spin" />
                    {t("Comprobando código...")}
                  </span>
                )}
                {devCode && !resetBusy && (
                  <p className="text-center text-muted-foreground text-xs">
                    {t("Código de desarrollo: {{code}}", { code: devCode })}
                  </p>
                )}
              </div>
              {resetError && (
                <p className="text-destructive text-xs">{resetError}</p>
              )}
              <DialogFooter className="flex-row items-center">
                <Button
                  className="mr-auto"
                  disabled={resetBusy}
                  onClick={() => setResetStep("idle")}
                  variant="ghost"
                >
                  {t("Volver")}
                </Button>
                <Button
                  className="btn-primary"
                  disabled={resetBusy || resetCode.length !== 6}
                  onClick={() => verifyResetCode(resetCode)}
                >
                  {resetBusy && <Loader className="size-4 animate-spin" />}
                  {t("Continuar")}
                </Button>
              </DialogFooter>
            </>
          ) : resetStep === "pin" ? (
            <>
              <div className="flex flex-col gap-1.5">
                <Label className="text-xs" htmlFor={newPinId}>
                  {t("PIN nuevo (4 dígitos)")}
                </Label>
                <Input
                  autoComplete="off"
                  autoFocus
                  className="text-center tracking-[0.5em]"
                  id={newPinId}
                  inputMode="numeric"
                  maxLength={4}
                  onChange={(e) => {
                    setNewPin(e.target.value.replace(/\D/g, ""));
                    setResetError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      saveNewPin();
                    }
                  }}
                  placeholder="••••"
                  type="password"
                  value={newPin}
                />
              </div>
              {resetError && (
                <p className="text-destructive text-xs">{resetError}</p>
              )}
              <DialogFooter>
                <Button
                  disabled={resetBusy}
                  onClick={() => {
                    setResetStep("idle");
                    setResetCode("");
                    setNewPin("");
                    setResetError(null);
                  }}
                  variant="ghost"
                >
                  {t("Volver")}
                </Button>
                <Button
                  className="btn-primary"
                  disabled={resetBusy || newPin.length !== 4}
                  onClick={saveNewPin}
                >
                  {resetBusy && <Loader className="size-4 animate-spin" />}
                  {t("Guardar PIN")}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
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
              {resetError && (
                <p className="text-destructive text-xs">{resetError}</p>
              )}
              <DialogFooter className="flex-row items-center">
                <button
                  className="mr-auto flex items-center gap-1.5 text-muted-foreground text-xs underline-offset-2 hover:text-foreground hover:underline"
                  data-dpad-focusable
                  disabled={resetBusy}
                  onClick={requestReset}
                  type="button"
                >
                  {resetBusy && <Loader className="size-3 animate-spin" />}
                  {t("¿Olvidaste tu PIN?")}
                </button>
                <Button
                  className="btn-primary"
                  disabled={verifying || pinInput.length !== 4}
                  onClick={confirmPin}
                >
                  {t("Entrar")}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
