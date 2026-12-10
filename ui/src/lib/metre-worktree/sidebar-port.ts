// The sidebar owns its gateway and lifecycle. Boot 805 supplies the optional row decoration.
export type SidebarWorktreeClient = { request(method: string, params?: unknown): Promise<unknown> };
export type SidebarWorktree = {
  mark(root: ParentNode): void;
  invalidate(): void;
  dispose(): void;
};
type Factory = (client: () => SidebarWorktreeClient | null) => SidebarWorktree;
let factory: Factory | undefined;

export function registerSidebarWorktree(make: Factory): void {
  factory = make;
}

export function mountSidebarWorktree(
  client: () => SidebarWorktreeClient | null,
): SidebarWorktree | null {
  return factory?.(client) ?? null;
}
