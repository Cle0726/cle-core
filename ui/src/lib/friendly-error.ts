/**
 * K6-17 friendly-error: pure error-message mapping from super-pinkie
 * `ui/injections/laolao-desensitize.js` (350 lines).
 *
 * The injection shows only Chinese guidance in the UI and keeps the original
 * message / stack in the log. Only that mapping is pure; the popup and DOM
 * behavior stay with the injection.
 *
 * No DOM reads/writes, no CSS, no window globals.
 */

const ERROR_ZH: ReadonlyArray<readonly [RegExp, string]> = [
  [/timeout|timed out|超时/i, "网关没有及时回应，请稍后再试"],
  [
    /socket unavailable|disconnect|ECONNREFUSED|ECONNRESET|fetch failed|network|closed/i,
    "还没连上网关，请稍后再试",
  ],
];

const GENERIC = "改写没有完成，请稍后再试";
const CHINESE = /[㐀-鿿]/;
const STACK_OR_OBJECT = /\n\s+at\s|[{}]/;

/** Exact `friendlyError()` semantics from the injection. */
export function friendlyRewriteError(error: unknown): string {
  const original = String((error as { message?: unknown } | null)?.message ?? error ?? "");
  const upstream = original.match(/^上游模型响应异常\s*\((\d+)\)/);
  if (upstream) {
    return `上游模型出错了（${upstream[1]}），可以换个模型或稍后再试`;
  }
  const hit = ERROR_ZH.find(([pattern]) => pattern.test(original));
  if (hit) {
    return hit[1];
  }
  return CHINESE.test(original) && !STACK_OR_OBJECT.test(original) ? original : GENERIC;
}
