import { html, LitElement, nothing } from "lit";
import { property, state } from "lit/decorators.js";
import type { GatewayBrowserClient } from "../../api/gateway.ts";
import {
  communityPluginClient,
  type InstalledPlugin,
  type MarketPlugin,
  type PluginPreview,
} from "./client.ts";
import { setCommunityPluginsEnabled } from "./settings-card.ts";

// Match dsh-compat's PERMISSION_LABEL without importing the Node inspector into the UI.
const permissionLabels = new Map([
  ["credentials", "读取或保存凭据（API 密钥、令牌、环境变量）"],
  ["filesystem", "读写你电脑上的文件"],
  ["network", "联网"],
  ["exec", "执行命令 / 启动其他程序"],
]);

export class CommunityMarket extends LitElement {
  override createRenderRoot() {
    return this;
  }
  @property({ attribute: false }) client: GatewayBrowserClient | null = null;
  @state() private tab: "market" | "installed" = "market";
  @state() private query = "";
  @state() private plugins: MarketPlugin[] = [];
  @state() private installed: InstalledPlugin[] = [];
  @state() private preview: PluginPreview | null = null;
  @state() private removing: string | null = null;
  @state() private busy = false;
  @state() private error = "";
  @state() private marketEnabled: boolean | null = null;
  private generation = 0;
  private previewClient: GatewayBrowserClient | null = null;
  private confirming: PluginPreview | null = null;

  override connectedCallback() {
    super.connectedCallback();
    if (this.hasUpdated && this.client) {
      void this.search();
    }
  }

  override disconnectedCallback() {
    this.generation++;
    this.discardPreview();
    this.busy = false;
    this.marketEnabled = null;
    super.disconnectedCallback();
  }

  private cancelToken(client: GatewayBrowserClient | null, token: string) {
    if (client && token) {
      void Promise.resolve()
        .then(() => communityPluginClient(client).cancel(token))
        .catch(() => {});
    }
  }

  private discardPreview() {
    const preview = this.preview;
    const client = this.previewClient;
    this.preview = null;
    this.previewClient = null;
    if (preview && this.confirming !== preview) {
      this.cancelToken(client, preview.token);
    }
  }

  override updated(changed: Map<PropertyKey, unknown>) {
    if (changed.has("client")) {
      this.generation++;
      this.busy = false;
      this.discardPreview();
      this.marketEnabled = null;
      this.error = "";
      this.plugins = [];
      this.installed = [];
      if (this.client) {
        void this.search();
      }
    }
  }
  private async run(action: () => Promise<void>) {
    if (!this.client || !this.isConnected || this.busy) {
      return;
    }
    const generation = this.generation;
    this.busy = true;
    this.error = "";
    try {
      await action();
    } catch (error) {
      if (generation === this.generation) {
        const gatewayError = error as {
          name?: unknown;
          gatewayCode?: unknown;
          message?: unknown;
        } | null;
        this.error =
          gatewayError?.name === "GatewayRequestError" &&
          gatewayError.gatewayCode === "INVALID_REQUEST" &&
          typeof gatewayError.message === "string" &&
          gatewayError.message
            ? gatewayError.message
            : "操作失败，请重试";
      }
    } finally {
      if (generation === this.generation) {
        this.busy = false;
      }
    }
  }
  private search() {
    const client = this.client;
    if (!client) {
      return;
    }
    const generation = this.generation;
    return this.run(async () => {
      const api = communityPluginClient(client);
      const isCurrent = () =>
        client === this.client && generation === this.generation && this.isConnected;
      if (this.marketEnabled === null) {
        const status = await api.status();
        if (!isCurrent()) {
          return;
        }
        this.marketEnabled = status.enabled === true;
      }
      if (!this.marketEnabled) {
        return;
      }
      const result = await api.search(this.query);
      if (isCurrent()) {
        this.plugins = result.plugins;
      }
    });
  }
  private enableMarket() {
    const client = this.client;
    if (!client) {
      return;
    }
    return this.run(async () => {
      const enabled = await setCommunityPluginsEnabled(
        (name, params) => client.request(name, params ?? {}),
        true,
      );
      if (client === this.client && enabled) {
        this.marketEnabled = true;
        const result = await communityPluginClient(client).search(this.query);
        if (client === this.client) {
          this.plugins = result.plugins;
        }
      }
    });
  }
  private showInstalled() {
    this.tab = "installed";
    this.discardPreview();
    const client = this.client;
    if (!client) {
      return;
    }
    return this.run(async () => {
      const result = await communityPluginClient(client).list();
      if (client === this.client) {
        this.installed = result.plugins;
      }
    });
  }
  private open(plugin: MarketPlugin, opener: HTMLButtonElement) {
    if (!plugin.compatible || !this.client || this.marketEnabled !== true) {
      return;
    }
    const client = this.client;
    const doc = this.ownerDocument;
    const openerOwnsFocus = () => doc.activeElement === opener || doc.activeElement === doc.body;
    const focusWasOnOpener = openerOwnsFocus();
    const generation = this.generation;
    return this.run(async () => {
      const preview = await communityPluginClient(client).preview(plugin);
      if (
        client !== this.client ||
        generation !== this.generation ||
        !this.isConnected ||
        this.tab !== "market"
      ) {
        this.cancelToken(client, preview.token);
        return;
      }
      const moveFocus = focusWasOnOpener && openerOwnsFocus();
      this.discardPreview();
      this.previewClient = client;
      this.preview = preview;
      await this.updateComplete;
      if (moveFocus && this.preview === preview && openerOwnsFocus()) {
        this.querySelector<HTMLButtonElement>("[data-market-preview-back]")?.focus();
      }
    });
  }

  private async closePreview() {
    const preview = this.preview;
    if (!preview) {
      return;
    }
    const client = this.client;
    const doc = this.ownerDocument;
    const detail = this.querySelector(".community-market__detail");
    const withinPreview = doc.activeElement === doc.body || detail?.contains(doc.activeElement);
    this.discardPreview();
    await this.updateComplete;
    if (
      !withinPreview ||
      this.preview ||
      this.client !== client ||
      doc.activeElement !== doc.body
    ) {
      return;
    }
    const opener = Array.from(
      this.querySelectorAll<HTMLButtonElement>("[data-market-plugin-id]:enabled"),
    ).find((button) => button.dataset.marketPluginId === preview.plugin.id);
    (opener ?? this.querySelector<HTMLInputElement>(".community-market__search input"))?.focus();
  }

  private handlePreviewKeydown(event: KeyboardEvent) {
    if (
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.repeat
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    void this.closePreview();
  }
  private confirm() {
    const preview = this.preview;
    const client = this.client;
    if (!client || !preview?.plugin.compatible || this.marketEnabled !== true) {
      return;
    }
    const generation = this.generation;
    const isCurrent = () =>
      client === this.client && generation === this.generation && this.isConnected;
    return this.run(async () => {
      this.confirming = preview;
      try {
        await communityPluginClient(client).confirm(preview.token, preview.permissions);
      } catch (error) {
        if (this.preview !== preview || !isCurrent()) {
          this.cancelToken(client, preview.token);
        }
        throw error;
      } finally {
        if (this.confirming === preview) {
          this.confirming = null;
        }
      }
      if (isCurrent() && this.preview === preview) {
        this.preview = null;
        this.previewClient = null;
        this.tab = "installed";
        const result = await communityPluginClient(client).list();
        if (isCurrent()) {
          this.installed = result.plugins;
        }
      }
    });
  }
  private mutate(action: (api: ReturnType<typeof communityPluginClient>) => Promise<unknown>) {
    const client = this.client;
    if (!client) {
      return;
    }
    return this.run(async () => {
      const api = communityPluginClient(client);
      await action(api);
      this.removing = null;
      const result = await api.list();
      if (client === this.client) {
        this.installed = result.plugins;
      }
    });
  }
  override render() {
    return html`<section class="community-market">
      <nav class="agent-tabs community-market__toolbar" aria-label="插件分类">
        <button
          class="agent-tab ${this.tab === "market" ? "active" : ""}"
          aria-current=${this.tab === "market" ? "page" : "false"}
          ?disabled=${this.busy}
          @click=${() => {
            this.tab = "market";
            this.discardPreview();
            void this.search();
          }}
        >
          市场
        </button>
        <button
          class="agent-tab ${this.tab === "installed" ? "active" : ""}"
          aria-current=${this.tab === "installed" ? "page" : "false"}
          ?disabled=${this.busy}
          @click=${() => void this.showInstalled()}
        >
          已安装
        </button>
      </nav>
      ${!this.client ? html`<div role="alert">未连接</div>` : nothing}
      ${this.error ? html`<div role="alert">${this.error}</div>` : nothing}
      ${this.marketEnabled === false
        ? html`<div class="community-market__off">
            <span role="status">兼容插件未启用</span>
            <button
              class="btn primary"
              ?disabled=${this.busy}
              @click=${() => void this.enableMarket()}
            >
              启用
            </button>
          </div>`
        : nothing}
      ${this.tab === "market" ? this.renderMarket() : this.renderInstalled()}
    </section>`;
  }
  private renderListStatus(count: number, empty: string) {
    if (!this.hasUpdated || !this.client || this.error || count > 0) {
      return nothing;
    }
    return html`<div class="muted" role="status">${this.busy ? "正在加载插件…" : empty}</div>`;
  }
  private renderMarket() {
    if (this.preview) {
      const p = this.preview;
      return html`<div
        class="card community-market__detail"
        @keydown=${(event: KeyboardEvent) => this.handlePreviewKeydown(event)}
      >
        <div class="community-market__heading">
          <h2>${p.plugin.name}</h2>
          <button class="btn" data-market-preview-back @click=${() => void this.closePreview()}>
            返回
          </button>
        </div>
        <dl>
          <dt>来源</dt>
          <dd>${p.plugin.source}</dd>
          <dt>版本</dt>
          <dd>${p.plugin.version}</dd>
        </dl>
        <h3>文件</h3>
        <ul class="community-market__list">
          ${p.files.map((f) => html`<li><span>${f.path}</span> <code>${f.sha256}</code></li>`)}
        </ul>
        <h3>工具</h3>
        <ul class="community-market__list">
          ${p.tools.map((tool) => html`<li>${tool}</li>`)}
        </ul>
        <h3>权限</h3>
        <div class="community-market__permissions">
          ${p.permissions.length
            ? p.permissions.map(
                (permission) =>
                  html`<strong title=${permission}
                    >${permissionLabels.get(permission) ?? permission}</strong
                  >`,
              )
            : "无"}
        </div>
        ${!p.plugin.compatible ? html`<div role="alert">不支持：${p.plugin.reason}</div>` : nothing}
        <button
          class="btn primary"
          ?disabled=${this.busy || this.marketEnabled !== true || !p.plugin.compatible}
          @click=${() => void this.confirm()}
        >
          确认安装
        </button>
      </div>`;
    }
    return html`<form
        class="community-market__search"
        @submit=${(e: Event) => {
          e.preventDefault();
          void this.search();
        }}
      >
        <label class="field community-market__search-field"
          ><input
            aria-label="搜索插件"
            placeholder="搜索插件"
            .value=${this.query}
            @input=${(e: Event) => (this.query = (e.target as HTMLInputElement).value)}
        /></label>
        <button class="btn" ?disabled=${this.busy || !this.client || this.marketEnabled === false}>
          搜索
        </button>
      </form>
      <div class="community-market__grid">
        ${this.marketEnabled === false
          ? nothing
          : this.renderListStatus(this.plugins.length, "未找到插件，可尝试其他关键词。")}
        ${this.plugins.map(
          (p) => html`<article class="card community-market__item">
            <div class="community-market__heading">
              <h2>${p.name}</h2>
              <span class="pill ${p.compatible ? "pill--ok" : "pill--danger"}"
                >${p.compatible ? "兼容" : "不支持"}</span
              >
            </div>
            <div>${p.author} / ${p.repository}</div>
            <div>★ ${p.stars} · ${p.version}</div>
            ${!p.compatible ? html`<div role="status">${p.reason}</div>` : nothing}
            <button
              class="btn community-market__item-action"
              data-market-plugin-id=${p.id}
              ?disabled=${this.busy || this.marketEnabled !== true || !p.compatible}
              @click=${(event: Event) =>
                void this.open(p, event.currentTarget as HTMLButtonElement)}
            >
              详情
            </button>
          </article>`,
        )}
      </div>`;
  }
  private renderInstalled() {
    return html`<div class="community-market__grid">
      ${this.renderListStatus(this.installed.length, "暂无可显示的插件，可点「已安装」刷新。")}
      ${this.installed.map(
        (p) => html`<article class="card community-market__item">
          <div class="community-market__heading">
            <h2>${p.name}</h2>
            <span class="pill ${p.enabled ? "pill--ok" : "pill--danger"}"
              >${p.enabled ? "已启用" : "已停用"}</span
            >
          </div>
          <div>${p.version}</div>
          ${p.statusReason ? html`<div role="alert">${p.statusReason}</div>` : nothing}
          <h3>工具</h3>
          <ul class="community-market__list">
            ${p.tools.map((tool) => html`<li>${tool}</li>`)}
          </ul>
          <h3>模式</h3>
          ${(
            [
              ["unrestricted", "无限制模式"],
              ["metre", "Metre"],
            ] as const
          ).map(
            ([id, label]) =>
              html`<label class="skill-toggle-wrap community-market__mode"
                ><input
                  class="skill-toggle"
                  type="checkbox"
                  role="switch"
                  .checked=${p.agentAccess[id]}
                  ?disabled=${this.busy}
                  @change=${(e: Event) =>
                    void this.mutate((api) =>
                      api.setAgentAccess(p.id, id, (e.target as HTMLInputElement).checked),
                    )}
                />
                ${label}</label
              >`,
          )}
          <div class="community-market__actions">
            <button
              class="btn"
              ?disabled=${this.busy}
              @click=${() => void this.mutate((api) => api.setEnabled(p.id, !p.enabled))}
            >
              ${p.enabled ? "停用" : "启用"}</button
            ><button
              class="btn danger"
              ?disabled=${this.busy}
              @click=${() => {
                this.removing = p.id;
              }}
            >
              卸载
            </button>
            ${this.removing === p.id
              ? html`<button
                    class="btn danger"
                    ?disabled=${this.busy}
                    @click=${() => void this.mutate((api) => api.remove(p.id))}
                  >
                    确认卸载</button
                  ><button class="btn" @click=${() => (this.removing = null)}>取消</button>`
              : nothing}
          </div>
        </article>`,
      )}
    </div>`;
  }
}
if (!customElements.get("openclaw-community-market")) {
  customElements.define("openclaw-community-market", CommunityMarket);
}
