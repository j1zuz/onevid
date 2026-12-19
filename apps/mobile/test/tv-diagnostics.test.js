import { expect, jest, mock, spyOn, test } from 'bun:test';

test('TV health reports incidents, not periodic samples or private playback data', async () => {
  let now = 0;
  let stateChanged;
  const track = mock();
  const appState = {
    currentState: 'active',
    addEventListener: (_, callback) => { stateChanged = callback; return { remove: mock() }; },
  };
  const posthog = { ready: async () => {}, optedOut: false };
  const native = {
    sample: mock(async () => ({ elapsedMs: now, cpuMs: now / 2, rssMb: 100, availableMb: 300, lowMemory: false })),
    takePreviousExit: mock(async () => ({ exit_reason: 'anr' })),
    setScreen: mock(async () => {}),
  };
  mock.module('expo', () => ({ requireOptionalNativeModule: () => native }));
  mock.module('expo-network', () => ({ getNetworkStateAsync: async () => ({ type: 'ETHERNET' }) }));
  mock.module('react-native', () => ({ Platform: { OS: 'android', isTV: true }, AppState: appState }));
  mock.module('../src/lib/analytics', () => ({ posthog, track }));
  const { createBufferWatch, reportTvIncident, setTvDiagnosticScreen, startTvDiagnostics } = await import('../src/lib/tv-diagnostics');
  const oldKey = process.env.EXPO_PUBLIC_POSTHOG_API_KEY;
  process.env.EXPO_PUBLIC_POSTHOG_API_KEY = 'test';
  const flush = async () => { for (let index = 0; index < 6; index++) await Promise.resolve(); };
  jest.useFakeTimers();
  const clock = spyOn(performance, 'now').mockImplementation(() => now);
  const stop = startTvDiagnostics();
  try {
    setTvDiagnosticScreen(['detail', '[type]', '[id]']);
    await flush();
    expect(native.setScreen).toHaveBeenCalledWith('detail');
    expect(track.mock.calls).toEqual([['tv_process_exit', { exit_reason: 'anr' }]]);
    now = 10_000;
    jest.advanceTimersByTime(10_000);
    await flush();
    expect(native.sample).toHaveBeenCalledTimes(2);
    expect(track).toHaveBeenCalledTimes(1);

    const playback = { source_kind: 'local', after_first_frame: true, url: 'private', message: 'private' };
    reportTvIncident('player_error', playback);
    reportTvIncident('player_error', playback);
    await flush();
    expect(track).toHaveBeenCalledTimes(2);
    const [event, report] = track.mock.calls[1];
    expect(event).toBe('tv_diagnostic');
    expect(report).toMatchObject({ trigger: 'player_error', screen: 'detail', sample_count: 2, process_cpu_pct_one_core: 50, app_rss_mb: 100, network_type: 'ETHERNET' });
    expect(report).not.toHaveProperty('url');
    expect(report).not.toHaveProperty('message');

    const watch = createBufferWatch();
    const waited = mock();
    watch.start(waited);
    watch.cancel();
    now += 3000;
    jest.advanceTimersByTime(3000);
    expect(waited).not.toHaveBeenCalled();
    watch.start(waited);
    watch.start(waited);
    now += 3000;
    jest.advanceTimersByTime(3000);
    expect(waited.mock.calls).toEqual([[3000]]);
    watch.cancel();

    appState.currentState = 'background';
    stateChanged();
    now += 120_000;
    jest.advanceTimersByTime(120_000);
    reportTvIncident('js_stall');
    expect(native.sample).toHaveBeenCalledTimes(2);
    appState.currentState = 'active';
    stateChanged();
    await flush();
    now += 12_000;
    jest.advanceTimersByTime(10_000);
    await flush();
    expect(track.mock.calls.at(-1)[1]).toMatchObject({ trigger: 'js_stall', js_timer_lag_max_ms: 2000, sample_count: 1 });
    expect(native.takePreviousExit).toHaveBeenCalledTimes(1);
    posthog.optedOut = true;
    reportTvIncident('startup_timeout');
    await flush();
    expect(track).toHaveBeenCalledTimes(3);
  } finally {
    stop();
    clock.mockRestore();
    jest.useRealTimers();
    if (oldKey === undefined) delete process.env.EXPO_PUBLIC_POSTHOG_API_KEY;
    else process.env.EXPO_PUBLIC_POSTHOG_API_KEY = oldKey;
  }
});
