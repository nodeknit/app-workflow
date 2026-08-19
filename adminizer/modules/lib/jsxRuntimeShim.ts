import React from "react";

/**
 * `react/jsx-runtime` routed onto the React the panel already runs.
 *
 * Adminizer modules are built with the *classic* JSX transform and treat `react` as an external
 * resolved to `window.React`, so our own code never imports this module. Third-party ESM does:
 * React Flow is compiled with the automatic runtime. Without this shim Vite bundles the runtime
 * out of the project's own `react` dependency (18.x) — a second, older React inside a panel
 * running 19.x, which fails on the first hook with `ReactCurrentDispatcher` undefined.
 *
 * Aliased in the host's `vite.config.ts` for both `react/jsx-runtime` and `react/jsx-dev-runtime`.
 */

type Props = Record<string, unknown> | null | undefined;

function jsxWithKey(type: unknown, props: Props, key?: unknown): unknown {
  // React reads `children` out of props, so the automatic runtime's shape passes straight through.
  const withKey = key === undefined ? props : { ...(props ?? {}), key };
  return React.createElement(type as never, withKey as never);
}

export const Fragment = React.Fragment;
export const jsx = jsxWithKey;
export const jsxs = jsxWithKey;
export const jsxDEV = jsxWithKey;
