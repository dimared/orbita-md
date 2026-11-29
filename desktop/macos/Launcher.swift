import AppKit
import Darwin
import Foundation

struct Configuration: Decodable {
    let projectRoot: String
    let nodePath: String
    let port: Int
}

enum LauncherError: LocalizedError {
    case message(String)
    var errorDescription: String? {
        switch self { case .message(let text): return text }
    }
}

enum ServerState { case ready, absent, occupied }

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var configuration: Configuration?
    private var serverProcess: Process?
    private var logHandle: FileHandle?
    private var busy = false
    private var initialLaunchHandled = false
    private let session = URLSession(configuration: .ephemeral)
    private let quietLaunch = CommandLine.arguments.contains("--no-open")

    private var root: URL { URL(fileURLWithPath: configuration!.projectRoot, isDirectory: true) }
    private var browserURL: URL { URL(string: "http://orbita.localhost:\(configuration!.port)/")! }
    private var logURL: URL {
        let legacy = root.appendingPathComponent(".folio-data", isDirectory: true)
        let data = FileManager.default.fileExists(atPath: legacy.path) ? legacy : root.appendingPathComponent(".orbita-md-data", isDirectory: true)
        return data.appendingPathComponent("launcher.log")
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMenu()
        do {
            guard let url = Bundle.main.url(forResource: "launcher", withExtension: "json") else {
                throw LauncherError.message("В приложении отсутствуют настройки запуска. Пересоберите лаунчер.")
            }
            configuration = try JSONDecoder().decode(Configuration.self, from: Data(contentsOf: url))
            initialLaunchHandled = true
            openEditor(openBrowser: !quietLaunch)
        } catch { showError(error) }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if initialLaunchHandled { openEditor(openBrowser: true) }
        return false
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    func applicationDockMenu(_ sender: NSApplication) -> NSMenu? {
        let menu = NSMenu()
        menu.addItem(item("Открыть редактор", action: #selector(openFromMenu)))
        menu.addItem(item("Показать журнал запуска", action: #selector(revealLog)))
        return menu
    }

    private func item(_ title: String, action: Selector, key: String = "") -> NSMenuItem {
        let result = NSMenuItem(title: title, action: action, keyEquivalent: key)
        result.target = self
        return result
    }

    private func installMenu() {
        let main = NSMenu()
        let appItem = NSMenuItem()
        let menu = NSMenu(title: "OrbitaMD")
        menu.addItem(item("О программе OrbitaMD", action: #selector(about)))
        menu.addItem(.separator())
        menu.addItem(item("Открыть редактор", action: #selector(openFromMenu), key: "o"))
        menu.addItem(item("Показать журнал запуска", action: #selector(revealLog)))
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "Завершить OrbitaMD", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        quit.target = NSApp
        menu.addItem(quit)
        appItem.submenu = menu
        main.addItem(appItem)
        NSApp.mainMenu = main
    }

    @objc private func openFromMenu() { openEditor(openBrowser: true) }
    @objc private func about() { NSApp.orderFrontStandardAboutPanel(nil) }
    @objc private func revealLog() {
        guard configuration != nil else { return }
        NSWorkspace.shared.activateFileViewerSelecting([logURL])
    }

    private func openEditor(openBrowser: Bool) {
        guard !busy, configuration != nil else { return }
        busy = true
        NSApp.dockTile.badgeLabel = "…"
        Task {
            defer { busy = false; NSApp.dockTile.badgeLabel = nil }
            do {
                try await ensureServer()
                if openBrowser { activateEditor() }
            } catch {
                if serverProcess?.isRunning == true { serverProcess?.terminate() }
                showError(error)
            }
        }
    }

    private func probe() async -> ServerState {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(configuration!.port)/api/health")!)
        request.timeoutInterval = 1
        request.cachePolicy = .reloadIgnoringLocalCacheData
        do {
            let (data, response) = try await session.data(for: request)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                  let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  result["app"] as? String == "orbita-md" else { return .occupied }
            return .ready
        } catch { return .absent }
    }

    private func ensureServer() async throws {
        switch await probe() {
        case .ready: return
        case .occupied:
            throw LauncherError.message("Порт \(configuration!.port) занят другим приложением или старой версией сервера. Остановите прежний сервер и нажмите значок OrbitaMD ещё раз. Чужие процессы не останавливаются автоматически.")
        case .absent: break
        }
        guard FileManager.default.fileExists(atPath: root.appendingPathComponent("server/index.mjs").path) else {
            throw LauncherError.message("Папка проекта перемещена или удалена: \(root.path). Пересоберите лаунчер из новой папки командой pnpm app:macos.")
        }
        if serverProcess?.isRunning != true {
            guard FileManager.default.isExecutableFile(atPath: configuration!.nodePath) else {
                throw LauncherError.message("Не найден Node.js: \(configuration!.nodePath). Установите Node.js 22.12+ и пересоберите лаунчер.")
            }
            try FileManager.default.createDirectory(at: logURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            let log = try appendLog()
            let process = Process()
            process.executableURL = URL(fileURLWithPath: configuration!.nodePath)
            process.arguments = [root.appendingPathComponent("server/index.mjs").path, "--no-open"]
            // Server paths are absolute. Avoid Node's initial getcwd() traversing
            // Documents before macOS has resolved the application's file access.
            process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
            var environment = ProcessInfo.processInfo.environment
            environment["PORT"] = String(configuration!.port)
            environment["PATH"] = ([URL(fileURLWithPath: configuration!.nodePath).deletingLastPathComponent().path, "/opt/homebrew/bin", "/usr/local/bin", environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"]).joined(separator: ":")
            process.environment = environment
            process.standardInput = FileHandle.nullDevice
            process.standardOutput = log
            process.standardError = log
            try process.run()
            serverProcess = process
            logHandle = log
        }
        // The first start can wait for macOS's Documents-folder permission.
        let deadline = Date().addingTimeInterval(90)
        while Date() < deadline {
            switch await probe() {
            case .ready: return
            case .occupied: throw LauncherError.message("Порт \(configuration!.port) занят другим приложением.")
            case .absent: break
            }
            if serverProcess?.isRunning == false {
                throw LauncherError.message("Сервер завершился при запуске. Подробности: \(logURL.path)")
            }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        throw LauncherError.message("Сервер не ответил вовремя. Подробности: \(logURL.path)")
    }

    private func activateEditor() {
        if focusExistingTab() { return }
        if !NSWorkspace.shared.open(browserURL) {
            showError(LauncherError.message("Не удалось открыть браузер. Откройте \(browserURL.absoluteString) вручную."))
        }
    }

    // Only inspect the default browser. Selecting a tab preserves its project,
    // unsaved editor state and history; the URL is never replaced or reloaded.
    private func focusExistingTab() -> Bool {
        guard let browser = NSWorkspace.shared.urlForApplication(toOpen: browserURL),
              let id = Bundle(url: browser)?.bundleIdentifier,
              !NSRunningApplication.runningApplications(withBundleIdentifier: id).isEmpty else { return false }
        let safari = id == "com.apple.Safari" || id == "com.apple.SafariTechnologyPreview"
        let chromium = ["com.google.Chrome", "com.google.Chrome.beta", "com.google.Chrome.canary", "org.chromium.Chromium", "com.microsoft.edgemac", "com.brave.Browser", "ru.yandex.desktop.yandex-browser"].contains(id)
        guard safari || chromium else { return false }
        let origins = ["orbita.localhost", "orbita-md.localhost", "folio.localhost", "127.0.0.1", "localhost"].map { "http://\($0):\(configuration!.port)/" }
        let conditions = origins.map { "pageURL starts with \"\($0)\"" }.joined(separator: " or ")
        let selectTab = safari ? "set current tab of browserWindow to browserTab" : "set active tab index of browserWindow to tabNumber"
        let unminimize = safari ? "set miniaturized of browserWindow to false" : "set minimized of browserWindow to false"
        let source = """
        with timeout of 10 seconds
          tell application id "\(id)"
            repeat with browserWindow in windows
              set tabNumber to 0
              repeat with browserTab in tabs of browserWindow
                set tabNumber to tabNumber + 1
                set pageURL to URL of browserTab
                if pageURL is not missing value then
                  if \(conditions) then
                    \(selectTab)
                    try
                      \(unminimize)
                      set index of browserWindow to 1
                    end try
                    activate
                    return true
                  end if
                end if
              end repeat
            end repeat
          end tell
        end timeout
        return false
        """
        var error: NSDictionary?
        let result = NSAppleScript(source: source)?.executeAndReturnError(&error)
        // No Accessibility or JavaScript-from-Apple-Events permission is needed.
        // If Automation is denied, ordinary URL opening remains available.
        return error == nil && result?.booleanValue == true
    }

    private func showError(_ error: Error) {
        if configuration != nil, let log = try? appendLog() {
            try? log.write(contentsOf: Data("[OrbitaMD Launcher] \(Date()): \(error.localizedDescription)\n".utf8))
            try? log.close()
        }
        NSApp.activate(ignoringOtherApps: true)
        let alert = NSAlert()
        alert.messageText = "Не удалось открыть OrbitaMD"
        alert.informativeText = error.localizedDescription
        alert.alertStyle = .warning
        alert.addButton(withTitle: "Понятно")
        alert.runModal()
    }

    private func appendLog() throws -> FileHandle {
        try FileManager.default.createDirectory(at: logURL.deletingLastPathComponent(), withIntermediateDirectories: true)
        let descriptor = Darwin.open(logURL.path, O_WRONLY | O_CREAT | O_APPEND, 0o600)
        guard descriptor >= 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        return FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
    }
}

@main
struct Launcher {
    @MainActor static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) { app.run() }
    }
}
