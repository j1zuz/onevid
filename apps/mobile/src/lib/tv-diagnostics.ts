import { requireOptionalNativeModule } from 'expo';
import { getNetworkStateAsync } from 'expo-network';
import { AppState, Platform } from 'react-native';
import { posthog, track } from './analytics';
import type { VlcSourceKind } from './vlc-options';

type Trigger = 'js_stall' | 'rebuffer' | 'player_error' | 'startup_timeout' | 'live_stall';
type Playback = {
  source_kind: VlcSourceKind;
  after_first_frame: boolean;
  video_height?: number;
  ms_since_progress?: number;
  buffer_wait_ms?: number;
};
type MemorySample = {
  elapsedMs: number;
  cpuMs: number;
  rssMb: number | null;
  availableMb: number;
  lowMemory: boolean;
};
type Exit = {
  exit_reason: string;
  exit_foreground: boolean;
  exit_rss_mb: number | null;
  exit_pss_mb: number | null;
  exit_screen: string | null;
};
type NativeDiagnostics = {
  sample(): Promise<MemorySample>;
  takePreviousExit(): Promise<Exit | null>;
  setScreen(screen: string): Promise<void>;
};

const androidTV = Platform.OS === 'android' && Platform.isTV;
const native = androidTV ? requireOptionalNativeModule<NativeDiagnostics>('OnevidTvDiagnostics') : null;
const intervalMs = 10_000;
const windowMs = 30_000;
const lastSent = new Map<Trigger, number>();
const screens = new Set(['home', 'live', 'player', 'catalog', 'detail', 'discover', 'library', 'settings', 'profiles', 'welcome', 'login', 'watch', 'update']);
let screen = 'startup';
let active = false;
let checkedExit = false;
let samples: (MemorySample & { at: number; lagMs: number })[] = [];

function allowed() {
  return androidTV && !!process.env.EXPO_PUBLIC_POSTHOG_API_KEY && !posthog.optedOut;
}

export function setTvDiagnosticScreen(segments: readonly string[]) {
  const next = segments.find((segment) => screens.has(segment)) ?? 'other';
  if (screen === next) return;
  screen = next;
  if (active && allowed()) void native?.setScreen(screen).catch(() => undefined);
}

export function reportTvIncident(trigger: Trigger, playback?: Playback, lagMs = 0) {
  if (!active || AppState.currentState !== 'active' || !allowed()) return;
  const now = performance.now();
  if (now - (lastSent.get(trigger) ?? -Infinity) < 60_000) return;
  lastSent.set(trigger, now);
  const recent = samples.filter((sample) => now - sample.at <= windowMs);
  const first = recent[0];
  const last = recent.at(-1);
  const rss = recent.flatMap((sample) => sample.rssMb == null ? [] : [sample.rssMb]);
  const properties = {
    trigger, screen,
    source_kind: playback?.source_kind,
    after_first_frame: playback?.after_first_frame,
    video_height: playback?.video_height,
    ms_since_progress: playback?.ms_since_progress,
    buffer_wait_ms: playback?.buffer_wait_ms,
    sample_count: recent.length,
    sample_age_ms: last && Math.round(now - last.at),
    app_rss_mb: last?.rssMb,
    app_peak_sampled_rss_mb: rss.length ? Math.max(...rss) : undefined,
    system_available_mb: last?.availableMb,
    system_low_memory: last?.lowMemory,
    process_cpu_pct_one_core: first && last && last.elapsedMs > first.elapsedMs
      ? Math.round(100 * (last.cpuMs - first.cpuMs) / (last.elapsedMs - first.elapsedMs))
      : undefined,
    js_timer_lag_max_ms: Math.max(lagMs, ...recent.map((sample) => sample.lagMs)),
  };
  void getNetworkStateAsync().catch(() => null).then((network) => {
    if (allowed()) track('tv_diagnostic', { ...properties, network_type: network?.type ?? 'UNKNOWN' });
  });
}

export function createBufferWatch() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    start(report: (waitMs: number) => void) {
      if (timer !== undefined || !active || !allowed() || AppState.currentState !== 'active') return;
      const start = performance.now();
      timer = setTimeout(() => report(Math.round(performance.now() - start)), 3000);
    },
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}

export function startTvDiagnostics() {
  let disposed = false;
  let generation = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let subscription: ReturnType<typeof AppState.addEventListener> | undefined;
  function stop() {
    generation++;
    clearInterval(timer);
    timer = undefined;
    samples = [];
    active = false;
  }
  function sync() {
    if (AppState.currentState !== 'active' || !allowed()) { stop(); return; }
    if (timer) return;
    active = true;
    void native?.setScreen(screen).catch(() => undefined);
    if (native && !checkedExit) {
      checkedExit = true;
      void native.takePreviousExit().then((exit) => {
        if (exit && allowed()) track('tv_process_exit', exit);
      }).catch(() => undefined);
    }
    const current = generation;
    let expected = performance.now();
    let pending = false;
    const sample = () => {
      if (AppState.currentState !== 'active' || !allowed()) { stop(); return; }
      const now = performance.now();
      const lagMs = Math.max(0, Math.round(now - expected));
      expected = now + intervalMs;
      if (lagMs >= 1000) reportTvIncident('js_stall', undefined, lagMs);
      if (pending || !native) return;
      pending = true;
      void native.sample().then((value) => {
        if (current === generation) samples = [...samples.slice(-3), { ...value, at: now, lagMs }];
      }).catch(() => undefined).finally(() => { pending = false; });
    };
    sample();
    timer = setInterval(sample, intervalMs);
  }
  if (androidTV && process.env.EXPO_PUBLIC_POSTHOG_API_KEY) {
    void posthog.ready().then(() => {
      if (disposed) return;
      subscription = AppState.addEventListener('change', sync);
      sync();
    }).catch(() => undefined);
  }
  return () => { disposed = true; subscription?.remove(); stop(); };
}
