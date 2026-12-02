import React, { useState } from "react";
import { Archive, Brain, Clock, Compass, PhoneCall } from "lucide-react";
import type {
  ActiveWindowContext,
  ContextAnchor,
  RomSettings,
  TeamsLiveState,
  TodaySection,
} from "../../types/rom";
import { RadarTab } from "./RadarTab";
import { VaultTab } from "./VaultTab";
import { MemoryPanel } from "./MemoryPanel";

interface Props {
  settings: RomSettings;
  activeContext: ActiveWindowContext | null;
  contextAnchor: ContextAnchor | null;
  teamsState: TeamsLiveState | null;
  initialSection?: TodaySection;
  onClearAnchor: () => void;
}

export const TodayTab: React.FC<Props> = ({
  settings,
  activeContext,
  contextAnchor,
  teamsState,
  initialSection = "radar",
  onClearAnchor,
}) => {
  const [section, setSection] = useState<TodaySection>(initialSection);

  return (
    <div className="space-y-3">
      {/* Clean 5-pill section bar inside Today */}
      <div className="grid grid-cols-5 gap-1">
        {(
          [
            { id: "radar", label: "Tasks", icon: <Compass className="w-3 h-3" /> },
            { id: "memory", label: "Memory", icon: <Brain className="w-3 h-3" /> },
            { id: "calls", label: "Calls", icon: <PhoneCall className="w-3 h-3" /> },
            { id: "fixes", label: "Vault", icon: <Archive className="w-3 h-3" /> },
            { id: "recap", label: "Recap", icon: <Clock className="w-3 h-3" /> },
          ] as const
        ).map((s) => {
          const active = section === s.id;
          return (
            <button
              key={s.id}
              onClick={() => setSection(s.id)}
              style={{
                backgroundColor: active ? "var(--rom-accent-soft)" : "var(--rom-bg-panel)",
                borderColor: active ? "var(--rom-accent)" : "var(--rom-border)",
                color: active ? "var(--rom-accent)" : "var(--rom-text-muted)",
              }}
              className="inline-flex items-center justify-center gap-1 rounded-[4px] border py-1.5 px-1 text-[10px] font-semibold cursor-pointer"
            >
              {s.icon}
              <span className="truncate">{s.label}</span>
            </button>
          );
        })}
      </div>

      {section === "radar" ? (
        <RadarTab
          settings={settings}
          activeContext={activeContext}
          contextAnchor={contextAnchor}
          teamsState={teamsState}
          onClearAnchor={onClearAnchor}
          onJumpToCalls={() => setSection("calls")}
        />
      ) : section === "memory" ? (
        <MemoryPanel activeClient={activeContext?.detectedClient ?? null} />
      ) : (
        <VaultTab initialSubTab={section} />
      )}
    </div>
  );
};
