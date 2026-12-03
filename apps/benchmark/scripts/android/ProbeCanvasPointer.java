import android.os.SystemClock;
import android.view.InputDevice;
import android.view.InputEvent;
import android.view.MotionEvent;
import java.lang.reflect.Method;

/** Sends source-specific pointer events from the Android emulator's test shell. */
public final class ProbeCanvasPointer {
  private final Object input;
  private final Method inject;

  private ProbeCanvasPointer() throws Exception {
    Class<?> manager = Class.forName("android.hardware.input.InputManagerGlobal");
    input = manager.getMethod("getInstance").invoke(null);
    inject = manager.getMethod("injectInputEvent", InputEvent.class, int.class);
  }

  private void send(long down, int action, boolean stylus, float x, float y, float pressure, int buttons) throws Exception {
    MotionEvent.PointerProperties pointer = new MotionEvent.PointerProperties();
    pointer.id = 0;
    pointer.toolType = stylus ? MotionEvent.TOOL_TYPE_STYLUS : MotionEvent.TOOL_TYPE_MOUSE;
    MotionEvent.PointerCoords position = new MotionEvent.PointerCoords();
    position.x = x;
    position.y = y;
    position.pressure = pressure;
    MotionEvent event = MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, 1,
        new MotionEvent.PointerProperties[]{pointer}, new MotionEvent.PointerCoords[]{position},
        0, buttons, 1, 1, 0, 0, stylus ? InputDevice.SOURCE_STYLUS : InputDevice.SOURCE_MOUSE, 0);
    try {
      if (action == MotionEvent.ACTION_BUTTON_PRESS || action == MotionEvent.ACTION_BUTTON_RELEASE) {
        MotionEvent.class.getMethod("setActionButton", int.class).invoke(event, MotionEvent.BUTTON_PRIMARY);
      }
      if (!Boolean.TRUE.equals(inject.invoke(input, event, 2))) throw new IllegalStateException("Input event rejected: " + action);
    } finally {
      event.recycle();
    }
  }

  private void drag(boolean stylus, boolean cancel, float x, float y, float toX, float toY) throws Exception {
    final int samples = 30;
    long down = SystemClock.uptimeMillis();
    int buttons = stylus ? 0 : MotionEvent.BUTTON_PRIMARY;
    send(down, MotionEvent.ACTION_DOWN, stylus, x, y, stylus ? 0.08f : 1, buttons);
    if (!stylus) send(down, MotionEvent.ACTION_BUTTON_PRESS, false, x, y, 1, buttons);
    for (int index = 1; index <= samples; index++) {
      SystemClock.sleep(16);
      float progress = (float) index / samples;
      float force = stylus ? 0.08f + 0.87f * progress : 1;
      send(down, MotionEvent.ACTION_MOVE, stylus, x + (toX - x) * progress, y + (toY - y) * progress, force, buttons);
    }
    if (!stylus && !cancel) send(down, MotionEvent.ACTION_BUTTON_RELEASE, false, toX, toY, 0, 0);
    send(down, cancel ? MotionEvent.ACTION_CANCEL : MotionEvent.ACTION_UP, stylus, toX, toY, 0, 0);
  }

  public static void main(String[] args) throws Exception {
    if (args.length != 4 && args.length != 6) throw new IllegalArgumentException("Expected source action x y [endX endY]");
    boolean stylus = args[0].equals("stylus");
    if (!stylus && !args[0].equals("mouse")) throw new IllegalArgumentException("Unknown source");
    ProbeCanvasPointer probe = new ProbeCanvasPointer();
    float x = Float.parseFloat(args[2]), y = Float.parseFloat(args[3]);
    switch (args[1]) {
      case "hover" -> {
        long down = SystemClock.uptimeMillis();
        probe.send(down, MotionEvent.ACTION_HOVER_ENTER, stylus, x, y, 0, 0);
        SystemClock.sleep(35);
        probe.send(down, MotionEvent.ACTION_HOVER_MOVE, stylus, x + 1, y, 0, 0);
      }
      case "exit" -> probe.send(SystemClock.uptimeMillis(), MotionEvent.ACTION_HOVER_EXIT, stylus, x, y, 0, 0);
      case "drag", "cancel" -> {
        if (args.length != 6) throw new IllegalArgumentException("Drag needs an end point");
        probe.drag(stylus, args[1].equals("cancel"), x, y, Float.parseFloat(args[4]), Float.parseFloat(args[5]));
      }
      default -> throw new IllegalArgumentException("Unknown action");
    }
  }
}
