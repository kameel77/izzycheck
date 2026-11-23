const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
const YEAR_RE = /^\d{4}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export type VehicleCondition = "new" | "used";

export type VinRequestValidation =
  | {
      ok: true;
      vin: string;
      vehicleCondition: VehicleCondition;
      productionYear: string | null;
      firstRegistrationDate: string | null;
    }
  | { ok: false; message: string };

function parseProductionYear(value: unknown): { ok: true; value: string | null } | { ok: false; message: string } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, message: "Pole productionYear musi być tekstem w formacie YYYY." };
  }
  const trimmed = value.trim();
  if (!YEAR_RE.test(trimmed)) {
    return { ok: false, message: "Pole productionYear musi mieć format YYYY." };
  }
  const year = Number(trimmed);
  if (year < 1900 || year > 2100) {
    return { ok: false, message: "Pole productionYear musi mieścić się w zakresie 1900–2100." };
  }
  return { ok: true, value: trimmed };
}

function parseFirstRegistrationDate(value: unknown): { ok: true; value: string | null } | { ok: false; message: string } {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, message: "Pole firstRegistrationDate musi być tekstem w formacie YYYY-MM-DD." };
  }
  const trimmed = value.trim();
  const match = DATE_RE.exec(trimmed);
  if (!match) {
    return { ok: false, message: "Pole firstRegistrationDate musi mieć format YYYY-MM-DD." };
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1900 ||
    year > 2100 ||
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return { ok: false, message: "Pole firstRegistrationDate musi być poprawną datą kalendarzową." };
  }
  return { ok: true, value: trimmed };
}

/** Walidacja body POST /api/v1/vehicles/vin-identification: `{ vin, vehicleCondition, productionYear?, firstRegistrationDate?, country?, language? }`. */
export function validateVinRequest(body: unknown): VinRequestValidation {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, message: "Treść żądania musi być obiektem JSON." };
  }
  const { vin, vehicleCondition, productionYear, firstRegistrationDate, country, language } = body as Record<string, unknown>;

  if (typeof vin !== "string") {
    return { ok: false, message: "Pole vin jest wymagane." };
  }
  const normalizedVin = vin.trim().toUpperCase();
  if (!VIN_RE.test(normalizedVin)) {
    return { ok: false, message: "Numer VIN musi mieć 17 znaków (A-Z bez I, O, Q oraz cyfry)." };
  }

  if (typeof vehicleCondition !== "string") {
    return { ok: false, message: "Pole vehicleCondition jest wymagane i musi mieć wartość 'new' lub 'used'." };
  }
  const normalizedCondition = vehicleCondition.trim().toLowerCase();
  if (normalizedCondition !== "new" && normalizedCondition !== "used") {
    return { ok: false, message: "Pole vehicleCondition jest wymagane i musi mieć wartość 'new' lub 'used'." };
  }

  const parsedYear = parseProductionYear(productionYear);
  if (!parsedYear.ok) return parsedYear;

  const parsedFirstReg = parseFirstRegistrationDate(firstRegistrationDate);
  if (!parsedFirstReg.ok) return parsedFirstReg;

  if (normalizedCondition === "new" && !parsedYear.value) {
    return { ok: false, message: "Dla pojazdu nowego (new) pole productionYear (YYYY) jest wymagane." };
  }
  if (normalizedCondition === "used" && !parsedFirstReg.value) {
    return { ok: false, message: "Dla pojazdu używanego (used) pole firstRegistrationDate (YYYY-MM-DD) jest wymagane." };
  }
  if (parsedYear.value && parsedFirstReg.value && Number(parsedYear.value) > Number(parsedFirstReg.value.slice(0, 4))) {
    return {
      ok: false,
      message: "Rok produkcji (productionYear) nie może być późniejszy niż rok pierwszej rejestracji (firstRegistrationDate).",
    };
  }

  if (country !== undefined && country !== null && !(typeof country === "string" && country.trim().toUpperCase() === "PL")) {
    return { ok: false, message: "Obsługiwany jest wyłącznie kraj PL." };
  }
  if (language !== undefined && language !== null && !(typeof language === "string" && language.trim().toLowerCase() === "pl")) {
    return { ok: false, message: "Obsługiwany jest wyłącznie język pl." };
  }

  return {
    ok: true,
    vin: normalizedVin,
    vehicleCondition: normalizedCondition,
    productionYear: parsedYear.value,
    firstRegistrationDate: parsedFirstReg.value,
  };
}

/** VIN do zapisu w ApiUsage dla żądań odrzuconych przed/po walidacją: obcięty do 32 znaków; null, gdy to nie tekst. */
export function vinForUsageLog(body: unknown): string | null {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;
  const vin = (body as Record<string, unknown>).vin;
  if (typeof vin !== "string") return null;
  const trimmed = vin.trim().toUpperCase().slice(0, 32);
  return trimmed === "" ? null : trimmed;
}
