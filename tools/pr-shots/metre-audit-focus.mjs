// Layout audit of the composer and the pages with open findings, with element
// geometry ("AUDIT-GEOM" lines). See lib.mjs.
import { runMetreAudit } from "./lib.mjs";

await runMetreAudit(
  0,
  1,
  /^(k6-metre-(chat|engine-menu|find|engine-drawer|minimap|outputs|home|thumbs)|n11-metre-files|metre-settings-plain)\.mjs$/,
);
