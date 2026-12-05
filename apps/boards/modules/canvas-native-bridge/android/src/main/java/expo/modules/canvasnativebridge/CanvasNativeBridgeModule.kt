package expo.modules.canvasnativebridge

import android.app.Activity
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.util.Base64
import android.view.DragEvent
import android.view.HapticFeedbackConstants
import android.view.KeyEvent
import android.view.Window
import android.widget.EditText
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import kotlin.math.roundToInt

class CanvasNativeBridgeModule : Module() {
  private var attachedActivity: Activity? = null
  private var originalWindowCallback: Window.Callback? = null
  private var lastShift = false
  private var lastAlt = false
  private var lastMeta = false
  private var lastSpace = false

  override fun definition() = ModuleDefinition {
    Name("CanvasNativeBridge")

    Events("onKeyShortcut", "onModifiersChanged", "onExternalDrop")

    OnCreate {
      attachToActivity()
    }

    OnStartObserving("onKeyShortcut") {
      attachToActivity()
    }

    OnStartObserving("onModifiersChanged") {
      attachToActivity()
    }

    OnStartObserving("onExternalDrop") {
      attachToActivity()
    }

    AsyncFunction("renderPdfPageAsync") { fileUri: String, pageIndex: Int, maxWidth: Double ->
      renderPdfPage(fileUri, pageIndex, maxWidth)
    }

    Function("triggerHaptic") { style: String ->
      triggerHaptic(style)
    }

    OnDestroy {
      detachFromActivity()
    }
  }

  private fun triggerHaptic(style: String) {
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      val decorView = activity.window?.decorView ?: return@runOnUiThread
      val constant = when (style) {
        "selection" -> HapticFeedbackConstants.CLOCK_TICK
        "medium" -> HapticFeedbackConstants.CONTEXT_CLICK
        else -> HapticFeedbackConstants.KEYBOARD_TAP
      }
      decorView.performHapticFeedback(constant)
    }
  }

  private fun renderPdfPage(fileUri: String, pageIndex: Int, maxWidth: Double): Map<String, Any>? {
    val trimmed = fileUri.trim()
    if (trimmed.isEmpty() || pageIndex < 0) return null
    val context = appContext.reactContext ?: return null

    var pfd: ParcelFileDescriptor? = null
    var renderer: PdfRenderer? = null
    var page: PdfRenderer.Page? = null
    var bitmap: Bitmap? = null

    return try {
      pfd = openPdfDescriptor(context, trimmed) ?: return null
      renderer = PdfRenderer(pfd)
      val pageCount = renderer.pageCount
      if (pageCount <= 0 || pageIndex >= pageCount) return null

      page = renderer.openPage(pageIndex)
      val pageW = page.width
      val pageH = page.height
      if (pageW <= 0 || pageH <= 0) return null

      val clampedMax = if (maxWidth.isFinite()) maxWidth.coerceIn(32.0, 2400.0) else 560.0
      val scale = (clampedMax / pageW.toDouble()).coerceAtMost(3.0)
      val targetW = (pageW * scale).roundToInt().coerceAtLeast(1)
      val targetH = (pageH * scale).roundToInt().coerceAtLeast(1)

      bitmap = Bitmap.createBitmap(targetW, targetH, Bitmap.Config.ARGB_8888)
      bitmap.eraseColor(Color.WHITE)
      page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)

      val output = ByteArrayOutputStream()
      if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)) return null
      val base64Png = Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)

      mapOf(
        "base64Png" to base64Png,
        "width" to targetW,
        "height" to targetH,
        "pageCount" to pageCount,
      )
    } catch (_: Throwable) {
      null
    } finally {
      try { page?.close() } catch (_: Throwable) {}
      try { renderer?.close() } catch (_: Throwable) {}
      try { pfd?.close() } catch (_: Throwable) {}
      try { bitmap?.recycle() } catch (_: Throwable) {}
    }
  }

  private fun openPdfDescriptor(context: Context, uriString: String): ParcelFileDescriptor? {
    return if (uriString.startsWith("content://")) {
      context.contentResolver.openFileDescriptor(Uri.parse(uriString), "r")
    } else {
      val path = if (uriString.startsWith("file://")) Uri.parse(uriString).path else uriString
      if (path.isNullOrEmpty()) return null
      val file = File(path)
      if (!file.exists()) return null
      ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }
  }

  private fun attachToActivity() {
    val activity = appContext.currentActivity ?: return
    if (attachedActivity === activity) return
    detachFromActivity()

    activity.runOnUiThread {
      val window = activity.window ?: return@runOnUiThread
      val existingCallback = window.callback
      if (existingCallback != null && existingCallback !is KeyEventWindowCallback) {
        originalWindowCallback = existingCallback
        window.callback = KeyEventWindowCallback(existingCallback) { keyEvent ->
          handleKeyEvent(activity, keyEvent)
        }
      }

      val decorView = window.decorView
      decorView.setOnDragListener { _, dragEvent ->
        handleDragEvent(activity, dragEvent)
      }
      attachedActivity = activity
    }
  }

  private fun detachFromActivity() {
    val activity = attachedActivity ?: return
    val origCallback = originalWindowCallback
    attachedActivity = null
    originalWindowCallback = null
    lastShift = false
    lastAlt = false
    lastMeta = false
    lastSpace = false

    activity.runOnUiThread {
      val window = activity.window ?: return@runOnUiThread
      if (origCallback != null && window.callback is KeyEventWindowCallback) {
        window.callback = origCallback
      }
      window.decorView.setOnDragListener(null)
    }
  }

  private fun handleKeyEvent(activity: Activity, event: KeyEvent) {
    val isDown = event.action == KeyEvent.ACTION_DOWN
    val isUp = event.action == KeyEvent.ACTION_UP
    if (!isDown && !isUp) return

    val shift = event.isShiftPressed
    val alt = event.isAltPressed
    val meta = event.isMetaPressed
    val ctrl = event.isCtrlPressed
    val space = if (event.keyCode == KeyEvent.KEYCODE_SPACE) isDown else lastSpace

    if (shift != lastShift || alt != lastAlt || meta != lastMeta || space != lastSpace) {
      lastShift = shift
      lastAlt = alt
      lastMeta = meta
      lastSpace = space
      sendEvent(
        "onModifiersChanged",
        mapOf(
          "shift" to shift,
          "alt" to alt,
          "meta" to meta,
          "space" to space,
        ),
      )
    }

    if (!isDown) return
    if (activity.currentFocus is EditText) return
    val mappedKey = mapAndroidKeyCode(event.keyCode) ?: return
    val isActionKey = meta || ctrl || mappedKey == " " || mappedKey == "Escape" ||
      mappedKey == "Backspace" || mappedKey == "Delete" || mappedKey.startsWith("Arrow")
    if (!isActionKey) return

    sendEvent(
      "onKeyShortcut",
      mapOf(
        "key" to mappedKey,
        "shift" to shift,
        "alt" to alt,
        "meta" to meta,
        "ctrl" to ctrl,
      ),
    )
  }

  private fun handleDragEvent(activity: Activity, event: DragEvent): Boolean {
    return when (event.action) {
      DragEvent.ACTION_DRAG_STARTED -> true
      DragEvent.ACTION_DROP -> {
        val clipData = event.clipData ?: return false
        val permissions = try {
          activity.requestDragAndDropPermissions(event)
        } catch (_: Throwable) {
          null
        }
        val uris = mutableListOf<String>()
        val texts = mutableListOf<String>()
        try {
          for (index in 0 until clipData.itemCount) {
            val item = clipData.getItemAt(index)
            val uri = item.uri
            if (uri != null) {
              val copied = copyDroppedUriToCache(activity, uri)
              uris.add(copied ?: uri.toString())
            } else {
              val text = item.coerceToText(activity)?.toString()
              if (!text.isNullOrEmpty()) {
                texts.add(text)
              }
            }
          }
        } finally {
          try { permissions?.release() } catch (_: Throwable) {}
        }

        val joinedText = texts.joinToString("\n")
        if (uris.isEmpty() && joinedText.isEmpty()) return false

        val density = activity.resources.displayMetrics.density.coerceAtLeast(1f)
        val payload = HashMap<String, Any>()
        payload["x"] = (event.x / density).toDouble()
        payload["y"] = (event.y / density).toDouble()
        payload["uris"] = uris
        if (joinedText.isNotEmpty()) {
          payload["text"] = joinedText
        }
        sendEvent("onExternalDrop", payload)
        true
      }
      else -> false
    }
  }

  private fun copyDroppedUriToCache(context: Context, uri: Uri): String? {
    if (uri.scheme == "file") return uri.toString()
    return try {
      val dropDir = File(context.cacheDir, "canvexa-drops")
      if (!dropDir.exists()) dropDir.mkdirs()
      val mime = context.contentResolver.getType(uri)
      val ext = when (mime) {
        "image/png" -> ".png"
        "image/jpeg" -> ".jpg"
        "image/webp" -> ".webp"
        "application/pdf" -> ".pdf"
        else -> ".bin"
      }
      val dest = File(dropDir, "${UUID.randomUUID()}$ext")
      context.contentResolver.openInputStream(uri)?.use { input ->
        dest.outputStream().use { output ->
          input.copyTo(output)
        }
      } ?: return null
      Uri.fromFile(dest).toString()
    } catch (_: Throwable) {
      null
    }
  }

  private fun mapAndroidKeyCode(keyCode: Int): String? {
    if (keyCode in KeyEvent.KEYCODE_A..KeyEvent.KEYCODE_Z) {
      return ('a' + (keyCode - KeyEvent.KEYCODE_A)).toString()
    }
    if (keyCode in KeyEvent.KEYCODE_0..KeyEvent.KEYCODE_9) {
      return ('0' + (keyCode - KeyEvent.KEYCODE_0)).toString()
    }
    return when (keyCode) {
      KeyEvent.KEYCODE_EQUALS -> "="
      KeyEvent.KEYCODE_MINUS -> "-"
      KeyEvent.KEYCODE_LEFT_BRACKET -> "["
      KeyEvent.KEYCODE_RIGHT_BRACKET -> "]"
      KeyEvent.KEYCODE_SPACE -> " "
      KeyEvent.KEYCODE_ESCAPE -> "Escape"
      KeyEvent.KEYCODE_DEL -> "Backspace"
      KeyEvent.KEYCODE_FORWARD_DEL -> "Delete"
      KeyEvent.KEYCODE_DPAD_UP -> "ArrowUp"
      KeyEvent.KEYCODE_DPAD_DOWN -> "ArrowDown"
      KeyEvent.KEYCODE_DPAD_LEFT -> "ArrowLeft"
      KeyEvent.KEYCODE_DPAD_RIGHT -> "ArrowRight"
      else -> null
    }
  }
}

private class KeyEventWindowCallback(
  private val delegate: Window.Callback,
  private val onKey: (KeyEvent) -> Unit,
) : Window.Callback by delegate {
  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    onKey(event)
    return delegate.dispatchKeyEvent(event)
  }
}
