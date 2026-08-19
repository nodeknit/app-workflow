import React, { useEffect, useState } from "react";
import type { NodeTypeDescriptor, WorkflowNodeSpec } from "../lib/workflowApi";

/**
 * A node's config editor supplied by the layer that owns the node type, loaded the same way
 * Adminizer loads a screen: `(await import(url)).default` is a React component, and an optional
 * stylesheet is added as a `<link>` once. The panel does exactly this for a page
 * (`moduleComponent` / `moduleComponentCSS`); this is that mechanism one level down, for a form
 * inside a page.
 *
 * Why it exists: the generated form covers a config a JSON schema can describe, and most nodes
 * are that. Some are not — a code editor, a repository picker, a mapping table — and for those a
 * layer ships its own bundle instead of the workflow editor growing a special case per node type.
 * This module never learns what is inside; it hands over `config` and takes back the next one.
 */

export interface RemoteNodeFormProps {
  /** The node's current config; the remote form must treat it as immutable. */
  config: Record<string, unknown>;
  /** Report the whole next config. Called on every edit — the editor debounces nothing. */
  onChange(config: Record<string, unknown>): void;
  node: WorkflowNodeSpec;
  descriptor: NodeTypeDescriptor;
  readOnly?: boolean;
  /** Where the flow lives, for a form that needs to call its own layer's endpoints. */
  providerId: string;
  specId: string;
}

type Loaded = { component: React.ComponentType<RemoteNodeFormProps> } | { error: string } | null;

/** Modules are cached per URL: switching between two nodes of a type must not refetch it. */
const cache = new Map<string, Promise<{ default: React.ComponentType<RemoteNodeFormProps> }>>();

function loadModule(url: string) {
  if (!cache.has(url)) {
    // The variable indirection keeps the bundler from trying to resolve a runtime URL at build time.
    const href = url;
    cache.set(url, import(/* @vite-ignore */ href));
  }
  return cache.get(url)!;
}

function injectStylesheet(href?: string): void {
  if (!href) return;
  const present = [...document.head.querySelectorAll("link[rel='stylesheet']")]
    .some((link) => (link as HTMLLinkElement).href.includes(href));
  if (present) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.type = "text/css";
  link.href = href;
  document.head.appendChild(link);
}

export const RemoteNodeForm: React.FC<RemoteNodeFormProps> = (props) => {
  const url = props.descriptor.ui?.module;
  const [loaded, setLoaded] = useState<Loaded>(null);

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    injectStylesheet(props.descriptor.ui?.css);
    loadModule(url)
      .then((module) => {
        if (cancelled) return;
        const component = module?.default;
        setLoaded(typeof component === "function"
          ? { component }
          : { error: `Модуль ${url} не экспортирует компонент по умолчанию` });
      })
      .catch((error) => {
        if (cancelled) return;
        // A broken custom editor must not take the whole flow editor with it: the node stays
        // editable through its JSON, which is what the generated form falls back to anyway.
        cache.delete(url);
        setLoaded({ error: `Не удалось загрузить редактор ноды: ${String(error)}` });
      });
    return () => { cancelled = true; };
  }, [url, props.descriptor.ui?.css]);

  if (!url) return null;
  if (!loaded) return <div className="text-xs text-muted-foreground">Загрузка редактора ноды…</div>;
  if ("error" in loaded) {
    return (
      <div className="rounded border p-2 text-xs" style={{ backgroundColor: "#fee2e2", color: "#b91c1c" }}>
        {loaded.error}
      </div>
    );
  }

  const Form = loaded.component;
  return <Form {...props} />;
};

export default RemoteNodeForm;
