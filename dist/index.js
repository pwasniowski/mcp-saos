#!/usr/bin/env node
"use strict";
/**
 * MCP server for Polish court judgments - SAOS (System Analizy Orzeczen Sadowych).
 *
 * Public REST API by Fundacja ePanstwo. No API key required.
 * Broad coverage including current judgments (2024-2026 well populated).
 * Coverage is uneven by court type; administrative courts (WSA/NSA) are absent.
 * Note: OCR artifacts can produce malformed dates - verify in the source.
 *
 * Tools exposed:
 *   search          - full-text / filtered search over /api/search/judgments
 *   get_judgment    - single judgment by id via /api/judgments/{id}
 *   search_by_case  - shortcut: search by case number (sygnatura akt)
 *   saos_cite_check - citator "is the judgment alive": later citing judgments
 *                     + phrase scan for line-breaking language (see cite-check.ts)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.zPelnymTekstem = zPelnymTekstem;
const index_js_1 = require("@modelcontextprotocol/sdk/server/index.js");
const stdio_js_1 = require("@modelcontextprotocol/sdk/server/stdio.js");
const types_js_1 = require("@modelcontextprotocol/sdk/types.js");
const saos_http_js_1 = require("./saos-http.js");
const saos_meta_js_1 = require("./saos-meta.js");
const cite_check_js_1 = require("./cite-check.js");
// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
// SAOS_BASE_URL nadpisuje zrodlo (testy E2E na lokalnej atrapie SAOS; jak SEJM_ELI_BASE_URL).
const SAOS_BASE = (process.env.SAOS_BASE_URL ?? "https://www.saos.org.pl/api").replace(/\/+$/, "");
// Minimum pageSize enforced by the SAOS API. Smaller values return HTTP 400.
const PAGE_SIZE_MIN = 10;
const PAGE_SIZE_DEFAULT = 10;
// ---------------------------------------------------------------------------
// HTML stripping helper
// ---------------------------------------------------------------------------
function stripHtml(html) {
    // Remove HTML tags and decode basic entities
    return html
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, " ")
        .replace(/\s{2,}/g, " ")
        .trim();
}
async function saosSearch(params, zrodla) {
    // Enforce minimum pageSize
    const size = Math.max(PAGE_SIZE_MIN, typeof params.pageSize === "number" ? params.pageSize : PAGE_SIZE_DEFAULT);
    const query = {
        pageSize: String(size),
        pageNumber: String(params.pageNumber ?? 0),
        sortingField: "JUDGMENT_DATE",
        sortingDirection: "DESC",
    };
    if (params.all)
        query.all = params.all;
    if (params.caseNumber)
        query.caseNumber = params.caseNumber;
    if (params.courtType)
        query.courtType = params.courtType;
    if (params.judgeName)
        query.judgeName = params.judgeName;
    if (params.referencedRegulation)
        query.referencedRegulation = params.referencedRegulation;
    if (params.legalBase)
        query.legalBase = params.legalBase;
    if (params.judgmentDateFrom)
        query.judgmentDateFrom = params.judgmentDateFrom;
    // Default the upper date bound to today. SAOS data contains OCR-mangled
    // dates (e.g. year 3013) which, under DESC date sorting, would otherwise
    // occupy the top result slots and push genuine recent judgments off-page.
    query.judgmentDateTo =
        params.judgmentDateTo ?? new Date().toISOString().slice(0, 10);
    const qs = new URLSearchParams(query).toString();
    const url = `${SAOS_BASE}/search/judgments?${qs}`;
    zrodla?.push(url);
    return (0, saos_http_js_1.fetchJson)(url);
}
async function saosGetJudgment(id, zrodla) {
    const url = `${SAOS_BASE}/judgments/${id}`;
    zrodla?.push(url);
    const data = (await (0, saos_http_js_1.fetchJson)(url));
    return data["data"] ?? data;
}
// ---------------------------------------------------------------------------
// Provenance w kazdym udanym wyniku (wzorzec soba-labs/krs-mcp #1, `src/tools/common.ts:38-51`):
// zrodlo, czas pobrania, czas wytworzenia (jawne null - SAOS go nie podaje, nie zgadujemy)
// i co zrobil konektor. Pod warunki ponownego wykorzystania informacji sektora publicznego.
// ---------------------------------------------------------------------------
function provenance(zrodla, processing) {
    return {
        source: zrodla.length === 1 ? zrodla[0] : zrodla,
        retrieved_at: new Date().toISOString(),
        source_produced_at: null,
        processing,
    };
}
const PROCESSING_SEARCH = "Wyniki wyszukiwania SAOS bez zmian merytorycznych; konektor sformatowal liste, zbudowal " +
    "citations i domyslnie ustawil gorna granice daty na dzis (daty OCR z przyszlosci).";
const PROCESSING_JUDGMENT = "Orzeczenie SAOS bez zmian merytorycznych; konektor usunal znaczniki HTML i w podgladzie " +
    "tekstowym obcial tresc.";
const PROCESSING_CITE_CHECK = "Konektor wyszukal pozniejsze orzeczenia cytujace sygnature i heurystycznie przeskanowal " +
    "fragmenty oraz pelne teksty pod frazy przelamania linii; werdykt wylicza konektor, nie sad.";
function formatSearchResults(raw, notice = null) {
    const data = raw;
    const items = data.items ?? [];
    const total = data.info?.totalResults ?? 0;
    // Ostrzezenie o pokryciu idzie na SAM POCZATEK - slaby model czyta poczatek odpowiedzi.
    const head = notice ? `${notice.message}\n\n` : "";
    if (items.length === 0) {
        return (head +
            "Brak wynikow w bazie SAOS dla podanych kryteriow.\n\n" +
            "Uwaga: pokrycie SAOS jest nierowne wg typu sadu. Sady administracyjne " +
            "(WSA/NSA) nie sa indeksowane - dla orzeczen administracyjnych uzyj " +
            "orzeczenia.nsa.gov.pl. Sprobuj tez innych slow kluczowych lub szerszego zakresu dat.");
    }
    const lines = [
        ...(notice ? [notice.message, ""] : []),
        `Znalezione: ${total} orzeczen (pokazano ${items.length}).`,
        "Uwaga: daty bywaja znieksztalcone przez OCR (np. rok 3013) - przy " +
            "sortowaniu wg daty weryfikuj sygnature i date w zrodle. Sady " +
            "administracyjne (WSA/NSA) nie sa w SAOS.",
        "",
    ];
    for (const it of items) {
        const sig = it.courtCases?.[0]?.caseNumber ?? "brak_sygnatury";
        const courtName = it.division?.court?.name ?? it.division?.name ?? it.courtType ?? "nieznany";
        const date = it.judgmentDate ?? "?";
        const type = (0, saos_meta_js_1.judgmentTypeLabel)(it.judgmentType);
        const link = `https://www.saos.org.pl/judgments/${it.id}`;
        // Strip HTML and truncate snippet
        const rawText = it.textContent ?? "";
        const plain = stripHtml(rawText);
        const snippet = plain.slice(0, 200);
        const mismatch = (0, saos_meta_js_1.judgmentTypeMismatch)(it.judgmentType, plain);
        lines.push(`[${it.id}] ${sig}`);
        lines.push(`  Data: ${date} | Typ: ${type} | Sad: ${courtName}`);
        if (mismatch)
            lines.push(`  Uwaga: ${mismatch}`);
        lines.push(`  Link: ${link}`);
        if (snippet) {
            lines.push(`  Fragment: ${snippet}...`);
        }
        lines.push("");
    }
    // Next page hint
    const hasNext = (data.links ?? []).some((l) => l.rel === "next");
    if (hasNext && items.length < total) {
        lines.push("Wiecej wynikow - zwieksz pageNumber o 1.");
    }
    return lines.join("\n");
}
function formatJudgment(raw) {
    const d = raw;
    const sig = d.courtCases?.[0]?.caseNumber ?? "brak_sygnatury";
    const courtName = d.division?.court?.name ?? d.division?.name ?? d.courtType ?? "nieznany";
    const judgesList = (d.judges ?? [])
        .map((j) => j.name ?? "")
        .filter(Boolean)
        .join(", ");
    const kws = (d.keywords ?? []).join(", ");
    const sourceUrl = d.source?.judgmentUrl ?? "-";
    const saosUrl = `https://www.saos.org.pl/judgments/${d.id}`;
    const legalBases = (d.legalBases ?? [])
        .slice(0, 5)
        .map((lb) => lb.textExcerpt ?? lb.lawJournalEntry?.title ?? "")
        .filter(Boolean)
        .join("; ");
    const refs = (d.referencedRegulations ?? [])
        .slice(0, 5)
        .map((r) => r.text ?? "")
        .filter(Boolean)
        .join("; ");
    const summary = stripHtml(d.summary ?? "").slice(0, 800);
    const textRaw = stripHtml(d.textContent ?? "");
    // Return up to 2000 chars of the judgment text
    const textPreview = textRaw.slice(0, 2000);
    const lines = [
        "=== ORZECZENIE SAOS ===",
        "",
        `Sygnatura  : ${sig}`,
        `ID SAOS    : ${d.id}`,
        `Typ sadu   : ${d.courtType ?? "?"}`,
        `Sad        : ${courtName}`,
        `Data       : ${d.judgmentDate ?? "?"}`,
        `Typ        : ${(0, saos_meta_js_1.judgmentTypeLabel)(d.judgmentType)}`,
        `Sklad      : ${judgesList || "-"}`,
        `Slowa klucz: ${kws || "-"}`,
    ];
    const mismatch = (0, saos_meta_js_1.judgmentTypeMismatch)(d.judgmentType, textRaw);
    if (mismatch)
        lines.push(`Uwaga typ  : ${mismatch}`);
    if (legalBases)
        lines.push(`Podst. prawna: ${legalBases}`);
    if (refs)
        lines.push(`Przyw. akty  : ${refs}`);
    lines.push("", `SAOS URL   : ${saosUrl}`);
    lines.push(`Oryginal   : ${sourceUrl}`);
    if (summary) {
        lines.push("", "--- Streszczenie ---", summary);
    }
    if (textPreview) {
        lines.push("", `--- Tresc (pierwsze 2000 znakow z ${textRaw.length} lacznie) ---`, textPreview);
        if (textRaw.length > 2000) {
            lines.push(`[...] Skrocono. Pelna tresc: ${saosUrl}`);
        }
    }
    return lines.join("\n");
}
function buildSearchCitations(raw) {
    const data = raw;
    const items = data.items ?? [];
    const out = [];
    for (const it of items) {
        if (it.id === undefined)
            continue;
        const sig = it.courtCases?.[0]?.caseNumber ?? "";
        const courtName = it.division?.court?.name ?? it.division?.name ?? it.courtType ?? "";
        const date = it.judgmentDate ?? "";
        const snippet = stripHtml(it.textContent ?? "").slice(0, 200);
        const title = [sig, courtName].filter(Boolean).join(" - ") || `SAOS #${it.id}`;
        out.push({
            title,
            url: `https://www.saos.org.pl/judgments/${it.id}`,
            ...(snippet && { snippet }),
            ...(sig && { case_number: sig }),
            ...(courtName && { court: courtName }),
            ...(date && { judgment_date: date }),
            ...(it.judgmentType && { judgment_type: it.judgmentType }),
            ...(it.judgmentType && saos_meta_js_1.JUDGMENT_TYPE_PL[it.judgmentType] && { judgment_type_pl: saos_meta_js_1.JUDGMENT_TYPE_PL[it.judgmentType] }),
            saos_id: it.id,
            ...(it.courtType && { court_type: it.courtType }),
        });
    }
    return out;
}
function buildJudgmentCitation(raw) {
    const d = raw;
    if (d.id === undefined)
        return null;
    const sig = d.courtCases?.[0]?.caseNumber ?? "";
    const courtName = d.division?.court?.name ?? d.division?.name ?? d.courtType ?? "";
    const snippet = stripHtml(d.textContent ?? "").slice(0, 200);
    const title = [sig, courtName].filter(Boolean).join(" - ") || `SAOS #${d.id}`;
    return {
        title,
        url: `https://www.saos.org.pl/judgments/${d.id}`,
        ...(snippet && { snippet }),
        ...(sig && { case_number: sig }),
        ...(courtName && { court: courtName }),
        ...(d.judgmentDate && { judgment_date: d.judgmentDate }),
        ...(d.judgmentType && { judgment_type: d.judgmentType }),
        ...(d.judgmentType && saos_meta_js_1.JUDGMENT_TYPE_PL[d.judgmentType] && { judgment_type_pl: saos_meta_js_1.JUDGMENT_TYPE_PL[d.judgmentType] }),
        saos_id: d.id,
        ...(d.courtType && { court_type: d.courtType }),
    };
}
// ---------------------------------------------------------------------------
// Citator - orchestration for saos_cite_check (pure logic in cite-check.ts)
// ---------------------------------------------------------------------------
const CITE_MAX_SCAN_DEFAULT = 8;
const CITE_MAX_SCAN_CAP = 20;
const CITE_FETCH_BATCH = 4;
const CITE_DISPLAY_LIMIT = 20;
function itemCaseNumber(it) {
    return it.courtCases?.[0]?.caseNumber ?? "";
}
function itemCourtName(it) {
    return it.division?.court?.name ?? it.division?.name ?? it.courtType ?? "";
}
function isValidDate(d) {
    return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d);
}
/** Exact-match test: does this item's case number equal the target signature? */
function matchesCaseNumber(it, caseRe) {
    const cn = itemCaseNumber(it);
    if (!cn)
        return false;
    caseRe.lastIndex = 0;
    const m = caseRe.exec(cn);
    // Full-string match (allowing surrounding whitespace only)
    return m !== null && cn.replace(m[0], "").trim() === "";
}
async function runCiteCheck(a) {
    const rawInput = String(a.caseNumber ?? "");
    const caseNo = (0, cite_check_js_1.parseCaseNumber)(rawInput);
    if (!caseNo) {
        return errorResult(`Nie udalo sie wyodrebnic sygnatury akt z '${rawInput}'. ` +
            "Podaj sygnature w formie np. 'III CZP 6/21', 'I ACa 772/13', 'K 7/94'.", "missing_arg");
    }
    const courtType = a.courtType ? String(a.courtType) : undefined;
    if (courtType && !VALID_COURT_TYPES.has(courtType)) {
        return errorResult(`courtType '${courtType}' niedozwolony. Uzyj: ${[...VALID_COURT_TYPES].join(", ")}.`, "invalid_court_type");
    }
    const deepScan = a.deepScan === undefined ? true : Boolean(a.deepScan);
    const maxScan = Math.min(CITE_MAX_SCAN_CAP, Math.max(1, typeof a.maxScan === "number" ? a.maxScan : CITE_MAX_SCAN_DEFAULT));
    const caseRe = (0, cite_check_js_1.buildCaseNumberRegex)(caseNo);
    // 1. Locate the target judgment (for its date). Prefer SUPREME on ambiguity -
    //    identical signatures repeat across common courts.
    const zrodla = [];
    const targetRaw = (await saosSearch({
        caseNumber: caseNo,
        courtType,
        pageSize: 20,
    }, zrodla));
    const targetPool = (targetRaw.items ?? []).filter((it) => matchesCaseNumber(it, caseRe));
    const courtRank = (it) => {
        if (it.courtType === "SUPREME")
            return 0;
        if (it.courtType === "CONSTITUTIONAL_TRIBUNAL")
            return 1;
        return 2;
    };
    const target = [...targetPool].sort((x, y) => courtRank(x) - courtRank(y) || (x.judgmentDate ?? "").localeCompare(y.judgmentDate ?? ""))[0] ?? null;
    const distinctCourts = new Set(targetPool.map((it) => itemCourtName(it))).size;
    const targetDate = target && isValidDate(target.judgmentDate) ? target.judgmentDate : null;
    // 2. Later judgments citing the signature - quoted full-text phrase search.
    const citingRaw = (await saosSearch({
        all: `"${caseNo}"`,
        pageSize: 100,
    }, zrodla));
    const totalCitingRaw = citingRaw.info?.totalResults ?? 0;
    const citing = (citingRaw.items ?? [])
        .filter((it) => it.id !== undefined)
        .filter((it) => it.id !== target?.id)
        .filter((it) => !matchesCaseNumber(it, caseRe)) // exclude the case itself
        .filter((it) => (targetDate ? isValidDate(it.judgmentDate) && it.judgmentDate > targetDate : true))
        .sort((x, y) => (y.judgmentDate ?? "").localeCompare(x.judgmentDate ?? ""));
    // 3. Cheap pre-scan: search snippets already contain text around the match.
    //    One hit per (judgment, phrase label); a deep_scan hit replaces the
    //    snippet-based one for the same key (fuller fragment context).
    const hitMap = new Map();
    const addHits = (it, scanned, source) => {
        for (const h of scanned) {
            const key = `${it.id}:${h.label}`;
            const existing = hitMap.get(key);
            if (existing && !(existing.source === "search_snippet" && source === "deep_scan"))
                continue;
            hitMap.set(key, {
                citing_case_number: itemCaseNumber(it) || `SAOS #${it.id}`,
                citing_saos_id: it.id,
                citing_date: it.judgmentDate,
                citing_court: itemCourtName(it),
                severity: h.severity,
                label: h.label,
                phrase: h.phrase,
                fragment: h.fragment,
                source,
            });
        }
    };
    for (const it of citing) {
        if (it.textContent)
            addHits(it, (0, cite_check_js_1.scanWindows)(it.textContent, caseNo), "search_snippet");
    }
    // 4. Deep scan: fetch full texts of the most decisive citing judgments
    //    (Supreme Court and resolutions first, then newest), in small batches.
    let scannedDeep = 0;
    let deepAttempted = 0;
    let deepNoText = 0;
    const deepFailures = [];
    if (deepScan && citing.length > 0) {
        const prioritized = [...citing]
            .sort((x, y) => {
            const xs = x.courtType === "SUPREME" ? 0 : 1;
            const ys = y.courtType === "SUPREME" ? 0 : 1;
            if (xs !== ys)
                return xs - ys;
            const xr = x.judgmentType === "RESOLUTION" ? 0 : 1;
            const yr = y.judgmentType === "RESOLUTION" ? 0 : 1;
            if (xr !== yr)
                return xr - yr;
            return (y.judgmentDate ?? "").localeCompare(x.judgmentDate ?? "");
        })
            .slice(0, maxScan);
        deepAttempted = prioritized.length;
        for (let i = 0; i < prioritized.length; i += CITE_FETCH_BATCH) {
            const batch = prioritized.slice(i, i + CITE_FETCH_BATCH);
            const details = await Promise.all(batch.map(async (it) => {
                try {
                    return (await saosGetJudgment(it.id));
                }
                catch (e) {
                    // single fetch failure must not sink the whole check - but it MUST be counted:
                    // "nie sprawdzono" is not "sprawdzono, brak przelamania" (partial_result below)
                    deepFailures.push(e instanceof saos_http_js_1.SaosError ? e.code : "internal_error");
                    return undefined;
                }
            }));
            details.forEach((d, idx) => {
                if (d === undefined)
                    return; // porazka - juz policzona
                if (!d?.textContent) {
                    deepNoText++;
                    return;
                }
                scannedDeep++;
                addHits(batch[idx], (0, cite_check_js_1.scanWindows)(d.textContent, caseNo), "deep_scan");
            });
        }
    }
    // 5. Verdict + output.
    const hits = [...hitMap.values()];
    const verdict = (0, cite_check_js_1.computeVerdict)(citing.length, hits);
    const strongHits = hits.filter((h) => h.severity === "strong");
    const cautionHits = hits.filter((h) => h.severity === "caution");
    const skan = (0, cite_check_js_1.raportSkanu)(deepAttempted, deepFailures, deepNoText);
    const niepelny = (0, cite_check_js_1.zdanieWynikNiepelny)(skan);
    // Zdanie "Wynik niepelny" idzie na SAM POCZATEK - slaby model czyta poczatek odpowiedzi.
    const lines = [
        ...(niepelny ? [niepelny, ""] : []),
        `=== CITATOR SAOS: ${caseNo} ===`,
        "",
    ];
    if (target) {
        lines.push(`Orzeczenie badane: ${itemCaseNumber(target)} | ${itemCourtName(target)} | ` +
            `${target.judgmentDate ?? "data nieznana"} | https://www.saos.org.pl/judgments/${target.id}`);
        if (distinctCourts > 1) {
            lines.push(`Uwaga: sygnatura '${caseNo}' wystepuje w ${distinctCourts} roznych sadach - ` +
                "wybrano orzeczenie wg priorytetu SN > TK > pozostale. Doprecyzuj courtType, jesli chodzi o inny sad.");
        }
    }
    else {
        lines.push(`Orzeczenie badane: '${caseNo}' NIE znalezione w SAOS - filtr 'pozniejsze niz badane' niedostepny, ` +
            "wyniki obejmuja wszystkie orzeczenia przywolujace te sygnature.");
    }
    lines.push("");
    lines.push(`WERDYKT [${verdict}]: ${cite_check_js_1.VERDICT_TEXT[verdict]}`);
    lines.push("");
    lines.push(`Cytujace orzeczenia${targetDate ? " (pozniejsze niz " + targetDate + ")" : ""}: ` +
        `${citing.length} na tej stronie (lacznie w SAOS dla frazy: ${totalCitingRaw}), ` +
        `skan pelnych tekstow: ${scannedDeep} z ${deepAttempted}.`);
    if (hits.length > 0) {
        lines.push("");
        lines.push(`Trafienia fraz (${strongHits.length} strong, ${cautionHits.length} caution):`);
        for (const h of [...strongHits, ...cautionHits].slice(0, 15)) {
            lines.push(`- [${h.severity}/${h.label}] ${h.citing_case_number} (${h.citing_court}, ${h.citing_date ?? "?"})`);
            lines.push(`  fraza: "${h.phrase}"`);
            lines.push(`  fragment: "...${h.fragment}..."`);
        }
    }
    if (citing.length > 0) {
        lines.push("");
        lines.push(`Najnowsze cytujace (max ${CITE_DISPLAY_LIMIT}):`);
        for (const it of citing.slice(0, CITE_DISPLAY_LIMIT)) {
            lines.push(`- ${itemCaseNumber(it) || "brak_sygnatury"} | ${it.judgmentDate ?? "?"} | ` +
                `${itemCourtName(it)} | https://www.saos.org.pl/judgments/${it.id}`);
        }
    }
    lines.push("");
    lines.push(cite_check_js_1.CITE_CHECK_DISCLAIMER);
    return {
        content: [{ type: "text", text: lines.join("\n") }],
        structuredContent: {
            status: skan.status,
            partial_result: skan.partial_result,
            provenance: provenance(deepAttempted > 0
                ? [...zrodla, `${SAOS_BASE}/judgments/{id} (pelne teksty: ${deepAttempted})`]
                : zrodla, PROCESSING_CITE_CHECK),
            verdict,
            target: target
                ? {
                    case_number: itemCaseNumber(target),
                    court: itemCourtName(target),
                    judgment_date: target.judgmentDate ?? null,
                    saos_id: target.id,
                    url: `https://www.saos.org.pl/judgments/${target.id}`,
                }
                : null,
            total_citing_found: citing.length,
            total_citing_in_saos: totalCitingRaw,
            scanned_deep: scannedDeep,
            hits,
            disclaimer: cite_check_js_1.CITE_CHECK_DISCLAIMER,
            citations: buildSearchCitations({ items: citing.slice(0, CITE_DISPLAY_LIMIT) }),
        },
    };
}
// ---------------------------------------------------------------------------
// Instructions (procedural orchestration) - wstrzykiwane przez Server do
// system promptu klienta MCP. LLM widzi PRZED pierwszym tool call.
// Drift test (test/drift.mjs) failuje jesli tool wymieniony nie jest w
// TOOLS, albo ErrorCode w typie TS nie udokumentowany w INSTRUCTIONS.
// Pattern z dograh-hq/dograh v1.31.0 (BSD-2), zaadaptowany na MateMatic.
// ---------------------------------------------------------------------------
const INSTRUCTIONS = `Ten serwer MCP udostepnia orzeczenia polskich sadow z bazy SAOS (saos.org.pl) - sady powszechne, Sad Najwyzszy, Trybunal Konstytucyjny, KIO. Bez cache'owania, bez modyfikacji tresci - dane primary z API publicznego (Fundacja ePanstwo, bez klucza).

## Kolejnosc wywolan

### Szukanie orzecznictwa
1. \`search_by_case\` - jesli uzytkownik podal sygnature akt (np. "I ACa 772/13", "IV CSK 123/15") - to skrot, najszybciej.
2. \`search\` - szerokie szukanie po tresci, podstawie prawnej, sedzim, dacie, typie sadu. Zwraca paginowane wyniki (default 10/strona, max 100).
3. \`get_judgment\` - pelne orzeczenie po ID numerycznym z wynikow search. Zwraca metadata + pierwsze 2000 znakow tresci.

### Citator - czy wyrok zyje
4. \`saos_cite_check\` - podaj sygnature, dostaniesz: (a) pozniejsze orzeczenia cytujace ja (pelnotekstowo), (b) skan uzasadnien pod frazy przelamania linii orzeczniczej W OKNIE wokol sygnatury, (c) werdykt: \`przelamanie_wykryte\` / \`uchwala_skladu_powiekszonego\` / \`nadal_cytowany\` / \`brak_cytowan_w_saos\`. Uzywaj PRZED zacytowaniem orzeczenia jako aktualnego. Werdykt to heurystyka - przy \`przelamanie_wykryte\` ZAWSZE zweryfikuj pelny tekst trafienia przez \`get_judgment\`. Brak trafien NIE potwierdza aktualnosci (pokrycie SAOS nierowne).

## Twarde ograniczenia

- **Pokrycie nierowne** - sady powszechne dobrze, takze biezace. **SN, TK i KIO sa w SAOS ARCHIWALNE**: Sad Najwyzszy tylko do 2016-06-22, TK do 2015-12-09, KIO do 2018-09-06 (zmierzone 2026-12-01). Pusty wynik dla SN po 2016 NIE znaczy, ze SN nie orzekal - odpowiedz niesie wtedy \`structuredContent.coverage_notice\` i link do zrodla (SN: https://www.sn.pl/orzecznictwo). Powiedz to uzytkownikowi. **Sady administracyjne (WSA/NSA) NIE sa w SAOS** - dla nich uzyj mcp-nsa (orzeczenia.nsa.gov.pl).
- **Rodzaj orzeczenia** - pole Typ: wyrok (SENTENCE), postanowienie (DECISION), uchwala (RESOLUTION), uzasadnienie (REASONS), zarzadzenie (REGULATION). SAOS czasem klasyfikuje uzasadnienie jako REGULATION - konektor nie zmienia danych, tylko dopisuje uwage, gdy naglowek tresci przeczy klasyfikacji.
- **Daty znieksztalcone przez OCR** - mozesz zobaczyc "rok 3013" lub inne nielogiczne. Domyslny upper bound to dzisiaj, zeby OCR-mangled daty nie zalaly DESC sort. Weryfikuj sygnature i date w zrodle (saos.org.pl/judgments/{id}).
- **Bez modyfikacji tresci** - zwracamy verbatim z SAOS. NIE prosc o parafraze "lepszym jezykiem" - to wartosc dowodowa.
- **Stateless, bez cache PII** - kazde wywolanie idzie do upstream API. NIE polegaj na ciaglosci sesji - klient (Patron) sam zarzadza cache i retencja.
- **\`structuredContent.citations\`** zawsze wypelnione: title, url (saos.org.pl/judgments/{id}), case_number, court, judgment_date, snippet. Cytuj te citations w odpowiedzi koncowej.

## Iteracja po bledach

Tool zwraca \`isError: true\` + tekst z prefixem \`[code]\`, a \`structuredContent\` niesie \`error_code\`, \`fault\` (czyja wina: caller / upstream / network / server), \`retryable\` i opcjonalnie \`retry_after_s\`, \`status\`. Branchuj na \`error_code\` i \`retryable\`, nie na tresci zdania. Ponawiaj TYLKO przy \`retryable: true\`, najwyzej raz.
- \`missing_arg\` - brakujacy wymagany parametr (np. id w get_judgment, caseNumber w search_by_case). Przeczytaj inputSchema.
- \`invalid_court_type\` - klient podal \`ADMINISTRATIVE\` lub inny niedozwolony typ. Dozwolone: COMMON, SUPREME, CONSTITUTIONAL_TRIBUNAL, NATIONAL_APPEAL_CHAMBER.
- \`not_found\` - orzeczenie/sygnatura nie ma w SAOS (takze 404 zrodla). Sprobuj szerszej daty / innej sygnatury, lub czy to nie WSA/NSA (osobny konektor). Nie ponawiaj.
- \`upstream_maintenance\` - SAOS ma przerwe techniczna (strona HTML ze statusem 200). Trwa zwykle godziny: powiedz o tym uzytkownikowi zamiast ponawiac. To NIE jest brak orzeczen.
- \`upstream_unavailable\` - timeout, blad sieci albo 5xx SAOS. Retry raz przed surface do uzytkownika.
- \`rate_limited\` - SAOS odpowiedzial 429. Odczekaj \`retry_after_s\` i ponow raz.
- \`forbidden\` - SAOS odmowil dostepu (401/403). Nie ponawiaj, nie obchodz zabezpieczen - zglos czlowiekowi.
- \`upstream_shape\` - SAOS oddal cos innego niz JSON (strona bledu, captcha) albo uszkodzony JSON. To NIE jest "brak wynikow" - powiedz o awarii zrodla.
- \`upstream_error\` - inny nieoczekiwany status HTTP SAOS. Powiedz uzytkownikowi o awarii.
- \`internal_error\` - blad tego serwera MCP (nie SAOS). Nie ponawiaj; zglos blad konektora.

## Styl odpowiedzi

- Cytuj sygnature w pelnej formie z sadem: "I ACa 772/13 (SA Warszawa, 2013-09-15)".
- Przy linii orzeczniczej (\`search\` z legalBase) sortuj wyniki chronologicznie i komentuj zmiany linii.
- NIE wymyslaj sygnatur ani sklad ow sedziowskich - kazda informacja z \`structuredContent.citations\`.
- Disclaimer SAOS (pokrycie nierowne, OCR daty, brak admin courts) zostaw w odpowiedzi przy szerokim szukaniu.`;
// ---------------------------------------------------------------------------
// Tool definitions
// ---------------------------------------------------------------------------
const READ_ONLY_ANNOTATIONS = {
    readOnlyHint: true,
    idempotentHint: true,
    destructiveHint: false,
    openWorldHint: true, // upstream API moze zwracac inne wyniki w czasie
};
const TOOLS = [
    {
        name: "search",
        annotations: READ_ONLY_ANNOTATIONS,
        description: "Przeszukuje baze orzeczen sadow polskich w SAOS (System Analizy Orzeczen Sadowych). " +
            "Sady powszechne (COMMON) - takze orzeczenia biezace. ARCHIWALNE w SAOS: Sad Najwyzszy " +
            "tylko do 2016-06 (nowsze: sn.pl/orzecznictwo), TK do 2015-12, KIO do 2018-09 - przy " +
            "dateFrom poza tym zakresem wynik jest pusty, a odpowiedz to mowi. Sady administracyjne (WSA/NSA) NIE sa indeksowane. " +
            "Daty bywaja znieksztalcone przez OCR - weryfikuj sygnature i date w zrodle. " +
            "Przydatny do: analizy linii orzeczniczej, precedensow, " +
            "wyszukiwania po tresci / sygnatuze / sedzim / podstawie prawnej. " +
            "Bledy: `invalid_court_type` (zly enum), `upstream_error` (HTTP/timeout API).",
        inputSchema: {
            type: "object",
            properties: {
                all: {
                    type: "string",
                    description: "Wyszukiwanie pelnotekstowe - slowo lub fraza w tresci orzeczenia.",
                },
                caseNumber: {
                    type: "string",
                    description: "Sygnatura akt, np. 'I ACa 772/13' lub 'IV CSK 123/15'.",
                },
                courtType: {
                    type: "string",
                    enum: ["COMMON", "SUPREME", "CONSTITUTIONAL_TRIBUNAL", "NATIONAL_APPEAL_CHAMBER"],
                    description: "Typ sadu: COMMON=sady powszechne, SUPREME=Sad Najwyzszy (w SAOS do 2016-06-22), " +
                        "CONSTITUTIONAL_TRIBUNAL=Trybunal Konstytucyjny (do 2015-12-09), " +
                        "NATIONAL_APPEAL_CHAMBER=Krajowa Izba Odwolawcza (KIO, do 2018-09-06). " +
                        "NIE uzywaj ADMINISTRATIVE - sady admin nie sa w SAOS.",
                },
                judgeName: {
                    type: "string",
                    description: "Nazwisko sedziego, np. 'Kowalski'.",
                },
                referencedRegulation: {
                    type: "string",
                    description: "Przywolany akt prawny, np. 'ustawa o ochronie danych osobowych'.",
                },
                legalBase: {
                    type: "string",
                    description: "Podstawa prawna, np. 'art. 415 kc' lub 'art. 6 RODO'.",
                },
                dateFrom: {
                    type: "string",
                    description: "Data orzeczenia od (format YYYY-MM-DD), np. '2015-01-01'.",
                },
                dateTo: {
                    type: "string",
                    description: "Data orzeczenia do (format YYYY-MM-DD), np. '2016-12-31'.",
                },
                pageSize: {
                    type: "number",
                    description: "Liczba wynikow na strone (min 10, max 100). Domyslnie 10.",
                    minimum: 10,
                    maximum: 100,
                },
                pageNumber: {
                    type: "number",
                    description: "Numer strony (od 0). Do paginacji wynikow.",
                    minimum: 0,
                },
            },
            required: [],
        },
    },
    {
        name: "get_judgment",
        annotations: READ_ONLY_ANNOTATIONS,
        description: "Pobiera pelne orzeczenie z SAOS po jego numerycznym ID. " +
            "Zwraca metadane (sygnatura, sad, data, sklad, podstawy prawne), " +
            "streszczenie (jesli dostepne) oraz pierwsze 2000 znakow tresci. " +
            "ID orzeczenia pochodzi z wynikow narzedzia 'search' lub 'search_by_case'. " +
            "Bledy: `missing_arg` (brak id), `not_found` (id poza baza), `upstream_error`.",
        inputSchema: {
            type: "object",
            properties: {
                id: {
                    type: ["string", "number"],
                    description: "Numeryczne ID orzeczenia w bazie SAOS, np. 352475 lub '31345'.",
                },
            },
            required: ["id"],
        },
    },
    {
        name: "search_by_case",
        annotations: READ_ONLY_ANNOTATIONS,
        description: "Skrot: szuka orzeczenia po sygnaturze akt (np. 'I ACa 772/13', 'IV CSK 123/15', 'KIO/UZP 100/12'). " +
            "Odpowiednik search z parametrem caseNumber. " +
            "Jesli sygnatura nie znajdzie sie w SAOS, sprawa moze byc z sadu administracyjnego " +
            "(WSA/NSA - nieindeksowane) lub jeszcze nieopublikowana w bazie. " +
            "Bledy: `missing_arg` (brak caseNumber), `upstream_error`.",
        inputSchema: {
            type: "object",
            properties: {
                caseNumber: {
                    type: "string",
                    description: "Sygnatura akt, np. 'I ACa 772/13'.",
                },
            },
            required: ["caseNumber"],
        },
    },
    {
        name: "saos_cite_check",
        annotations: READ_ONLY_ANNOTATIONS,
        description: "Citator 'czy wyrok zyje': dla podanej sygnatury szuka POZNIEJSZYCH orzeczen, " +
            "ktore ja cytuja (pelnotekstowo w SAOS), i skanuje ich uzasadnienia pod frazy " +
            "przelamania linii orzeczniczej (np. 'odstepuje od pogladu wyrazonego', " +
            "'nie podziela pogladu', 'traci moc uchwala', 'uchwala skladu siedmiu sedziow') " +
            "w oknie ~500 znakow wokol wystapienia sygnatury. " +
            "Werdykt: przelamanie_wykryte / uchwala_skladu_powiekszonego / nadal_cytowany / " +
            "brak_cytowan_w_saos. To heurystyka - kazde trafienie ma fragment tekstu do " +
            "recznej weryfikacji, a brak trafien NIE potwierdza aktualnosci orzeczenia. " +
            "Bledy: `missing_arg` (nieczytelna sygnatura), `invalid_court_type`, `upstream_error`.",
        inputSchema: {
            type: "object",
            properties: {
                caseNumber: {
                    type: "string",
                    description: "Sygnatura akt orzeczenia do sprawdzenia, np. 'III CZP 6/21'. " +
                        "Moze byc czescia zdania ('uchwala SN z 7.05.2021 r., III CZP 6/21').",
                },
                courtType: {
                    type: "string",
                    enum: ["COMMON", "SUPREME", "CONSTITUTIONAL_TRIBUNAL", "NATIONAL_APPEAL_CHAMBER"],
                    description: "Opcjonalnie: typ sadu orzeczenia badanego - sygnatury powtarzaja sie " +
                        "miedzy sadami, to doprecyzowuje ktore orzeczenie sprawdzamy.",
                },
                maxScan: {
                    type: "number",
                    description: "Ile cytujacych orzeczen przeskanowac w pelnym tekscie (1-20, domyslnie 8). " +
                        "Priorytet: SN > uchwaly > najnowsze.",
                    minimum: 1,
                    maximum: 20,
                },
                deepScan: {
                    type: "boolean",
                    description: "Czy pobierac pelne teksty cytujacych orzeczen (domyslnie true). " +
                        "false = tylko szybki skan snippetow z wyszukiwarki.",
                },
            },
            required: ["caseNumber"],
        },
    },
];
function errorResult(text, code) {
    return {
        content: [{ type: "text", text: `[${code}] ${text}` }],
        structuredContent: { error_code: code, fault: "caller", retryable: false },
        isError: true,
    };
}
const VALID_COURT_TYPES = new Set([
    "COMMON",
    "SUPREME",
    "CONSTITUTIONAL_TRIBUNAL",
    "NATIONAL_APPEAL_CHAMBER",
]);
const server = new index_js_1.Server({ name: "mcp-saos", version: "1.4.1" }, // keep in sync with package.json "version"
{ capabilities: { tools: {} }, instructions: INSTRUCTIONS });
server.setRequestHandler(types_js_1.ListToolsRequestSchema, async () => ({
    tools: TOOLS.map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
        annotations: t.annotations,
    })),
}));
// Claude Code (i niektore inne klienty MCP) pokazuja modelowi TYLKO structuredContent, gdy jest
// obecne - pelny tekst odpowiedzi (content[].text) wtedy ginie (zgloszone 2026-12-02: sklad zarzadu,
// tresc przepisu). Dlatego kazdy wynik z structuredContent dostaje w nim tez pole "text" z pelna trescia.
function zPelnymTekstem(wynik) {
    const r = wynik;
    const sc = r?.structuredContent;
    if (!sc || typeof sc !== "object" || Array.isArray(sc) || !Array.isArray(r.content))
        return wynik;
    const tekst = r.content.filter((c) => c?.type === "text" && typeof c.text === "string").map((c) => c.text).join("\n\n");
    if (!tekst)
        return wynik;
    const klucz = "text" in sc ? "tresc_pelna" : "text";
    r.structuredContent = { [klucz]: tekst, ...sc };
    return wynik;
}
{
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const zarejestruj = server.setRequestHandler.bind(server);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    server.setRequestHandler = (schema, handler) => zarejestruj(schema, schema === types_js_1.CallToolRequestSchema
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ? async (...a) => zPelnymTekstem(await handler(...a))
        : handler);
}
server.setRequestHandler(types_js_1.CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    const a = (args ?? {});
    try {
        switch (name) {
            case "search": {
                if (a.courtType && !VALID_COURT_TYPES.has(String(a.courtType))) {
                    return errorResult(`courtType '${a.courtType}' niedozwolony. Uzyj: ${[...VALID_COURT_TYPES].join(", ")}. NIE uzywaj ADMINISTRATIVE (sady admin nie sa w SAOS - uzyj mcp-nsa).`, "invalid_court_type");
                }
                const zrodla = [];
                const notice = (0, saos_meta_js_1.coverageNotice)(a.courtType, typeof a.dateFrom === "string" ? a.dateFrom : undefined);
                const raw = await saosSearch({
                    all: a.all,
                    caseNumber: a.caseNumber,
                    courtType: a.courtType,
                    judgeName: a.judgeName,
                    referencedRegulation: a.referencedRegulation,
                    legalBase: a.legalBase,
                    judgmentDateFrom: a.dateFrom,
                    judgmentDateTo: a.dateTo,
                    pageSize: a.pageSize,
                    pageNumber: a.pageNumber,
                }, zrodla);
                return {
                    content: [{ type: "text", text: formatSearchResults(raw, notice) }],
                    structuredContent: {
                        citations: buildSearchCitations(raw),
                        coverage_notice: notice,
                        provenance: provenance(zrodla, PROCESSING_SEARCH),
                    },
                };
            }
            case "get_judgment": {
                if (!a.id) {
                    return errorResult("parametr 'id' jest wymagany.", "missing_arg");
                }
                const zrodla = [];
                const raw = await saosGetJudgment(a.id, zrodla);
                if (!raw || (typeof raw === "object" && Object.keys(raw).length === 0)) {
                    return errorResult(`Orzeczenie ID ${a.id} nie znalezione w SAOS. Sprawdz ID przez 'search' / 'search_by_case' lub czy nie jest to sad administracyjny (WSA/NSA - uzyj mcp-nsa).`, "not_found");
                }
                const citation = buildJudgmentCitation(raw);
                return {
                    content: [{ type: "text", text: formatJudgment(raw) }],
                    structuredContent: {
                        citations: citation ? [citation] : [],
                        provenance: provenance(zrodla, PROCESSING_JUDGMENT),
                    },
                };
            }
            case "search_by_case": {
                if (!a.caseNumber) {
                    return errorResult("parametr 'caseNumber' jest wymagany.", "missing_arg");
                }
                const zrodla = [];
                const raw = await saosSearch({
                    caseNumber: a.caseNumber,
                    pageSize: PAGE_SIZE_DEFAULT,
                }, zrodla);
                return {
                    content: [{ type: "text", text: formatSearchResults(raw) }],
                    structuredContent: {
                        citations: buildSearchCitations(raw),
                        provenance: provenance(zrodla, PROCESSING_SEARCH),
                    },
                };
            }
            case "saos_cite_check": {
                if (!a.caseNumber) {
                    return errorResult("parametr 'caseNumber' jest wymagany.", "missing_arg");
                }
                return await runCiteCheck(a);
            }
            default:
                return errorResult(`Nieznane narzedzie: ${name}`, "missing_arg");
        }
    }
    catch (err) {
        // SaosError niesie kod z katalogu (przerwa techniczna, 404, 429, ...); kazdy inny
        // wyjatek to `internal_error` z wina tego serwera - nie "blad komunikacji, ponow".
        return (0, saos_http_js_1.bladJakoWynik)(err);
    }
});
// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
async function main() {
    const transport = new stdio_js_1.StdioServerTransport();
    await server.connect(transport);
    // Log to stderr only - stdout is reserved for MCP JSON-RPC protocol
    process.stderr.write("mcp-saos server started (stdio transport)\n");
}
main().catch((err) => {
    process.stderr.write(`Fatal error: ${err}\n`);
    process.exit(1);
});
//# sourceMappingURL=index.js.map