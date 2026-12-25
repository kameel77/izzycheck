import { AlertTriangle, CheckCircle2, Clock } from "lucide-react";
import { getClaimsListStatus } from "@/lib/report-claims-summary";

const BASE_CLASS = "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold border";
const RED = "bg-red-500/10 text-red-600 dark:text-red-400 border-red-500/20";
const EMERALD = "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20";
const AMBER = "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20";
const SLATE = "bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-500/20";

interface Props {
  report: {
    damageClaims?: unknown[] | null;
    moduleResults?: { moduleId: string; status: string }[] | null;
  };
}

export function ClaimsStatusBadge({ report }: Props) {
  const claimCount = report.damageClaims?.length ?? 0;
  const status = getClaimsListStatus({
    claimCount,
    claimCheckStatus: report.moduleResults?.find((m) => m.moduleId === "CLAIM_CHECK")?.status,
  });

  const { className, Icon, label } = {
    CLAIMS: { className: RED, Icon: AlertTriangle, label: `Wpisy (${claimCount})` },
    HISTORY_DETECTED: { className: RED, Icon: AlertTriangle, label: "Wykryto wpisy" },
    NO_HISTORY: { className: EMERALD, Icon: CheckCircle2, label: "Brak wpisów" },
    CHECK_FAILED: { className: AMBER, Icon: null, label: "Błąd sprawdzenia" },
    IN_PROGRESS: { className: SLATE, Icon: Clock, label: "W trakcie" },
    NOT_CHECKED: { className: SLATE, Icon: null, label: "Nie sprawdzono" },
  }[status];

  return (
    <span className={`${BASE_CLASS} ${className}`}>
      {Icon && <Icon className="h-3 w-3" />} {label}
    </span>
  );
}
