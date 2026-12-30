import type { Metadata } from "next";
import Link from "next/link";
import Footer from "@/components/footer";

export const metadata: Metadata = {
  title: "Términos del servicio",
  description: "Condiciones de uso de Onevid y Hackw.",
};

const CONTACT = "support@hackw.tech";

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-background">
      <div className="mx-auto max-w-3xl px-6 py-16 lg:px-8">
        <Link
          className="text-muted-foreground text-sm transition-colors hover:text-foreground"
          href="/"
        >
          ← Onevid
        </Link>
        <h1 className="mt-8 font-semibold text-4xl text-foreground">
          Términos del servicio
        </h1>
        <p className="mt-2 text-muted-foreground text-sm">
          Última actualización: 30 de diciembre de 2026
        </p>

        <div className="mt-10 space-y-8 text-sm leading-6 text-muted-foreground [&_h2]:font-semibold [&_h2]:text-foreground [&_strong]:text-foreground">
          <section className="space-y-2">
            <h2>1. Aceptación</h2>
            <p>
              Al usar Onevid o Hackw aceptas estos términos. Si no estás de
              acuerdo, no uses el Servicio. El Servicio lo opera Hackw; contacto:{" "}
              <a className="underline" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>
              .
            </p>
          </section>

          <section className="space-y-2">
            <h2>2. El Servicio</h2>
            <p>
              Onevid es un reproductor, catálogo y biblioteca de vídeo. Puede
              reproducir archivos locales y resolver fuentes de complementos o
              cuentas debrid que tú configures. <strong>No alojamos, subimos ni
              controlamos el contenido de terceros</strong> que esas fuentes
              ofrecen. La disponibilidad, calidad y legalidad de las fuentes de
              terceros son responsabilidad del proveedor y del usuario que
              decide acceder a ellas.
            </p>
            <p>
              Onevid no incluye complementos, listas IPTV ni fuentes
              preseleccionadas. La app solo consulta lo que el usuario instala o
              configura.
            </p>
          </section>

          <section className="space-y-2">
            <h2>3. Cuentas</h2>
            <p>
              Debes dar información correcta y mantener segura tu cuenta. Eres
              responsable de la actividad de tu cuenta y de tus perfiles. Puedes
              pedir el borrado de la cuenta escribiendo a{" "}
              <a className="underline" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>{" "}
              desde el correo de la cuenta.
            </p>
          </section>

          <section className="space-y-2">
            <h2>4. Uso aceptable</h2>
            <p>
              No puedes usar el Servicio para infringir la ley, violar derechos
              de propiedad intelectual, distribuir malware, intentar acceder sin
              autorización, sobrecargar el Servicio, ni crear o distribuir{" "}
              <strong>imágenes íntimas no consentidas (NCI)</strong> o contenido
              sexual generado con IA de personas reales sin su consentimiento.
              Podemos suspender el acceso por abuso.
            </p>
          </section>

          <section className="space-y-2">
            <h2>5. Complementos, Live TV y debrid</h2>
            <p>
              Los complementos, las listas de Live TV, los proveedores debrid y
              los enlaces externos son servicios de terceros con sus propios
              términos y políticas de privacidad. Eres responsable de las
              claves, cuentas y fuentes que conectes. No avalamos ni
              garantizamos el contenido de terceros. Instala solo complementos
              que tengas derecho a usar.
            </p>
          </section>

          <section className="space-y-2">
            <h2>6. Descargas locales</h2>
            <p>
              Las copias offline se guardan en tu dispositivo y pueden caducar
              según el ajuste de retención. Eres responsable del almacenamiento
              y del uso legal de esas copias.
            </p>
          </section>

          <section className="space-y-2">
            <h2>7. Propiedad intelectual</h2>
            <p>
              El nombre, la interfaz, el código y la marca de Onevid/Hackw
              pertenecen a sus titulares. Onevid se publica bajo licencia
              Apache-2.0 en su repositorio. Estos términos no conceden derechos
              sobre contenido de terceros.
            </p>
          </section>

          <section className="space-y-2">
            <h2>8. Datos y atribución</h2>
            <p>
              Las fichas, pósters y logos vienen de TMDB. Este producto usa la
              API de TMDB pero no está avalado ni certificado por TMDB. La
              disponibilidad en plataformas de streaming la proporciona
              JustWatch a través de TMDB. Consulta la{" "}
              <Link className="underline" href="/privacy">
                política de privacidad
              </Link>{" "}
              para saber qué datos se tratan.
            </p>
            <p>
              This application uses TMDB and the TMDB APIs but is not endorsed,
              certified, or otherwise approved by TMDB.
            </p>
          </section>

          <section className="space-y-2">
            <h2>9. Reporte de contenido</h2>
            <p>
              Si crees que el Servicio muestra o enlaza contenido ilícito,
              escribe a{" "}
              <a className="underline" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>{" "}
              con la URL y una descripción. Revisaremos la solicitud y, si
              corresponde, retiraremos el enlace.
            </p>
          </section>

          <section className="space-y-2">
            <h2>10. Exención de garantías</h2>
            <p>
              El Servicio se ofrece «tal cual» y «según disponibilidad», sin
              garantías de funcionamiento ininterrumpido, exactitud ni
              idoneidad para un fin concreto. No respondemos por el contenido de
              terceros, fallos de red, incompatibilidad de dispositivos ni
              pérdida de datos en la medida en que lo permita la ley.
            </p>
          </section>

          <section className="space-y-2">
            <h2>11. Limitación de responsabilidad</h2>
            <p>
              En la medida máxima que permita la ley, no respondemos por daños
              indirectos, incidentales, especiales o consecuentes, ni por
              pérdida de datos, ingresos o beneficios derivados del uso del
              Servicio.
            </p>
          </section>

          <section className="space-y-2">
            <h2>12. Cambios y terminación</h2>
            <p>
              Podemos actualizar el Servicio o estos términos. Podemos suspender
              o terminar el acceso por incumplimientos o por motivos
              operativos. Los cambios importantes se publicarán en esta página.
            </p>
          </section>

          <section className="space-y-2">
            <h2>13. Contacto</h2>
            <p>
              Dudas:{" "}
              <a className="underline" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>
              .
            </p>
          </section>
        </div>
      </div>
      <Footer />
    </main>
  );
}
