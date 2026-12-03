package dev.canvexa.accessibility

import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import com.facebook.react.bridge.ReactContext
import com.facebook.react.uimanager.IllegalViewOperationException
import com.facebook.react.uimanager.UIManagerHelper
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CanvasAccessibilityModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("CanvexaAccessibility")

    AsyncFunction("focus") { tag: Int -> focus(tag) }.runOnQueue(Queues.MAIN)

    View(CanvasKeyboardView::class) {
      Events("onNavigationKey", "onReceiverFocus")
      Prop("active") { view: CanvasKeyboardView, active: Boolean -> view.setActive(active) }
      OnViewDestroys { view: CanvasKeyboardView -> view.setActive(false) }
    }
  }

  private fun focus(tag: Int): String {
    val context = appContext.reactContext as? ReactContext ?: return "unready"
    val manager = context.getSystemService(AccessibilityManager::class.java)
    if (manager?.isTouchExplorationEnabled != true) return "inactive"

    val view = try {
      UIManagerHelper.getUIManagerForReactTag(context, tag)?.resolveView(tag)
    } catch (_: IllegalViewOperationException) {
      null
    }
    if (view == null || !view.isAttachedToWindow || !view.isShown || !view.hasWindowFocus()) return "unready"
    return if (view.isAccessibilityFocused || view.performAccessibilityAction(
        AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS, null
      )) "focused" else "unready"
  }
}
