"use strict";
/**
 * HTTP do API SAOS + jeden katalog bledow zrodla (kanon MCP 6b/6c).
 *
 * Osobny modul, zeby testy (test/saos-http.test.mjs) mogly go importowac bez startu
 * serwera MCP na stdio.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SaosError = exports.KODY = void 0;
exports.bladJakoWynik = bladJakoWynik;
exports.klasyfikuj = klasyfikuj;
exports.fetchJson = fetchJson;
const node_https_1 = __importDefault(require("node:https"));
const node_http_1 = __importDefault(require("node:http"));
const node_url_1 = require("node:url");
const USER_AGENT = "MateMatic-MCP-SAOS/1.0 (+https://matematic.co)";
/** Jedna tabela: kod -> wina, czy ponawiac, co zrobic. Drift test pilnuje jej w obie strony. */
exports.KODY = {
    not_found: {
        fault: "caller",
        retryable: false,
        coZrobic: "Sprawdz ID przez `search` / `search_by_case`; sady administracyjne (WSA/NSA) sa w mcp-nsa.",
    },
    rate_limited: {
        fault: "upstream",
        retryable: true,
        coZrobic: "Odczekaj retry_after_s i ponow raz; nie ponawiaj w petli.",
    },
    forbidden: {
        fault: "upstream",
        retryable: false,
        coZrobic: "SAOS odmowil dostepu. Nie ponawiaj i nie obchodz zabezpieczen; zglos czlowiekowi.",
    },
    upstream_unavailable: {
        fault: "upstream",
        retryable: true,
        coZrobic: "SAOS chwilowo nie odpowiada; ponow raz pozniej, potem powiedz uzytkownikowi o awarii.",
    },
    upstream_maintenance: {
        fault: "upstream",
        retryable: false,
        coZrobic: "SAOS ma przerwe techniczna (zwykle godziny). Powiedz o tym uzytkownikowi zamiast ponawiac; " +
            "to NIE jest brak orzeczen.",
    },
    upstream_shape: {
        fault: "upstream",
        retryable: false,
        coZrobic: "SAOS oddal cos innego niz JSON (strona bledu, captcha, zmiana kontraktu). To NIE jest brak " +
            "wynikow; powiedz uzytkownikowi o awarii zrodla.",
    },
    upstream_error: {
        fault: "upstream",
        retryable: false,
        coZrobic: "Nieoczekiwana odpowiedz SAOS; powiedz uzytkownikowi o awarii zamiast zgadywac wynik.",
    },
    internal_error: {
        fault: "server",
        retryable: false,
        coZrobic: "Blad tego serwera MCP, nie SAOS. Nie ponawiaj; zglos blad konektora.",
    },
};
/**
 * Wyjatek z narzedzia -> wynik MCP z kodem, wina i ponawialnoscia.
 * Wyjatek spoza SAOS (TypeError w formatterze itp.) to `internal_error` z wina `server` -
 * do 2026-10-13 kazdy taki blad szedl jako "Blad komunikacji z API SAOS, sprobuj ponownie".
 */
function bladJakoWynik(err) {
    const e = err instanceof SaosError
        ? err
        : new SaosError("internal_error", `Blad wewnetrzny konektora: ${err instanceof Error ? err.message : String(err)}`);
    const szczegoly = [`fault=${e.fault}`, `retryable=${e.retryable}`];
    if (e.retryAfterS !== undefined)
        szczegoly.push(`retry_after_s=${e.retryAfterS}`);
    if (e.status !== undefined)
        szczegoly.push(`status=${e.status}`);
    const structured = {
        error_code: e.code,
        fault: e.fault,
        retryable: e.retryable,
    };
    if (e.retryAfterS !== undefined)
        structured.retry_after_s = e.retryAfterS;
    if (e.status !== undefined)
        structured.status = e.status;
    return {
        content: [
            {
                type: "text",
                text: `[${e.code}] ${e.message} (${szczegoly.join(", ")}). Co zrobic: ${exports.KODY[e.code].coZrobic}`,
            },
        ],
        structuredContent: structured,
        isError: true,
    };
}
const SUFIT_RETRY_AFTER_S = 30;
// Strona przerwy SAOS przychodzi jako 200 + text/html (wzorzec PawelHaracz `src/saos/client.ts:86-97`).
const PRZERWA = /przerwa techniczna|maintenance/i;
/**
 * Klasyfikacja odpowiedzi SAOS. Czysta funkcja: status + typ + cialo -> JSON albo SaosError.
 * Typ zawartosci sprawdzamy ZANIM sparsujemy - inaczej strona HTML/200 konczy jako blad parsera.
 */
function klasyfikuj(url, status, contentType, body, retryAfter) {
    if (status === 404) {
        throw new SaosError("not_found", `SAOS nie ma takiego zasobu (404): ${url}`, { status });
    }
    if (status === 401 || status === 403) {
        throw new SaosError("forbidden", `SAOS odmowil dostepu (${status}): ${url}`, { status });
    }
    if (status === 429) {
        const ra = /^\d+$/.test((retryAfter ?? "").trim())
            ? Math.min(Number(retryAfter), SUFIT_RETRY_AFTER_S)
            : undefined;
        throw new SaosError("rate_limited", `SAOS ogranicza liczbe zapytan (429): ${url}`, {
            status,
            retryAfterS: ra,
        });
    }
    if (status >= 500) {
        throw new SaosError("upstream_unavailable", `SAOS odpowiedzial ${status}: ${url}`, { status });
    }
    if (status < 200 || status >= 300) {
        throw new SaosError("upstream_error", `SAOS odpowiedzial ${status}: ${url}`, { status });
    }
    if (!contentType.toLowerCase().includes("json")) {
        if (PRZERWA.test(body)) {
            throw new SaosError("upstream_maintenance", `SAOS ma przerwe techniczna - zamiast danych oddal strone HTML (${status}): ${url}`, { status });
        }
        throw new SaosError("upstream_shape", `SAOS oddal ${contentType || "nieznany typ"} zamiast JSON (${status}): ${url}`, { status });
    }
    try {
        return JSON.parse(body);
    }
    catch {
        // Poprawny naglowek, zepsute cialo - awaria zrodla, nie naszego kodu.
        throw new SaosError("upstream_shape", `SAOS oddal uszkodzony JSON: ${url}`, { status });
    }
}
class SaosError extends Error {
    code;
    fault;
    retryable;
    status;
    retryAfterS;
    constructor(code, message, opts = {}) {
        super(message);
        this.name = "SaosError";
        this.code = code;
        this.fault = opts.fault ?? exports.KODY[code].fault;
        this.retryable = exports.KODY[code].retryable;
        this.status = opts.status;
        this.retryAfterS = opts.retryAfterS;
    }
}
exports.SaosError = SaosError;
/** GET JSON z SAOS; kazda awaria wychodzi jako SaosError z kodem z KODY. */
function fetchJson(urlStr, timeoutMs = 40000) {
    return new Promise((resolve, reject) => {
        const parsedUrl = new node_url_1.URL(urlStr);
        const transport = parsedUrl.protocol === "https:" ? node_https_1.default : node_http_1.default;
        const options = {
            hostname: parsedUrl.hostname,
            port: parsedUrl.port || (parsedUrl.protocol === "https:" ? 443 : 80),
            path: parsedUrl.pathname + parsedUrl.search,
            headers: {
                "User-Agent": USER_AGENT,
                Accept: "application/json",
            },
            timeout: timeoutMs,
        };
        const req = transport.get(options, (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
                const body = Buffer.concat(chunks).toString("utf-8");
                try {
                    resolve(klasyfikuj(urlStr, res.statusCode ?? 0, String(res.headers["content-type"] ?? ""), body, res.headers["retry-after"]));
                }
                catch (e) {
                    reject(e);
                }
            });
        });
        let przekroczony = false;
        req.on("timeout", () => {
            przekroczony = true;
            req.destroy();
            reject(new SaosError("upstream_unavailable", `SAOS nie odpowiedzial w ${timeoutMs / 1000} s: ${urlStr}`, { fault: "network" }));
        });
        req.on("error", (err) => {
            if (przekroczony)
                return; // destroy() po timeoucie - blad juz zgloszony
            reject(new SaosError("upstream_unavailable", `Blad sieci (${err.message}): ${urlStr}`, {
                fault: "network",
            }));
        });
    });
}
//# sourceMappingURL=saos-http.js.map