import android.app.UiAutomation;
import android.os.HandlerThread;
import android.os.Looper;
import android.os.SystemClock;
import android.view.accessibility.AccessibilityNodeInfo;
import java.lang.reflect.Constructor;
import java.util.ArrayDeque;

public final class SemanticActionProbe {
  private static AccessibilityNodeInfo find(UiAutomation automation, String label, String action) {
    ArrayDeque<AccessibilityNodeInfo> queue = new ArrayDeque<>();
    AccessibilityNodeInfo root = automation.getRootInActiveWindow();
    if (root != null) queue.add(root);
    while (!queue.isEmpty()) {
      AccessibilityNodeInfo node = queue.remove();
      if ("dev.canvexa.benchmark".contentEquals(node.getPackageName() == null ? "" : node.getPackageName())
          && (label.contentEquals(node.getContentDescription() == null ? "" : node.getContentDescription())
          || label.contentEquals(node.getText() == null ? "" : node.getText()))
          && (action.equals("-") || node.getActionList().stream().anyMatch(a -> action.contentEquals(a.getLabel() == null ? "" : a.getLabel())))) return node;
      for (int i = 0; i < node.getChildCount(); i++) {
        AccessibilityNodeInfo child = node.getChild(i);
        if (child != null) queue.add(child);
      }
    }
    return null;
  }

  public static void main(String[] args) throws Exception {
    if (Looper.getMainLooper() == null) Looper.prepareMainLooper();
    HandlerThread thread = new HandlerThread("CanvexaSemanticProbe");
    thread.start();
    Class<?> connection = Class.forName("android.app.IUiAutomationConnection");
    Constructor<UiAutomation> constructor = UiAutomation.class.getConstructor(Looper.class, connection);
    UiAutomation automation = constructor.newInstance(thread.getLooper(), Class.forName("android.app.UiAutomationConnection").getConstructor().newInstance());
    UiAutomation.class.getMethod("connect", int.class).invoke(automation, UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
    try {
      long until = SystemClock.uptimeMillis() + 5000;
      AccessibilityNodeInfo node;
      do {
        node = find(automation, args[0], args[1]);
        if (node == null) SystemClock.sleep(150);
      } while (node == null && SystemClock.uptimeMillis() < until);
      if (node == null) throw new IllegalStateException("Missing semantic node " + args[0]);
      System.out.println("target=" + args[0] + " focused=" + node.isAccessibilityFocused() + " actions=" + node.getActionList());
      if (!args[1].equals("-")) {
        for (AccessibilityNodeInfo.AccessibilityAction action : node.getActionList()) {
          if (args[1].contentEquals(action.getLabel() == null ? "" : action.getLabel())) {
            if (!node.performAction(action.getId())) throw new IllegalStateException("Rejected " + args[1]);
            System.out.println("performed=" + args[1]);
            break;
          }
        }
      }
    } finally {
      UiAutomation.class.getMethod("disconnect").invoke(automation);
      thread.quitSafely();
    }
  }
}
