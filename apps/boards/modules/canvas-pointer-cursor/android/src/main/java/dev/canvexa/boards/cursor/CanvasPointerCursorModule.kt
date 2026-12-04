package dev.canvexa.boards.cursor

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.view.PointerIcon
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.cos
import kotlin.math.sin

class CanvasPointerCursorModule : Module() {
  private val customIcons = HashMap<String, PointerIcon>()

  override fun definition() = ModuleDefinition {
    Name("CanvasPointerCursor")

    Function("setCursor") { cursor: String ->
      applyCursor(cursor)
    }

    OnDestroy {
      customIcons.clear()
    }
  }

  private fun applyCursor(cursor: String) {
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      val decorView = activity.window?.decorView ?: return@runOnUiThread
      decorView.pointerIcon = resolvePointerIcon(activity, cursor)
    }
  }

  private fun resolvePointerIcon(context: Context, cursor: String): PointerIcon {
    if (cursor == "rotate") {
      return customIcons.getOrPut("rotate") { buildRotateIcon(context) }
    }
    if (cursor == "eraser") {
      return customIcons.getOrPut("eraser") { buildEraserIcon(context) }
    }
    val type = when (cursor) {
      "pointer" -> PointerIcon.TYPE_HAND
      "grab" -> PointerIcon.TYPE_GRAB
      "grabbing" -> PointerIcon.TYPE_GRABBING
      "move" -> PointerIcon.TYPE_ALL_SCROLL
      "nwse-resize" -> PointerIcon.TYPE_TOP_LEFT_DIAGONAL_DOUBLE_ARROW
      "nesw-resize" -> PointerIcon.TYPE_TOP_RIGHT_DIAGONAL_DOUBLE_ARROW
      "ew-resize" -> PointerIcon.TYPE_HORIZONTAL_DOUBLE_ARROW
      "ns-resize" -> PointerIcon.TYPE_VERTICAL_DOUBLE_ARROW
      "crosshair" -> PointerIcon.TYPE_CROSSHAIR
      "text" -> PointerIcon.TYPE_TEXT
      else -> PointerIcon.TYPE_ARROW
    }
    return PointerIcon.getSystemIcon(context, type)
  }

  private fun buildRotateIcon(context: Context): PointerIcon {
    val density = context.resources.displayMetrics.density.coerceIn(1f, 4f)
    val size = (28f * density).toInt().coerceAtLeast(24)
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val center = size / 2f
    val radius = size * 0.31f
    val oval = RectF(center - radius, center - radius, center + radius, center + radius)

    val haloPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = 3.8f * density
      strokeCap = Paint.Cap.ROUND
      color = Color.WHITE
    }
    val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = 2.0f * density
      strokeCap = Paint.Cap.ROUND
      color = Color.parseColor("#0F172A")
    }

    canvas.drawArc(oval, -135f, 240f, false, haloPaint)
    canvas.drawArc(oval, -135f, 240f, false, strokePaint)

    val endRad = Math.toRadians(105.0)
    val tipX = center + (cos(endRad) * radius).toFloat()
    val tipY = center + (sin(endRad) * radius).toFloat()
    val tx = (-sin(endRad)).toFloat()
    val ty = cos(endRad).toFloat()
    val rx = cos(endRad).toFloat()
    val ry = sin(endRad).toFloat()
    val headLen = 4.6f * density
    val headWing = 3.6f * density

    val arrow = Path().apply {
      moveTo(tipX + tx * headLen, tipY + ty * headLen)
      lineTo(tipX - tx * (headLen * 0.45f) + rx * headWing, tipY - ty * (headLen * 0.45f) + ry * headWing)
      lineTo(tipX - tx * (headLen * 0.45f) - rx * headWing, tipY - ty * (headLen * 0.45f) - ry * headWing)
      close()
    }
    val arrowHalo = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = 2.2f * density
      strokeJoin = Paint.Join.ROUND
      color = Color.WHITE
    }
    val arrowFill = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.FILL
      color = Color.parseColor("#0F172A")
    }
    canvas.drawPath(arrow, arrowHalo)
    canvas.drawPath(arrow, arrowFill)

    return PointerIcon.create(bitmap, center, center)
  }

  private fun buildEraserIcon(context: Context): PointerIcon {
    val density = context.resources.displayMetrics.density.coerceIn(1f, 4f)
    val size = (28f * density).toInt().coerceAtLeast(24)
    val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val center = size / 2f
    val radius = size * 0.34f

    val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.FILL
      color = Color.argb(64, 255, 255, 255)
    }
    val haloPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = 3.2f * density
      color = Color.WHITE
    }
    val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = 1.6f * density
      color = Color.parseColor("#0F172A")
    }

    canvas.drawCircle(center, center, radius, fillPaint)
    canvas.drawCircle(center, center, radius, haloPaint)
    canvas.drawCircle(center, center, radius, strokePaint)

    return PointerIcon.create(bitmap, center, center)
  }
}
