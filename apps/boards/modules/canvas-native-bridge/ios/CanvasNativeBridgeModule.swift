import ExpoModulesCore
import GameController
import PDFKit
import UIKit
import UniformTypeIdentifiers

public class CanvasNativeBridgeModule: Module {
  private lazy var controller = CanvasNativeBridgeController { [weak self] eventName, payload in
    self?.sendEvent(eventName, payload)
  }

  public func definition() -> ModuleDefinition {
    Name("CanvasNativeBridge")

    Events("onKeyShortcut", "onModifiersChanged", "onExternalDrop")

    OnCreate {
      self.controller.attach()
    }

    OnStartObserving("onKeyShortcut") {
      self.controller.attach()
    }

    OnStartObserving("onModifiersChanged") {
      self.controller.attach()
    }

    OnStartObserving("onExternalDrop") {
      self.controller.attach()
    }

    AsyncFunction("renderPdfPageAsync") { (fileUri: String, pageIndex: Int, maxWidth: Double) -> [String: Any]? in
      return CanvasPdfRenderer.renderPage(fileUri: fileUri, pageIndex: pageIndex, maxWidth: maxWidth)
    }

    Function("triggerHaptic") { (style: String) in
      CanvasHaptics.trigger(style: style)
    }

    OnDestroy {
      self.controller.detach()
    }
  }
}

private enum CanvasHaptics {
  static func trigger(style: String) {
    DispatchQueue.main.async {
      switch style {
      case "selection":
        let generator = UISelectionFeedbackGenerator()
        generator.prepare()
        generator.selectionChanged()
      case "medium":
        let generator = UIImpactFeedbackGenerator(style: .medium)
        generator.prepare()
        generator.impactOccurred()
      default:
        let generator = UIImpactFeedbackGenerator(style: .light)
        generator.prepare()
        generator.impactOccurred()
      }
    }
  }
}

private enum CanvasPdfRenderer {
  static func renderPage(fileUri: String, pageIndex: Int, maxWidth: Double) -> [String: Any]? {
    let trimmed = fileUri.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, pageIndex >= 0 else { return nil }
    let url: URL? = trimmed.hasPrefix("file://") ? URL(string: trimmed) : URL(fileURLWithPath: trimmed)
    guard let fileUrl = url, let document = PDFDocument(url: fileUrl) else { return nil }
    let pageCount = document.pageCount
    guard pageCount > 0, pageIndex < pageCount, let page = document.page(at: pageIndex) else { return nil }

    let mediaBox = page.bounds(for: .mediaBox)
    let rotated = abs(page.rotation) % 180 == 90
    let pageWidth = rotated ? mediaBox.height : mediaBox.width
    let pageHeight = rotated ? mediaBox.width : mediaBox.height
    guard pageWidth > 0, pageHeight > 0 else { return nil }

    let clampedMax = max(32.0, min(2400.0, maxWidth.isFinite ? maxWidth : 560.0))
    let scale = min(3.0, clampedMax / Double(pageWidth))
    let targetWidth = max(1, Int((Double(pageWidth) * scale).rounded()))
    let targetHeight = max(1, Int((Double(pageHeight) * scale).rounded()))
    let targetSize = CGSize(width: targetWidth, height: targetHeight)

    let pageImage = page.thumbnail(of: targetSize, for: .mediaBox)
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1.0
    format.opaque = true
    let renderer = UIGraphicsImageRenderer(size: targetSize, format: format)
    let flattened = renderer.image { ctx in
      UIColor.white.setFill()
      ctx.fill(CGRect(origin: .zero, size: targetSize))
      pageImage.draw(in: CGRect(origin: .zero, size: targetSize))
    }

    guard let pngData = flattened.pngData() else { return nil }
    return [
      "base64Png": pngData.base64EncodedString(),
      "width": targetWidth,
      "height": targetHeight,
      "pageCount": pageCount,
    ]
  }
}

private final class CanvasNativeBridgeController: NSObject {
  private let emit: (String, [String: Any]) -> Void
  private weak var attachedView: UIView?
  private var dropInteraction: UIDropInteraction?
  private var keyboardObservers: [NSObjectProtocol] = []
  private var lastModifiers: (shift: Bool, alt: Bool, meta: Bool, space: Bool) = (false, false, false, false)

  init(emit: @escaping (String, [String: Any]) -> Void) {
    self.emit = emit
    super.init()
  }

  func attach() {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      self.ensureDropInteractionAttached()
      self.ensureKeyboardConnected()
    }
  }

  func detach() {
    DispatchQueue.main.async { [weak self] in
      guard let self else { return }
      if let view = self.attachedView, let interaction = self.dropInteraction {
        view.removeInteraction(interaction)
      }
      self.attachedView = nil
      self.dropInteraction = nil

      for token in self.keyboardObservers {
        NotificationCenter.default.removeObserver(token)
      }
      self.keyboardObservers.removeAll()
      GCKeyboard.coalesced?.keyboardInput?.keyChangedHandler = nil
      self.lastModifiers = (false, false, false, false)
    }
  }

  private func activeWindow() -> UIWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let activeScene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first
    return activeScene?.windows.first(where: { $0.isKeyWindow }) ?? activeScene?.windows.first
  }

  private func activeRootView() -> UIView? {
    return activeWindow()?.rootViewController?.view
  }

  private func isEditingTextInput() -> Bool {
    guard let window = activeWindow(), let responder = findFirstResponder(in: window) else {
      return false
    }
    return responder is UITextField || responder is UITextView
  }

  private func findFirstResponder(in view: UIView) -> UIView? {
    if view.isFirstResponder { return view }
    for subview in view.subviews {
      if let found = findFirstResponder(in: subview) {
        return found
      }
    }
    return nil
  }

  private func ensureDropInteractionAttached() {
    guard let rootView = activeRootView() else { return }
    if attachedView === rootView, dropInteraction != nil { return }
    if let oldView = attachedView, let oldInteraction = dropInteraction {
      oldView.removeInteraction(oldInteraction)
    }
    let interaction = UIDropInteraction(delegate: self)
    rootView.addInteraction(interaction)
    attachedView = rootView
    dropInteraction = interaction
  }

  private func ensureKeyboardConnected() {
    if keyboardObservers.isEmpty {
      let connectToken = NotificationCenter.default.addObserver(
        forName: .GCKeyboardDidConnect,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.bindCoalescedKeyboard()
      }
      let disconnectToken = NotificationCenter.default.addObserver(
        forName: .GCKeyboardDidDisconnect,
        object: nil,
        queue: .main
      ) { [weak self] _ in
        self?.resetModifiersIfNeeded()
      }
      keyboardObservers = [connectToken, disconnectToken]
    }
    bindCoalescedKeyboard()
  }

  private func resetModifiersIfNeeded() {
    if lastModifiers.shift || lastModifiers.alt || lastModifiers.meta || lastModifiers.space {
      lastModifiers = (false, false, false, false)
      emit("onModifiersChanged", [
        "shift": false,
        "alt": false,
        "meta": false,
        "space": false,
      ])
    }
  }

  private func bindCoalescedKeyboard() {
    guard let keyboardInput = GCKeyboard.coalesced?.keyboardInput else { return }
    keyboardInput.keyChangedHandler = { [weak self] keyboard, _, keyCode, pressed in
      let shift = (keyboard.button(forKeyCode: .leftShift)?.isPressed ?? false)
        || (keyboard.button(forKeyCode: .rightShift)?.isPressed ?? false)
      let alt = (keyboard.button(forKeyCode: .leftAlt)?.isPressed ?? false)
        || (keyboard.button(forKeyCode: .rightAlt)?.isPressed ?? false)
      let meta = (keyboard.button(forKeyCode: .leftGUI)?.isPressed ?? false)
        || (keyboard.button(forKeyCode: .rightGUI)?.isPressed ?? false)
      let ctrl = (keyboard.button(forKeyCode: .leftControl)?.isPressed ?? false)
        || (keyboard.button(forKeyCode: .rightControl)?.isPressed ?? false)
      let space = keyboard.button(forKeyCode: .spacebar)?.isPressed ?? false

      DispatchQueue.main.async { [weak self] in
        guard let self else { return }
        if self.lastModifiers.shift != shift
          || self.lastModifiers.alt != alt
          || self.lastModifiers.meta != meta
          || self.lastModifiers.space != space {
          self.lastModifiers = (shift, alt, meta, space)
          self.emit("onModifiersChanged", [
            "shift": shift,
            "alt": alt,
            "meta": meta,
            "space": space,
          ])
        }

        guard pressed, !self.isEditingTextInput() else { return }
        guard let mappedKey = Self.mapKeyCode(keyCode) else { return }
        let isActionKey = meta || ctrl || mappedKey == " " || mappedKey == "Escape"
          || mappedKey == "Backspace" || mappedKey == "Delete" || mappedKey.hasPrefix("Arrow")
        guard isActionKey else { return }

        self.emit("onKeyShortcut", [
          "key": mappedKey,
          "shift": shift,
          "alt": alt,
          "meta": meta,
          "ctrl": ctrl,
        ])
      }
    }
  }

  private static func mapKeyCode(_ code: GCKeyCode) -> String? {
    switch code {
    case .keyA: return "a"
    case .keyB: return "b"
    case .keyC: return "c"
    case .keyD: return "d"
    case .keyE: return "e"
    case .keyF: return "f"
    case .keyG: return "g"
    case .keyH: return "h"
    case .keyI: return "i"
    case .keyJ: return "j"
    case .keyK: return "k"
    case .keyL: return "l"
    case .keyM: return "m"
    case .keyN: return "n"
    case .keyO: return "o"
    case .keyP: return "p"
    case .keyQ: return "q"
    case .keyR: return "r"
    case .keyS: return "s"
    case .keyT: return "t"
    case .keyU: return "u"
    case .keyV: return "v"
    case .keyW: return "w"
    case .keyX: return "x"
    case .keyY: return "y"
    case .keyZ: return "z"
    case .zero: return "0"
    case .one: return "1"
    case .two: return "2"
    case .three: return "3"
    case .four: return "4"
    case .five: return "5"
    case .six: return "6"
    case .seven: return "7"
    case .eight: return "8"
    case .nine: return "9"
    case .equalSign: return "="
    case .hyphen: return "-"
    case .openBracket: return "["
    case .closeBracket: return "]"
    case .spacebar: return " "
    case .escape: return "Escape"
    case .deleteOrBackspace: return "Backspace"
    case .deleteForward: return "Delete"
    case .upArrow: return "ArrowUp"
    case .downArrow: return "ArrowDown"
    case .leftArrow: return "ArrowLeft"
    case .rightArrow: return "ArrowRight"
    default: return nil
    }
  }
}

extension CanvasNativeBridgeController: UIDropInteractionDelegate {
  func dropInteraction(_ interaction: UIDropInteraction, canHandle session: UIDropSession) -> Bool {
    let acceptedTypes = [
      UTType.image.identifier,
      UTType.pdf.identifier,
      UTType.fileURL.identifier,
      UTType.url.identifier,
      UTType.plainText.identifier,
    ]
    return session.hasItemsConforming(toTypeIdentifiers: acceptedTypes)
  }

  func dropInteraction(
    _ interaction: UIDropInteraction,
    sessionDidUpdate session: UIDropSession
  ) -> UIDropProposal {
    return UIDropProposal(operation: .copy)
  }

  func dropInteraction(_ interaction: UIDropInteraction, performDrop session: UIDropSession) {
    let location = interaction.view.map { session.location(in: $0) } ?? .zero
    let group = DispatchGroup()
    let lock = NSLock()
    var collectedUris: [String] = []
    var collectedTexts: [String] = []

    let dropDir = FileManager.default.temporaryDirectory.appendingPathComponent("canvexa-drops", isDirectory: true)
    try? FileManager.default.createDirectory(at: dropDir, withIntermediateDirectories: true)

    for item in session.items {
      let provider = item.itemProvider
      if provider.hasItemConformingToTypeIdentifier(UTType.pdf.identifier) {
        group.enter()
        provider.loadFileRepresentation(forTypeIdentifier: UTType.pdf.identifier) { url, _ in
          if let src = url, let copied = Self.copyDroppedFile(from: src, toDir: dropDir, fallbackExt: "pdf") {
            lock.lock()
            collectedUris.append(copied.absoluteString)
            lock.unlock()
          }
          group.leave()
        }
      } else if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
        group.enter()
        provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
          if let src = url, let copied = Self.copyDroppedFile(from: src, toDir: dropDir, fallbackExt: "png") {
            lock.lock()
            collectedUris.append(copied.absoluteString)
            lock.unlock()
          }
          group.leave()
        }
      } else if provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
        group.enter()
        provider.loadFileRepresentation(forTypeIdentifier: UTType.fileURL.identifier) { url, _ in
          if let src = url, let copied = Self.copyDroppedFile(from: src, toDir: dropDir, fallbackExt: "bin") {
            lock.lock()
            collectedUris.append(copied.absoluteString)
            lock.unlock()
          }
          group.leave()
        }
      } else if provider.canLoadObject(ofClass: NSURL.self) {
        group.enter()
        _ = provider.loadObject(ofClass: NSURL.self) { object, _ in
          if let nsUrl = object as? NSURL, let str = nsUrl.absoluteString, !str.isEmpty {
            lock.lock()
            collectedTexts.append(str)
            lock.unlock()
          }
          group.leave()
        }
      } else if provider.canLoadObject(ofClass: NSString.self) {
        group.enter()
        _ = provider.loadObject(ofClass: NSString.self) { object, _ in
          if let str = object as? String, !str.isEmpty {
            lock.lock()
            collectedTexts.append(str)
            lock.unlock()
          }
          group.leave()
        }
      }
    }

    group.notify(queue: .main) { [weak self] in
      guard let self else { return }
      let joinedText = collectedTexts.joined(separator: "\n")
      guard !collectedUris.isEmpty || !joinedText.isEmpty else { return }
      var payload: [String: Any] = [
        "x": Double(location.x),
        "y": Double(location.y),
        "uris": collectedUris,
      ]
      if !joinedText.isEmpty {
        payload["text"] = joinedText
      }
      self.emit("onExternalDrop", payload)
    }
  }

  private static func copyDroppedFile(from source: URL, toDir: URL, fallbackExt: String) -> URL? {
    let ext = source.pathExtension.isEmpty ? fallbackExt : source.pathExtension
    let dest = toDir.appendingPathComponent("\(UUID().uuidString).\(ext)")
    do {
      if FileManager.default.fileExists(atPath: dest.path) {
        try FileManager.default.removeItem(at: dest)
      }
      try FileManager.default.copyItem(at: source, to: dest)
      return dest
    } catch {
      return nil
    }
  }
}
