import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyToClipboard } from "../../lib/tauriApi";

interface Props {
  text: string;
  expanded?: boolean;
}

type Block =
  | { kind: "heading"; text: string }
  | { kind: "code"; lang: string; code: string }
  | { kind: "ul"; items: string[] }
  | { kind: "ol"; items: { num: string; text: string }[] }
  | { kind: "para"; text: string };

/**
 * Pure-React, XSS-safe Markdown renderer for clean, readable Rom responses.
 * Renders headings, bullet/numbered lists, bold/italic text, clickable inline code chips, and copyable code blocks.
 */
function parseBlocks(raw: string): Block[] {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block ```lang ... ``` (including single-line ```code```)
    if (trimmed.startsWith("```")) {
      const rest = trimmed.slice(3);
      if (rest.endsWith("```") && rest.length > 3) {
        blocks.push({ kind: "code", lang: "", code: rest.slice(0, -3).trim() });
        i++;
        continue;
      }
      const lang = rest.trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({ kind: "code", lang, code: codeLines.join("\n").trimEnd() });
      continue;
    }

    // Markdown heading (# / ## / ### / ####)
    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        kind: "heading",
        text: headingMatch[1].replace(/\*\*/g, "").trim(),
      });
      i++;
      continue;
    }

    // Unordered bullet list (- / * / •)
    if (/^(?:[-*•])\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^(?:[-*•])\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^(?:[-*•])\s+/, ""));
        i++;
      }
      blocks.push({ kind: "ul", items });
      continue;
    }

    // Ordered list (1. / 2. / 3))
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: { num: string; text: string }[] = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        const m = lines[i].trim().match(/^(\d+)[.)]\s+(.+)$/);
        if (m) items.push({ num: m[1], text: m[2] });
        i++;
      }
      blocks.push({ kind: "ol", items });
      continue;
    }

    // Regular paragraph (merge consecutive non-special lines)
    const paraLines: string[] = [trimmed];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !lines[i].trim().startsWith("```") &&
      !/^#{1,4}\s+/.test(lines[i].trim()) &&
      !/^(?:[-*•])\s+/.test(lines[i].trim()) &&
      !/^\d+[.)]\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i++;
    }
    blocks.push({ kind: "para", text: paraLines.join(" ") });
  }

  return blocks;
}

const InlineFormatted: React.FC<{
  text: string;
  scopeKey: string;
  onCopyInline: (key: string, code: string) => void;
  copiedInlineKey: string | null;
}> = ({ text, scopeKey, onCopyInline, copiedInlineKey }) => {
  // Tokenize `inline code`, **bold**, and *italic* safely without HTML injection.
  // Inline code is matched first so asterisks inside code remain untouched.
  const regex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*)/g;
  const parts = text.split(regex);

  return (
    <>
      {parts.map((part, idx) => {
        if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
          const code = part.slice(1, -1);
          const chipKey = `${scopeKey}-${idx}`;
          const isCopied = copiedInlineKey === chipKey;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onCopyInline(chipKey, code)}
              title={isCopied ? "Copied!" : "Click to copy"}
              aria-label={`Copy ${code}`}
              style={{
                backgroundColor: "var(--rom-bg-input)",
                borderColor: isCopied ? "var(--rom-accent)" : "var(--rom-border-strong)",
                color: "var(--rom-accent)",
              }}
              className="inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0 mx-0.5 font-mono text-[0.9em] align-baseline hover:brightness-110 transition cursor-pointer"
            >
              <span>{code}</span>
              {isCopied && <Check className="w-2.5 h-2.5 inline" />}
            </button>
          );
        }
        if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
          const inner = part.slice(2, -2);
          return (
            <strong key={idx} style={{ color: "var(--rom-text)" }} className="font-semibold">
              {inner.includes("`") ? (
                <InlineFormatted
                  text={inner}
                  scopeKey={`${scopeKey}-b${idx}`}
                  onCopyInline={onCopyInline}
                  copiedInlineKey={copiedInlineKey}
                />
              ) : (
                inner
              )}
            </strong>
          );
        }
        if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
          return (
            <em key={idx} className="italic">
              {part.slice(1, -1)}
            </em>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </>
  );
};

export const RichMessage: React.FC<Props> = React.memo(({ text, expanded = false }) => {
  const [copiedCodeIdx, setCopiedCodeIdx] = useState<number | null>(null);
  const [copiedInlineKey, setCopiedInlineKey] = useState<string | null>(null);
  const codeTimerRef = useRef<number | null>(null);
  const inlineTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (codeTimerRef.current !== null) window.clearTimeout(codeTimerRef.current);
      if (inlineTimerRef.current !== null) window.clearTimeout(inlineTimerRef.current);
    };
  }, []);

  const handleCopyInline = async (key: string, code: string) => {
    try {
      await copyToClipboard(code);
      setCopiedInlineKey(key);
      if (inlineTimerRef.current !== null) window.clearTimeout(inlineTimerRef.current);
      inlineTimerRef.current = window.setTimeout(() => setCopiedInlineKey(null), 1300);
    } catch {
      // Clipboard write rejected
    }
  };

  const handleCopyCode = async (idx: number, code: string) => {
    try {
      await copyToClipboard(code);
      setCopiedCodeIdx(idx);
      if (codeTimerRef.current !== null) window.clearTimeout(codeTimerRef.current);
      codeTimerRef.current = window.setTimeout(() => setCopiedCodeIdx(null), 1400);
    } catch {
      // Clipboard write rejected
    }
  };

  const blocks = useMemo(() => parseBlocks(text), [text]);
  const bodySize = expanded ? "text-[13.5px] leading-[1.6]" : "text-[12px] leading-[1.52]";

  return (
    <div className={`space-y-2 select-text ${bodySize}`}>
      {blocks.map((b, idx) => {
        if (b.kind === "heading") {
          return (
            <div
              key={idx}
              style={{ color: "var(--rom-accent)" }}
              className={`font-semibold tracking-tight pt-1 first:pt-0 ${
                expanded ? "text-[12.5px] uppercase tracking-wider" : "text-[10.5px] uppercase tracking-wider"
              }`}
            >
              {b.text}
            </div>
          );
        }

        if (b.kind === "code") {
          const isCopied = copiedCodeIdx === idx;
          return (
            <div
              key={idx}
              style={{
                backgroundColor: "var(--rom-bg-input)",
                borderColor: "var(--rom-border-strong)",
              }}
              className="rounded-[6px] border overflow-hidden"
            >
              <div
                style={{
                  borderColor: "var(--rom-border)",
                  color: "var(--rom-text-muted)",
                }}
                className="flex items-center justify-between px-2.5 py-1 border-b text-[9.5px] font-mono"
              >
                <span>{b.lang || "command"}</span>
                <button
                  type="button"
                  onClick={() => void handleCopyCode(idx, b.code)}
                  style={{ color: isCopied ? "var(--rom-accent)" : "var(--rom-text-sec)" }}
                  className="inline-flex items-center gap-1 hover:text-[var(--rom-accent)] cursor-pointer"
                >
                  {isCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  {isCopied ? "Copied" : "Copy"}
                </button>
              </div>
              <pre
                className={`p-2.5 font-mono overflow-x-auto whitespace-pre-wrap select-text ${
                  expanded ? "text-[12px]" : "text-[10.5px]"
                }`}
              >
                {b.code}
              </pre>
            </div>
          );
        }

        if (b.kind === "ul") {
          return (
            <ul key={idx} className="space-y-1 pl-0.5">
              {b.items.map((item, j) => (
                <li key={j} className="flex items-start gap-2">
                  <span
                    style={{ backgroundColor: "var(--rom-accent)" }}
                    className="w-1.5 h-1.5 rounded-full mt-[0.52em] shrink-0 opacity-85"
                  />
                  <span className="flex-1 min-w-0">
                    <InlineFormatted
                      text={item}
                      scopeKey={`ul-${idx}-${j}`}
                      onCopyInline={handleCopyInline}
                      copiedInlineKey={copiedInlineKey}
                    />
                  </span>
                </li>
              ))}
            </ul>
          );
        }

        if (b.kind === "ol") {
          return (
            <ol key={idx} className="space-y-1 pl-0.5">
              {b.items.map((item, j) => (
                <li key={j} className="flex items-start gap-2">
                  <span
                    style={{ color: "var(--rom-accent)" }}
                    className="font-mono text-[0.88em] font-semibold mt-[0.06em] shrink-0 min-w-[1.1rem]"
                  >
                    {item.num}.
                  </span>
                  <span className="flex-1 min-w-0">
                    <InlineFormatted
                      text={item.text}
                      scopeKey={`ol-${idx}-${j}`}
                      onCopyInline={handleCopyInline}
                      copiedInlineKey={copiedInlineKey}
                    />
                  </span>
                </li>
              ))}
            </ol>
          );
        }

        return (
          <p key={idx} className="leading-relaxed">
            <InlineFormatted
              text={b.text}
              scopeKey={`p-${idx}`}
              onCopyInline={handleCopyInline}
              copiedInlineKey={copiedInlineKey}
            />
          </p>
        );
      })}
    </div>
  );
});
RichMessage.displayName = "RichMessage";
