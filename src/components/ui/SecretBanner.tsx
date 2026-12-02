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
    const timer = setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          void clearClipboardNow();
          onDismiss();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [autoClearSeconds, onDismiss]);

  return (
    <div className="flex items-center justify-between gap-2 rounded-[5px] border border-amber-400/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
      <div className="flex items-center gap-2 min-w-0">
        <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0" />
        <span className="truncate">
          <strong>Secret Guard:</strong> Masked {kind ?? "credential"} before AI.
          {autoClearSeconds > 0 && ` Clearing clipboard in ${secondsLeft}s.`}
        </span>
      </div>
      <button
        onClick={async () => {
          await clearClipboardNow();
          onDismiss();
        }}
        className="inline-flex items-center gap-1 shrink-0 rounded-[4px] bg-amber-400/20 hover:bg-amber-400/30 px-2 py-1 text-[11px] font-semibold text-amber-100 cursor-pointer"
      >
        <Trash2 className="w-3 h-3" />
        Clear Now
      </button>
    </div>
  );
};
