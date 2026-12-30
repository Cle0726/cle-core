import CryptoKit
import Foundation
import OpenClawKit
import Security

enum PinkieE2EError: Error, Equatable, Sendable {
    case invalidAck
    case malformedAck
    case identityMismatch
    case badSignature
    case badFrame
    case sequenceMismatch
    case plaintextAfterE2E
}

struct PinkieE2EFrame: Equatable, Sendable {
    var isBinary: Bool
    var data: Data
}

struct PinkieE2EResult: Sendable {
    var idPk: String
    var session: PinkieE2ESession
}

/// Bidirectional AES-256-GCM tunnel matching super-pinkie phone-e2e-crypto.mjs.
final class PinkieE2ESession: @unchecked Sendable {
    static let magic: UInt8 = 0xE2
    static let version: UInt8 = 1
    static let flagText: UInt8 = 0
    static let flagBinary: UInt8 = 1
    private static let headerLen = 11
    private static let tagLen = 16
    static let dirP2C: UInt8 = 1
    static let dirC2P: UInt8 = 2

    private let sendKey: SymmetricKey
    private let recvKey: SymmetricKey
    private let sendDir: UInt8
    private let recvDir: UInt8
    private let lock = NSLock()
    private var sendSeq: UInt64 = 0
    private var recvSeq: UInt64 = 0

    init(sendKey: SymmetricKey, recvKey: SymmetricKey, sendDir: UInt8 = PinkieE2ESession.dirP2C, recvDir: UInt8 = PinkieE2ESession.dirC2P) {
        self.sendKey = sendKey
        self.recvKey = recvKey
        self.sendDir = sendDir
        self.recvDir = recvDir
    }

    func sealText(_ text: String) throws -> Data { try self.seal(Data(text.utf8), isBinary: false) }

    func sealBinary(_ data: Data) throws -> Data { try self.seal(data, isBinary: true) }

    func seal(_ plain: Data, isBinary: Bool) throws -> Data {
        let seq: UInt64 = self.lock.withLock {
            let current = self.sendSeq
            self.sendSeq &+= 1
            return current
        }
        var header = Data(capacity: Self.headerLen)
        header.append(Self.magic)
        header.append(Self.version)
        header.append(isBinary ? Self.flagBinary : Self.flagText)
        var bigSeq = seq.bigEndian
        withUnsafeBytes(of: &bigSeq) { header.append(contentsOf: $0) }
        let nonce = try AES.GCM.Nonce(data: Self.makeIv(dir: self.sendDir, seq: seq))
        let sealed = try AES.GCM.seal(plain, using: self.sendKey, nonce: nonce, authenticating: header)
        var out = Data(capacity: Self.headerLen + sealed.ciphertext.count + Self.tagLen)
        out.append(header)
        out.append(sealed.ciphertext)
        out.append(sealed.tag)
        return out
    }

    func open(_ frame: Data) throws -> PinkieE2EFrame {
        guard frame.count >= Self.headerLen + Self.tagLen else { throw PinkieE2EError.badFrame }
        let base = frame.startIndex
        guard frame[base] == Self.magic, frame[base + 1] == Self.version else { throw PinkieE2EError.badFrame }
        let flags = frame[base + 2]
        guard flags == Self.flagText || flags == Self.flagBinary else { throw PinkieE2EError.badFrame }
        var bigSeq: UInt64 = 0
        _ = withUnsafeMutableBytes(of: &bigSeq) { frame.copyBytes(to: $0, from: (base + 3)..<(base + 11)) }
        let seq = UInt64(bigEndian: bigSeq)
        let expected = self.lock.withLock { self.recvSeq }
        guard seq == expected else { throw PinkieE2EError.sequenceMismatch }
        let header = frame[base..<(base + Self.headerLen)]
        let tagStart = frame.endIndex - Self.tagLen
        let body = frame[(base + Self.headerLen)..<tagStart]
        let tag = frame[tagStart..<frame.endIndex]
        let nonce = try AES.GCM.Nonce(data: Self.makeIv(dir: self.recvDir, seq: seq))
        let box = try AES.GCM.SealedBox(nonce: nonce, ciphertext: body, tag: tag)
        let plain: Data
        do {
            plain = try AES.GCM.open(box, using: self.recvKey, authenticating: header)
        } catch {
            throw PinkieE2EError.badFrame
        }
        self.lock.withLock { self.recvSeq &+= 1 }
        return PinkieE2EFrame(isBinary: flags == Self.flagBinary, data: plain)
    }

    private static func makeIv(dir: UInt8, seq: UInt64) -> Data {
        var iv = Data([dir, 0, 0, 0])
        var bigSeq = seq.bigEndian
        withUnsafeBytes(of: &bigSeq) { iv.append(contentsOf: $0) }
        return iv
    }
}

/// Client-side X25519 + Ed25519 + HKDF-SHA256 handshake matching phone-e2e-crypto.mjs.
struct PinkieE2EHandshake: Sendable {
    private static let domain = Data("pinkie-e2e-v1\0".utf8)
    private static let infoP2C = Data("pinkie-e2e-v1/p2c".utf8)
    private static let infoC2P = Data("pinkie-e2e-v1/c2p".utf8)

    private let peerPrivate: Curve25519.KeyAgreement.PrivateKey
    private let peerNonce: Data

    init(peerPrivate: Curve25519.KeyAgreement.PrivateKey = .init(), peerNonce: Data? = nil) {
        self.peerPrivate = peerPrivate
        if let peerNonce {
            self.peerNonce = peerNonce
        } else {
            var bytes = Data(count: 16)
            _ = bytes.withUnsafeMutableBytes { SecRandomCopyBytes(kSecRandomDefault, 16, $0.baseAddress!) }
            self.peerNonce = bytes
        }
    }

    func helloJSON() -> String {
        let pk = base64URLEncode(self.peerPrivate.publicKey.rawRepresentation)
        let nonce = base64URLEncode(self.peerNonce)
        return #"{"type":"pinkie.e2e.hello","v":1,"pk":"\#(pk)","nonce":"\#(nonce)"}"#
    }

    func finish(_ ackJSON: String, pinnedIdPk: String? = nil) throws -> PinkieE2EResult {
        struct Ack: Decodable {
            var type: String?
            var v: Int?
            var pk: String?
            var nonce: String?
            var idPk: String?
            var sig: String?
        }
        guard let ack = try? JSONDecoder().decode(Ack.self, from: Data(ackJSON.utf8)),
              ack.type == "pinkie.e2e.ack",
              ack.v == Int(PinkieE2ESession.version)
        else { throw PinkieE2EError.invalidAck }
        guard let idPk = ack.idPk,
              let hostPk = base64URLDecode(ack.pk, minLen: 32, maxLen: 32),
              let hostNonce = base64URLDecode(ack.nonce, minLen: 16, maxLen: 32),
              let idPkRaw = base64URLDecode(idPk, minLen: 32, maxLen: 32),
              let sig = base64URLDecode(ack.sig, minLen: 64, maxLen: 64)
        else { throw PinkieE2EError.malformedAck }
        if let pinnedIdPk, !pinnedIdPk.isEmpty, idPk != pinnedIdPk {
            throw PinkieE2EError.identityMismatch
        }
        var transcript = Data()
        transcript.append(Self.domain)
        transcript.append(self.peerPrivate.publicKey.rawRepresentation)
        transcript.append(self.peerNonce)
        transcript.append(hostPk)
        transcript.append(hostNonce)
        let signingKey = try Curve25519.Signing.PublicKey(rawRepresentation: idPkRaw)
        guard signingKey.isValidSignature(sig, for: transcript) else {
            throw PinkieE2EError.badSignature
        }
        let hostPublic = try Curve25519.KeyAgreement.PublicKey(rawRepresentation: hostPk)
        let shared = try self.peerPrivate.sharedSecretFromKeyAgreement(with: hostPublic)
        var salt = Data()
        salt.append(self.peerNonce)
        salt.append(hostNonce)
        let p2c = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: salt, sharedInfo: Self.infoP2C, outputByteCount: 32)
        let c2p = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: salt, sharedInfo: Self.infoC2P, outputByteCount: 32)
        return PinkieE2EResult(idPk: idPk, session: PinkieE2ESession(sendKey: p2c, recvKey: c2p))
    }
}

/// Wraps one URLSessionWebSocketTask with Pinkie E2E handshake and AES-256-GCM framing.
final class PinkieE2EWebSocketTask: WebSocketTasking, @unchecked Sendable {
    private struct TaskBox: @unchecked Sendable {
        let raw: URLSessionWebSocketTask
    }

    private actor Gate {
        private let box: TaskBox
        private let pinnedIdPk: String?
        private let onPin: @Sendable (String) -> Void
        private var handshakeTask: Task<PinkieE2ESession, Error>?
        private var lastSend: Task<Void, Error>?

        init(box: TaskBox, pinnedIdPk: String?, onPin: @escaping @Sendable (String) -> Void) {
            self.box = box
            self.pinnedIdPk = pinnedIdPk
            self.onPin = onPin
        }

        func ensureReady() async throws -> PinkieE2ESession {
            if let existing = self.handshakeTask { return try await existing.value }
            let box = self.box
            let pinnedIdPk = self.pinnedIdPk
            let onPin = self.onPin
            let task = Task<PinkieE2ESession, Error> {
                let handshake = PinkieE2EHandshake()
                try await box.raw.send(.string(handshake.helloJSON()))
                while true {
                    let message = try await box.raw.receive()
                    guard case let .string(text) = message else { continue }
                    guard text.contains("\"pinkie.e2e.ack\"") else { continue }
                    let established = try handshake.finish(text, pinnedIdPk: pinnedIdPk)
                    if pinnedIdPk == nil || pinnedIdPk?.isEmpty == true { onPin(established.idPk) }
                    return established.session
                }
            }
            self.handshakeTask = task
            return try await task.value
        }

        func send(_ message: URLSessionWebSocketTask.Message) async throws {
            let previous = self.lastSend
            let box = self.box
            let next = Task<Void, Error> {
                _ = try? await previous?.value
                let session = try await self.ensureReady()
                let sealed: Data = switch message {
                case let .string(text): try session.sealText(text)
                case let .data(data): try session.sealBinary(data)
                @unknown default: throw PinkieE2EError.badFrame
                }
                try await box.raw.send(.data(sealed))
            }
            self.lastSend = next
            try await next.value
        }

        func cancel() {
            self.handshakeTask?.cancel()
            self.lastSend?.cancel()
        }
    }

    private let raw: URLSessionWebSocketTask
    private let gate: Gate

    init(raw: URLSessionWebSocketTask, pinnedIdPk: String?, onPin: @escaping @Sendable (String) -> Void) {
        self.raw = raw
        self.gate = Gate(box: TaskBox(raw: raw), pinnedIdPk: pinnedIdPk, onPin: onPin)
    }

    var state: URLSessionTask.State { self.raw.state }

    func resume() {
        self.raw.resume()
        let gate = self.gate
        Task { _ = try? await gate.ensureReady() }
    }

    func cancel(with closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        let gate = self.gate
        Task { await gate.cancel() }
        self.raw.cancel(with: closeCode, reason: reason)
    }

    func send(_ message: URLSessionWebSocketTask.Message) async throws {
        try await self.gate.send(message)
    }

    func sendPing(pongReceiveHandler: @escaping @Sendable (Error?) -> Void) {
        self.raw.sendPing(pongReceiveHandler: pongReceiveHandler)
    }

    func receive() async throws -> URLSessionWebSocketTask.Message {
        let session = try await self.gate.ensureReady()
        let incoming = try await self.raw.receive()
        guard case let .data(bytes) = incoming else { throw PinkieE2EError.plaintextAfterE2E }
        let frame = try session.open(bytes)
        if frame.isBinary { return .data(frame.data) }
        guard let text = String(data: frame.data, encoding: .utf8) else { throw PinkieE2EError.badFrame }
        return .string(text)
    }

    func receive(completionHandler: @escaping @Sendable (Result<URLSessionWebSocketTask.Message, Error>) -> Void) {
        Task {
            do {
                completionHandler(.success(try await self.receive()))
            } catch {
                completionHandler(.failure(error))
            }
        }
    }
}

/// WebSocketSessioning implementation that wraps linked Pinkie connections in E2E encryption.
final class PinkieE2EWebSocketSession: WebSocketSessioning, @unchecked Sendable {
    private let session: URLSession
    private let vault: PinkieVault

    private static func defaultSession() -> URLSession {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 300
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }

    init(session: URLSession? = nil, vault: PinkieVault = .init()) {
        self.session = session ?? Self.defaultSession()
        self.vault = vault
    }

    func makeWebSocketTask(url: URL) -> WebSocketTaskBox {
        self.makeWebSocketTask(request: URLRequest(url: url))
    }

    func makeWebSocketTask(request: URLRequest) -> WebSocketTaskBox {
        let raw = self.session.webSocketTask(with: request)
        raw.maximumMessageSize = 16 * 1024 * 1024
        guard let computerId = request.value(forHTTPHeaderField: PinkieAccountAPI.computerHeader), !computerId.isEmpty else {
            return WebSocketTaskBox(task: raw)
        }
        let vault = self.vault
        let task = PinkieE2EWebSocketTask(raw: raw, pinnedIdPk: vault.loadHostPin(computerId)) { idPk in
            vault.saveHostPin(computerId, idPk: idPk)
        }
        return WebSocketTaskBox(task: task)
    }
}

private func base64URLEncode(_ data: Data) -> String {
    data.base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
}

private func base64URLDecode(_ text: String?, minLen: Int, maxLen: Int) -> Data? {
    guard let text, !text.isEmpty else { return nil }
    guard text.utf8.allSatisfy({ b in
        (48...57).contains(b) || (65...90).contains(b) || (97...122).contains(b) || b == 45 || b == 95
    }) else { return nil }
    var std = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    let rem = std.count % 4
    if rem != 0 { std.append(String(repeating: "=", count: 4 - rem)) }
    guard let data = Data(base64Encoded: std), (minLen...maxLen).contains(data.count) else { return nil }
    return data
}
