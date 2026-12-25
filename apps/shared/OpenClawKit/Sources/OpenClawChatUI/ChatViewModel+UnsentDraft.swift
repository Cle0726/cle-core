import Foundation

public struct OpenClawChatUnsentDraft: Equatable, Sendable {
    /// The message's idempotency key: sent again unchanged it carries the same one, so it cannot post twice.
    let key: String
    let sessionKey: String
    let text: String
    let attachmentIDs: [UUID]
}
