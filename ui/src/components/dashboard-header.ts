// Control UI component implements the dashboard header element.
import { LitElement, html, nothing } from "lit";
import { property } from "lit/decorators.js";
import { titleForRoute, type NavigationRouteId } from "../app-navigation.ts";
import { I18nController } from "../i18n/index.ts";
import { BRAND_NAME } from "../lib/brand.ts";

class DashboardHeader extends LitElement {
  // The parent can switch locales without changing any of the route properties.
  readonly i18nController = new I18nController(this);

  override createRenderRoot() {
    return this;
  }

  @property() routeId?: NavigationRouteId;
  @property() basePath = "";
  @property() agentLabel = "";
  // Lets a route's page override the breadcrumb's current-route label for
  // an internal sub-section the route id alone doesn't capture (e.g.
  // Skills' 插件 tab). `null`/unset falls back to the route's own title.
  @property() routeLabelOverride: string | null = null;
  @property() overviewHref = "";

  private readonly handleOverviewClick = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    this.dispatchEvent(
      new CustomEvent("navigate", { detail: "overview", bubbles: true, composed: true }),
    );
  };

  override render() {
    const overrideLabel = this.routeLabelOverride?.trim();
    const label = overrideLabel ? overrideLabel : this.routeId ? titleForRoute(this.routeId) : "";
    const rawAgentLabel = this.agentLabel.trim();
    // Skip the agent crumb when it repeats the brand crumb ("C.le. › C.le. › …"),
    // including the upstream default agent name.
    const agentLabel = ["openclaw", "c.le."].includes(rawAgentLabel.toLowerCase())
      ? ""
      : rawAgentLabel;

    return html`
      <div class="dashboard-header">
        <div class="dashboard-header__breadcrumb">
          ${this.overviewHref
            ? html`
                <a
                  class="dashboard-header__breadcrumb-link"
                  href=${this.overviewHref}
                  @click=${this.handleOverviewClick}
                >
                  ${BRAND_NAME}
                </a>
              `
            : html`<span class="dashboard-header__breadcrumb-link">${BRAND_NAME}</span>`}
          ${agentLabel
            ? html`
                <span class="dashboard-header__breadcrumb-segment">
                  <span class="dashboard-header__breadcrumb-sep">›</span>
                  <span class="dashboard-header__breadcrumb-context" title=${agentLabel}>
                    ${agentLabel}
                  </span>
                </span>
              `
            : nothing}
          <span class="dashboard-header__breadcrumb-sep">›</span>
          <span class="dashboard-header__breadcrumb-current">${label}</span>
        </div>
        <div class="dashboard-header__actions">
          <slot></slot>
        </div>
      </div>
    `;
  }
}

if (!customElements.get("dashboard-header")) {
  customElements.define("dashboard-header", DashboardHeader);
}
