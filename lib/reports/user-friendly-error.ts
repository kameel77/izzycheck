export function formatUserFriendlyError(rawMessage?: string | null): string {
  if (!rawMessage) {
    return "Nie udało się pobrać danych dla tej sekcji raportu.";
  }
  const cleaned = rawMessage
    .replace(/^AUDATEX_[A-Z_]+:\s*/i, "")
    .trim();

  if (
    cleaned.includes("sklasyfikowany") ||
    cleaned.includes("IBSCode") ||
    cleaned.includes("HTTP 500") ||
    cleaned.includes("Błąd komunikacji z serwisem wycen")
  ) {
    return "Pojazd nie mógł zostać sklasyfikowany w katalogu wycen dla podanego numeru VIN i daty pierwszej rejestracji (np. wersja z importu spoza UE lub nietypowa konfiguracja).";
  }

  if (cleaned.includes("Błąd serwera historii szkód") || cleaned.includes("SOAP CHE")) {
    return "System historii szkód jest chwilowo niedostępny. Spróbuj ponowić pobranie danych za chwilę.";
  }

  if (cleaned.includes("limit czasu oczekiwania") || cleaned.includes("TIMEOUT")) {
    return "Przekroczono czas oczekiwania na odpowiedź systemu zewnętrznego. Spróbuj ponowić pobranie danych.";
  }

  // Raw Node fetch messages: connection failed, or dropped while reading the response.
  if (/^(fetch failed|terminated)$/i.test(cleaned)) {
    return "Nie udało się połączyć z systemem zewnętrznym. Spróbuj ponowić pobranie danych za chwilę.";
  }

  return cleaned.replace(/\s*\(HTTP \d+\)\.?$/i, ".");
}
