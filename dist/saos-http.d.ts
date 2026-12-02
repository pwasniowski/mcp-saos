/**
 * HTTP do API SAOS + jeden katalog bledow zrodla (kanon MCP 6b/6c).
 *
 * Osobny modul, zeby testy (test/saos-http.test.mjs) mogly go importowac bez startu
 * serwera MCP na stdio.
 */
/** Czyja wina: caller (pytanie), upstream (SAOS), network (siec), server (ten serwer). */
export type Fault = "caller" | "upstream" | "network" | "server";
export type SaosErrorCode = "not_found" | "rate_limited" | "forbidden" | "upstream_unavailable" | "upstream_maintenance" | "upstream_shape" | "upstream_error" | "internal_error";
/** Jedna tabela: kod -> wina, czy ponawiac, co zrobic. Drift test pilnuje jej w obie strony. */
export declare const KODY: Record<SaosErrorCode, {
    fault: Fault;
    retryable: boolean;
    coZrobic: string;
}>;
/**
 * Wyjatek z narzedzia -> wynik MCP z kodem, wina i ponawialnoscia.
 * Wyjatek spoza SAOS (TypeError w formatterze itp.) to `internal_error` z wina `server` -
 * do 2026-10-13 kazdy taki blad szedl jako "Blad komunikacji z API SAOS, sprobuj ponownie".
 */
export declare function bladJakoWynik(err: unknown): {
    content: {
        type: "text";
        text: string;
    }[];
    structuredContent: Record<string, unknown>;
    isError: boolean;
};
/**
 * Klasyfikacja odpowiedzi SAOS. Czysta funkcja: status + typ + cialo -> JSON albo SaosError.
 * Typ zawartosci sprawdzamy ZANIM sparsujemy - inaczej strona HTML/200 konczy jako blad parsera.
 */
export declare function klasyfikuj(url: string, status: number, contentType: string, body: string, retryAfter?: string): unknown;
export declare class SaosError extends Error {
    readonly code: SaosErrorCode;
    readonly fault: Fault;
    readonly retryable: boolean;
    readonly status?: number;
    readonly retryAfterS?: number;
    constructor(code: SaosErrorCode, message: string, opts?: {
        status?: number;
        retryAfterS?: number;
        fault?: Fault;
    });
}
/** GET JSON z SAOS; kazda awaria wychodzi jako SaosError z kodem z KODY. */
export declare function fetchJson(urlStr: string, timeoutMs?: number): Promise<unknown>;
//# sourceMappingURL=saos-http.d.ts.map