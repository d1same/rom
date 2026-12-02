import React, { useEffect, useRef, useState } from "react";
import {
  AppWindow,
  ArrowRight,
  ExternalLink,
  Globe,
  Mic,
  MicOff,
  Network,
  PhoneIncoming,
  PhoneOff,
  Search,
  Terminal,
  X,
} from "lucide-react";
import type { WebSearchResult } from "../types/rom";
import {
  askOllamaStream,
  captureVoiceBrainDump,
  clearClipboardNow,
  controlTeamsCall,
  focusWindowBeacon,
  launchAppOrTool,
  lockWorkstation,
  onRomEvent,
  openExternalUrl,
  runSafeNetDiag,
  setFocusSprintActive,
  webSearch,
} from "../lib/tauriApi";
import { scanAndRedactSecrets } from "../lib/secretGuard";

interface Props {
  onSecretDetected: (kind: string | null) => void;
}

type CommandOutput =
  | { kind: "status"; ok: boolean; text: string }
  | { kind: "web"; query: string; results: WebSearchResult[]; summary?: string }
  | { kind: "diag"; label: string; text: string; ok: boolean }
  | { kind: "ai"; prompt: string; text: string };

export const CommandBar: React.FC<Props> = ({ onSecretDetected }) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [output, setOutput] = useState<CommandOutput | null>(null);

  useEffect(() => {
    const unlisten = onRomEvent<boolean>("rom://focus-command-bar", () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => {
      void unlisten.then((u) => u());
    };
  }, []);

  const executeCommand = async (rawInput: string) => {
    const text = rawInput.trim();
    if (!text) return;
    const low = text.toLowerCase();
    setBusy(true);

    try {
      // 1. Teams Phone Call Controls
      if (/^(answer|pick up|accept)(\s+the)?(\s+phone|\s+call)?$/.test(low)) {
        const msg = await controlTeamsCall("answer");
        setOutput({ kind: "status", ok: true, text: msg });
        return;
      }
      if (/^(decline|reject|ignore)(\s+the)?(\s+phone|\s+call)?$/.test(low)) {
        const msg = await controlTeamsCall("decline");
        setOutput({ kind: "status", ok: true, text: msg });
        return;
      }
      if (/^(mute|unmute|toggle mute)(\s+mic|\s+microphone)?$/.test(low)) {
        const msg = await controlTeamsCall("mute");
        setOutput({ kind: "status", ok: true, text: msg });
        return;
      }
      if (/^(hang up|hangup|end call|leave call)$/.test(low)) {
        const msg = await controlTeamsCall("hangup");
        setOutput({ kind: "status", ok: true, text: msg });
        return;
      }

      // 2. Open App / MSP Tool / URL
      const openMatch = text.match(/^(?:open|launch|start|run)\s+(.+)$/i);
      if (openMatch) {
        const target = openMatch[1].trim();
        if (/^(\d+)\s*m(?:in)?\s*(?:focus|sprint)/i.test(target)) {
          await setFocusSprintActive(true);
          setOutput({ kind: "status", ok: true, text: `Started Focus Sprint (${target}).` });
          return;
        }
        const res = await launchAppOrTool(target);
        setOutput({ kind: "status", ok: res.launched, text: res.message });
        return;
      }

      // 3. Multi-Monitor Window Jump
      const jumpMatch = text.match(/^(?:find|focus|jump to|switch to)\s+(.+)$/i);
      if (jumpMatch) {
        const target = jumpMatch[1].trim();
        const ok = await focusWindowBeacon(target);
        setOutput({
          kind: "status",
          ok,
          text: ok
            ? `Focused & flashed window matching "${target}".`
            : `No open window found matching "${target}".`,
        });
        return;
      }

      // 4. Safe Read-Only Network Diagnostics
      const pingMatch = text.match(/^ping\s+([^\s]+)$/i);
      if (pingMatch) {
        const diag = await runSafeNetDiag("ping", pingMatch[1]);
        setOutput({ kind: "diag", label: diag.commandLabel, text: diag.output, ok: diag.ok });
        return;
      }
      const dnsMatch = text.match(/^(?:dns|nslookup|lookup)\s+([^\s]+)$/i);
      if (dnsMatch) {
        const diag = await runSafeNetDiag("dns", dnsMatch[1]);
        setOutput({ kind: "diag", label: diag.commandLabel, text: diag.output, ok: diag.ok });
        return;
      }
      const portMatch = text.match(/^(?:port|check port|test port)\s+([^\s]+)(?:\s+(\d+))?$/i);
      if (portMatch) {
        const target = portMatch[2] ? `${portMatch[1]}:${portMatch[2]}` : portMatch[1];
        const diag = await runSafeNetDiag("port", target);
        setOutput({ kind: "diag", label: diag.commandLabel, text: diag.output, ok: diag.ok });
        return;
      }
      if (/^(my ip|ip|ipconfig|local ip)$/.test(low)) {
        const diag = await runSafeNetDiag("ip", "");
        setOutput({ kind: "diag", label: diag.commandLabel, text: diag.output, ok: diag.ok });
        return;
      }

      // 5. System Utilities
      if (/^(lock|lock pc|lock screen|lock workstation)$/.test(low)) {
        const msg = await lockWorkstation();
        setOutput({ kind: "status", ok: true, text: msg });
        return;
      }
      if (/^(clear clipboard|wipe clipboard)$/.test(low)) {
        await clearClipboardNow();
        setOutput({ kind: "status", ok: true, text: "Clipboard cleared." });
        return;
      }

      // 6. Explicit Web Search (Zero API Key — DuckDuckGo + Optional Local AI Synthesis)
      const searchMatch = text.match(/^(?:search|web search|web|google|look up)\s+(?:for\s+)?(.+)$/i);
      if (searchMatch) {
        const scan = scanAndRedactSecrets(searchMatch[1]);
        if (scan.detected) onSecretDetected(scan.kind);
        const res = await webSearch(scan.redactedText, 5);
        setOutput({ kind: "web", query: res.query, results: res.results });
        return;
      }

      // 7. Default: Ask Local Built-in AI directly!
      const scan = scanAndRedactSecrets(text);
      if (scan.detected) onSecretDetected(scan.kind);
      const reqId = `cmd-${Date.now()}`;
      setOutput({ kind: "ai", prompt: text, text: "" });
      const unlisten = await onRomEvent<{ requestId: string; delta: string }>(
        "rom://ai-chunk",
        (ev) => {
          if (ev.requestId === reqId && ev.delta) {
            setOutput((prev) =>
              prev && prev.kind === "ai" ? { ...prev, text: prev.text + ev.delta } : prev
            );
          }
        }
      );
      try {
        const full = await askOllamaStream({
          requestId: reqId,
          systemPrompt:
            "You are Rom, a concise Principal Windows/M365 MSP SysAdmin assistant. Answer directly in 3-5 short lines or a single safe command. Zero filler.",
          userPrompt: scan.redactedText,
        });
        setOutput({ kind: "ai", prompt: text, text: full });
      } finally {
        unlisten();
      }
    } catch (err) {
      setOutput({ kind: "status", ok: false, text: String(err) });
    } finally {
      setBusy(false);
    }
  };

  const summarizeWebResults = async () => {
    if (!output || output.kind !== "web" || output.results.length === 0) return;
    setBusy(true);
    try {
      const context = output.results
        .map((r, i) => `${i + 1}. ${r.title} (${r.url}): ${r.snippet}`)
        .join("\n");
      const summary = await askOllamaStream({
        requestId: `websum-${Date.now()}`,
        systemPrompt:
          "Summarize these web search results into 3 crisp plain-English bullets for a Windows MSP SysAdmin. No fluff.",
        userPrompt: `Search query: ${output.query}\n\nResults:\n${context}`,
      });
      setOutput({ ...output, summary });
    } catch (e) {
      setOutput({ ...output, summary: `Local AI summary unavailable: ${String(e)}` });
    } finally {
      setBusy(false);
    }
  };

  const handleVoiceCommand = async () => {
    setListening(true);
    try {
      const spoken = await captureVoiceBrainDump();
      setQuery(spoken);
      await executeCommand(spoken);
    } catch (e) {
      setOutput({ kind: "status", ok: false, text: String(e) });
    } finally {
      setListening(false);
    }
  };

  return (
    <div
      style={{
        backgroundColor: "var(--rom-bg-header)",
        borderColor: "var(--rom-border)",
      }}
      className="px-3 py-2 border-b space-y-1.5"
    >
      {/* Natural-Language Command Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void executeCommand(query);
        }}
        className="flex items-center gap-1.5"
      >
        <div className="relative flex-1">
          <Search
            className="w-3.5 h-3.5 absolute left-2.5 top-2"
            style={{ color: "var(--rom-text-muted)" }}
            strokeWidth={1.75}
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder='Ask Rom: "search Event 4625", "open Teams", "answer call", "ping 8.8.8.8"...'
            className="rom-input w-full pl-8 pr-2.5 py-1.5 text-xs select-text"
          />
        </div>
        <button
          type="button"
          disabled={listening || busy}
          onClick={() => void handleVoiceCommand()}
          title="Speak a command (e.g. 'open Event Viewer', 'answer call', 'search ...')"
          className={`rom-btn p-1.5 cursor-pointer ${listening ? "animate-pulse" : ""}`}
        >
          <Mic
            className="w-3.5 h-3.5"
            style={{ color: listening ? "#e59a3c" : "var(--rom-accent)" }}
            strokeWidth={1.75}
          />
        </button>
        <button
          type="submit"
          disabled={busy || !query.trim()}
          title="Run command (Enter)"
          className="rom-btn-primary px-2.5 py-1.5 text-xs inline-flex items-center gap-1 disabled:opacity-45 cursor-pointer"
        >
          <ArrowRight className="w-3.5 h-3.5" strokeWidth={2} />
        </button>
      </form>

      {/* Crisp 1-Click Quick-Action Strip */}
      <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
        {[
          {
            label: "Web Search",
            icon: <Globe className="w-3 h-3" strokeWidth={1.75} />,
            onClick: () => {
              setQuery("search ");
              inputRef.current?.focus();
            },
          },
          {
            label: "Open App",
            icon: <AppWindow className="w-3 h-3" strokeWidth={1.75} />,
            onClick: () => {
              setQuery("open ");
              inputRef.current?.focus();
            },
          },
          {
            label: "Answer",
            icon: <PhoneIncoming className="w-3 h-3" strokeWidth={1.75} />,
            onClick: () => void executeCommand("answer call"),
          },
          {
            label: "Mute",
            icon: <MicOff className="w-3 h-3" strokeWidth={1.75} />,
            onClick: () => void executeCommand("mute"),
          },
          {
            label: "Hang Up",
            icon: <PhoneOff className="w-3 h-3" strokeWidth={1.75} />,
            onClick: () => void executeCommand("hang up"),
          },
          {
            label: "My IP",
            icon: <Network className="w-3 h-3" strokeWidth={1.75} />,
            onClick: () => void executeCommand("my ip"),
          },
        ].map((chip) => (
          <button
            key={chip.label}
            type="button"
            disabled={busy}
            onClick={chip.onClick}
            style={{
              backgroundColor: "var(--rom-bg-panel)",
              borderColor: "var(--rom-border)",
              color: "var(--rom-text-sec)",
            }}
            className="shrink-0 inline-flex items-center gap-1 rounded-[3px] border px-2 py-0.5 text-[10px] font-medium hover:bg-[var(--rom-bg-hover)] hover:text-[var(--rom-text)] transition cursor-pointer"
          >
            <span style={{ color: "var(--rom-accent)" }}>{chip.icon}</span>
            {chip.label}
          </button>
        ))}
      </div>

      {/* Inline Action Result Drawer */}
      {output && (
        <div className="rom-panel p-2.5 text-xs space-y-2 max-h-52 overflow-y-auto rom-scroll">
          <div className="flex items-center justify-between gap-2">
            <span
              style={{ color: "var(--rom-accent)" }}
              className="text-[10px] font-semibold uppercase tracking-wider inline-flex items-center gap-1"
            >
              {output.kind === "web" && (
                <>
                  <Globe className="w-3 h-3" /> Web Results: {output.query}
                </>
              )}
              {output.kind === "diag" && (
                <>
                  <Terminal className="w-3 h-3" /> {output.label}
                </>
              )}
              {output.kind === "ai" && "Rom Answer"}
              {output.kind === "status" && (output.ok ? "Done" : "Action Notice")}
            </span>
            <div className="flex items-center gap-1.5">
              {output.kind === "web" && output.results.length > 0 && !output.summary && (
                <button
                  disabled={busy}
                  onClick={() => void summarizeWebResults()}
                  className="rom-btn-primary px-2 py-0.5 text-[10px] cursor-pointer"
                >
                  Summarize Locally
                </button>
              )}
              <button
                onClick={() => setOutput(null)}
                style={{ color: "var(--rom-text-muted)" }}
                className="p-0.5 hover:opacity-80 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {output.kind === "status" && (
            <p className={output.ok ? "text-[var(--rom-text)]" : "text-amber-400"}>
              {output.text}
            </p>
          )}

          {output.kind === "diag" && (
            <pre
              style={{ backgroundColor: "var(--rom-bg-input)" }}
              className="text-[11px] font-mono p-2 rounded-[4px] overflow-x-auto whitespace-pre-wrap select-text border border-[var(--rom-border)]"
            >
              {output.text}
            </pre>
          )}

          {output.kind === "ai" && (
            <div className="whitespace-pre-wrap leading-relaxed select-text text-[var(--rom-text)]">
              {output.text || "Thinking..."}
            </div>
          )}

          {output.kind === "web" && (
            <div className="space-y-1.5">
              {output.summary && (
                <div
                  style={{
                    backgroundColor: "var(--rom-accent-soft)",
                    borderColor: "var(--rom-border-strong)",
                  }}
                  className="rounded-[4px] border p-2 text-[11px] whitespace-pre-wrap leading-relaxed select-text"
                >
                  {output.summary}
                </div>
              )}
              {output.results.length === 0 ? (
                <div style={{ color: "var(--rom-text-muted)" }}>
                  No results returned — try refining your query.
                </div>
              ) : (
                output.results.map((r, i) => (
                  <button
                    key={i}
                    onClick={() => void openExternalUrl(r.url)}
                    style={{
                      backgroundColor: "var(--rom-bg-input)",
                      borderColor: "var(--rom-border)",
                    }}
                    className="w-full text-left rounded-[4px] border p-2 hover:bg-[var(--rom-bg-hover)] transition space-y-0.5 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        style={{ color: "var(--rom-accent)" }}
                        className="font-semibold text-[11px] truncate"
                      >
                        {r.title}
                      </span>
                      <ExternalLink
                        className="w-3 h-3 shrink-0"
                        style={{ color: "var(--rom-text-muted)" }}
                      />
                    </div>
                    {r.snippet && (
                      <p
                        style={{ color: "var(--rom-text-sec)" }}
                        className="text-[10px] line-clamp-2"
                      >
                        {r.snippet}
                      </p>
                    )}
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
