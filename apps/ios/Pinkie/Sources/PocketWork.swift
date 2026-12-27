import CryptoKit
import Foundation

struct PocketTurn: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let stage, state: String
    let since, at: Int64
    let steps, failed: Int
    var taskUsage: TaskUsage? = nil
    var restored: Bool? = nil
}

struct PocketFile: Decodable, Equatable, Identifiable, Sendable {
    let id, title, kind, run, sha: String
    let v, size: Int
    let at: Int64
    let ready: Bool

    var versionKey: String { "\(self.id):\(self.v)" }
    var unavailable: String {
        if self.size > 20 * 1024 * 1024 { return "超过 20 MiB · 请在电脑查看或拆分" }
        if self.size == 0 { return "空文件 · 请在电脑核对" }
        return "该版本副本不可用 · 请在电脑查看"
    }

    var bytes: String { ByteCountFormatter.string(fromByteCount: Int64(self.size), countStyle: .file) }
    var safeName: String {
        let last = self.title.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
        return last.isEmpty || last.hasPrefix(".") || last.contains(where: { $0.isNewline }) ? "Pinkie.txt" : last
    }
}

struct PocketShelf: Decodable, Equatable, Sendable {
    var tasks: [PocketTurn] = []
    var files: [PocketFile] = []
}

struct PocketWorkClient: Sendable {
    let request: PinkieRequest

    func list(_ session: String) async throws -> PocketShelf {
        let data = try await self.request("pinkie.phone.desk", jsonText(["session": session, "deliveryVersions": true]), 12)
        return try JSONDecoder().decode(PocketShelf.self, from: data)
    }

    // Never retry a refusal or a corrupt reply. Each retry is for the
    // original session, immutable version and exact first missing byte.
    private func readChunk(_ params: String) async throws -> Data {
        var retries = 0
        while true {
            try Task.checkCancellation()
            do {
                return try await self.request("pinkie.phone.chunk", params, 20)
            } catch let error as URLError {
                guard retries < 2, [URLError.Code.timedOut, .networkConnectionLost, .notConnectedToInternet].contains(error.code) else { throw error }
                retries += 1
                try await Task.sleep(for: .milliseconds(500 * retries))
            }
        }
    }

    func fetch(_ file: PocketFile, session: String, progress: @Sendable (Int) async -> Void) async throws -> URL {
        struct Part: Decodable { let offset: Int; let data: Data }
        let invalid = PinkieProblem(text: "文件不完整，请重新下载。")
        guard file.ready, (1...20 * 1024 * 1024).contains(file.size) else { throw invalid }
        var contents = Data()
        while contents.count < file.size {
            try Task.checkCancellation()
            let params = jsonText(["session": session, "id": file.id, "v": file.v, "offset": contents.count])
            let raw = try await self.readChunk(params)
            try Task.checkCancellation()
            let part = try JSONDecoder().decode(Part.self, from: raw)
            guard part.offset == contents.count, !part.data.isEmpty, part.data.count <= min(262144, file.size - contents.count) else { throw invalid }
            contents.append(part.data)
            await progress(contents.count)
        }
        try Task.checkCancellation()
        let actual = SHA256.hash(data: contents).map { String(format: "%02x", $0) }.joined()
        guard actual == file.sha else { throw invalid }
        let base = FileManager.default.temporaryDirectory.appendingPathComponent("Pinkie-" + UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
        let url = base.appendingPathComponent(file.safeName)
        try contents.write(to: url, options: [.atomic, .completeFileProtection])
        return url
    }
}
