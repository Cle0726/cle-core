import Foundation
import Testing
@testable import Pinkie

@MainActor
final class SchoolMemoryTests {
    private let school = "http://jw.example.edu.cn"
    private let form = #"{"action":"form","data":{}}"#
    private let clear = #"{"action":"clear","data":{}}"#
    private var disk: Data?

    private func memory() -> SchoolMemory { SchoolMemory(read: { self.disk }, write: { self.disk = $0 }) }
    private func signIn(_ secret: String) -> String { #"{"action":"signin","data":{"name":"2023","secret":"\#(secret)"}}"# }

    private func signIn(with secret: String) {
        let visit = SchoolVisit(self.memory())
        _ = visit.receive(self.school, self.form)
        _ = visit.receive(self.school, self.signIn(secret))
        _ = visit.receive(self.school, self.clear)
    }

    private func submits(_ script: String?) -> Bool? { script.map { $0.hasSuffix("true)") } }

    @Test func signsInAgainWhenTheSchoolForgets() {
        self.signIn(with: "one")
        for _ in 1 ... 3 {
            let visit = SchoolVisit(self.memory())
            let script = visit.receive(self.school, self.form)
            #expect(self.submits(script) == true)
            #expect(script?.contains(#""2023","one""#) == true)
            _ = visit.receive(self.school, self.clear)
        }
    }

    @Test func keepsNothingTheSchoolRefused() {
        let visit = SchoolVisit(self.memory())
        _ = visit.receive(self.school, self.signIn("wrong"))
        #expect(visit.receive(self.school, self.form) == nil)
        _ = visit.receive(self.school, self.clear)
        #expect(self.memory()[self.school] == nil)
    }

    @Test func triesAnOldPasswordOnlyOnce() {
        self.signIn(with: "old")
        let visit = SchoolVisit(self.memory())
        #expect(self.submits(visit.receive(self.school, self.form)) == true)
        #expect(self.submits(visit.receive(self.school, self.form)) == false)
        #expect(self.submits(SchoolVisit(self.memory()).receive(self.school, self.form)) == false)
        self.signIn(with: "new")
        #expect(self.submits(SchoolVisit(self.memory()).receive(self.school, self.form)) == true)
    }

    @Test func otherSitesGetNothing() {
        self.signIn(with: "one")
        #expect(SchoolVisit(self.memory()).receive("https://jw.example.edu.cn", self.form) == nil)
        #expect(SchoolVisit(self.memory()).receive("http://other.example.com", self.form) == nil)
    }

    @Test func switchedOffMeansForgotten() {
        self.signIn(with: "one")
        self.memory().last = LastSchool(id: "X", script: "x.js", address: "http://x")
        self.memory().keep = false
        #expect(self.memory()[self.school] == nil)
        self.signIn(with: "two")
        #expect(self.memory()[self.school] == nil)
        #expect(self.memory().last?.id == "X")
    }

    @Test func aSchoolThatIsNotThereGetsTheGeneralSystems() throws {
        let schools = try SchoolScripts.schools()
        #expect(SchoolScripts.matching(schools, "柳州职业").map(\.name) == ["柳州职业技术大学"])
        #expect(SchoolScripts.matching(schools, "没有这所学校").contains { $0.id == "zhengfang_jiaowu" })
    }
}
