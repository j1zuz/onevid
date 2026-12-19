import { PostHog } from 'posthog-react-native';
import { Platform } from 'react-native';
import { appVariant } from './app-variant';
import { type DeviceMemoryClass, isLowMemoryTV } from './device-capabilities';

// Instancia ÚNICA de PostHog, compartida entre los componentes (montada vía
// <PostHogProvider client={posthog}> en _layout) y el código que NO es React
// (api.ts, callbacks del reproductor). Así todo captura en el mismo cliente y
// no se crean device IDs duplicados.
//
// Nota: al pasar `client` al provider, éste usa esta instancia tal cual y NO
// aplica sus defaults de autocapture; por eso las opciones (replay, ciclo de
// vida, error tracking) se declaran aquí.
export const posthog = new PostHog(
  process.env.EXPO_PUBLIC_POSTHOG_API_KEY ?? '',
  {
    host: process.env.EXPO_PUBLIC_POSTHOG_HOST,
    // Session Replay APAGADO en todas las superficies de Onevid (móvil y TV).
    // En un 2 GB la captura de screenshots compite con expo-image y libVLC:
    // sube CPU/memoria y empeora el jank. La analítica de eventos sigue igual.
    enableSessionReplay: false,
    captureAppLifecycleEvents: true,
    errorTracking: {
      autocapture: { uncaughtExceptions: true, unhandledRejections: true },
    },
  },
);

// Propiedades globales (super properties) adjuntas a TODOS los eventos. Sin esto
// no se podía separar la telemetría de Android TV de la de móvil en PostHog
// (todo llegaba como device_type "Mobile"). Con `is_tv` ya se filtra por
// superficie para diagnosticar problemas específicos de TV (p. ej. "sin medios").
// `app_variant` separa además el build "onevid Dev" (testers) de Producción; sin
// él, las sesiones de prueba contaminarían los embudos reales.
posthog.register({
  is_tv: Platform.isTV,
  low_memory_tv: isLowMemoryTV,
  app_surface: Platform.isTV ? 'tv' : 'mobile',
  app_variant: appVariant,
});

// Red de seguridad: si una config remota intentara reactivar el replay, lo
// paramos igualmente. `enableSessionReplay: false` ya lo desactiva de origen.
posthog.stopSessionRecording().catch(() => {
  /* noop: replay desactivado */
});

/** Adjunta la clase de memoria para poder segmentar gama baja en PostHog. */
export function registerDeviceMemory(
  memoryClass: DeviceMemoryClass,
  maxHeapMb: number | null,
): void {
  posthog.register({
    device_memory_class: memoryClass,
    ...(maxHeapMb != null ? { max_heap_mb: maxHeapMb } : {}),
  });
}

// Helper seguro para capturar eventos desde cualquier módulo. Nunca lanza: la
// telemetría jamás debe romper un flujo de la app.
export function track(
  event: string,
  properties?: Record<string, unknown>,
): void {
  try {
    posthog.capture(event, properties as Parameters<PostHog['capture']>[1]);
  } catch {
    /* noop: no romper la app por telemetría */
  }
}

// Clasifica un fallo de red por su mensaje: 'dns' (no resuelve el host),
// 'timeout' (abortado o vencido) u 'other'.
export function networkErrorKind(message: string): 'dns' | 'timeout' | 'other' {
  if (/UnknownHost|Unable to resolve|ENOTFOUND/i.test(message)) return 'dns';
  if (/abort|timeout|timed out/i.test(message)) return 'timeout';
  return 'other';
}
