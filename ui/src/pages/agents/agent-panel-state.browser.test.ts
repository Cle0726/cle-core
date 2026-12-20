// Regression for the browser-visible selected state of the agents panel selector.
import { render } from "lit";
import { expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { t } from "../../i18n/index.ts";
import { renderAgents } from "./view.ts";

type AgentsProps = Parameters<typeof renderAgents>[0];

function createProps(overrides: Partial<AgentsProps> = {}): AgentsProps {
  return {
    basePath: "",
    loading: false,
    error: null,
    agentsList: {
      defaultId: "alpha",
      mainKey: "main",
      scope: "workspace",
      agents: [{ id: "alpha", name: "Alpha" } as never, { id: "beta", name: "Beta" } as never],
    },
    selectedAgentId: "beta",
    activePanel: "overview",
    config: {
      form: null,
      loading: false,
      saving: false,
      dirty: false,
    },
    channels: {
      snapshot: null,
      loading: false,
      error: null,
      lastSuccess: null,
    },
    cron: {
      status: null,
      jobs: [],
      loading: false,
      error: null,
    },
    agentFiles: {
      list: null,
      loading: false,
      error: null,
      active: null,
      contents: {},
      drafts: {},
      saving: false,
    },
    agentIdentityLoading: false,
    agentIdentityError: null,
    agentIdentityById: {},
    agentSkills: {
      report: null,
      loading: false,
      error: null,
      agentId: null,
      filter: "",
    },
    toolsCatalog: {
      loading: false,
      error: null,
      result: null,
    },
    toolsEffective: {
      loading: false,
      error: null,
      result: null,
    },
    runtimeSessionKey: "main",
    runtimeSessionMatchesSelectedAgent: false,
    modelCatalog: [],
    onRefresh: () => undefined,
    onSelectAgent: () => undefined,
    onSelectPanel: () => undefined,
    onLoadFiles: () => undefined,
    onSelectFile: () => undefined,
    onFileDraftChange: () => undefined,
    onFileReset: () => undefined,
    onFileSave: () => undefined,
    onToolsProfileChange: () => undefined,
    onToolsOverridesChange: () => undefined,
    onConfigReload: () => undefined,
    onConfigSave: () => undefined,
    onModelChange: () => undefined,
    onModelFallbacksChange: () => undefined,
    onChannelsRefresh: () => undefined,
    onCronRefresh: () => undefined,
    onCronRunNow: () => undefined,
    onSkillsFilterChange: () => undefined,
    onSkillsRefresh: () => undefined,
    onAgentSkillToggle: () => undefined,
    onAgentSkillsClear: () => undefined,
    onAgentSkillsDisableAll: () => undefined,
    onSetDefault: () => undefined,
    ...overrides,
  };
}

it("announces the current agents panel and preserves keyboard selection", async () => {
  const container = document.createElement("main");
  document.body.append(container);
  let activePanel: AgentsProps["activePanel"] = "overview";
  const selected: AgentsProps["activePanel"][] = [];
  const draw = () =>
    render(
      renderAgents(
        createProps({
          activePanel,
          onSelectPanel: (id) => {
            selected.push(id);
            activePanel = id;
            draw();
          },
        }),
      ),
      container,
    );
  try {
    draw();
    const overview = page.getByRole("button", { name: t("agents.tabs.overview"), exact: true });
    const files = page.getByRole("button", { name: t("agents.tabs.files"), exact: true });
    const initial = (await overview.element()).getAttribute("aria-pressed");
    ((await files.element()) as HTMLButtonElement).focus();
    await userEvent.keyboard("{Enter}");
    expect(selected).toEqual(["files"]);
    expect(document.activeElement).toBe(await files.element());
    expect(initial).toBe("true");
    await expect.element(files).toHaveAttribute("aria-pressed", "true");
    await expect.element(overview).toHaveAttribute("aria-pressed", "false");
    expect(container.querySelectorAll(".agent-tabs button[aria-pressed=true]")).toHaveLength(1);
  } finally {
    render(null, container);
    container.remove();
  }
});
