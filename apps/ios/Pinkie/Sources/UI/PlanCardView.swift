import SwiftUI

/// A single sheet in both chats. Only a reported completion fills the ring.
struct MobilePlanCard: View {
    let plan: PinkieWorkPlan
    let running: Bool
    var controls: PlanTaskControls? = nil
    @State private var userExpanded: Bool?
    @Environment(\.accessibilityReduceMotion) private var still

    private var expanded: Bool {
        self.userExpanded ?? !self.plan.isFinished
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(self.still ? nil : .easeOut(duration: 0.2)) {
                    self.userExpanded = !self.expanded
                }
            } label: {
                HStack(spacing: 10) {
                    self.ring
                    Text(self.plan.headline)
                        .songLine(self.plan.headline, 16, .bold, relativeTo: .body)
                        .foregroundStyle(Glass.ink)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    if !self.plan.isFinished {
                        Text("\(self.plan.doneCount) / \(self.plan.totalCount)")
                            .font(.caption.weight(.medium))
                            .monospacedDigit()
                            .foregroundStyle(Glass.inkSoft)
                            .fixedSize()
                    }
                    Image(systemName: self.expanded ? "chevron.up" : "chevron.down")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(Glass.inkSoft)
                }
                .frame(minHeight: 48)
                .contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("工作计划，\(self.plan.headline)")
            .accessibilityValue("已完成 \(self.plan.doneCount) / \(self.plan.totalCount)")
            .accessibilityHint(self.expanded ? "收起计划" : "展开计划")

            if self.expanded {
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(self.plan.items.enumerated()), id: \.offset) { index, item in
                        self.stepRow(item, before: index > 0, after: index + 1 < self.plan.totalCount)
                    }
                    if !self.plan.explanation.isEmpty {
                        Text(self.plan.explanation)
                            .font(.caption)
                            .foregroundStyle(Glass.inkSoft)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.leading, 36).padding(.top, 6).padding(.bottom, 4)
                    }
                }
                .padding(.bottom, 6)
            }
            self.controls
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .letterPaper()
        .frame(maxWidth: .infinity, alignment: .leading)
        .onChange(of: self.plan.sessionKey) { _, _ in self.userExpanded = nil }
        .onChange(of: self.plan.runId) { _, _ in self.userExpanded = nil }
        .onChange(of: self.plan.isFinished) { _, _ in
            withAnimation(self.still ? nil : .easeOut(duration: 0.2)) {
                self.userExpanded = nil
            }
        }
    }

    private var ring: some View {
        ZStack {
            Circle().strokeBorder(Glass.gold.opacity(0.22), lineWidth: 2)
            Circle()
                .trim(from: 0, to: CGFloat(self.plan.progressFraction))
                .stroke(Glass.rose, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                .padding(1)
                .rotationEffect(.degrees(-90))
                .animation(self.still ? nil : .easeOut(duration: 0.25), value: self.plan.progressFraction)
            if self.plan.isFinished {
                Image(systemName: "checkmark")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(Glass.rose)
            } else {
                Circle().fill(Glass.gold).frame(width: 4, height: 4)
            }
        }
        .frame(width: 26, height: 26)
        .accessibilityHidden(true)
    }

    private func stepRow(_ item: PinkieWorkPlanItem, before: Bool, after: Bool) -> some View {
        let done = item.status == "completed"
        let active = item.status == "in_progress"
        let status = done ? "已完成" : active ? (self.running ? "进行中" : "未完成") : "待处理"
        return HStack(alignment: .top, spacing: 10) {
            ZStack {
                if done {
                    Image(systemName: "checkmark")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(Glass.gold)
                } else if active && self.running {
                    Circle().fill(Glass.rose.opacity(0.13)).frame(width: 16, height: 16)
                    Circle().fill(Glass.rose).frame(width: 7, height: 7)
                } else if active {
                    Image(systemName: "pause.fill")
                        .font(.system(size: 10))
                        .foregroundStyle(Glass.gold)
                } else {
                    Circle().stroke(Glass.inkSoft.opacity(0.58)).frame(width: 7, height: 7)
                }
            }
            .frame(width: 26, height: 20)
            Text(item.text)
                .font(.subheadline.weight(active ? .semibold : .regular))
                .foregroundStyle(active && self.running ? Glass.rose : Glass.inkSoft)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, 7)
        .background(alignment: .topLeading) {
            VStack(spacing: 0) {
                Rectangle().fill(Glass.gold.opacity(before ? 0.36 : 0)).frame(height: 7)
                Color.clear.frame(height: 20)
                Rectangle().fill(Glass.gold.opacity(after ? 0.36 : 0))
            }
            .frame(width: 1)
            .frame(width: 26)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(status)，\(item.text)")
    }
}

/// Always available while a task is live, even when its steps are folded.
struct PlanTaskControls: View {
    let startedAt: Date
    let status: String?
    let onOpenScreen: () -> Void
    let onStop: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let status, !status.isEmpty {
                Text(status).font(.footnote).foregroundStyle(Glass.inkSoft).lineLimit(2)
            }
            HStack(spacing: 8) {
                Button(action: self.onOpenScreen) {
                    Text("看电脑")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(Glass.rose)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(Glass.rose.opacity(0.12), in: .capsule)
                        .frame(minHeight: 44).contentShape(.rect)
                }
                Button(action: self.onStop) {
                    Text("停止")
                        .font(.caption.weight(.medium))
                        .foregroundStyle(Glass.inkSoft)
                        .padding(.horizontal, 12).padding(.vertical, 6)
                        .background(Glass.inkSoft.opacity(0.08), in: .capsule)
                        .frame(minHeight: 44).contentShape(.rect)
                }
                Spacer(minLength: 4)
                TimelineView(.periodic(from: self.startedAt, by: 1)) { tick in
                    let seconds = max(0, Int(tick.date.timeIntervalSince(self.startedAt)))
                    if seconds >= 2 {
                        Text(seconds < 60 ? "\(seconds)秒" : "\(seconds / 60)分\(seconds % 60)秒")
                            .font(.caption)
                            .monospacedDigit()
                            .foregroundStyle(Glass.inkSoft)
                    }
                }
            }
            .buttonStyle(.plain)
        }
    }
}
