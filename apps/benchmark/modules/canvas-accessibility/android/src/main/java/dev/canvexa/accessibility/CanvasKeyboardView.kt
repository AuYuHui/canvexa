package dev.canvexa.accessibility

import android.content.Context
import android.graphics.Rect
import android.view.KeyEvent
import android.view.View
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class CanvasKeyboardView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onNavigationKey by EventDispatcher()
  private val onReceiverFocus by EventDispatcher()
  private var active = false

  init {
    importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
  }

  fun setActive(value: Boolean) {
    if (active == value) return
    active = value
    isFocusableInTouchMode = value
    isFocusable = value
    if (value) scheduleFocus()
    else if (hasFocus()) clearFocus()
  }

  private fun scheduleFocus() {
    if (!active || !isAttachedToWindow) return
    post { if (active && isAttachedToWindow && hasWindowFocus() && !hasFocus()) requestFocus() }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    scheduleFocus()
  }

  override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
    super.onWindowFocusChanged(hasWindowFocus)
    if (hasWindowFocus) scheduleFocus()
  }

  override fun onFocusChanged(gainFocus: Boolean, direction: Int, previouslyFocusedRect: Rect?) {
    super.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
    onReceiverFocus(mapOf("focused" to gainFocus))
  }

  override fun dispatchKeyEvent(event: KeyEvent): Boolean {
    if (!active || !hasFocus() || event.isAltPressed || event.isCtrlPressed || event.isMetaPressed ||
      (event.isShiftPressed && event.keyCode != KeyEvent.KEYCODE_R)) return super.dispatchKeyEvent(event)
    val command = when (event.keyCode) {
      KeyEvent.KEYCODE_DPAD_UP -> "previous"
      KeyEvent.KEYCODE_DPAD_DOWN -> "next"
      KeyEvent.KEYCODE_MOVE_HOME -> "first"
      KeyEvent.KEYCODE_MOVE_END -> "last"
      KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_NUMPAD_ENTER -> "select"
      KeyEvent.KEYCODE_E -> "edit"
      KeyEvent.KEYCODE_R -> if (event.isShiftPressed) "related-last" else "related-first"
      KeyEvent.KEYCODE_ESCAPE -> "close"
      else -> return super.dispatchKeyEvent(event)
    }
    if (event.action == KeyEvent.ACTION_DOWN && (event.repeatCount == 0 || command == "previous" || command == "next")) {
      onNavigationKey(mapOf("command" to command))
    }
    return true
  }
}
