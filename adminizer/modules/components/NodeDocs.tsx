import React from "react";

/**
 * A node type's own configuration guide, shown beside the form it describes.
 *
 * The markdown is rendered by hand rather than with a library: this bundle is standalone (React and
 * the panel's own components, nothing else), and a node's guide uses a deliberately small subset —
 * `##` headings, bullets, `**bold**` and `` `code` ``. Anything richer belongs in the documentation
 * viewer, which serves the very same article properly formatted; that is what the link is for.
 *
 * Unsupported syntax degrades to its source text instead of disappearing, which is the right
 * failure here: a guide is written by another module and must not be silently truncated.
 */
const NodeDocs: React.FC<{ markdown: string; docsId?: string }> = ({ markdown, docsId }) => (
  <details className="rounded-md border p-2 text-xs">
    <summary className="cursor-pointer select-none font-medium">Как настраивать</summary>
    <div className="text-muted-foreground mt-2 space-y-1.5">
      {blocksOf(markdown).map((block, index) =>
        block.type === "heading" ? (
          <p key={index} className="text-foreground pt-1 font-semibold">{inline(block.text)}</p>
        ) : block.type === "item" ? (
          <p key={index} className="pl-3 -indent-2">— {inline(block.text)}</p>
        ) : (
          <p key={index}>{inline(block.text)}</p>
        ),
      )}
      {docsId && (
        <a className="inline-block pt-1 underline" href={`/dashboard/docs/${docsId}`} target="_blank" rel="noreferrer">
          Открыть в документации
        </a>
      )}
    </div>
  </details>
);

type Block = { type: "heading" | "item" | "paragraph"; text: string };

/** Lines into blocks: a heading, a bullet, or a paragraph glued from consecutive lines. */
function blocksOf(markdown: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };
  for (const raw of markdown.split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      blocks.push({ type: "heading", text: heading[1] });
      continue;
    }
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (item) {
      flush();
      blocks.push({ type: "item", text: item[1] });
      continue;
    }
    // A wrapped continuation of a bullet keeps its bullet rather than starting a paragraph.
    if (/^\s{2,}\S/.test(raw) && blocks[blocks.length - 1]?.type === "item" && !paragraph.length) {
      blocks[blocks.length - 1].text += ` ${line.trim()}`;
      continue;
    }
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

/** `**bold**` and `` `code` ``; everything else stays the text it was written as. */
function inline(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    if (match[1] !== undefined) {
      parts.push(<b key={parts.length} className="text-foreground">{match[1]}</b>);
    } else {
      parts.push(<code key={parts.length} className="bg-muted rounded px-1">{match[2]}</code>);
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export default NodeDocs;
