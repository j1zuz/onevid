# Android TV diagnostics

Onevid sends incident reports through its existing PostHog client. There is no overlay, recording, or change to video quality. The monitor runs only on Android TV with analytics enabled. A native preview or release build is required; an update to the old binary is not sufficient.

- `tv_diagnostic`: a delayed JavaScript timer (`js_stall`), a playback error, a startup timeout, a live stream that stops advancing, or a buffer wait. A buffer report requires a VLC buffering signal after startup and at least three seconds without playback progress. `buffer_wait_ms` is the wait observed so far, not the total duration. Repeated incidents of the same type produce at most one report per minute per running app.
- `tv_process_exit`: on Android 11 or later, the next launch checks Android's record of the previous process. Only selected abnormal or unknown exit reasons are sent. Normal closes and user-requested stops are not reported. `exit_foreground` and the last known screen help distinguish foreground failures from background reclamation. An absent record does not rule out a crash. Only `low_memory` means Android attributed the exit to memory.

During foreground use, the app keeps up to 30 seconds of samples in RAM. It does not send periodic samples. Incident reports include sampled process RSS, available system memory, system memory pressure, process CPU use (100% means one core), and JS timer delay. When available, playback reports also include source **type**, video height, and time since the last progress callback. Network type is not a bandwidth measurement; JS timer delay is not a count of dropped video frames. The diagnostic payload does not include titles, stream URLs, account details, screenshots, or raw error text.

## Preview checks

1. Install a native `preview-tv` build. Filter PostHog by `is_tv` and `app_variant`. Browse the menu and play a local video without interruption: normal samples must not generate diagnostic events.
2. On a test TV, interrupt the network during streaming. Inspect `trigger`, `screen`, `source_kind`, `buffer_wait_ms`, `network_type`, and memory measurements. Play the same file locally at the same resolution before attributing the interruption to the network or decoder.
3. Put the app in the background, then resume. Background time must not count as a JS stall. On Android 11 or later, reopen after an actual abnormal exit to check `tv_process_exit`; a force-stop is not a crash test.
