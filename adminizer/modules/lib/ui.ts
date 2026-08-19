import React from "react";

/**
 * Adminizer's own shadcn components, taken from the panel at runtime.
 *
 * The documented contract is `window.UIComponents` / `window.LucideReact` (see
 * adminizer/docs/UIComponents.md): the panel already ships these bundles, so a module that reaches
 * for them looks native and adds nothing to its own bundle. We deliberately do **not** import
 * `@/components/ui/*`: that path only works through the host's Vite externals mapping, which
 * covers a handful of components and ties this module to one project's build config.
 *
 * Everything resolves through `pick()`, which falls back to a plain element when a panel is older
 * than the component we ask for. A missing Tooltip must degrade to no tooltip, never to a blank
 * screen.
 */

type AnyComponent = React.ComponentType<any>;

const registry = (): Record<string, AnyComponent> =>
  ((globalThis as any).UIComponents ?? {}) as Record<string, AnyComponent>;

const icons = (): Record<string, AnyComponent> =>
  ((globalThis as any).LucideReact ?? {}) as Record<string, AnyComponent>;

/** A component from the panel, or `fallback` (an intrinsic tag name or component) if absent. */
function pick(name: string, fallback: AnyComponent | string): AnyComponent {
  const found = registry()[name];
  if (found) return found;
  return typeof fallback === "string"
    ? ((props: any) => React.createElement(fallback, props))
    : fallback;
}

/** Passes children through untouched — for wrappers whose absence should change nothing. */
const Passthrough: AnyComponent = ({ children }: { children?: React.ReactNode }) =>
  React.createElement(React.Fragment, null, children);

export const Button = pick("Button", "button");
export const Input = pick("Input", "input");
export const Textarea = pick("Textarea", "textarea");
export const Label = pick("Label", "label");
export const Badge = pick("Badge", "span");
export const Separator = pick("Separator", "hr");
export const Switch = pick("Switch", "input");
export const Card = pick("Card", "div");
export const CardHeader = pick("CardHeader", "div");
export const CardTitle = pick("CardTitle", "div");
export const CardDescription = pick("CardDescription", "div");
export const CardContent = pick("CardContent", "div");
export const CardAction = pick("CardAction", "div");
export const Tooltip = pick("Tooltip", Passthrough);
export const TooltipTrigger = pick("TooltipTrigger", Passthrough);
export const TooltipContent = pick("TooltipContent", () => null);
export const TooltipProvider = pick("TooltipProvider", Passthrough);
export const Tabs = pick("Tabs", "div");
export const TabsList = pick("TabsList", "div");
export const TabsTrigger = pick("TabsTrigger", "button");
export const TabsContent = pick("TabsContent", "div");
export const ScrollShell = pick("Card", "div");

/** `cn` from the panel (clsx + tailwind-merge); a plain join is close enough when absent. */
export const cn = (...classes: Array<string | false | null | undefined>): string =>
  ((globalThis as any).cn ?? ((...c: any[]) => c.filter(Boolean).join(" ")))(...classes);

/** Lucide icon by name, rendered as nothing when the panel ships no icon set. */
export function Icon({ name, ...props }: { name: string } & Record<string, unknown>) {
  const Component = icons()[name];
  return Component ? React.createElement(Component, props) : null;
}

/** Toast helper — the panel exposes sonner globally; silent no-op if it does not. */
export const toast = {
  error(message: string) {
    (globalThis as any).sonner?.toast?.error?.(message);
  },
  success(message: string) {
    (globalThis as any).sonner?.toast?.success?.(message);
  },
  warning(message: string) {
    (globalThis as any).sonner?.toast?.warning?.(message) ??
      (globalThis as any).sonner?.toast?.(message);
  },
};

/**
 * Shadcn's Select is a composite of five parts; a panel without it falls back to a native select.
 * Callers use this one signature either way.
 */
export const Select: React.FC<{
  value: string;
  onChange(value: string): void;
  disabled?: boolean;
  placeholder?: string;
  options: Array<{ value: string; label?: string }>;
  id?: string;
}> = ({ value, onChange, disabled, placeholder, options, id }) => {
  const parts = registry();
  const Root = parts.Select;
  if (!Root) {
    return React.createElement(
      "select",
      {
        id,
        value,
        disabled,
        onChange: (event: React.ChangeEvent<HTMLSelectElement>) => onChange(event.target.value),
        className: "border-input h-9 w-full rounded-md border bg-transparent px-3 text-sm",
      },
      [
        React.createElement("option", { key: "__empty", value: "" }, placeholder ?? "— не задано —"),
        ...options.map((option) =>
          React.createElement("option", { key: option.value, value: option.value }, option.label ?? option.value)),
      ],
    );
  }
  const { SelectTrigger, SelectValue, SelectContent, SelectItem } = parts;
  return React.createElement(
    Root,
    { value: value || undefined, disabled, onValueChange: onChange },
    React.createElement(SelectTrigger, { id, size: "sm", className: "w-full" },
      React.createElement(SelectValue, { placeholder: placeholder ?? "— не задано —" })),
    React.createElement(SelectContent, null,
      options.map((option) =>
        React.createElement(SelectItem, { key: option.value, value: option.value }, option.label ?? option.value))),
  );
};
