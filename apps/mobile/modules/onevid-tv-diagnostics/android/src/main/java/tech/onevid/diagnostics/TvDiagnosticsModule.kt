package tech.onevid.diagnostics

import android.app.ActivityManager
import android.app.ApplicationExitInfo
import android.content.Context
import android.os.Build
import android.os.Process
import android.os.SystemClock
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class TvDiagnosticsModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private val activityManager: ActivityManager
    get() = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager

  override fun definition() = ModuleDefinition {
    Name("OnevidTvDiagnostics")

    AsyncFunction("setScreen") { screen: String ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && screen in screens) {
        activityManager.setProcessStateSummary("onevid:$screen".toByteArray())
      }
    }

    AsyncFunction("sample") {
      val memory = ActivityManager.MemoryInfo().also { activityManager.getMemoryInfo(it) }
      val residentKb = runCatching {
        File("/proc/self/status").useLines { lines ->
          lines.firstOrNull { it.startsWith("VmRSS:") }
            ?.substringAfter(':')?.trim()?.substringBefore(' ')?.toLongOrNull()
        }
      }.getOrNull()
      mapOf(
        "elapsedMs" to SystemClock.elapsedRealtime(),
        "cpuMs" to Process.getElapsedCpuTime(),
        "rssMb" to residentKb?.div(1024),
        "availableMb" to memory.availMem / (1024 * 1024),
        "lowMemory" to memory.lowMemory
      )
    }

    AsyncFunction("takePreviousExit") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return@AsyncFunction null
      val prefs = context.getSharedPreferences("onevid_tv_health", Context.MODE_PRIVATE)
      val previousStart = prefs.getLong("last_check_ms", 0L)
      val now = System.currentTimeMillis()
      val exit = if (previousStart > 0) {
        activityManager.getHistoricalProcessExitReasons(null, 0, 8).firstOrNull {
          it.processName == context.applicationInfo.processName && it.timestamp in (previousStart + 1)..now
        }
      } else null
      prefs.edit().putLong("last_check_ms", now).apply()
      if (exit == null) return@AsyncFunction null
      val reason = when (exit.reason) {
        ApplicationExitInfo.REASON_LOW_MEMORY -> "low_memory"
        ApplicationExitInfo.REASON_ANR -> "anr"
        ApplicationExitInfo.REASON_CRASH -> "crash"
        ApplicationExitInfo.REASON_CRASH_NATIVE -> "native_crash"
        ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE -> "excessive_resource_usage"
        ApplicationExitInfo.REASON_SIGNALED -> "signal"
        ApplicationExitInfo.REASON_UNKNOWN -> "unknown"
        else -> return@AsyncFunction null
      }
      mapOf(
        "exit_reason" to reason,
        "exit_foreground" to (exit.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND),
        "exit_screen" to exit.processStateSummary?.decodeToString()?.removePrefix("onevid:")?.takeIf { it in screens },
        "exit_rss_mb" to exit.rss.takeIf { it > 0 }?.div(1024),
        "exit_pss_mb" to exit.pss.takeIf { it > 0 }?.div(1024)
      )
    }
  }

  private val screens = setOf("startup", "home", "live", "player", "catalog", "detail", "discover", "library", "settings", "profiles", "welcome", "login", "watch", "update", "other")
}
