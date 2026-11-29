import AppKit
import Darwin
import Foundation

struct Configuration: Decodable {
    let projectRoot: String?
    let nodePath: String?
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

    private let autostart = CommandLine.arguments.contains("--autostart")
    private var sourceRoot: URL? { configuration?.projectRoot.map { URL(fileURLWithPath: $0, isDirectory: true) } }
    private var port: Int { Int(ProcessInfo.processInfo.environment["PORT"] ?? "") ?? configuration!.port }
    private var dataFolder: URL {
        if let override = ProcessInfo.processInfo.environment["ORBITA_MD_DATA_DIR"] {
            return URL(fileURLWithPath: override, isDirectory: true)
        }
        if let root = sourceRoot {
            let legacy = root.appendingPathComponent(".folio-data")
            return FileManager.default.fileExists(atPath: legacy.path) ? legacy : root.appendingPathComponent(".orbita-md-data")
        }
        return FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("OrbitaMD")
    }
    private var browserURL: URL { URL(string: "http://orbita.localhost:\(port)/")! }
    private var logURL: URL {
        return dataFolder.appendingPathComponent("launcher.log")
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        installMenu()
        do {
            guard let url = Bundle.main.url(forResource: "launcher", withExtension: "json") else {
                throw LauncherError.message("В приложении отсутствуют настройки запуска. Пересоберите лаунчер.")
            }
            configuration = try JSONDecoder().decode(Configuration.self, from: Data(contentsOf: url))
            initialLaunchHandled = true
            openEditor(openBrowser: !quietLaunch && !autostart)
        } catch { showError(error) }
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if initialLaunchHandled { openEditor(openBrowser: true) }
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        if sourceRoot == nil, serverProcess?.isRunning == true { serverProcess?.terminate() }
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
                if openBrowser { await activateEditor() }
            } catch {
                if serverProcess?.isRunning == true { serverProcess?.terminate() }
                showError(error)
            }
        }
    }

    private func probe() async -> ServerState {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/api/health")!)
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
            throw LauncherError.message("Порт \(port) занят другим приложением или старой версией сервера. Остановите прежний сервер и нажмите значок OrbitaMD ещё раз. Чужие процессы не останавливаются автоматически.")
        case .absent: break
        }
        if serverProcess?.isRunning != true {
            let executable: URL
            var arguments = [autostart ? "--autostart" : "--no-open"]
            if let root = sourceRoot, let node = configuration?.nodePath {
                executable = URL(fileURLWithPath: node)
                let script = root.appendingPathComponent("server/index.mjs")
                guard FileManager.default.fileExists(atPath: script.path) else {
                    throw LauncherError.message("Папка проекта перемещена или удалена: \(root.path)")
                }
                arguments.insert(script.path, at: 0)
            } else {
                executable = Bundle.main.executableURL!.deletingLastPathComponent().appendingPathComponent("orbita-runtime")
            }
            try FileManager.default.createDirectory(at: logURL.deletingLastPathComponent(), withIntermediateDirectories: true)
            let log = try appendLog()
            let process = Process()
            process.executableURL = executable
            process.arguments = arguments
            // Server paths are absolute. Avoid Node's initial getcwd() traversing
            // Documents before macOS has resolved the application's file access.
            process.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
            var environment = ProcessInfo.processInfo.environment
            environment["PORT"] = String(port)
            environment["ORBITA_MD_DATA_DIR"] = dataFolder.path
            environment["PATH"] = ([executable.deletingLastPathComponent().path, "/opt/homebrew/bin", "/usr/local/bin", environment["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"]).joined(separator: ":")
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
            case .occupied: throw LauncherError.message("Порт \(port) занят другим приложением.")
            case .absent: break
            }
            if serverProcess?.isRunning == false {
                throw LauncherError.message("Сервер завершился при запуске. Подробности: \(logURL.path)")
            }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        throw LauncherError.message("Сервер не ответил вовремя. Подробности: \(logURL.path)")
    }

    private func activateEditor() async {
        if focusExistingTab() { return }
        // Have the server deliver its ticket directly to the default browser.
        let control = URL(string: "http://127.0.0.1:\(port)/api/pair/open")!
        var request = URLRequest(url: control)
        request.httpMethod = "POST"
        request.timeoutInterval = 12
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("1", forHTTPHeaderField: "X-Orbita-Pairing")
        request.httpBody = Data(#"{"canonical":true}"#.utf8)
        if let (_, response) = try? await session.data(for: request),
           let http = response as? HTTPURLResponse, http.statusCode == 200 { return }
        // Older servers can still open the editor by its ordinary URL.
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
        let origins = ["orbita.localhost", "orbita-md.localhost", "folio.localhost", "127.0.0.1", "localhost"].map { "http://\($0):\(port)/" }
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
