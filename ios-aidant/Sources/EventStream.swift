import Foundation

/// Server-Sent Events reader used while the app is open (alerts + messages).
/// When the app is closed, iOS cuts it and the APNs notifications take over.
final class EventStream {
    typealias Handler = (_ event: String, _ data: String) -> Void

    private let url: URL
    private let onEvent: Handler
    private let onState: (Bool) -> Void
    private var task: Task<Void, Never>?

    init(url: URL, onEvent: @escaping Handler, onState: @escaping (Bool) -> Void) {
        self.url = url
        self.onEvent = onEvent
        self.onState = onState
    }

    func start() {
        guard task == nil else { return }
        task = Task { [url, onEvent, onState] in
            let configuration = URLSessionConfiguration.default
            configuration.timeoutIntervalForRequest = 3600
            configuration.timeoutIntervalForResource = 24 * 3600
            let session = URLSession(configuration: configuration)
            while !Task.isCancelled {
                do {
                    var request = URLRequest(url: url)
                    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                    request.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
                    let (bytes, response) = try await session.bytes(for: request)
                    guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                        throw URLError(.badServerResponse)
                    }
                    await MainActor.run { onState(true) }
                    var eventName = ""
                    var data = ""
                    for try await line in bytes.lines {
                        if Task.isCancelled { break }
                        if line.hasPrefix("event:") {
                            // `lines` skips empty lines, so a new event name ends the previous event.
                            if !eventName.isEmpty {
                                let name = eventName, payload = data
                                await MainActor.run { onEvent(name, payload) }
                            }
                            eventName = line.dropFirst(6).trimmingCharacters(in: .whitespaces)
                            data = ""
                        } else if line.hasPrefix("data:") {
                            data += line.dropFirst(5).trimmingCharacters(in: .whitespaces)
                            // Each server event has a single data line: dispatch now.
                            let name = eventName.isEmpty ? "message" : eventName, payload = data
                            await MainActor.run { onEvent(name, payload) }
                            eventName = ""
                            data = ""
                        }
                    }
                } catch {
                    // Network change, server restart, app in background: retry below.
                }
                await MainActor.run { onState(false) }
                if Task.isCancelled { break }
                try? await Task.sleep(nanoseconds: 3_000_000_000)
            }
        }
    }

    func stop() {
        task?.cancel()
        task = nil
    }
}
