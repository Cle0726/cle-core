import { defineSettingsUserCards } from "../pages/config/settings-user-cards.ts";
import { installSettingsUserReady } from "../pages/config/settings-user-ready.ts";

export function install(): void {
  installSettingsUserReady(document);
  defineSettingsUserCards();
}
