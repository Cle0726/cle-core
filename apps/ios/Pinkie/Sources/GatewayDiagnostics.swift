import OSLog

/// The shared conversation transport reports through this name; here it goes to the system log only.
enum GatewayDiagnostics {
    private static let logger = Logger(subsystem: "cv.cle0726.pinkie", category: "gateway")

    static func log(_ message: String) { self.logger.info("\(message, privacy: .private)") }
}
