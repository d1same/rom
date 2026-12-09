import React, { useEffect, useState } from "react";
import { ShieldAlert, Trash2 } from "lucide-react";
import { clearClipboardNow } from "../../lib/tauriApi";

interface Props {
  kind: string | null;
  autoClearSeconds: number;
  onDismiss: () => void;
}

export const SecretBanner: React.FC<Props> = ({
  kind,
  autoClearSeconds,
  onDismiss,
}) => {
  const [secondsLeft, setSecondsLeft] = useState(autoClearSeconds);

  useEffect(() => {
    if (autoClearSeconds <= 0) return;
    setSecondsLeft(autoClearSeconds);
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [autoClearSeconds]);

  useEffect(() => {
    if (autoClearSeconds > 0 && secondsLeft === 0) {
      void clearClipboardNow();
      onDismiss();
    }
  }, [autoClearSeconds, secondsLeft, onDismiss]);

  return (
    <div
      role="alert"
      style={{
        backgroundColor: "var(--rom-warning-bg)",
        borderColor: "var(--rom-warning)",
        color: "var(--rom-warning)",
      }}
      className="flex items-center justify-between gap-2 rounded-[5px] border px-3 py-2 text-xs"
    >
      <div className="flex items-center gap-2 min-w-0">
        <ShieldAlert className="w-4 h-4 shrink-0" />
        <span className="truncate">
          <strong>Secret Guard:</strong> Masked {kind ?? "credential"} before AI.
          {autoClearSeconds > 0 && ` Clearing clipboard in ${secondsLeft}s.`}
        </span>
      </div>
      <button
        type="button"
        onClick={async () => {
          await clearClipboardNow();
          onDismiss();
        }}
        style={{
          borderColor: "var(--rom-warning)",
          color: "var(--rom-warning)",
        }}
        className="inline-flex items-center gap-1 shrink-0 rounded-[4px] border px-2 py-1 text-[11px] font-semibold hover:opacity-90 cursor-pointer"
      >
        <Trash2 className="w-3 h-3" />
        Clear Now
      </button>
    </div>
  );
};
