import assert from "node:assert/strict";
import test from "node:test";
import { formatUserFriendlyError } from "../user-friendly-error.ts";

const CONNECTION = "Nie udało się połączyć z systemem zewnętrznym. Spróbuj ponowić pobranie danych za chwilę.";

test("raw fetch errors are shown as a Polish connection message", () => {
  assert.equal(formatUserFriendlyError("fetch failed"), CONNECTION);
  assert.equal(formatUserFriendlyError("TERMINATED "), CONNECTION);
});

test("existing messages keep their text", () => {
  assert.equal(formatUserFriendlyError(null), "Nie udało się pobrać danych dla tej sekcji raportu.");
  assert.match(formatUserFriendlyError("AUDATEX_VALUATION_ERROR: Brak IBSCode"), /^Pojazd nie mógł zostać sklasyfikowany/);
  assert.match(formatUserFriendlyError("Błąd serwera historii szkód (HTTP 503)"), /^System historii szkód jest chwilowo/);
  assert.match(formatUserFriendlyError("AUDATEX_TIMEOUT_ERROR: Przekroczono limit czasu oczekiwania SOAP (1ms)."), /^Przekroczono czas/);
  assert.equal(
    formatUserFriendlyError("AUDATEX_VALUATION_ERROR: Serwis wycen Audatex jest chwilowo niedostępny (HTTP 502)."),
    "Serwis wycen Audatex jest chwilowo niedostępny."
  );
});
