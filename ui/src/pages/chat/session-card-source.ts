import type { CrewRow, CrewStatus } from "../../lib/crew/crew.ts";
import { sessionStatus, type SessionDisplayRow } from "../../lib/session-list-tree.ts";
import type { Card } from "./session-card-view.ts";

type Child = { parentKey: string; title?: string; cross?: boolean; mode?: string };
type Lineage = {
  children?: Record<string, Child>;
  away?: Record<string, Child>;
  states?: Record<string, { phase?: string }>;
};
type Response = { cards?: Card[]; parentKey?: string; parentTitle?: string };
export type Snapshot = Response & {
  cards: Card[];
  family: CrewRow[];
  childStates: Record<string, string>;
};
export type Request = <T>(
  method: string,
  params: Record<string, string | number | boolean>,
  timeout?: number,
) => Promise<T>;

const modes: Record<string, string> = {
  main: "chat",
  project: "project",
  thinking: "ideas",
  learning: "learning",
};
const labels = { running: "运行中", waiting: "等你回复", error: "出错", done: "已完成" };

export async function readCards(
  request: Request,
  key: string,
  status = sessionStatus,
): Promise<Snapshot> {
  const agentId = key.split(":")[1];
  const [result, list, lineage, managed] = await Promise.all([
    request<Response>("pinkie.session.cards", { key }),
    request<{ sessions?: SessionDisplayRow[] }>("sessions.list", {
      agentId,
      archived: false,
      limit: 1000,
    }).catch(() => null),
    request<Lineage>("pinkie.session.lineage", { agentId }).catch(() => null),
    request<Response>("pinkie.session.manage.cards", { key }).catch(() => null),
  ]);
  const cards = [...(result.cards ?? []), ...(managed?.cards ?? [])];
  const childStates: Record<string, string> = {};
  const rows = new Map<string, { title?: string; status: CrewStatus }>();
  for (const row of list?.sessions ?? []) {
    if (!row.key) {
      continue;
    }
    const phase = status({ ...row, phase: lineage?.states?.[row.key]?.phase }) || "done";
    childStates[row.key] = labels[phase];
    rows.set(row.key, { title: row.label, status: phase });
  }
  const family: CrewRow[] = [];
  for (const [id, child] of Object.entries(lineage?.children ?? {})) {
    const row = rows.get(id);
    if (!row || child.parentKey !== key || child.cross || /:subagent:/i.test(id)) {
      continue;
    }
    family.push({
      key: id,
      title: child.title || row.title,
      mode: modes[agentId] || "chat",
      status: row.status,
    });
  }
  const reported = new Set(
    cards.filter((card) => card.kind === "report").map((card) => card.childKey),
  );
  for (const [id, child] of Object.entries(lineage?.away ?? {})) {
    if (child.parentKey === key) {
      family.push({
        key: id,
        title: child.title,
        mode: child.mode,
        status: reported.has(id) ? "done" : "running",
      });
    }
  }
  return { ...result, cards, childStates, family };
}
