export function isGatewayMethodAdvertised(
  host: {
    hello?: {
      features?: { methods?: string[] } | null;
    } | null;
  },
  method: string,
): boolean | null {
  const methods = host.hello?.features?.methods;
  if (!Array.isArray(methods)) {
    return null;
  }
  return methods.includes(method);
}

// 给不在组件树里的引导脚本用：当前网关报过哪些方法。没报过的就别去问。
let known: ReadonlySet<string> = new Set();

export function rememberGatewayMethods(
  host: Parameters<typeof isGatewayMethodAdvertised>[0],
): void {
  known = new Set(host.hello?.features?.methods ?? []);
}

export function gatewayKnows(method: string): boolean {
  return known.has(method);
}
