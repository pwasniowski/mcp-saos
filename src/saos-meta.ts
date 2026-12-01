// Metadane SAOS bez I/O: pokrycie wg typu sadu i etykiety rodzaju orzeczenia.
// Osobny modul, zeby testy jednostkowe importowaly go bez startowania serwera stdio.

// ---------------------------------------------------------------------------
// Pokrycie SAOS wg typu sadu - ZMIERZONE NA ZYWO 2026-12-01
// (GET /api/search/judgments?courtType=X, sort JUDGMENT_DATE DESC):
//   SUPREME                  38 081 orzeczen, najnowsze 2016-06-22 (III KK 195/16);
//                            judgmentDateFrom >= 2016-06-23 -> 0 (sprawdzone 2017, 2018, 2020,
//                            takze z all="umowa")
//   CONSTITUTIONAL_TRIBUNAL   9 503, najnowsze 2015-12-09
//   NATIONAL_APPEAL_CHAMBER  najnowsze 2018-09-06 (KIO 1711/18)
//   COMMON                   biezace (2024+: ~41 tys., najnowsze z XI 2026)
//   ADMINISTRATIVE           0 (NSA/WSA nie sa w SAOS)
// Commit 08c5abe (branch fix/saos-coverage-disclaimers) slusznie usunal ogolne "SAOS to
// archiwum do 2016-2018" - dla sadow powszechnych to nieprawda - ale razem z nim zniknela
// informacja, ze SN/TK/KIO w SAOS SA archiwalne. Skutek: "SN od 2019" dawalo goly "Brak
// wynikow", jakby SN nic nie orzekl. Teraz ostrzezenie per typ sadu, z linkiem do zrodla.
// ---------------------------------------------------------------------------

interface CourtCoverage {
  label: string;
  lastDate: string;
  alt: string;
}

export const COURT_COVERAGE: Record<string, CourtCoverage> = {
  SUPREME: {
    label: "Sadu Najwyzszego",
    lastDate: "2016-06-22",
    alt: "https://www.sn.pl/orzecznictwo",
  },
  CONSTITUTIONAL_TRIBUNAL: {
    label: "Trybunalu Konstytucyjnego",
    lastDate: "2015-12-09",
    alt: "https://ipo.trybunal.gov.pl",
  },
  NATIONAL_APPEAL_CHAMBER: {
    label: "Krajowej Izby Odwolawczej",
    lastDate: "2018-09-06",
    alt: "https://orzeczenia.uzp.gov.pl",
  },
};
const COVERAGE_MEASURED = "2026-12-01";

export interface CoverageNotice {
  court_type: string;
  saos_last_judgment_date: string;
  beyond_coverage: boolean;
  alternative_source: string;
  measured_at: string;
  message: string;
}

/** Ostrzezenie o pokryciu dla courtType z archiwalnym zasobem w SAOS (SN/TK/KIO). */
export function coverageNotice(
  courtType: string | undefined,
  dateFrom: string | undefined
): CoverageNotice | null {
  if (!courtType) return null;
  const c = COURT_COVERAGE[courtType];
  if (!c) return null;
  const beyond = typeof dateFrom === "string" && dateFrom.slice(0, 10) > c.lastDate;
  const message = beyond
    ? `UWAGA POKRYCIE: SAOS zawiera orzeczenia ${c.label} (${courtType}) tylko do ${c.lastDate}. ` +
      `Zakres od ${dateFrom} jest POZA zasobem SAOS - zero wynikow NIE oznacza braku orzecznictwa. ` +
      `Nowsze orzeczenia: ${c.alt}`
    : `Uwaga: zasob ${c.label} (${courtType}) w SAOS konczy sie na ${c.lastDate} - nowszych orzeczen ` +
      `tu nie ma. Nowsze: ${c.alt}`;
  return {
    court_type: courtType,
    saos_last_judgment_date: c.lastDate,
    beyond_coverage: beyond,
    alternative_source: c.alt,
    measured_at: COVERAGE_MEASURED,
    message,
  };
}

// ---------------------------------------------------------------------------
// Rodzaj orzeczenia (judgmentType) - polskie etykiety
// ---------------------------------------------------------------------------
// SAOS: SENTENCE = wyrok, DECISION = postanowienie, RESOLUTION = uchwala,
// REASONS = uzasadnienie, REGULATION = zarzadzenie. Do 1.3.x pokazywalismy surowy kod,
// a "REGULATION" bywa czytane jak "regulacja"/rozporzadzenie. Zmierzone 2026-12-01: SAOS
// oznacza jako REGULATION takze dokumenty, ktorych tresc zaczyna sie od "UZASADNIENIE"
// (np. IX U 1095/25, id 556297) - to cecha DANYCH zrodla. Nie poprawiamy klasyfikacji
// (bez modyfikacji danych), tylko pokazujemy kod SAOS + uwage o niespojnosci z trescia.

export const JUDGMENT_TYPE_PL: Record<string, string> = {
  SENTENCE: "wyrok",
  DECISION: "postanowienie",
  RESOLUTION: "uchwala",
  REASONS: "uzasadnienie",
  REGULATION: "zarzadzenie",
};

export function judgmentTypeLabel(code: string | undefined): string {
  if (!code) return "?";
  const pl = JUDGMENT_TYPE_PL[code];
  return pl ? `${pl} (SAOS: ${code})` : code;
}

// Naglowki dokumentow sa pisane WERSALIKAMI ("UZASADNIENIE", "WYROK W IMIENIU ...");
// szukamy pierwszego takiego naglowka w poczatku tresci (przed nim bywa "Sygn. akt ...").
const TEXT_HEAD_TYPE: Array<[RegExp, string]> = [
  [/\bUZASADNIENIE\b/, "REASONS"],
  [/\bWYROK\b/, "SENTENCE"],
  [/\bPOSTANOWIENIE\b/, "DECISION"],
  [/\bUCHWA[ŁL]A\b/, "RESOLUTION"],
  [/\bZARZ[ĄA]DZENIE\b/, "REGULATION"],
];
const HEAD_WINDOW = 150;

/**
 * Uwaga, gdy naglowek tresci wskazuje inny rodzaj niz judgmentType z SAOS
 * (np. REGULATION, a tresc zaczyna sie od "UZASADNIENIE"). Nie zmienia danych.
 */
export function judgmentTypeMismatch(code: string | undefined, plainText: string): string | null {
  if (!code || !plainText) return null;
  const head = plainText.slice(0, HEAD_WINDOW);
  let first: { at: number; type: string } | null = null;
  for (const [re, t] of TEXT_HEAD_TYPE) {
    const m = re.exec(head);
    if (m && (first === null || m.index < first.at)) first = { at: m.index, type: t };
  }
  // Flagujemy tylko jawne sprzecznosci: (a) REGULATION (zarzadzenie), a naglowek to inny
  // rodzaj - przypadek zgloszony przez uzytkownika; (b) wyrok/postanowienie/uchwala, a naglowek
  // to INNE z tej trojki. Uzasadnienie pod rodzajem orzeczenia (i odwrotnie, REASONS z sentencja
  // na poczatku) to norma publikacji SAOS - bez uwagi.
  const decisions = ["SENTENCE", "DECISION", "RESOLUTION"];
  const conflict =
    first !== null &&
    first.type !== code &&
    ((code === "REGULATION") || (decisions.includes(code) && decisions.includes(first.type)));
  if (first && conflict) {
    return (
      `tresc zaczyna sie od "${JUDGMENT_TYPE_PL[first.type]}", a SAOS klasyfikuje dokument jako ` +
      `${JUDGMENT_TYPE_PL[code] ?? code} (${code}) - klasyfikacja zrodla moze byc bledna, sprawdz tresc`
    );
  }
  return null;
}
