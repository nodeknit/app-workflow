import type { NodeRegistry } from '../NodeRegistry';
import type { NodeDocumentation, NodeTypeDefinition } from '../types';

/**
 * The documentation contract, mirrored rather than imported: `adminizer` is not a dependency of
 * this package — the panel is optional here — and these four shapes are the whole surface the
 * composite touches. Same rule the canvas bundle follows with `WorkflowAdminApi`'s types: a
 * standalone package copies the shape it has to match instead of taking a dependency to name it.
 */
export interface DocMeta {
  id: string;
  title: string;
  section?: string;
  keywords: string[];
  models: string[];
  urls: string[];
  accessRightsToken?: string;
  locales?: string[];
}

export interface DocContent {
  meta: DocMeta;
  markdown: string;
  locale: string;
}

export interface DocSearchQuery {
  query?: string;
  keywords?: string[];
  url?: string;
  model?: string;
}

export interface DocSearchResult {
  meta: DocMeta;
  snippets: string[];
}

/**
 * The documentation of the workflow palette, assembled from the node types themselves.
 *
 * A module that registers a node type contributes its documentation with it (`NodeTypeDefinition.
 * docs`); this class turns that into articles the panel's documentation subsystem serves — one per
 * node type, plus an index listing the palette. Nothing here knows what any node does: the prose
 * comes from its owner, and everything mechanical (kind, ports, config fields) is generated from
 * the same `configSchema` the editor renders, so an article cannot drift from the form beside it.
 *
 * Deliberately **not** extending adminizer's `AbstractDocumentation`: that base class would be a
 * runtime import of `adminizer` in a package whose whole point is that a headless host can mount
 * the engine with no panel at all. The contract is satisfied structurally instead — the composite
 * duck-types every provider it is given — which costs the four convenience methods the base class
 * would have implemented over `list`/`get`. Over a palette of a dozen types that is a linear scan.
 *
 * Access is decided one level up, in `AppWorkflow`: the whole source carries one module-wide token,
 * because "may read the workflow documentation" is a property of having the module, not of any
 * single node.
 */
export class NodeTypeDocumentation {
  /** Set by the composite when the source is mounted; part of no contract we rely on. */
  adminizer?: unknown;

  /** Local id of the article listing the whole palette; namespaced by the collection. */
  static readonly INDEX_ID = 'nodes';

  constructor(
    private readonly registry: NodeRegistry,
    private readonly options: { section?: string; defaultLocale?: string } = {},
  ) {}

  async list(locale?: string): Promise<DocMeta[]> {
    const documented = this.documented();
    const metas = documented.map(([def, docs]) => this.metaOf(def, docs));
    return documented.length > 0 ? [this.indexMeta(locale), ...metas] : [];
  }

  async get(id: string, locale?: string): Promise<DocContent | undefined> {
    if (id === NodeTypeDocumentation.INDEX_ID) {
      const documented = this.documented();
      if (documented.length === 0) return undefined;
      return {
        meta: this.indexMeta(locale),
        markdown: this.indexBody(documented),
        locale: this.localeOf(),
      };
    }
    const def = this.registry.get(id);
    const docs = def && normalize(def.docs);
    if (!def || !docs) return undefined;
    return { meta: this.metaOf(def, docs), markdown: this.body(def, docs), locale: docs.locale ?? this.localeOf() };
  }

  /**
   * The three methods below exist because we do not extend the base class. They are the same
   * behaviour it implements: filter on metadata, then scan the content of whatever survived.
   */
  async search(query: DocSearchQuery, locale?: string): Promise<DocSearchResult[]> {
    const wanted = (query.query ?? '').trim().toLowerCase();
    const keywords = (query.keywords ?? []).map((keyword) => keyword.toLowerCase());
    const results: DocSearchResult[] = [];
    for (const meta of await this.list(locale)) {
      if (query.model && !meta.models.includes(query.model)) continue;
      if (query.url && !meta.urls.some((url) => url === query.url)) continue;
      if (keywords.length && !keywords.every((keyword) => meta.keywords.includes(keyword))) continue;
      if (!wanted) {
        results.push({ meta, snippets: [] });
        continue;
      }
      const content = await this.get(meta.id, locale);
      if (!content) continue;
      const haystack = `${meta.title}\n${meta.keywords.join(' ')}\n${content.markdown}`.toLowerCase();
      if (!haystack.includes(wanted)) continue;
      results.push({ meta, snippets: snippetsOf(content.markdown, wanted) });
    }
    return results;
  }

  async forContext(ctx: { url?: string; model?: string }, locale?: string): Promise<DocMeta[]> {
    const metas = await this.list(locale);
    return metas.filter((meta) => {
      if (ctx.model && !meta.models.includes(ctx.model)) return false;
      if (ctx.url && !meta.urls.some((url) => ctx.url === url || ctx.url!.startsWith(`${url}?`))) return false;
      return true;
    });
  }

  async keywords(locale?: string): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    for (const meta of await this.list(locale)) {
      for (const keyword of meta.keywords) {
        map.set(keyword, [...(map.get(keyword) ?? []), meta.id]);
      }
    }
    return map;
  }

  /** A node type's own id is the only reference spelling worth understanding here. */
  async resolveLink(_fromId: string, ref: string): Promise<string | undefined> {
    const wanted = ref.trim().replace(/#.*$/, '');
    if (!wanted) return undefined;
    if (wanted === NodeTypeDocumentation.INDEX_ID) return wanted;
    const def = this.registry.get(wanted);
    return def && normalize(def.docs) ? wanted : undefined;
  }

  /**
   * The palette changes when a module is mounted or unmounted, which is exactly when the composite
   * has to drop its cache. Registered through the same callback list adminizer's own file source
   * uses, so a node type appearing at runtime shows up in search without a restart.
   */
  onChange(cb: (ids?: string[]) => void): void {
    this.changeCallbacks.push(cb);
  }

  /** Called by `AppWorkflow` after the node collection settles. */
  notifyChanged(): void {
    for (const cb of this.changeCallbacks) cb();
  }

  private readonly changeCallbacks: Array<(ids?: string[]) => void> = [];

  private documented(): Array<[NodeTypeDefinition, NodeDocumentation]> {
    return this.registry
      .list()
      .map((def) => [def, normalize(def.docs)] as [NodeTypeDefinition, NodeDocumentation | undefined])
      .filter((entry): entry is [NodeTypeDefinition, NodeDocumentation] => Boolean(entry[1]))
      .sort(([a], [b]) => `${a.category ?? ''}${a.name}`.localeCompare(`${b.category ?? ''}${b.name}`));
  }

  private localeOf(): string {
    return this.options.defaultLocale ?? 'en';
  }

  private metaOf(def: NodeTypeDefinition, docs: NodeDocumentation): DocMeta {
    const keywords = [def.type, def.name, def.category, def.kind, ...(docs.keywords ?? [])]
      .filter((value): value is string => Boolean(value))
      .map((value) => value.toLowerCase());
    return {
      id: def.type,
      title: docs.title ?? def.name,
      section: this.options.section,
      keywords: [...new Set(keywords)],
      models: [],
      // Both canvas screens: a node's article belongs to the place the node is configured.
      urls: ['/dashboard/workflow', '/dashboard/workflows'],
      locales: [docs.locale ?? this.localeOf()],
    };
  }

  private indexMeta(_locale?: string): DocMeta {
    return {
      id: NodeTypeDocumentation.INDEX_ID,
      title: 'Ноды воркфлоу',
      section: this.options.section,
      keywords: ['воркфлоу', 'workflow', 'ноды', 'nodes', 'палитра'],
      models: [],
      urls: ['/dashboard/workflow', '/dashboard/workflows'],
      locales: [this.localeOf()],
    };
  }

  /** Generated frame + the owner's prose. The frame is what keeps the article honest. */
  private body(def: NodeTypeDefinition, docs: NodeDocumentation): string {
    const parts = [`# ${docs.title ?? def.name}`, ''];
    if (def.description) parts.push(def.description, '');
    parts.push(
      `- Тип: \`${def.type}\``,
      `- Вид: ${KIND_TITLES[def.kind] ?? def.kind}${KIND_HINTS[def.kind] ? ` — ${KIND_HINTS[def.kind]}` : ''}`,
      `- Входов: ${def.ports.inputs}; выходы: ${def.ports.outputs.map((port) => `\`${port}\``).join(', ') || '—'}`,
    );
    if (def.permission) parts.push(`- Право: \`${def.permission}\``);
    parts.push('');

    const fields = configFields(def);
    if (fields.length > 0) {
      parts.push('## Поля конфигурации', '');
      for (const field of fields) parts.push(field);
      parts.push('');
    }

    parts.push(docs.body.trim(), '');
    return parts.join('\n');
  }

  private indexBody(documented: Array<[NodeTypeDefinition, NodeDocumentation]>): string {
    const parts = [
      '# Ноды воркфлоу',
      '',
      'Палитра канваса: каждая нода описана тем модулем, который её поставляет. Список воркфлоу —',
      '`/dashboard/workflows`, редактор — `/dashboard/workflow`.',
      '',
    ];
    let category = '';
    for (const [def, docs] of documented) {
      const own = def.category ?? 'Без категории';
      if (own !== category) {
        category = own;
        parts.push(`## ${category}`, '');
      }
      const kind = KIND_TITLES[def.kind] ?? def.kind;
      parts.push(`- [${docs.title ?? def.name}](${def.type}) — ${kind}, \`${def.type}\`${def.description ? `. ${def.description}` : ''}`);
    }
    parts.push('');
    return parts.join('\n');
  }
}

const KIND_TITLES: Record<string, string> = {
  trigger: 'триггер',
  server: 'серверная',
  external: 'внешняя (с ожиданием)',
};

const KIND_HINTS: Record<string, string> = {
  trigger: 'начинает флоу, входов не имеет',
  server: 'выполняется на месте и сразу отдаёт результат',
  external: 'флоу паркуется, пока внешняя работа не завершится',
};

function normalize(docs: NodeTypeDefinition['docs']): NodeDocumentation | undefined {
  if (!docs) return undefined;
  if (typeof docs === 'string') return docs.trim() ? { body: docs } : undefined;
  return docs.body?.trim() ? docs : undefined;
}

/**
 * The declared fields as a list, read from the same schema the generated form is built from. Only
 * the shapes that form understands are described; anything else is left to the node's own prose.
 */
function configFields(def: NodeTypeDefinition): string[] {
  const schema = def.configSchema as { properties?: Record<string, any>; required?: string[] } | undefined;
  const properties = schema?.properties;
  if (!properties || typeof properties !== 'object') return [];
  const required = new Set(Array.isArray(schema?.required) ? schema!.required : []);
  return Object.entries(properties).map(([name, raw]) => {
    const property = (raw ?? {}) as Record<string, any>;
    const bits: string[] = [];
    if (Array.isArray(property.enum)) bits.push(`варианты: ${property.enum.map((v: unknown) => `\`${v}\``).join(', ')}`);
    else if (property.type) bits.push(String(property.type));
    if (property.default !== undefined) bits.push(`по умолчанию \`${JSON.stringify(property.default)}\``);
    if (required.has(name)) bits.push('обязательное');
    const title = property.title ? ` — ${property.title}` : '';
    const description = property.description ? `. ${property.description}` : '';
    return `- \`${name}\`${title}${bits.length ? ` (${bits.join('; ')})` : ''}${description}`;
  });
}

/** Same shape adminizer's base class produces: matching lines with a little context. */
function snippetsOf(markdown: string, query: string): string[] {
  const lines = markdown.split('\n');
  const hits: string[] = [];
  for (const line of lines) {
    if (!line.toLowerCase().includes(query)) continue;
    hits.push(line.trim().slice(0, 240));
    if (hits.length >= 3) break;
  }
  return hits;
}
