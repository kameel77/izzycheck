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
