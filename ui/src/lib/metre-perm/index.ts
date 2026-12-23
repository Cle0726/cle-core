export type {
  ApprovalLevel,
  ApprovalsFileShape,
  PlanCounts,
  PlanItem,
  PlanSummary,
  QuotaWindow,
} from "./metre-perm.ts";
export {
  APPROVAL_LEVELS,
  approvalLevelOf,
  clip,
  formatMoney,
  formatTokens,
  formatWhen,
  metaFieldAlias,
  parseExpirySubtitle,
  planCounts,
  quotaStatusTone,
  rankQuotaWindow,
} from "./metre-perm.ts";

export { bootMetrePerm, installMetrePerm } from "./metre-perm-runtime.ts";
import { bootMetrePerm } from "./metre-perm-runtime.ts";

bootMetrePerm();
