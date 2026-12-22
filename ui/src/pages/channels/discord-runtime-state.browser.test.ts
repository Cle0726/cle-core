// Render actual Discord card markup with no gateway or configured account.
import { render } from "lit";
import { expect, it } from "vitest";
import { t } from "../../i18n/index.ts";
import { renderDiscordCard } from "./view.discord.ts";
import type { ChannelsProps } from "./view.types.ts";

function createProps(snapshot: ChannelsProps["snapshot"]): ChannelsProps {
  return {
    connected: true,
    loading: false,
    snapshot,
    lastError: null,
    lastSuccessAt: null,
    whatsappMessage: null,
    whatsappQrDataUrl: null,
    whatsappConnected: null,
    whatsappBusy: false,
    configSchema: null,
    configSchemaLoading: false,
    configForm: null,
    configUiHints: {},
    configSaving: false,
    configFormDirty: false,
    nostrProfileFormState: null,
    nostrProfileAccountId: null,
    onRefresh: () => {},
    onWhatsAppStart: () => {},
    onWhatsAppWait: () => {},
    onWhatsAppLogout: () => {},
    onConfigPatch: () => {},
    onConfigSave: () => {},
    onConfigReload: () => {},
    onNostrProfileEdit: () => {},
    onNostrProfileCancel: () => {},
    onNostrProfileFieldChange: () => {},
    onNostrProfileSave: () => {},
    onNostrProfileImport: () => {},
    onNostrProfileToggleAdvanced: () => {},
  };
}

it("distinguishes unavailable runtime status from stopped and running", () => {
  const host = document.createElement("main");
  document.body.append(host);
  const props = createProps(null);
  const runtime = (discord: Parameters<typeof renderDiscordCard>[0]["discord"]) => {
    render(renderDiscordCard({ props, discord, accountCountLabel: null }), host);
    const label = [...host.querySelectorAll(".status-list .label")].find(
      (entry) => entry.textContent?.trim() === t("common.running"),
    );
    return label?.nextElementSibling?.textContent?.trim();
  };
  try {
    expect([
      runtime(null),
      runtime({ configured: true, running: false }),
      runtime({ configured: true, running: true }),
    ]).toEqual([t("common.na"), t("common.no"), t("common.yes")]);
  } finally {
    render(null, host);
    host.remove();
  }
});
