import Foundation
import Testing
@testable import Pinkie

@Test func lightSurvivesRelaunch() {
    #expect(LensLight.allCases.count == 4)
    for choice in LensLight.allCases {
        #expect(LensLight(rawValue: choice.rawValue) == choice)
        #expect(!choice.title.isEmpty)
        #expect(choice.sky.count == 3)
    }
}
