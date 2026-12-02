/**
 * cite-check - logika citatora "czy wyrok zyje" dla polskiego orzecznictwa.
 *
 * Wzorzec: cite_check z chrisryugj/korean-law-mcp (MIT) - koreanski Shepard's
 * Citator na bazie API legislation.go.kr. Tu adaptacja na SAOS: pelnotekstowe
 * wyszukiwanie pozniejszych orzeczen cytujacych sygnature + skan uzasadnien
 * pod frazy przelamania linii orzeczniczej W OKNIE wokol wystapienia sygnatury
 * (fraza musi dotyczyc TEJ sygnatury, nie calego dokumentu).
 *
 * Kazda fraza na liscie zostala zweryfikowana zywym zapytaniem do SAOS API
 * (2026-07-13) - realnie wystepuje w uzasadnieniach. Dowody: docs/CITE-CHECK.md.
 *
 * Ten modul jest czysty (bez I/O) - orkiestracja i HTTP w src/index.ts.
 */
export type Severity = "strong" | "caution";
export interface PhrasePattern {
    /** Regex dopasowujacy fraze wraz z odmianami fleksyjnymi. */
    re: RegExp;
    /** Stala etykieta trafienia (bez diakrytykow, snake_case). */
    label: string;
    severity: Severity;
    /**
     * Guard negacji: odrzuc trafienie, jesli bezposrednio przed nim stoi
     * negacja ("Nie jest to poglad odosobniony" = poglad UGRUNTOWANY).
     */
    negationGuard?: boolean;
}
/**
 * STRONG - jezykowe sygnaly odstapienia od pogladu / przelamania linii.
 * Kazdy wzorzec ma zywy dowod w SAOS (liczba trafien + przykladowa sygnatura
 * w docs/CITE-CHECK.md).
 */
export declare const STRONG_PATTERNS: PhrasePattern[];
/**
 * CAUTION - sygnaly istnienia pozniejszej uchwaly skladu powiekszonego lub
 * zawislego zagadnienia prawnego. Same w sobie nie przesadzaja o przelamaniu,
 * ale wymagaja weryfikacji pelnego tekstu.
 */
export declare const CAUTION_PATTERNS: PhrasePattern[];
export declare const ALL_PATTERNS: PhrasePattern[];
/**
 * Wyciaga pierwsza sygnature akt z dowolnego tekstu (takze z pelnego zdania
 * typu "wyrok SN z 7.05.2021 r., III CZP 6/21"). Zwraca znormalizowana
 * (pojedyncze spacje, bez spacji wokol ukosnika) lub null.
 */
export declare function parseCaseNumber(input: string): string | null;
/**
 * Regex dopasowujacy sygnature w tekscie orzeczenia: elastyczne odstepy
 * (spacje, nbsp, wielokrotne), opcjonalne spacje wokol ukosnika, twarde
 * granice (przed: nie-znak-slowny, po: nie-cyfra), zeby "III CZP 6/21"
 * nie lapalo "III CZP 6/215" ani fragmentu "XIII CZP 6/21".
 */
export declare function buildCaseNumberRegex(caseNumber: string): RegExp;
export interface ScanHit {
    label: string;
    severity: Severity;
    /** Doslownie dopasowana fraza z tekstu. */
    phrase: string;
    /** Fragment +-fragmentRadius znakow wokol frazy - grounding dla czlowieka. */
    fragment: string;
    /** Pozycja frazy w przeskanowanym tekscie. */
    index: number;
}
export declare const DEFAULT_WINDOW = 500;
export declare const DEFAULT_FRAGMENT_RADIUS = 200;
/** Usuwa HTML i normalizuje biale znaki - tekst gotowy do skanu. */
export declare function normalizeText(html: string): string;
/**
 * Skanuje tekst orzeczenia pod frazy przelamania W OKNIE +-window znakow
 * wokol kazdego wystapienia sygnatury. Fraza poza oknem = nie dotyczy tej
 * sygnatury = brak trafienia. Zwraca trafienia zdeduplikowane po
 * (label, index).
 */
export declare function scanWindows(text: string, caseNumber: string, window?: number, fragmentRadius?: number): ScanHit[];
export type Verdict = "przelamanie_wykryte" | "uchwala_skladu_powiekszonego" | "nadal_cytowany" | "brak_cytowan_w_saos";
export declare function computeVerdict(totalCiting: number, hits: ReadonlyArray<{
    severity: Severity | string;
}>): Verdict;
export declare const VERDICT_TEXT: Record<Verdict, string>;
/** Jawna deklaracja ograniczen - dolaczana do KAZDEGO wyniku citatora. */
export declare const CITE_CHECK_DISCLAIMER: string;
export interface PartialResult {
    /** Dlaczego wynik jest niepelny - jedno zdanie. */
    dlaczego: string;
    /** Czego brakuje - jedno zdanie z liczbami. */
    czego_brakuje: string;
    /** Jak uzupelnic - jedno zdanie, co zrobic. */
    jak_uzupelnic: string;
    coverage: {
        unit: "pelne_teksty";
        total: number;
        usable: number;
    };
}
export interface RaportSkanu {
    status: "ok" | "degraded";
    partial_result: PartialResult | null;
}
/**
 * Skan pelnych tekstow z pelnym mianownikiem. Porazka pobrania albo orzeczenie bez tekstu
 * to "nie sprawdzono", nie "sprawdzono - brak przelamania" (anty-wzorzec PawelHaracz #4).
 * Wynik czesciowy = `degraded` + trzy zdania: dlaczego / czego brakuje / jak uzupelnic.
 *
 * @param proby     ile pelnych tekstow probowano pobrac (mianownik)
 * @param porazki   kody bledow nieudanych pobran (z SaosError.code)
 * @param bezTekstu ile pobranych orzeczen nie mialo tresci
 */
export declare function raportSkanu(proby: number, porazki: string[], bezTekstu: number): RaportSkanu;
/** Zdanie na CZELE odpowiedzi tekstowej - slaby model czyta poczatek, nie pola na koncu. */
export declare function zdanieWynikNiepelny(r: RaportSkanu): string | null;
//# sourceMappingURL=cite-check.d.ts.map