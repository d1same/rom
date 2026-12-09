import React, { useEffect, useId, useState } from "react";
import { Keyboard, X } from "lucide-react";

interface Props {
  label: string;
  description: string;
  value: string;
  onChange: (nextShortcut: string) => void;
}

const RECORDER_ACTIVE_EVENT = "rom:shortcut-recorder-active";

function formatKeyEvent(e: KeyboardEvent): string | null {
  const key = e.key;
  if (["Control", "Shift", "Alt", "Meta"].includes(key)) {
    return null;
  }

  const mods: string[] = [];
  if (e.ctrlKey) mods.push("Ctrl");
  if (e.altKey) mods.push("Alt");
  if (e.shiftKey) mods.push("Shift");

  let normalizedKey = "";
  if (key === " " || e.code === "Space") {
    normalizedKey = "Space";
  } else if (/^F([1-9]|1[0-2])$/i.test(key)) {
    normalizedKey = key.toUpperCase();
  } else if (/^Digit[0-9]$/.test(e.code)) {
    normalizedKey = e.code.slice(5);
  } else if (/^Key[A-Z]$/.test(e.code)) {
    normalizedKey = e.code.slice(3);
  } else if (key.length === 1 && /^[a-zA-Z0-9]$/.test(key)) {
    normalizedKey = key.toUpperCase();
  } else if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "Insert", "Delete"].includes(key)) {
    normalizedKey = key;
  } else {
    return null;
  }

  // Require at least one modifier unless it's a Function key (F1-F12)
  if (mods.length === 0 && !/^F([1-9]|1[0-2])$/.test(normalizedKey)) {
    return null;
  }

  return [...mods, normalizedKey].join("+");
}

export const ShortcutRecorder: React.FC<Props> = ({
  label,
  description,
  value,
  onChange,
}) => {
  const recorderId = useId();
  const [recording, setRecording] = useState(false);

  useEffect(() => {
    const onOtherActive = (ev: Event) => {
      const detail = (ev as CustomEvent<string>).detail;
      if (detail !== recorderId) setRecording(false);
    };
    window.addEventListener(RECORDER_ACTIVE_EVENT, onOtherActive);
    return () => window.removeEventListener(RECORDER_ACTIVE_EVENT, onOtherActive);
  }, [recorderId]);

  useEffect(() => {
    if (!recording) return;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecording(false);
        return;
      }
      const combo = formatKeyEvent(e);
      if (combo) {
        onChange(combo);
        setRecording(false);
      }
    };
    const onWindowBlur = () => setRecording(false);
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onWindowBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", onWindowBlur);
    };
  }, [recording, onChange]);

  const isOff = !value || value.toLowerCase() === "off";

  return (
    <div className="flex items-center justify-between gap-2 py-1">
      <div className="min-w-0">
        <div className="text-[11px] font-medium text-[var(--rom-text)] truncate">{label}</div>
        <div className="text-[10px] text-[var(--rom-text-muted)] truncate">{description}</div>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          aria-label={`Record shortcut for ${label}`}
          aria-pressed={recording}
          onClick={() => {
            setRecording((prev) => {
              const next = !prev;
              if (next) {
                window.dispatchEvent(new CustomEvent(RECORDER_ACTIVE_EVENT, { detail: recorderId }));
              }
              return next;
            });
          }}
          style={
            recording
              ? {
                  backgroundColor: "var(--rom-accent-soft)",
                  borderColor: "var(--rom-accent)",
                  color: "var(--rom-accent)",
                }
              : {
                  backgroundColor: "var(--rom-bg-input)",
                  borderColor: "var(--rom-border-strong)",
                  color: isOff ? "var(--rom-text-muted)" : "var(--rom-text)",
                }
          }
          className="inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-1 text-[10px] font-mono font-semibold cursor-pointer min-w-[116px] justify-center"
        >
          <Keyboard className="w-3 h-3 shrink-0" strokeWidth={1.75} />
          {recording ? "Press keys..." : isOff ? "Disabled" : value}
        </button>
        {!isOff && (
          <button
            type="button"
            aria-label={`Disable ${label} shortcut`}
            title="Disable shortcut"
            onClick={() => {
              setRecording(false);
              onChange("off");
            }}
            style={{ color: "var(--rom-text-muted)" }}
            className="p-1 rounded-[4px] hover:bg-[var(--rom-bg-hover)] cursor-pointer"
          >
            <X className="w-3 h-3" />
          </button>
        )}
      </div>
    </div>
  );
};
