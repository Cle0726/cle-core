import type { MetreApp } from "./metre-app.js";
import type { MetreNotificationCenter } from "./notifications/metre-notification-center.js";

declare global {
  interface HTMLElementTagNameMap {
    "metre-app": MetreApp;
    "metre-notification-center": MetreNotificationCenter;
  }
}
