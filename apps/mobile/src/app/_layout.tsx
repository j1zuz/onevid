import '../global.css';
import { QueryClientProvider } from '@tanstack/react-query';
import { HeroUINativeProvider } from 'heroui-native';
import { Image } from 'expo-image';
import { PostHogProvider } from 'posthog-react-native';
import { posthog, registerDeviceMemory } from '@/lib/analytics';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Constants from 'expo-constants';
import { router, Stack, useSegments } from 'expo-router';
import { NavigationBar } from 'expo-navigation-bar';
import { Observe, ObserveRoot } from 'expo-observe';
import * as ScreenOrientation from 'expo-screen-orientation';
import * as SplashScreen from 'expo-splash-screen';
import * as SystemUI from 'expo-system-ui';
import {
  type ComponentProps,
  type ComponentType,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { AppState, Platform, StatusBar as RNStatusBar } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import {
  initialWindowMetrics,
  SafeAreaProvider,
} from 'react-native-safe-area-context';
import { Uniwind } from 'uniwind';
import { AnimatedSplash } from '@/components/animated-splash';
import { AppSurfaceProvider } from '@/hooks/use-app-surface';
import i18next from '@/lib/i18n';
import { useLanguageOverride } from '@/lib/i18n/language-preference';
import { useDeviceLocale } from '@/lib/i18n/use-device-locale';
import { type AppMode, loadAppMode } from '@/lib/app-mode';
import { checkAppUpdate } from '@/lib/app-update';
import { validateSession } from '@/lib/auth';
import { getMaxHeapMb, isLowMemoryTV, memoryClassFor } from '@/lib/device-capabilities';
import { queryClient } from '@/lib/query';
import { COLORS } from '@/lib/theme';
import { setTvDiagnosticScreen, startTvDiagnostics } from '@/lib/tv-diagnostics';

// Métricas por pantalla (cold/warm TTR + TTI de Inicio, Detalle, Player…).
// Debe ejecutarse antes de montar AppMetricsRoot; por eso va a nivel de módulo.
Observe.configure({ integrations: { 'expo-router': true } });

type StackProps = ComponentProps<typeof Stack> & {
  initialRouteName?: string;
};

const AppStack = Stack as typeof Stack & ComponentType<StackProps>;

// App dark-only. uniwind resuelve las clases de tema (text-foreground, etc.)
// según su `currentTheme`, que se fija al construirse leyendo el color scheme
// del sistema; si éste reporta unspecified/null cae a light → texto oscuro
// ilegible sobre el fondo oscuro. Appearance.setColorScheme no actualiza ese
// tema de forma fiable una vez construido uniwind, así que usamos su API propia
// setTheme('dark'), que fija el tema y notifica a los componentes de inmediato.
Uniwind.setTheme('dark');

SplashScreen.preventAutoHideAsync().catch(() => {
  /* ignore */
});
// setOptions no existe en Expo Go (solo dev/release builds); llamarlo ahí lanza
// un warning. Lo saltamos cuando corremos en Expo Go (expoGoConfig != null).
if (Constants.expoGoConfig == null) {
  SplashScreen.setOptions({ fade: true, duration: 400 });
}

if (Platform.OS === 'android') {
  RNStatusBar.setBarStyle('light-content');
  // Con edge-to-edge (Android 15) la barra de navegación es transparente y
  // muestra el fondo de la ventana: lo fijamos en negro para que se vea oscura,
  // y ponemos los iconos en claro (blanco) encima.
  SystemUI.setBackgroundColorAsync('#000000').catch(() => {
    /* ignore */
  });
  NavigationBar.setStyle('light');
}

function TvDiagnosticScreen() {
  const segments = useSegments();
  useEffect(() => { setTvDiagnosticScreen(segments); }, [segments]);
  return null;
}

function RootLayout() {
  useEffect(() => {
    if (Platform.OS === 'android' && Platform.isTV) return startTvDiagnostics();
  }, []);
  const [authReady, setAuthReady] = useState(false);
  const [hasToken, setHasToken] = useState(false);
  const [appMode, setMode] = useState<AppMode>('stream');
  const [splashDone, setSplashDone] = useState(false);

  // EAS Observe: markInteractive marca el momento en que la UI real queda
  // visible y usable (Time to Interactive). Lo llamamos al terminar el overlay
  // AnimatedSplash. Es idempotente: solo la primera llamada registra la medición.
  //
  // Usamos la llamada cruda del módulo (no `useObserve`) porque este layout no
  // es una pantalla: con la integración de expo-router activa, el hook necesita
  // el contexto de una ruta. El TTI app-wide sale de aquí; el TTI por ruta se
  // mide dentro de Inicio (ver home.tsx).
  const markInteractive = useCallback(() => {
    Observe.markInteractive();
  }, []);

  // Clase de memoria + liberación de bitmaps al pasar a segundo plano. Android
  // pide soltar cachés de imágenes en `TRIM_MEMORY_UI_HIDDEN`; en RN, `AppState`
  // background es la aproximación. El caché de disco se conserva.
  useEffect(() => {
    let cancelled = false;
    getMaxHeapMb().then((maxHeapMb) => {
      if (cancelled) return;
      const memoryClass = memoryClassFor(maxHeapMb);
      Observe.setGlobalAttributes({
        device_memory_class: memoryClass,
        ...(maxHeapMb != null ? { max_heap_mb: maxHeapMb } : {}),
      });
      registerDeviceMemory(memoryClass, maxHeapMb);
    });

    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') {
        Image.clearMemoryCache().catch(() => {
          /* best-effort */
        });
      }
    });
    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, []);

  // "Reducir movimiento" del sistema: HeroUI Native lo respeta solo en sus
  // componentes; las transiciones de pantalla las gestiona el Stack, así que
  // las desactivamos aquí también.
  const reduceMotion = useReducedMotion();

  // Idioma efectivo: si el usuario eligió uno en Perfil (override) manda ése; si
  // no, seguimos el idioma del dispositivo. Así no forzamos idioma por defecto,
  // pero respetamos la elección manual aunque cambie el locale del sistema.
  const deviceLocale = useDeviceLocale();
  const languageOverride = useLanguageOverride();
  useEffect(() => {
    i18next.changeLanguage(languageOverride ?? deviceLocale);
  }, [languageOverride, deviceLocale]);

  // App stays portrait by default; the video player overrides to landscape.
  // En Android TV no aplica (siempre landscape), así que lo saltamos.
  useEffect(() => {
    if (Platform.isTV) return;
    ScreenOrientation.lockAsync(
      ScreenOrientation.OrientationLock.PORTRAIT_UP,
    ).catch(() => {
      /* ignore */
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // Validamos la sesión contra el backend (Better Auth) en vez de sólo
      // comprobar que exista un token: si la sesión expiró o se revocó,
      // validateSession limpia el token y caemos al login limpiamente en lugar
      // de entrar a la app con un token muerto.
      const [valid, mode] = await Promise.all([validateSession(), loadAppMode()]);
      if (cancelled) return;
      setHasToken(valid);
      setMode(mode);
      setAuthReady(true);
      // El splash nativo lo oculta AnimatedSplash.onLayoutReady, no aquí, para
      // evitar un hueco negro antes de que el overlay se pinte.
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // La bienvenida (sin sesión) ya muestra el logo grande: nos saltamos el
  // overlay animado para no enseñar la misma marca dos veces seguidas.
  const skipAnimatedSplash = isLowMemoryTV || (!hasToken && appMode !== 'local');
  useEffect(() => {
    if (!authReady || !skipAnimatedSplash) return;
    // Con el overlay desactivado, el splash nativo se oculta en cuanto la
    // bienvenida alcanza a pintarse.
    const id = setTimeout(() => {
      SplashScreen.hideAsync().catch(() => undefined);
      setSplashDone(true);
      markInteractive();
    }, 120);
    return () => clearTimeout(id);
  }, [authReady, skipAnimatedSplash, markInteractive]);

  // Updater de la app Dev: una sola consulta por arranque, después de que la
  // UI ya está visible, para no competir con el splash ni con el picker de
  // perfiles. Si hay versión nueva se abre /update con los datos ya cargados.
  const updateChecked = useRef(false);
  useEffect(() => {
    if (!authReady || (!splashDone && !skipAnimatedSplash)) return;
    if (updateChecked.current) return;
    updateChecked.current = true;
    let cancelled = false;
    const timer = setTimeout(() => {
      checkAppUpdate()
        .then((found) => {
          if (cancelled || !found) return;
          router.push({
            pathname: '/update',
            params: {
              version: found.version,
              url: found.url,
              notes: found.notes ?? '',
            },
          });
        })
        .catch(() => {
          /* sin red: se reintenta en el próximo arranque */
        });
    }, 1200);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [authReady, skipAnimatedSplash, splashDone]);

  const handleSplashLayoutReady = () => {
    // El overlay ya está pintado (negro + banda de video + logo), así que es
    // seguro quitar el splash nativo sin que se vea ningún hueco.
    SplashScreen.hideAsync().catch(() => {
      /* ignore */
    });
  };

  if (!authReady) return null;

  // Con sesión en modo stream abrimos SIEMPRE en la selección de perfil: en cada
  // arranque en frío se elige perfil (y se pide su PIN si lo tiene), en vez de
  // recordar el último indefinidamente. Sin sesión y sin haber elegido "sin
  // cuenta" abrimos la bienvenida (iniciar sesión / continuar sin cuenta). En
  // modo local, los tabs. `initialRouteName` solo aplica al lanzar, así que el
  // picker no reaparece al cambiar de tab.
  const initialRoute =
    hasToken && appMode === 'stream'
      ? 'profiles'
      : !hasToken && appMode !== 'local'
        ? 'welcome'
        : '(tabs)';

  return (
    <PostHogProvider client={posthog}>
      {Platform.OS === 'android' && Platform.isTV ? <TvDiagnosticScreen /> : null}
      <GestureHandlerRootView
        style={{ flex: 1, backgroundColor: COLORS.background }}
      >
        {/* `initialMetrics` sembra los insets sincrónicamente (constante nativa,
            sin round-trip) para que `useSafeAreaInsets()` tenga el valor correcto
            desde el primer render — evita el salto de <SafeAreaView> nativo, que
            mide un frame después y causa que el contenido "baje" a su padding. */}
        <SafeAreaProvider initialMetrics={initialWindowMetrics}>
          <QueryClientProvider client={queryClient}>
            <HeroUINativeProvider config={{ devInfo: { stylingPrinciples: false } }}>
              <AppSurfaceProvider initial={{ authed: hasToken, mode: appMode }}>
                <AppStack
                  initialRouteName={initialRoute}
                  screenOptions={{
                    headerShown: false,
                    contentStyle: { backgroundColor: COLORS.background },
                    // Transiciones de pantalla: en TV no (rendimiento y uso con
                    // mando) y con "reducir movimiento" tampoco; en móvil el
                    // push desliza desde la derecha.
                    animation:
                      Platform.isTV || reduceMotion
                        ? 'none'
                        : 'slide_from_right',
                  }}
                >
                  {/* Expo 56 recomienda declarar la orientación por ruta. El lock
                      imperativo del player queda como respaldo al volver de PiP,
                      pero la navegación ya presenta esta pantalla en landscape. */}
                  <AppStack.Screen
                    name="update"
                    options={{
                      animation: reduceMotion ? 'none' : 'fade',
                    }}
                  />
                  <AppStack.Screen
                    name="watch/[id]"
                    options={{
                      // El chat de "Ver juntos" se escribe en vertical; en el
                      // caso sin `chat=1` esta pantalla salta al reproductor,
                      // que fija su propio landscape.
                      orientation: 'portrait',
                    }}
                  />
                  <AppStack.Screen
                    name="player"
                    options={{
                      // La orientación se fija por código (landscape, o vertical
                      // con el chat de Ver juntos abierto). Dejarla aquí fija
                      // volvía a girar a horizontal unos segundos después de
                      // abrir el chat.
                      orientation: 'default',
                      // El reproductor ocupa toda la pantalla: un fundido se
                      // siente mejor que el empuje lateral.
                      animation: reduceMotion ? 'none' : 'fade',
                    }}
                  />
                </AppStack>
              </AppSurfaceProvider>
              {!splashDone && !skipAnimatedSplash ? (
                <AnimatedSplash
                  onLayoutReady={handleSplashLayoutReady}
                  onFinish={() => {
                    setSplashDone(true);
                    markInteractive();
                  }}
                />
              ) : null}
            </HeroUINativeProvider>
          </QueryClientProvider>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </PostHogProvider>
  );
}

// ObserveRoot.wrap instrumenta el layout raíz de expo-router para que EAS Observe
// mida automáticamente el Time to First Render de la app en producción.
export default ObserveRoot.wrap(RootLayout);
