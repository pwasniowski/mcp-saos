interface CourtCoverage {
    label: string;
    lastDate: string;
    alt: string;
}
export declare const COURT_COVERAGE: Record<string, CourtCoverage>;
export interface CoverageNotice {
    court_type: string;
    saos_last_judgment_date: string;
    beyond_coverage: boolean;
    alternative_source: string;
    measured_at: string;
    message: string;
}
/** Ostrzezenie o pokryciu dla courtType z archiwalnym zasobem w SAOS (SN/TK/KIO). */
export declare function coverageNotice(courtType: string | undefined, dateFrom: string | undefined): CoverageNotice | null;
export declare const JUDGMENT_TYPE_PL: Record<string, string>;
export declare function judgmentTypeLabel(code: string | undefined): string;
/**
 * Uwaga, gdy naglowek tresci wskazuje inny rodzaj niz judgmentType z SAOS
 * (np. REGULATION, a tresc zaczyna sie od "UZASADNIENIE"). Nie zmienia danych.
 */
export declare function judgmentTypeMismatch(code: string | undefined, plainText: string): string | null;
export {};
//# sourceMappingURL=saos-meta.d.ts.map