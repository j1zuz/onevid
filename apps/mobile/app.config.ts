import type { ConfigContext, ExpoConfig } from 'expo/config';
import devVersion from './dev-version.json';
import { nativeRuntimeVersion } from './scripts/native-runtime-version';

/**
 * Variantes de app: Dev y Producción.
 *
 * Cada variante tiene su propio identificador nativo (bundle id en iOS, package
 * en Android), que es lo único que permite tenerlas instaladas **a la vez** en
 * el mismo dispositivo: un dispositivo solo guarda una app por identificador.
 * El identificador se hornea en el build nativo, así que no se puede cambiar
 * desde `expo start`, solo reconstruyendo (`eas build` o
 * `expo prebuild --clean`).
 *
 * `APP_VARIANT` elige la variante. Sin variable se asume `development`, para
 * que los comandos locales (`expo start`, `expo run:*`, `expo prebuild`) nunca
 * generen por accidente la identidad de producción: producción solo se obtiene
 * pidiéndola explícitamente.
 *
 * En `eas.json` cada perfil fija su `APP_VARIANT`; localmente se pone en el
 * shell (o en `.env.local`, aunque recuerda que ese archivo no viaja a EAS).
 *
 * `app.json` sigue siendo la capa base (valores estables); este archivo solo
 * sobreescribe lo que depende de la variante. Por eso siempre se hace spread de
 * `config` y de `config.ios` / `config.android`: sin eso se pierde todo lo
 * definido en `app.json`.
 */

type AppVariant = 'development' | 'production';

const APP_ID_PREFIX = 'tech.hackw.onevid';
const BASE_NAME = 'onevid';

function resolveVariant(): AppVariant {
  // Cualquier valor distinto de "production" cae en desarrollo: el default
  // seguro es nunca publicar con identidad de producción sin pedirlo.
  return process.env.APP_VARIANT === 'production'
    ? 'production'
    : 'development';
}

const variant = resolveVariant();

const ID_SUFFIX: Record<AppVariant, string> = {
  // tech.hackw.onevid.dev convive con tech.hackw.onevid en el mismo teléfono.
  development: '.dev',
  production: '',
};

// Nombre visible. La variante Dev lleva la inicial en mayúscula ("Onevid")
// para reconocerla de un vistazo; producción mantiene el nombre base de
// `app.json`. El identificador nativo es el que las distingue para el sistema.
const DEV_NAME = 'Onevid';

// Versión propia de la variante Dev, en `dev-version.json`. Se sube en cada
// build para que el updater detecte que hay una versión nueva; así producción
// conserva su versión de `app.json` y no se toca por una release de pruebas.
const DEV_VERSION = devVersion.version;

// Ambas variantes usan los iconos de `app.json` (el logo original, sin el
// cartel "Beta"); los assets `onevid-icon-dev*.png` siguen en el repo por si
// se quiere volver a distinguir la variante Dev en el launcher.
//
// Splash: Producción mantiene el logo suelto (sin tarjeta) de `app.json`; el
// build Dev usa el icono original para que coincida con el icono de la app.
const DEV_SPLASH = {
  image: './assets/images/onevid-icon.png',
  imageWidth: 200,
} as const;

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  const name = variant === 'development' ? DEV_NAME : (config.name ?? BASE_NAME);
  const appId = `${APP_ID_PREFIX}${ID_SUFFIX[variant]}`;

  // `expo-dev-client` se declara aquí (y no en app.json) porque la opción
  // depende de la variante: solo el build de desarrollo debe responder al
  // scheme `exp+onevid` que genera el CLI. Si Producción también lo registrara,
  // el QR de `expo start` podría abrir la app de la tienda en vez del Dev.
  const plugins = (config.plugins ?? [])
    .filter((plugin) => {
      const pluginName = Array.isArray(plugin) ? plugin[0] : plugin;
      return pluginName !== 'expo-dev-client';
    })
    .map((plugin): string | [string, Record<string, unknown>] => {
      const pluginName = Array.isArray(plugin) ? plugin[0] : plugin;
      if (variant !== 'development' || pluginName !== 'expo-splash-screen') {
        return plugin as string | [string, Record<string, unknown>];
      }
      const options =
        Array.isArray(plugin) && typeof plugin[1] === 'object' && plugin[1]
          ? plugin[1]
          : {};
      return ['expo-splash-screen', { ...options, ...DEV_SPLASH }];
    });

  const version =
    variant === 'development' ? DEV_VERSION : (config.version ?? '1.0.0');

  return {
    ...config,
    version,
    runtimeVersion: nativeRuntimeVersion(projectRoot, version),
    slug: config.slug ?? BASE_NAME,
    name,
    ios: {
      ...config.ios,
      bundleIdentifier: appId,
    },
    android: {
      ...config.android,
      package: appId,
      // Solo la variante Dev instala APKs por su cuenta (updater de la app).
      // Producción se actualiza desde la tienda y no debe pedir este permiso.
      ...(variant === 'development'
        ? {
            permissions: [
              ...(config.android?.permissions ?? []),
              'android.permission.REQUEST_INSTALL_PACKAGES',
            ],
          }
        : {}),
    },
    plugins: [
      ...plugins,
      ['expo-dev-client', { addGeneratedScheme: variant === 'development' }],
    ],
    extra: {
      ...config.extra,
      // Solo informativo. Para saber la variante en runtime NO se usa esto: con
      // expo-dev-client el config se descarga del dev server y puede no coincidir
      // con la identidad del build. La fuente fiable es `applicationId`
      // (expo-application), ver src/lib/app-variant.ts.
      appVariant: variant,
    },
  };
};
