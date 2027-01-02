import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { registerDsh } from "./src/service.mjs";

export default definePluginEntry({
  id: "pinkie-dsh",
  name: "Pinkie DSH",
  description: "One isolated document worker per phone dispatch.",
  register(api) {
    registerDsh(api);
  },
});
