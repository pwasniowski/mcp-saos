"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.CITE_CHECK_DISCLAIMER = exports.VERDICT_TEXT = exports.DEFAULT_FRAGMENT_RADIUS = exports.DEFAULT_WINDOW = exports.ALL_PATTERNS = exports.CAUTION_PATTERNS = exports.STRONG_PATTERNS = void 0;
exports.parseCaseNumber = parseCaseNumber;
exports.buildCaseNumberRegex = buildCaseNumberRegex;
exports.normalizeText = normalizeText;
exports.scanWindows = scanWindows;
exports.computeVerdict = computeVerdict;
exports.raportSkanu = raportSkanu;
exports.zdanieWynikNiepelny = zdanieWynikNiepelny;
// Klasa polskich liter do dopasowania koncowek fleksyjnych.
const PL = "a-ząćęłńóśźż";
/**
 * STRONG - jezykowe sygnaly odstapienia od pogladu / przelamania linii.
 * Kazdy wzorzec ma zywy dowod w SAOS (liczba trafien + przykladowa sygnatura
 * w docs/CITE-CHECK.md).
 */
exports.STRONG_PATTERNS = [
    {
        // "odstepuje od pogladu wyrazonego", "odstapil od pogladu", "odstapienie
        // od dotychczasowej linii orzeczniczej", "odstapic od wykladni"...
        re: new RegExp(`odst(?:[ęe]puj[${PL}]*|[ąa]pi[${PL}]*)\\s+od\\s+` +
            `(?:pogl[ąa]d[${PL}]*|stanowisk[${PL}]*|wyk[łl]adni|dotychczasow[${PL}]*|linii)`, "iu"),
        label: "odstapienie_od_pogladu",
        severity: "strong",
    },
    {
        // "nie podziela pogladu", "nie podzielil stanowiska wyrazonego w"
        re: new RegExp(`nie\\s+podziela(?:j[ąa]c[${PL}]*|[łl][${PL}]*|my)?\\s+(?:pogl[ąa]d|stanowisk)[${PL}]*`, "iu"),
        label: "nie_podziela_pogladu",
        severity: "strong",
    },
    {
        // "poglad ten utracil aktualnosc", "utracily aktualnosc"
        re: new RegExp(`utraci[${PL}]*\\s+(?:na\\s+)?aktualno[${PL}]*`, "iu"),
        label: "utrata_aktualnosci",
        severity: "strong",
    },
    {
        // "zdezaktualizowal sie", "zdezaktualizowane", "zdezaktualizowaly"
        re: /zdezaktualizowa/iu,
        label: "zdezaktualizowanie",
        severity: "strong",
    },
    {
        // "traci moc uchwala..." (formula derogacyjna)
        re: new RegExp(`traci\\s+moc\\s+uchwa[łl][${PL}]*`, "iu"),
        label: "utrata_mocy_uchwaly",
        severity: "strong",
    },
    {
        // "nie zasluguje na aprobate poglad..."
        re: /nie\s+zas[łl]uguje\s+na\s+aprobat[ęe]/iu,
        label: "brak_aprobaty",
        severity: "strong",
    },
    {
        // "odmiennie niz w wyroku / uchwale / postanowieniu z dnia..."
        re: /odmiennie\s+ni[żz]\s+w\s+(?:wyroku|uchwale|postanowieniu)/iu,
        label: "rozbieznosc_orzecznicza",
        severity: "strong",
    },
    {
        // "poglad odosobniony" - z guardem negacji ("NIE jest to poglad
        // odosobniony" znaczy odwrotnosc: poglad ugruntowany).
        re: /pogl[ąa]d\s+odosobniony/iu,
        label: "poglad_odosobniony",
        severity: "strong",
        negationGuard: true,
    },
];
/**
 * CAUTION - sygnaly istnienia pozniejszej uchwaly skladu powiekszonego lub
 * zawislego zagadnienia prawnego. Same w sobie nie przesadzaja o przelamaniu,
 * ale wymagaja weryfikacji pelnego tekstu.
 */
exports.CAUTION_PATTERNS = [
    {
        re: new RegExp(`uchwa[łl][${PL}]*\\s+sk[łl]adu\\s+siedmiu\\s+s[ęe]dzi[óo]w`, "iu"),
        label: "uchwala_skladu_siedmiu",
        severity: "caution",
    },
    {
        re: new RegExp(`uchwa[łl][${PL}]*\\s+pe[łl]nego\\s+sk[łl]adu`, "iu"),
        label: "uchwala_pelnego_skladu",
        severity: "caution",
    },
    {
        // "zagadnienie prawne przedstawione do rozstrzygniecia" /
        // "przedstawic zagadnienie prawne (do rozstrzygniecia skladowi...)"
        re: new RegExp(`zagadnieni[ea][${PL}]*\\s+prawn[${PL}]*\\s+przedstawion[${PL}]*` +
            `|przedstawi[${PL}]*\\s+zagadnieni[ea]\\s+prawn[${PL}]*`, "iu"),
        label: "zagadnienie_prawne",
        severity: "caution",
    },
];
exports.ALL_PATTERNS = [...exports.STRONG_PATTERNS, ...exports.CAUTION_PATTERNS];
// ---------------------------------------------------------------------------
// Parser sygnatury akt
// ---------------------------------------------------------------------------
// Duze polskie litery do tokenow wydzialowych (ACa, CSK, CZP, Ua, KIO...).
const UP = "A-ZĄĆĘŁŃÓŚŹŻ";
/**
 * Sygnatura akt: opcjonalny numer rzymski + max 2 krotkie tokeny wydzialowe
 * (w tym warianty z ukosnikiem jak "KIO/UZP") + numer/rok.
 * Tokeny ograniczone do 5 znakow - dluzsze slowa ("Najwyzszego") odpadaja.
 * Regula granic slowa: numer nie moze byc prefiksem dluzszej liczby
 * (por. reference_regex_skroty_prawne_granice_slowa).
 */
const CASE_NO_RE = new RegExp(`(?:\\b[IVXLCDM]+\\s+)?` +
    `(?:[${UP}][${UP}${PL}]{0,4}(?:\\/[${UP}][${UP}${PL}]{0,4})?\\.?\\s+){0,2}` +
    `\\d{1,6}\\s*\\/\\s*\\d{2,4}(?!\\d)`, "gu");
/**
 * Wyciaga pierwsza sygnature akt z dowolnego tekstu (takze z pelnego zdania
 * typu "wyrok SN z 7.05.2021 r., III CZP 6/21"). Zwraca znormalizowana
 * (pojedyncze spacje, bez spacji wokol ukosnika) lub null.
 */
function parseCaseNumber(input) {
    const cleaned = input
        .replace(/sygn(?:atura)?\.?\s*(?:akt)?:?/giu, " ")
        .replace(/["'„”’]/gu, " ");
    CASE_NO_RE.lastIndex = 0;
    const m = CASE_NO_RE.exec(cleaned);
    if (!m)
        return null;
    return m[0].replace(/\s*\/\s*/gu, "/").replace(/\s+/gu, " ").trim();
}
function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/**
 * Regex dopasowujacy sygnature w tekscie orzeczenia: elastyczne odstepy
 * (spacje, nbsp, wielokrotne), opcjonalne spacje wokol ukosnika, twarde
 * granice (przed: nie-znak-slowny, po: nie-cyfra), zeby "III CZP 6/21"
 * nie lapalo "III CZP 6/215" ani fragmentu "XIII CZP 6/21".
 */
function buildCaseNumberRegex(caseNumber) {
    const normalized = caseNumber.replace(/\s*\/\s*/gu, "/").replace(/\s+/gu, " ").trim();
    const body = normalized
        .split(" ")
        .map((part) => escapeRe(part).replace(/\//g, "\\s*\\/\\s*"))
        .join("[\\s\\u00a0]+");
    // Bez flagi "g" - regexy z "g" sa stanowe (lastIndex) i psuja powtorne
    // .test()/.exec(); iteracja globalna dodaje "g" lokalnie (scanWindows).
    return new RegExp(`(?<![\\w\\/])${body}(?!\\d)`, "iu");
}
/** Ile znakow przed trafieniem sprawdzamy pod negacje ("nie jest to..."). */
const NEGATION_LOOKBEHIND = 30;
const NEGATION_RE = /\bnie\s+(?:jest|by[łl][ao]?|wydaje\s+si[ęe])\s*(?:to\s+)?(?:wcale\s+)?$/iu;
exports.DEFAULT_WINDOW = 500;
exports.DEFAULT_FRAGMENT_RADIUS = 200;
/** Usuwa HTML i normalizuje biale znaki - tekst gotowy do skanu. */
function normalizeText(html) {
    return html
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}
/**
 * Skanuje tekst orzeczenia pod frazy przelamania W OKNIE +-window znakow
 * wokol kazdego wystapienia sygnatury. Fraza poza oknem = nie dotyczy tej
 * sygnatury = brak trafienia. Zwraca trafienia zdeduplikowane po
 * (label, index).
 */
function scanWindows(text, caseNumber, window = exports.DEFAULT_WINDOW, fragmentRadius = exports.DEFAULT_FRAGMENT_RADIUS) {
    const clean = normalizeText(text);
    const base = buildCaseNumberRegex(caseNumber);
    const caseRe = new RegExp(base.source, base.flags + "g");
    const anchors = [];
    let m;
    while ((m = caseRe.exec(clean)) !== null)
        anchors.push(m.index);
    if (anchors.length === 0)
        return [];
    const hits = [];
    const seen = new Set();
    for (const anchor of anchors) {
        const start = Math.max(0, anchor - window);
        const end = Math.min(clean.length, anchor + window);
        const win = clean.slice(start, end);
        for (const pattern of exports.ALL_PATTERNS) {
            const re = new RegExp(pattern.re.source, pattern.re.flags.includes("g") ? pattern.re.flags : pattern.re.flags + "g");
            let pm;
            while ((pm = re.exec(win)) !== null) {
                const absIndex = start + pm.index;
                const key = `${pattern.label}:${absIndex}`;
                if (seen.has(key))
                    continue;
                if (pattern.negationGuard) {
                    const before = win.slice(Math.max(0, pm.index - NEGATION_LOOKBEHIND), pm.index);
                    if (NEGATION_RE.test(before))
                        continue;
                }
                seen.add(key);
                hits.push({
                    label: pattern.label,
                    severity: pattern.severity,
                    phrase: pm[0],
                    fragment: clean.slice(Math.max(0, absIndex - fragmentRadius), Math.min(clean.length, absIndex + pm[0].length + fragmentRadius)),
                    index: absIndex,
                });
            }
        }
    }
    return hits.sort((a, b) => a.index - b.index);
}
function computeVerdict(totalCiting, hits) {
    if (hits.some((h) => h.severity === "strong"))
        return "przelamanie_wykryte";
    if (hits.some((h) => h.severity === "caution"))
        return "uchwala_skladu_powiekszonego";
    if (totalCiting > 0)
        return "nadal_cytowany";
    return "brak_cytowan_w_saos";
}
exports.VERDICT_TEXT = {
    przelamanie_wykryte: "WYKRYTO ODSTAPIENIE - w pozniejszym orzecznictwie znaleziono frazy przelamania " +
        "linii w bezposrednim sasiedztwie tej sygnatury. Zweryfikuj pelne teksty trafien " +
        "PRZED zacytowaniem orzeczenia jako aktualnego.",
    uchwala_skladu_powiekszonego: "OSTROZNIE - w sasiedztwie sygnatury pojawia sie uchwala skladu powiekszonego lub " +
        "zagadnienie prawne. Linia mogla zostac rozstrzygnieta na nowo - sprawdz pelny tekst.",
    nadal_cytowany: "NADAL CYTOWANY - pozniejsze orzeczenia przywoluja te sygnature, nie wykryto fraz " +
        "przelamania w jej sasiedztwie. To heurystyka, nie gwarancja aktualnosci.",
    brak_cytowan_w_saos: "BRAK CYTOWAN W SAOS - nie znaleziono pozniejszych orzeczen przywolujacych te " +
        "sygnature w bazie SAOS. To NIE potwierdza aktualnosci - baza nie obejmuje " +
        "wszystkich orzeczen.",
};
/** Jawna deklaracja ograniczen - dolaczana do KAZDEGO wyniku citatora. */
exports.CITE_CHECK_DISCLAIMER = "OGRANICZENIA: baza SAOS nie obejmuje wszystkich orzeczen (brak WSA/NSA, pokrycie " +
    "nierowne, czesc orzeczen SN poza baza). Brak trafien != potwierdzenie aktualnosci. " +
    "Wykrywanie fraz to heurystyka jezykowa - moze przeoczyc odstapienie wyrazone innymi " +
    "slowami albo zasygnalizowac fraze dotyczaca innego watku. Przed powolaniem sie na " +
    "orzeczenie zweryfikuj pelne teksty trafien (get_judgment) i bazy oficjalne (sn.pl, " +
    "orzeczenia.ms.gov.pl).";
const POWOD = {
    upstream_maintenance: "SAOS ma przerwe techniczna",
    upstream_unavailable: "SAOS nie odpowiedzial (timeout / 5xx / siec)",
    rate_limited: "SAOS ograniczyl liczbe zapytan (429)",
    forbidden: "SAOS odmowil dostepu",
    not_found: "SAOS nie ma orzeczenia, ktore zwrocilo wyszukiwanie",
    upstream_shape: "SAOS oddal cos innego niz JSON",
};
const PONAWIALNE = new Set(["upstream_unavailable", "rate_limited", "upstream_maintenance"]);
/**
 * Skan pelnych tekstow z pelnym mianownikiem. Porazka pobrania albo orzeczenie bez tekstu
 * to "nie sprawdzono", nie "sprawdzono - brak przelamania" (anty-wzorzec PawelHaracz #4).
 * Wynik czesciowy = `degraded` + trzy zdania: dlaczego / czego brakuje / jak uzupelnic.
 *
 * @param proby     ile pelnych tekstow probowano pobrac (mianownik)
 * @param porazki   kody bledow nieudanych pobran (z SaosError.code)
 * @param bezTekstu ile pobranych orzeczen nie mialo tresci
 */
function raportSkanu(proby, porazki, bezTekstu) {
    const niesprawdzone = porazki.length + bezTekstu;
    if (proby === 0 || niesprawdzone === 0)
        return { status: "ok", partial_result: null };
    const powody = [];
    const liczba = new Map();
    for (const k of porazki)
        liczba.set(k, (liczba.get(k) ?? 0) + 1);
    for (const [k, n] of liczba)
        powody.push(`${POWOD[k] ?? `blad ${k}`} (${n})`);
    if (bezTekstu > 0)
        powody.push(`orzeczenia bez tekstu w SAOS (${bezTekstu})`);
    const daSiePonowic = porazki.some((k) => PONAWIALNE.has(k));
    return {
        status: "degraded",
        partial_result: {
            dlaczego: `Nie sprawdzono czesci pelnych tekstow: ${powody.join("; ")}.`,
            czego_brakuje: `${niesprawdzone} z ${proby} pelnych tekstow cytujacych orzeczen nie zostalo przeskanowanych ` +
                "pod frazy przelamania linii - werdykt opiera sie tylko na reszcie i na fragmentach z wyszukiwania.",
            jak_uzupelnic: daSiePonowic
                ? "Ponow `saos_cite_check` pozniej (przy przerwie technicznej - za kilka godzin) albo sprawdz " +
                    "brakujace orzeczenia recznie przez `get_judgment`."
                : "Sprawdz brakujace orzeczenia recznie przez `get_judgment` albo w bazie oficjalnej sadu.",
            coverage: { unit: "pelne_teksty", total: proby, usable: proby - niesprawdzone },
        },
    };
}
/** Zdanie na CZELE odpowiedzi tekstowej - slaby model czyta poczatek, nie pola na koncu. */
function zdanieWynikNiepelny(r) {
    if (r.status !== "degraded" || !r.partial_result)
        return null;
    const p = r.partial_result;
    return `Wynik niepelny: ${p.czego_brakuje} ${p.dlaczego} ${p.jak_uzupelnic}`;
}
//# sourceMappingURL=cite-check.js.map