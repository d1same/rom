import React, { useCallback, useEffect, useRef, useState } from "react";
import { Brain, Pin, Plus, Search, Trash2 } from "lucide-react";
import type { MemoryCategory, MemoryEntry, MemoryStats, RomSettings } from "../../types/rom";
import {
  deleteMemory,
  getMemoryStats,
  listMemories,
  saveMemory,
  togglePinMemory,
} from "../../lib/tauriApi";
import { scanAndRedactSecrets } from "../../lib/secretGuard";

const CATEGORIES: { id: "all" | MemoryCategory; label: string }[] = [
  { id: "all", label: "All" },
  { id: "preference", label: "Preferences" },
  { id: "client_env", label: "Clients" },
  { id: "workflow", label: "Workflows" },
  { id: "fact", label: "Facts" },
  { id: "glossary", label: "Accent / Jargon" },
];

type MemoryOptions = Pick<RomSettings, "memoryEnabled" | "memoryAutoLearn">;

interface MemoryControlsProps {
  settings: MemoryOptions;
  onSave: (changes: Partial<MemoryOptions>) => Promise<void>;
}

export function MemoryControls({ settings, onSave }: MemoryControlsProps) {
  const { memoryEnabled, memoryAutoLearn } = settings;
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);

  async function change(key: keyof MemoryOptions, value: boolean) {
    setSaving(true);
    setError(false);
    try {
      await onSave({ [key]: value });
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  }

  const options = [
    {
      key: "memoryEnabled",
      label: "Use memory in chat and voice",
      detail: "Recall saved preferences and save details when you ask Rom to remember them.",
    },
    {
      key: "memoryAutoLearn",
      label: "Learn automatically",
      detail: "Keep voice history and learn from corrections and successful tasks. When idle, Rom can use your configured home server to find useful details in past conversations.",
    },
  ] as const;

  return (
    <section aria-labelledby="memory-heading" className="rom-panel p-3.5 space-y-3">
      <div className="flex items-center gap-2">
        <Brain aria-hidden="true" className="w-4 h-4 text-[var(--rom-accent)]" strokeWidth={1.75} />
        <h2 id="memory-heading" className="text-xs font-semibold">Memory &amp; learning</h2>
        <span
          role="status"
          style={{
            background: memoryEnabled ? "var(--rom-accent-soft)" : "var(--rom-bg-input)",
            color: memoryEnabled ? "var(--rom-accent)" : "var(--rom-text-sec)",
          }}
          className="ml-auto rounded px-2 py-0.5 text-[10px] font-medium"
        >
          {saving ? "Saving…" : !memoryEnabled ? "Paused" : memoryAutoLearn ? "Automatic" : "On request"}
        </span>
      </div>
      {options.map(({ key, label, detail }) => {
        const paused = key === "memoryAutoLearn" && !memoryEnabled;
        return (
          <label
            key={key}
            className={`flex items-center justify-between gap-4 ${paused ? "cursor-not-allowed" : "cursor-pointer"}`}
          >
            <span>
              <span className="block text-[11px] font-medium">{label}</span>
              <span id={`${key}-detail`} className="block text-[11px] text-[var(--rom-text-sec)]">
                {detail}
              </span>
            </span>
            <input
              type="checkbox"
              role="switch"
              aria-label={label}
              aria-describedby={`${key}-detail`}
              checked={!paused && settings[key]}
              disabled={saving || paused}
              onChange={(event) => void change(key, event.target.checked)}
              className="h-[18px] w-8 shrink-0 cursor-pointer appearance-none rounded-full bg-[var(--rom-text-muted)] p-0.5 transition-colors checked:bg-[var(--rom-accent)] after:block after:h-3.5 after:w-3.5 after:rounded-full after:bg-[var(--rom-bg-panel)] after:transition-transform checked:after:translate-x-3.5 disabled:cursor-not-allowed disabled:opacity-50 forced-colors:appearance-auto"
            />
          </label>
        );
      })}
      <p className="rounded bg-[var(--rom-bg-input)] px-2.5 py-2 text-[11px] text-[var(--rom-text-sec)]">
        {!memoryEnabled
          ? `Your saved memories are still available below.${memoryAutoLearn ? " Automatic learning will resume when you turn memory back on." : ""}`
          : memoryAutoLearn
            ? "Try saying “I prefer short answers” or “I prefer detailed answers” to change how Rom replies."
            : "To save a preference, say “Remember that I prefer short answers.”"}
      </p>
      {error && (
        <p role="alert" className="text-[11px] text-[var(--rom-danger)]">
          Rom couldn’t save the memory setting. Try again.
        </p>
      )}
    </section>
  );
}

interface MemoryPanelProps {
  activeClient?: string | null;
  memoryEnabled: boolean;
}

export const MemoryPanel: React.FC<MemoryPanelProps> = ({ activeClient, memoryEnabled }) => {
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [stats, setStats] = useState<MemoryStats | null>(null);
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState<"all" | MemoryCategory>("all");

  // Quick-add form
  const [newCat, setNewCat] = useState<MemoryCategory>("preference");
  const [newContent, setNewContent] = useState("");
  const [newClient, setNewClient] = useState(activeClient ?? "");
  const [newPinned, setNewPinned] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const clientEditedRef = useRef(false);
  const searchGenRef = useRef(0);

  useEffect(() => {
    if (!clientEditedRef.current && activeClient) {
      setNewClient(activeClient);
    }
  }, [activeClient]);

  const refresh = useCallback(async () => {
    const gen = ++searchGenRef.current;
    const [list, st] = await Promise.all([
      listMemories(query, catFilter === "all" ? undefined : catFilter, 60),
      getMemoryStats(),
    ]);
    if (gen === searchGenRef.current) {
      setMemories(list);
      setStats(st);
    }
  }, [query, catFilter]);

  useEffect(() => {
    const t = window.setTimeout(() => void refresh(), query ? 180 : 0);
    return () => window.clearTimeout(t);
  }, [refresh, query]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = newContent.trim();
    if (!raw || submitting) return;
    setSubmitting(true);
    setSaveError(null);
    try {
      const scan = scanAndRedactSecrets(raw);
      await saveMemory({
        category: newCat,
        title: scan.redactedText.slice(0, 64),
        content: scan.redactedText,
        client: newClient.trim() || null,
        pinned: newPinned,
        importance: newPinned ? 5 : 4,
      });
      setNewContent("");
      setNewPinned(false);
      await refresh();
    } catch (err) {
      setSaveError(String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3 text-xs">
      {/* Knowledge Growth Stats */}
      <div className="rom-panel p-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Brain className="w-4 h-4 shrink-0" style={{ color: "var(--rom-accent)" }} strokeWidth={1.75} />
          <div className="min-w-0">
            <div className="font-semibold text-[var(--rom-text)]">Rom Long-Term Memory</div>
            <div className="text-[10px] text-[var(--rom-text-muted)]">
              {memoryEnabled
                ? "Rom can use relevant preferences, client details and terms in replies."
                : "Recall is off. You can still add and manage saved entries here."}
            </div>
          </div>
        </div>
        {stats && (
          <div className="text-right shrink-0 font-mono text-[10px]">
            <div style={{ color: "var(--rom-accent)" }} className="font-bold">
              {stats.totalMemories} saved
            </div>
            <div style={{ color: "var(--rom-text-muted)" }}>{stats.totalRecalls} recalls</div>
          </div>
        )}
      </div>

      {/* Teach Rom Something New */}
      <form onSubmit={(e) => void handleAdd(e)} className="rom-panel p-2.5 space-y-2">
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Memory category"
            value={newCat}
            onChange={(e) => setNewCat(e.target.value as MemoryCategory)}
            className="rom-input px-2 py-1 text-[11px]"
          >
            <option value="preference">My Preference</option>
            <option value="client_env">Client Setup</option>
            <option value="workflow">Workflow / Tool</option>
            <option value="fact">Tech Fact</option>
            <option value="glossary">Accent / Speech Word</option>
          </select>
          <input
            type="text"
            aria-label="Client name"
            value={newClient}
            onChange={(e) => {
              clientEditedRef.current = true;
              setNewClient(e.target.value);
            }}
            placeholder="Client (optional)"
            className="rom-input flex-1 px-2 py-1 text-[11px] select-text"
          />
          <label className="inline-flex items-center gap-1 text-[10px] text-[var(--rom-text-sec)] cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={newPinned}
              onChange={(e) => setNewPinned(e.target.checked)}
              style={{ accentColor: "var(--rom-accent)" }}
            />
            Pin
          </label>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            aria-label="Memory content"
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            placeholder={
              newCat === "glossary"
                ? 'Word or client name Whisper should recognize (e.g. "HaloPSA", "Kaseya")...'
                : 'Teach Rom (e.g. "Always prefer PowerShell", "Contoso VPN is SonicWall")...'
            }
            className="rom-input flex-1 px-2.5 py-1.5 text-xs select-text"
          />
          <button
            type="submit"
            disabled={!newContent.trim() || submitting}
            className="rom-btn-primary inline-flex items-center gap-1 px-2.5 py-1.5 text-xs disabled:opacity-45 cursor-pointer shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            {submitting ? "Saving..." : "Teach"}
          </button>
        </div>
        {saveError && (
          <div style={{ color: "var(--rom-danger)" }} className="text-[10px]">
            Failed to save memory: {saveError}
          </div>
        )}
      </form>

      {/* Search & Category Filter */}
      <div className="space-y-1.5">
        <div className="relative">
          <Search
            className="w-3.5 h-3.5 absolute left-2.5 top-2"
            style={{ color: "var(--rom-text-muted)" }}
          />
          <input
            type="text"
            aria-label="Search saved memories"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Rom's memory..."
            className="rom-input w-full pl-8 pr-2.5 py-1.5 text-xs select-text"
          />
        </div>
        <div className="flex flex-wrap gap-1">
          {CATEGORIES.map((c) => {
            const active = catFilter === c.id;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setCatFilter(c.id)}
                style={{
                  backgroundColor: active ? "var(--rom-accent-soft)" : "var(--rom-bg-panel)",
                  borderColor: active ? "var(--rom-accent)" : "var(--rom-border)",
                  color: active ? "var(--rom-accent)" : "var(--rom-text-muted)",
                }}
                className="rounded-[4px] border px-2 py-0.5 text-[10px] font-medium cursor-pointer"
              >
                {c.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Memory List */}
      <div className="space-y-1.5">
        {memories.length === 0 ? (
          <div className="rom-panel p-3 text-center text-[11px] text-[var(--rom-text-muted)]">
            {query || catFilter !== "all"
              ? "No saved memories match these filters."
              : memoryEnabled
                ? "Add a memory above or say “Remember that…” in chat or voice."
                : "No saved memories yet. Add one above to use when memory is on."}
          </div>
        ) : (
          memories.map((m) => (
            <div key={m.id} className="rom-panel p-2.5 space-y-1">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  <span
                    style={{
                      backgroundColor: "var(--rom-accent-soft)",
                      color: "var(--rom-accent)",
                    }}
                    className="rounded-[3px] px-1.5 py-0.5 text-[9px] font-semibold uppercase"
                  >
                    {m.category.replace("_", " ")}
                  </span>
                  {m.client && (
                    <span className="rounded-[3px] border border-[var(--rom-border-strong)] px-1.5 py-0.5 text-[9px] font-medium">
                      {m.client}
                    </span>
                  )}
                  {m.recallCount > 0 && (
                    <span className="text-[9px] font-mono text-[var(--rom-text-muted)]">
                      recalled {m.recallCount}×
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    aria-label={m.pinned ? "Unpin memory" : "Pin memory"}
                    title={m.pinned ? "Unpin memory" : "Pin for priority when memory is on"}
                    onClick={async () => {
                      await togglePinMemory(m.id, !m.pinned);
                      await refresh();
                    }}
                    style={{ color: m.pinned ? "var(--rom-accent)" : "var(--rom-text-muted)" }}
                    className="p-0.5 hover:opacity-80 cursor-pointer"
                  >
                    <Pin className="w-3 h-3" strokeWidth={1.75} />
                  </button>
                  <button
                    type="button"
                    aria-label="Forget this memory"
                    title="Forget this memory"
                    onClick={async () => {
                      await deleteMemory(m.id);
                      await refresh();
                    }}
                    className="p-0.5 text-[var(--rom-text-muted)] hover:text-[var(--rom-danger)] cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                  </button>
                </div>
              </div>
              <p className="text-[11px] leading-snug select-text">{m.content}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
