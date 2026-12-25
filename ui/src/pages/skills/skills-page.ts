import { consume } from "@lit/context";
import { html, LitElement, nothing } from "lit";
import { property, state } from "lit/decorators.js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import type { AgentsListResult, SkillStatusReport } from "../../api/types.ts";
import { subtitleForRoute, titleForRoute } from "../../app-navigation.ts";
import { applicationContext, type ApplicationContext } from "../../app/context.ts";
import { renderSettingsWorkspace } from "../../components/settings-workspace.ts";
import {
  SIDEBAR_PUBLISH_KEY,
  type SidebarHandle,
} from "../../lib/sidebar-publish/sidebar-publish.ts";
import {
  closeClawHubDetail,
  installFromClawHub,
  installSkill,
  loadClawHubDetail,
  loadSkillCard,
  loadSkills,
  reconcileSkillsAgentId,
  saveSkillApiKey,
  searchClawHub,
  setClawHubSearchQuery,
  setSkillsAgentId,
  updateSkillEdit,
  updateSkillEnabled,
  type ClawHubSearchResult,
  type ClawHubSkillDetail,
  type ClawHubSkillSecurityVerdict,
  type SkillMessageMap,
} from "../../lib/skills/index.ts";
import {
  SKILLS_SECTION_LABEL_EVENT,
  type SkillsSectionLabelDetail,
} from "./section-label-event.ts";
import {
  createSkillInstallController,
  type SkillInstallControllerApi,
  type SkillInstallSnapshot,
} from "./skill-install-controller.ts";
import { SKILL_INSTALL_MESSAGES } from "./skill-install-helpers.ts";
import "../community-plugins/market-page.ts";
import { renderSkills, type SkillDetailTab, type SkillsStatusFilter } from "./view.ts";
import "./skill-install-card.ts";

export type SkillsRouteData = {
  connected: boolean;
  agentsList: AgentsListResult | null;
  selectedAgentId: string | null;
  report: SkillStatusReport | null;
  error: string | null;
};

class SkillsPage extends LitElement {
  override createRenderRoot() {
    return this;
  }

  @consume({ context: applicationContext, subscribe: false })
  private context!: ApplicationContext;

  @property({ attribute: false }) routeData?: SkillsRouteData;

  @state() private section: "skills" | "plugins" = "skills";
  @state() client: GatewayBrowserClient | null = null;
  @state() connected = false;
  @state() agentsLoading = false;
  @state() agentsError: string | null = null;
  @state() agentsList: AgentsListResult | null = null;
  @state() skillsAgentId: string | null = null;
  @state() skillsAgentRevision = 0;
  @state() skillsLoading = false;
  @state() skillsReport: SkillStatusReport | null = null;
  @state() skillsError: string | null = null;
  @state() skillsBusyKey: string | null = null;
  @state() skillsFilter = "";
  @state() skillsStatusFilter: SkillsStatusFilter = "all";
  @state() skillEdits: Record<string, string> = {};
  @state() skillMessages: SkillMessageMap = {};
  @state() skillsDetailKey: string | null = null;
  @state() skillsDetailTab: SkillDetailTab = "overview";
  @state() clawhubSearchQuery = "";
  @state() clawhubSearchResults: ClawHubSearchResult[] | null = null;
  @state() clawhubSearchLoading = false;
  @state() clawhubSearchError: string | null = null;
  @state() clawhubDetail: ClawHubSkillDetail | null = null;
  @state() clawhubDetailSlug: string | null = null;
  @state() clawhubDetailLoading = false;
  @state() clawhubDetailError: string | null = null;
  @state() clawhubInstallSlug: string | null = null;
  @state() clawhubInstallMessage: {
    kind: "success" | "error";
    text: string;
    acknowledgeSlug?: string;
    acknowledgeVersion?: string;
    acknowledgeLabel?: string;
  } | null = null;
  @state() clawhubVerdicts: Record<string, ClawHubSkillSecurityVerdict> = {};
  @state() clawhubVerdictsLoading = false;
  @state() clawhubVerdictsError: string | null = null;
  @state() skillCardContents: Record<string, string> = {};
  @state() skillCardContentKeys: Record<string, string> = {};
  @state() skillCardLoadingKey: string | null = null;
  @state() skillCardErrors: Record<string, string> = {};

  private skillInstallController: SkillInstallControllerApi | null = null;
  @state() private skillInstallSnapshot: SkillInstallSnapshot | null = null;

  private stopGatewaySubscription?: () => void;
  private stopAgentsSubscription?: () => void;
  private clawhubSearchTimer: ReturnType<typeof setTimeout> | null = null;

  override connectedCallback() {
    super.connectedCallback();
    this.syncGatewayState();
    this.stopGatewaySubscription = this.context.gateway.subscribe(() => {
      const previousClient = this.client;
      this.syncGatewayState();
      if (previousClient !== this.client) {
        this.resetLoadedSkillState();
      }
      this.ensureInitialData();
    });
    this.stopAgentsSubscription = this.context.agents.subscribe(() => {
      this.syncAgentState();
      this.requestUpdate();
    });
    this.syncAgentState();
    this.ensureInitialData();
    // K6-15 skill-install card: the K7 gateway methods may not be advertised
    // by every backend; errors surface in the card, never as a global.
    this.skillInstallController = createSkillInstallController({
      request: (method, params) => {
        // The legacy installer and other Product integrations use the shared
        // sidebar gateway contract. Resolve its current owner per request:
        // the skills route can still carry a disconnected loader snapshot
        // even when the shell's request owner is ready. Let that owner enforce
        // actual connectivity and its K7-compatible 120s timeout.
        const sidebar = (window as unknown as Record<string, SidebarHandle | undefined>)[
          SIDEBAR_PUBLISH_KEY
        ];
        if (typeof sidebar?.gwRequest === "function") {
          return sidebar.gwRequest(method, params, 120_000);
        }
        // Bare Control UI can operate without a Product sidebar publisher.
        // Read the live gateway snapshot, not the potentially stale route data.
        const { client, connected } = this.context.gateway.snapshot;
        if (!client || !connected) {
          return Promise.reject(new Error(SKILL_INSTALL_MESSAGES.disconnected));
        }
        return client.request(method, params);
      },
      onChange: (snapshot) => {
        this.skillInstallSnapshot = snapshot;
      },
    });
    this.skillInstallSnapshot = this.skillInstallController.getSnapshot();
    this.dispatchSectionLabel();
  }

  override willUpdate(changed: Map<PropertyKey, unknown>) {
    if (changed.has("routeData")) {
      this.applyRouteData();
    }
  }

  override disconnectedCallback() {
    this.stopGatewaySubscription?.();
    this.stopGatewaySubscription = undefined;
    this.stopAgentsSubscription?.();
    this.stopAgentsSubscription = undefined;
    this.skillInstallController?.dispose();
    this.skillInstallController = null;
    if (this.clawhubSearchTimer) {
      clearTimeout(this.clawhubSearchTimer);
      this.clawhubSearchTimer = null;
    }
    super.disconnectedCallback();
  }

  private syncGatewayState() {
    const gateway = this.context.gateway.snapshot;
    this.client = gateway.client;
    this.connected = gateway.connected;
  }

  private syncAgentState() {
    const agentState = this.context.agents.state;
    this.agentsLoading = agentState.agentsLoading;
    this.agentsError = agentState.agentsError;
    this.agentsList = agentState.agentsList;
    if (agentState.agentsList) {
      const previousAgentId = this.skillsAgentId;
      reconcileSkillsAgentId(this, agentState.agentsList);
      if (previousAgentId !== this.skillsAgentId) {
        this.skillsDetailKey = null;
        this.skillsDetailTab = "overview";
      }
    }
  }

  private resetLoadedSkillState() {
    this.agentsLoading = false;
    this.agentsError = null;
    this.agentsList = null;
    this.skillsAgentId = null;
    this.skillsAgentRevision++;
    this.skillsLoading = false;
    this.skillsReport = null;
    this.skillsError = null;
    this.skillsBusyKey = null;
    this.skillEdits = {};
    this.skillMessages = {};
    this.skillsDetailKey = null;
    this.skillsDetailTab = "overview";
    this.clawhubInstallSlug = null;
    this.clawhubInstallMessage = null;
    this.clawhubVerdicts = {};
    this.clawhubVerdictsLoading = false;
    this.clawhubVerdictsError = null;
    this.skillCardContents = {};
    this.skillCardContentKeys = {};
    this.skillCardLoadingKey = null;
    this.skillCardErrors = {};
  }

  private applyRouteData() {
    const data = this.routeData;
    if (!data) {
      return;
    }
    if (this.skillsAgentId && data.selectedAgentId && data.selectedAgentId !== this.skillsAgentId) {
      return;
    }
    this.connected = data.connected;
    this.agentsLoading = false;
    this.agentsError = null;
    this.agentsList = data.agentsList ?? this.context.agents.state.agentsList;
    this.skillsAgentId = data.selectedAgentId ?? this.skillsAgentId;
    this.skillsLoading = false;
    this.skillsReport = data.report;
    this.skillsError = data.error;
  }

  private ensureInitialData() {
    if (!this.connected || !this.client) {
      return;
    }
    if (this.routeData?.agentsList || this.routeData?.report || this.routeData?.error) {
      return;
    }
    if (!this.agentsList && !this.agentsLoading) {
      void this.loadAgents();
    }
    if (!this.skillsReport && !this.skillsLoading) {
      void loadSkills(this);
    }
  }

  private async loadAgents() {
    const client = this.client;
    if (!client || !this.connected || this.agentsLoading) {
      return;
    }
    if (this.context.agents.state.agentsList) {
      this.syncAgentState();
      return;
    }
    this.agentsLoading = true;
    this.agentsError = null;
    try {
      const agents = await this.context.agents.ensureList();
      if (this.client !== client) {
        return;
      }
      this.agentsList = agents;
      const previousAgentId = this.skillsAgentId;
      reconcileSkillsAgentId(this, agents);
      if (previousAgentId !== this.skillsAgentId) {
        this.skillsDetailKey = null;
        this.skillsDetailTab = "overview";
      }
    } catch (err) {
      if (this.client === client) {
        this.agentsError = String(err);
      }
    } finally {
      if (this.client === client) {
        this.agentsLoading = false;
      }
    }
  }

  private async refreshPage() {
    await this.loadAgents();
    await loadSkills(this, { clearMessages: true });
  }

  private changeAgent(agentId: string) {
    const previousAgentId = this.skillsAgentId;
    setSkillsAgentId(this, agentId);
    if (previousAgentId !== this.skillsAgentId) {
      this.skillsDetailKey = null;
      this.skillsDetailTab = "overview";
    }
    void loadSkills(this, { clearMessages: true });
  }

  private changeClawHubQuery(query: string) {
    setClawHubSearchQuery(this, query);
    if (this.clawhubSearchTimer) {
      clearTimeout(this.clawhubSearchTimer);
    }
    this.clawhubSearchTimer = setTimeout(() => void searchClawHub(this, query), 300);
  }

  private changeDetailTab(tab: SkillDetailTab) {
    this.skillsDetailTab = tab;
    if (tab === "card" && this.skillsDetailKey) {
      void loadSkillCard(this, this.skillsDetailKey);
    }
  }

  // The topbar breadcrumb derives its label from the route ("skills"), so it
  // does not know about this page's internal 插件 sub-tab. Tell it via a
  // bubbling event — same convention as COMMAND_PALETTE_TARGET_EVENT — so the
  // breadcrumb mirrors the active section instead of staying stuck on 技能.
  private changeSection(section: "skills" | "plugins") {
    if (this.section === section) {
      return;
    }
    this.section = section;
    this.dispatchSectionLabel();
  }

  private dispatchSectionLabel() {
    this.dispatchEvent(
      new CustomEvent<SkillsSectionLabelDetail>(SKILLS_SECTION_LABEL_EVENT, {
        detail: { label: this.section === "plugins" ? "插件" : null },
        bubbles: true,
        composed: true,
      }),
    );
  }

  override render() {
    const error = this.skillsError ?? this.agentsError;
    return html`
      ${this.section === "skills"
        ? html`<section class="content-header">
            <div>
              <div class="page-title">${titleForRoute("skills")}</div>
              <div class="page-sub">${subtitleForRoute("skills")}</div>
            </div>
          </section>`
        : ""}
      <nav class="market-tabs" aria-label="内容分类">
        <button
          class="btn ${this.section === "skills" ? "primary" : ""}"
          @click=${() => this.changeSection("skills")}
        >
          技能
        </button>
        <button
          class="btn ${this.section === "plugins" ? "primary" : ""}"
          @click=${() => this.changeSection("plugins")}
        >
          插件
        </button>
      </nav>
      ${renderSettingsWorkspace(
        this.context.basePath,
        this.section === "plugins"
          ? html`<openclaw-community-market
              .client=${this.context.gateway.snapshot.connected
                ? this.context.gateway.snapshot.client
                : null}
            ></openclaw-community-market>`
          : html`
              ${this.skillInstallSnapshot && this.skillInstallController
                ? html`<pk-skill-install-card
                    .controller=${this.skillInstallController}
                    .snapshot=${this.skillInstallSnapshot}
                  ></pk-skill-install-card>`
                : nothing}
              ${renderSkills({
                connected: this.connected,
                loading: this.skillsLoading || this.agentsLoading,
                report: this.skillsReport,
                agentsList: this.agentsList,
                selectedAgentId: this.skillsAgentId ?? this.agentsList?.defaultId ?? null,
                error,
                filter: this.skillsFilter,
                statusFilter: this.skillsStatusFilter,
                edits: this.skillEdits,
                messages: this.skillMessages,
                busyKey: this.skillsBusyKey,
                detailKey: this.skillsDetailKey,
                detailTab: this.skillsDetailTab,
                clawhubVerdicts: this.clawhubVerdicts,
                clawhubVerdictsLoading: this.clawhubVerdictsLoading,
                clawhubVerdictsError: this.clawhubVerdictsError,
                skillCardContents: this.skillCardContents,
                skillCardLoadingKey: this.skillCardLoadingKey,
                skillCardErrors: this.skillCardErrors,
                clawhubQuery: this.clawhubSearchQuery,
                clawhubResults: this.clawhubSearchResults,
                clawhubSearchLoading: this.clawhubSearchLoading,
                clawhubSearchError: this.clawhubSearchError,
                clawhubDetail: this.clawhubDetail,
                clawhubDetailSlug: this.clawhubDetailSlug,
                clawhubDetailLoading: this.clawhubDetailLoading,
                clawhubDetailError: this.clawhubDetailError,
                clawhubInstallSlug: this.clawhubInstallSlug,
                clawhubInstallMessage: this.clawhubInstallMessage,
                onAgentChange: (agentId) => this.changeAgent(agentId),
                onFilterChange: (next) => (this.skillsFilter = next),
                onStatusFilterChange: (next) => (this.skillsStatusFilter = next),
                onRefresh: () => void this.refreshPage(),
                onToggle: (key, enabled) => void updateSkillEnabled(this, key, enabled),
                onEdit: (key, value) => updateSkillEdit(this, key, value),
                onSaveKey: (key) => void saveSkillApiKey(this, key),
                onInstall: (skillKey, name, installId) =>
                  void installSkill(this, skillKey, name, installId),
                onDetailOpen: (key) => {
                  this.skillsDetailKey = key;
                  this.skillsDetailTab = "overview";
                },
                onDetailClose: () => (this.skillsDetailKey = null),
                onDetailTabChange: (tab) => this.changeDetailTab(tab),
                onClawHubQueryChange: (query) => this.changeClawHubQuery(query),
                onClawHubDetailOpen: (slug) => void loadClawHubDetail(this, slug),
                onClawHubDetailClose: () => closeClawHubDetail(this),
                onClawHubInstall: (slug, acknowledgeClawHubRisk, version) =>
                  void installFromClawHub(this, slug, acknowledgeClawHubRisk, version),
              })}
            `,
        "skills",
        (routeId) => this.context.navigate(routeId),
        (routeId) => this.context.preload(routeId),
      )}
    `;
  }
}

if (!customElements.get("openclaw-skills-page")) {
  customElements.define("openclaw-skills-page", SkillsPage);
}
