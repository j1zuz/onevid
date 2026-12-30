import type { Metadata } from "next";
import Link from "next/link";
import Footer from "@/components/footer";

export const metadata: Metadata = {
  title: "Política de privacidad",
  description:
    "Cómo Onevid y Hackw recogen, usan, comparten y eliminan datos de cuenta y de uso.",
};

const CONTACT = "support@hackw.tech";

export default function PrivacyPage() {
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
          Política de privacidad
        </h1>
        <p className="mt-2 text-muted-foreground text-sm">
          Última actualización: 30 de diciembre de 2026
        </p>

        <div className="mt-10 space-y-8 text-sm leading-6 text-muted-foreground [&_h2]:font-semibold [&_h2]:text-foreground [&_strong]:text-foreground">
          <section className="space-y-2">
            <h2>1. Responsable</h2>
            <p>
              Onevid es un reproductor y catálogo de vídeo operado por Hackw.
              Esta política explica cómo Onevid y Hackw («nosotros») tratan los
              datos personales cuando usas el sitio web, la app móvil, la app de
              Android TV o los servicios relacionados (el «Servicio»). Contacto:{" "}
              <a className="underline" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>
              .
            </p>
          </section>

          <section className="space-y-2">
            <h2>2. Datos que recogemos</h2>
            <ul className="list-disc space-y-1 pl-6">
              <li>
                <strong>Cuenta e inicio de sesión.</strong> Si entras con
                Google, recibimos de Google tu nombre, correo, foto de perfil e
                identificador de cuenta. No recibimos tu contraseña de Google.
              </li>
              <li>
                <strong>Datos de perfil.</strong> Nombres de perfil, avatares,
                adhesivos, marca de perfil infantil y PIN. El PIN se guarda con
                hash; nunca en texto plano.
              </li>
              <li>
                <strong>Uso y biblioteca.</strong> Progreso de reproducción,
                lista de seguimiento, títulos guardados y favoritos, búsquedas,
                idioma, preferencias de feed y catálogo, y los complementos o
                fuentes que configures.
              </li>
              <li>
                <strong>Debrid.</strong> Si conectas TorBox o Real-Debrid, tu
                clave de API se guarda cifrada (AES-256-GCM) y solo se usa para
                resolver las fuentes que pides.
              </li>
              <li>
                <strong>Datos técnicos.</strong> Dirección IP, dispositivo,
                versión de la app, sistema operativo, navegador, idioma,
                diagnósticos de fallos y rendimiento, y región aproximada
                derivada de la IP.
              </li>
              <li>
                <strong>Datos locales.</strong> Descargas offline, vídeos
                locales elegidos, tema e idioma se guardan en tu dispositivo.
                Los archivos de vídeo offline no se suben a nuestros servidores.
              </li>
            </ul>
          </section>

          <section className="space-y-2">
            <h2>3. Para qué usamos los datos</h2>
            <p>
              Para autenticarte, crear y cambiar perfiles, recordar el progreso
              y las preferencias, mostrar catálogo y búsquedas, resolver las
              fuentes que pides, proteger el Servicio del abuso, diagnosticar
              fallos, dar soporte y cumplir obligaciones legales. No usamos tus
              datos de Google para publicidad ni los vendemos.
            </p>
          </section>

          <section className="space-y-2">
            <h2>4. Datos de las API de Google</h2>
            <p>
              Onevid pide solo los permisos básicos de identidad de Google:{" "}
              <code>openid</code>, <code>email</code> y <code>profile</code>. Los
              usa únicamente para iniciar sesión y mostrar tu nombre, correo y
              avatar. El uso que Onevid hace de la información recibida de las
              API de Google cumple la{" "}
              <a
                className="underline"
                href="https://developers.google.com/terms/api-services-user-data-policy"
                rel="noreferrer"
                target="_blank"
              >
                Política de datos de usuario de los servicios de API de Google
              </a>
              , incluidos los requisitos de uso limitado. No transferimos ni
              vendemos datos de Google, y no los usamos para publicidad.
            </p>
            <p>
              No usamos las API de Google, los datos del usuario de Google ni
              contenido generado por IA para crear, generar, almacenar o
              distribuir <strong>imágenes íntimas no consentidas (NCI)</strong>{" "}
              ni contenido sexual no consentido. Onevid no genera imágenes de
              personas.
            </p>
          </section>

          <section className="space-y-2">
            <h2>5. Con quién compartimos</h2>
            <ul className="list-disc space-y-1 pl-6">
              <li>
                <strong>Google</strong>: inicio de sesión y autenticación de la
                cuenta.
              </li>
              <li>
                <strong>TMDB</strong>: títulos, pósters y metadatos de las
                fichas. Solo se envían identificadores de títulos, idioma y
                región; nunca datos de tu cuenta.
              </li>
              <li>
                <strong>JustWatch</strong>: el dato de disponibilidad en
                plataformas de streaming llega a través de TMDB, no desde tu
                dispositivo.
              </li>
              <li>
                <strong>TorBox / Real-Debrid</strong>: si conectas una cuenta
                debrid, el proveedor recibe el magnet o torrent que pides
                resolver, bajo su propia política de privacidad.
              </li>
              <li>
                <strong>Stream (GetStream)</strong>: chat y presencia de las
                salas de «Ver juntos». Recibe el identificador de la sala y los
                mensajes que escribes en ella.
              </li>
              <li>
                <strong>Cloudflare</strong>: alojamiento, seguridad, base de
                datos y envío de correo.
              </li>
              <li>
                <strong>PostHog</strong>: analítica de producto, seguimiento de
                errores y diagnóstico de rendimiento. La grabación de sesiones
                está desactivada.
              </li>
              <li>
                <strong>Expo (EAS)</strong>: compilación de la app, actualizaciones
                OTA y métricas de rendimiento del móvil.
              </li>
              <li>
                <strong>GitHub</strong>: descarga de las actualizaciones de la app
                para Android.
              </li>
            </ul>
            <p>
              No vendemos, alquilamos ni comerciamos con datos personales.
              Podemos revelar datos si la ley lo exige o para proteger el
              Servicio y a sus usuarios.
            </p>
          </section>

          <section className="space-y-2">
            <h2>6. Cookies y almacenamiento local</h2>
            <p>
              Usamos una cookie de sesión para autenticación, una cookie de
              idioma, tus preferencias de consentimiento y almacenamiento del
              navegador para ajustes locales y descargas offline. Puedes
              borrarlas desde el navegador o el dispositivo. Si desactivas la
              cookie de sesión, no podrás iniciar sesión.
            </p>
          </section>

          <section className="space-y-2">
            <h2>7. Conservación</h2>
            <p>
              Los datos de cuenta se guardan mientras exista la cuenta. El
              progreso y la biblioteca se guardan hasta que los borres o borres
              la cuenta. La metadata de TMDB que se muestra en favoritos y en
              «Continuar viendo» se vuelve a leer desde TMDB cada 180 días. Los
              diagnósticos y la analítica se conservan según los ajustes de
              retención de cada proveedor. Las descargas offline caducan según
              el ajuste de la app. Los registros del servidor se conservan solo
              el tiempo necesario para seguridad y operación.
            </p>
          </section>

          <section className="space-y-2">
            <h2>8. Seguridad</h2>
            <p>
              Usamos HTTPS en tránsito, PIN con hash, claves de debrid cifradas,
              controles de acceso y credenciales con privilegios mínimos.
              Ningún método de transmisión o almacenamiento es completamente
              seguro, por lo que no podemos garantizar seguridad absoluta.
            </p>
          </section>

          <section className="space-y-2">
            <h2>9. Tus derechos</h2>
            <p>
              Según tu jurisdicción, puedes pedir acceso, corrección, borrado,
              portabilidad o limitación de tus datos, u oponerte al tratamiento.
              También puedes retirar tu consentimiento. Escribe a{" "}
              <a className="underline" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>
              . Puedes presentar una reclamación ante la autoridad de protección
              de datos de tu país.
            </p>
          </section>

          <section className="space-y-2">
            <h2>10. Borrado de cuenta</h2>
            <p>
              Puedes pedir el borrado de tu cuenta y de los datos asociados
              escribiendo a{" "}
              <a className="underline" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>{" "}
              desde el correo de la cuenta. No hay un botón de borrado dentro de
              la app. Borraremos o anonimizaremos los datos de la cuenta en un
              plazo razonable, salvo los que debamos conservar por seguridad,
              prevención de fraude o cumplimiento legal. Borrar la cuenta no
              borra los archivos offline ya guardados en tu dispositivo;
              elimínalos desde el administrador de descargas de la app.
            </p>
          </section>

          <section className="space-y-2">
            <h2>11. Menores</h2>
            <p>
              El Servicio no está dirigido a menores de 13 años. Los perfiles
              infantiles son una función de control parental y no cambian esta
              regla.
            </p>
          </section>

          <section className="space-y-2">
            <h2>12. Transferencias internacionales</h2>
            <p>
              Nuestros proveedores pueden tratar datos en países distintos al
              tuyo, incluido Estados Unidos. Aplicamos las garantías que exija
              la ley.
            </p>
          </section>

          <section className="space-y-2">
            <h2>13. Atribución de datos</h2>
            <p>
              Este producto usa la API de TMDB pero no está avalado ni
              certificado por TMDB. La disponibilidad en plataformas de
              streaming la proporciona JustWatch a través de TMDB. Las marcas de
              tiempo de intro y créditos vienen de IntroDB.
            </p>
            <p>
              This application uses TMDB and the TMDB APIs but is not endorsed,
              certified, or otherwise approved by TMDB.
            </p>
          </section>

          <section className="space-y-2">
            <h2>14. Cambios</h2>
            <p>
              Podemos actualizar esta política. Publicaremos la versión nueva en
              esta página y actualizaremos la fecha. Los cambios importantes
              también pueden comunicarse en la app.
            </p>
          </section>

          <section className="space-y-2">
            <h2>15. Contacto</h2>
            <p>
              Dudas o solicitudes:{" "}
              <a className="underline" href={`mailto:${CONTACT}`}>
                {CONTACT}
              </a>
              . Consulta también los{" "}
              <Link className="underline" href="/terms">
                términos del servicio
              </Link>
              .
            </p>
          </section>
        </div>
      </div>
      <Footer />
    </main>
  );
}
