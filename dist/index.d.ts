#!/usr/bin/env node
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
export declare function zPelnymTekstem<T>(wynik: T): T;
//# sourceMappingURL=index.d.ts.map