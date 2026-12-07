"use client";

import { LoginDialog } from "@/components/login-dialog";
import { useTranslation } from "@/lib/onevid-i18n-context";

/**
 * Puerta de login para secciones que solo tienen sentido con cuenta
 * (Biblioteca, Live TV). Se pinta en lugar del contenido y deja al visitante
 * seguir navegando el catálogo si no quiere entrar.
 */
export function GuestLoginPrompt({
  description,
  title,
}: {
  description: string;
  title: string;
}) {
  const { t: rawT } = useTranslation();
  const t = (key: string) => rawT(key as never) as unknown as string;

  return (
    <section className="mx-auto flex w-full max-w-md flex-col items-center gap-4 rounded-xl border bg-card p-8 text-center">
      <h1 className="font-semibold text-xl">{t(title)}</h1>
      <p className="text-muted-foreground text-sm">{t(description)}</p>
      <LoginDialog />
    </section>
  );
}
