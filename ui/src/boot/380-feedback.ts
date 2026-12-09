// Boot step 380: K6-18: 帮碧琪变好 settings card + first-launch question; decides at DOMContentLoaded and stays
// inert when the legacy laolao-feedback.js injection is loaded.
import { installFeedback } from "../pages/config/feedback-boot.ts";

export function install(): void {
  installFeedback();
}
