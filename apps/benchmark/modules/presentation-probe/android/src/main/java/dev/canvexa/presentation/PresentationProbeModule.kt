package dev.canvexa.presentation

import android.app.Activity
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.view.PixelCopy
import android.view.TextureView
import android.view.ViewGroup
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class PresentationProbeModule : Module() {
  private var windowCopyInFlight = false
  private val mainHandler = Handler(Looper.getMainLooper())

  override fun definition() = ModuleDefinition {
    Name("CanvexaPresentationProbe")

    Function("b10AtLaunch") {
      appContext.currentActivity?.intent?.getBooleanExtra("canvexa_b10", false) == true
    }

    Function("b10LaunchElapsedMs") { _: Double? ->
      SystemClock.elapsedRealtimeNanos() / 1_000_000.0 - Process.getStartElapsedRealtime()
    }

    AsyncFunction("sampleTexture") { parentTag: Int ->
      sampleTexture(parentTag)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("sampleWindow") { parentTag: Int, promise: Promise ->
      sampleWindow(parentTag, promise)
    }.runOnQueue(Queues.MAIN)
  }

  private fun findTexture(activity: Activity, parentTag: Int): TextureView? {
    val parent = activity.findViewById<ViewGroup>(parentTag) ?: return null
    val host = parent.getChildAt(0) as? ViewGroup ?: return null
    val texture = host.getChildAt(0) as? TextureView ?: return null
    return texture.takeIf { it.isAvailable && it.isShown && it.width > 0 && it.height > 0 }
  }

  private fun sampleTexture(parentTag: Int): Map<String, Any>? {
    val activity = appContext.currentActivity ?: return null
    val texture = findTexture(activity, parentTag) ?: return null
    val start = SystemClock.elapsedRealtimeNanos()
    val bitmap = Bitmap.createBitmap(sampleSize, sampleSize, Bitmap.Config.ARGB_8888)
    try {
      texture.getBitmap(bitmap)
      return decode(bitmap, start)
    } finally {
      bitmap.recycle()
    }
  }

  private fun sampleWindow(parentTag: Int, promise: Promise) {
    val activity = appContext.currentActivity
    val texture = activity?.let { findTexture(it, parentTag) }
    if (activity == null || texture == null || windowCopyInFlight) {
      promise.resolve(null)
      return
    }

    val start = SystemClock.elapsedRealtimeNanos()
    val location = IntArray(2)
    texture.getLocationInWindow(location)
    val region = Rect(location[0], location[1], location[0] + texture.width, location[1] + texture.height)
    val bitmap = Bitmap.createBitmap(sampleSize, sampleSize, Bitmap.Config.ARGB_8888)
    windowCopyInFlight = true
    try {
      PixelCopy.request(activity.window, region, bitmap, { result ->
        try {
          promise.resolve(if (result == PixelCopy.SUCCESS) decode(bitmap, start) else null)
        } finally {
          windowCopyInFlight = false
          bitmap.recycle()
        }
      }, mainHandler)
    } catch (_: IllegalArgumentException) {
      windowCopyInFlight = false
      bitmap.recycle()
      promise.resolve(null)
    }
  }

  private fun decode(bitmap: Bitmap, start: Long): Map<String, Any>? {
    val words = IntArray(4)
    for (cell in 0 until 64) {
      val x = margin + (cell % 8) * cellSize + 1
      val y = margin + (cell / 8) * cellSize + 1
      if (Color.red(bitmap.getPixel(x, y)) < 128) {
        words[cell / 16] = words[cell / 16] or (1 shl (cell % 16))
      }
    }
    if (words[0] != markerHeader) return null
    return mapOf(
      "documentGeneration" to words[1],
      "sceneRevision" to words[2],
      "requestId" to words[3],
      "readbackMs" to (SystemClock.elapsedRealtimeNanos() - start) / 1_000_000.0
    )
  }

  private companion object {
    // Keep in sync with presentation-marker.ts.
    const val sampleSize = 128
    const val markerHeader = 0xB149
    const val margin = 2
    const val cellSize = 2
  }
}
