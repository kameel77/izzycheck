export type ClaimsHistoryPresentation =
  | "HISTORY_DETECTED_DETAILS_NOT_REQUESTED"
  | "HISTORY_DETECTED_DETAILS_UNAVAILABLE"
  | "NO_HISTORY"
  | "CLAIM_DETAILS_AVAILABLE"
  | "UNAVAILABLE";

export function getClaimsHistoryPresentation({
  claimCount,
  claimCheckStatus,
  claimDetailsStatus,
}: {
  claimCount: number;
  claimCheckStatus?: string;
  claimDetailsStatus?: string;
}): ClaimsHistoryPresentation {
  if (claimCount > 0) {
    return "CLAIM_DETAILS_AVAILABLE";
  }

  if (claimCheckStatus === "SUCCEEDED" && (!claimDetailsStatus || claimDetailsStatus === "NOT_REQUESTED")) {
    return "HISTORY_DETECTED_DETAILS_NOT_REQUESTED";
  }

  if (claimCheckStatus === "SUCCEEDED") {
    return "HISTORY_DETECTED_DETAILS_UNAVAILABLE";
  }

  if (claimCheckStatus === "NO_DATA") {
    return "NO_HISTORY";
  }

  return "UNAVAILABLE";
}

export type ClaimsListStatus =
  | "CLAIMS"
  | "HISTORY_DETECTED"
  | "NO_HISTORY"
  | "CHECK_FAILED"
  | "IN_PROGRESS"
  | "NOT_CHECKED";

export function getClaimsListStatus({
  claimCount,
  claimCheckStatus,
}: {
  claimCount: number;
  claimCheckStatus?: string;
}): ClaimsListStatus {
  if (claimCount > 0) return "CLAIMS";

  switch (claimCheckStatus) {
    case "SUCCEEDED":
      return "HISTORY_DETECTED";
    case "NO_DATA":
      return "NO_HISTORY";
    case "FAILED":
      return "CHECK_FAILED";
    case "PENDING":
    case "RUNNING":
      return "IN_PROGRESS";
    default:
      return "NOT_CHECKED";
  }
}

export const SHORT_VIN_BADGE = "Niepełne dopasowanie VIN";
export const SHORT_VIN_TITLE = "Część wpisów dopasowano tylko po 5 ostatnich znakach VIN";
export const SHORT_VIN_ALL_TITLE = "Wpisy dopasowano tylko po 5 ostatnich znakach VIN";
export const SHORT_VIN_BODY =
  "Takie wpisy mogą dotyczyć innego pojazdu. Przed decyzją potwierdź je, porównując markę, model, przebieg i datę zdarzenia.";

/** Vehicle named in the Audatex record, shown next to a short match so the reader can compare it. */
export function shortVinVehicleText(makeModel?: string | null): string {
  return `Pojazd we wpisie Audatex: ${makeModel || "brak danych"}`;
}

function parseMetadata(raw: string | null | undefined): any {
  try {
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

/** Short-VIN matches from the raw module responseMetadata; older reports have none of these fields. */
export function getShortVinInfo({
  checkMetadata,
  detailsMetadata,
}: {
  checkMetadata?: string | null;
  detailsMetadata?: string | null;
}): { claimIds: Set<string>; anyShortVin: boolean; onlyShortVin: boolean } {
  const check = parseMetadata(checkMetadata);
  const ids = parseMetadata(detailsMetadata)?.shortVinClaimIds;
  const claimIds = new Set<string>(Array.isArray(ids) ? ids : []);
  return {
    claimIds,
    // The check can report short matches even when no single record could be identified as one.
    anyShortVin: claimIds.size > 0 || check?.isShortVin === true,
    onlyShortVin: check?.isShortVin === true && check?.isFullVin === false,
  };
}
