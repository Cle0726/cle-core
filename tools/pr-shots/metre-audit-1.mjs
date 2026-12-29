// Layout audit of every Metre scenario, shard 1 of 3 (see lib.mjs). The findings
// are the "SUM" lines at the end of the job log.
import { runMetreAudit } from "./lib.mjs";

await runMetreAudit(0, 3);
