import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LoginCard } from "@/components/login-dialog";
import { auth } from "@/lib/auth";
import { safeNextPath } from "@/lib/safe-next";

export const metadata: Metadata = {
  title: "Iniciar sesión",
};

/**
 * Página de login. La usan las rutas que requieren cuenta (Configuración,
 * reproductor, watch party) y el propio header cuando no hay sesión.
 *
 * /home ya no exige sesión: un visitante puede navegar el catálogo y solo al
 * intentar una acción de cuenta (reproducir, guardar, ajustes) cae acá.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const target = safeNextPath(next);

  const session = await auth.api.getSession({ headers: await headers() });
  if (session) {
    redirect(target);
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-1 flex-col items-center justify-center border-border border-x border-solid bg-background px-4 py-10 md:px-6">
      <div className="mb-8 flex flex-col items-center gap-3 text-center">
        {/* biome-ignore lint/performance/noImgElement: logo SVG estático local */}
        <img
          alt="Onevid"
          className="size-12 rounded-xl object-cover"
          height={48}
          src="/onevid-pwa-512.png"
          width={48}
        />
        <h1 className="font-semibold text-xl">Inicia sesión en Onevid</h1>
        <p className="max-w-xs text-muted-foreground text-sm">
          Reproduce y guarda tus títulos, y continúa donde lo dejaste en
          cualquier dispositivo.
        </p>
      </div>

      <LoginCard callbackURL={target} />

      <Link
        className="mt-6 rounded-md px-3 py-1.5 text-muted-foreground text-sm transition-colors hover:text-foreground"
        href="/home"
      >
        Continuar sin cuenta
      </Link>
    </main>
  );
}
