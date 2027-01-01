import SwiftUI

/// Inline mobile work plan card rendered right before live progress or final output.
struct MobilePlanCard: View {
    let plan: PinkieWorkPlan
    let running: Bool
    @State private var userExpanded: Bool?
    @Environment(\.accessibilityReduceMotion) private var still

    private var expanded: Bool {
        self.userExpanded ?? !self.plan.isFinished
    }

    var body: some View {
        let finished = self.plan.isFinished
        let accent = finished ? Glass.good : Glass.accent
        VStack(alignment: .leading, spacing: Glass.Space.s) {
            Button {
                withAnimation(self.still ? nil : .easeOut(duration: 0.2)) {
                    self.userExpanded = !self.expanded
                }
            } label: {
                HStack(spacing: Glass.Space.s) {
                    Text("计划")
                        .font(.song(12, .bold, relativeTo: .caption))
                        .foregroundStyle(accent)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 3)
                        .background(accent.opacity(0.14), in: .capsule)
                    Text(self.plan.headline)
                        .songLine(self.plan.headline, 15, .bold, relativeTo: .subheadline)
                        .foregroundStyle(Glass.ink)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if finished {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.subheadline)
                            .foregroundStyle(Glass.good)
                    } else {
                        Text("\(self.plan.doneCount)/\(self.plan.totalCount)")
                            .font(.caption.weight(.semibold))
                            .monospacedDigit()
                            .foregroundStyle(Glass.inkSoft)
                    }
                    Image(systemName: self.expanded ? "chevron.up" : "chevron.down")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Glass.inkSoft)
                }
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("工作计划，\(self.plan.headline)")

            // Compact progress bar
            GeometryReader { bar in
                ZStack(alignment: .leading) {
                    Capsule().fill(Glass.gold.opacity(0.24))
                    Capsule()
                        .fill(accent)
                        .frame(width: max(self.plan.doneCount > 0 ? 8 : 0, bar.size.width * self.plan.progressFraction))
                        .animation(self.still ? nil : .easeOut(duration: 0.25), value: self.plan.progressFraction)
                }
            }
            .frame(height: 3.5)
            .accessibilityHidden(true)

            if self.expanded {
                StitchLine()
                VStack(alignment: .leading, spacing: 7) {
                    ForEach(self.plan.items) { item in
                        self.stepRow(item)
                    }
                }
                if !self.plan.explanation.isEmpty {
                    Text(self.plan.explanation)
                        .font(.caption)
                        .foregroundStyle(Glass.inkSoft)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.top, 2)
                }
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .letterPaper()
        .frame(maxWidth: .infinity, alignment: .leading)
        .onChange(of: self.plan.isFinished) { _, isDone in
            if isDone { self.userExpanded = nil }
        }
    }

    @ViewBuilder
    private func stepRow(_ item: PinkieWorkPlanItem) -> some View {
        let done = item.status == "completed"
        let active = item.status == "in_progress"
        HStack(alignment: .top, spacing: 8) {
            Group {
                if done {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(Glass.good)
                } else if active {
                    if self.running {
                        ProgressView()
                            .controlSize(.mini)
                            .tint(Glass.accent)
                            .frame(width: 14, height: 14)
                    } else {
                        Image(systemName: "pause.circle")
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(Glass.gold)
                    }
                } else {
                    Image(systemName: "circle")
                        .font(.system(size: 13))
                        .foregroundStyle(Glass.inkSoft.opacity(0.65))
                }
            }
            .padding(.top, 2)

            Text(item.text)
                .font(.footnote.weight(active ? .semibold : .regular))
                .foregroundStyle(done ? Glass.inkSoft : (active ? Glass.ink : Glass.inkSoft))
                .strikethrough(done, color: Glass.inkSoft.opacity(0.6))
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
