// Pokrycie SN/TK/KIO i etykiety rodzaju orzeczenia (1.4.0).
//
// Zgloszenia uzytkownika z testu na zywo:
//   5. SN: najnowsze trafienia z 2016, a dateFrom=2019 -> goly "Brak wynikow". Zmierzone na zywo
//      2026-12-01: SAOS ma SN tylko do 2016-06-22 (TK do 2015-12-09, KIO do 2018-09-06).
//      Odpowiedz ma to POWIEDZIEC (na poczatku) i wskazac sn.pl/orzecznictwo.
//   6. "Typ: REGULATION" przy orzeczeniu - SAOS sam tak klasyfikuje (zmierzone: IX U 1095/25,
//      id 556297, tresc "UZASADNIENIE ..."). Pokazujemy polska etykiete + kod SAOS i uwage,
//      bez zmiany danych.
// Run: npm run test:unit (wymaga npm run build)

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

import {
  coverageNotice,
  judgmentTypeLabel,
  judgmentTypeMismatch,
  COURT_COVERAGE,
} from "../dist/saos-meta.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

test("SN po 2016-06-22 -> beyond_coverage z linkiem do sn.pl", () => {
  const n = coverageNotice("SUPREME", "2019-01-01");
  assert.equal(n.beyond_coverage, true);
  assert.equal(n.saos_last_judgment_date, "2016-06-22");
  assert.equal(n.alternative_source, "https://www.sn.pl/orzecznictwo");
  assert.match(n.message, /^UWAGA POKRYCIE/);
  assert.match(n.message, /NIE oznacza braku orzecznictwa/);
});

test("SN w zasiegu / bez daty -> krotka uwaga, nie alarm", () => {
  const n = coverageNotice("SUPREME", "2015-01-01");
  assert.equal(n.beyond_coverage, false);
  assert.match(n.message, /konczy sie na 2016-06-22/);
  assert.equal(coverageNotice("SUPREME", undefined).beyond_coverage, false);
});

test("sady powszechne i brak courtType -> bez uwagi o pokryciu", () => {
  assert.equal(coverageNotice("COMMON", "2025-01-01"), null);
  assert.equal(coverageNotice(undefined, "2025-01-01"), null);
});

test("TK i KIO tez maja granice pokrycia", () => {
  assert.equal(coverageNotice("CONSTITUTIONAL_TRIBUNAL", "2020-01-01").beyond_coverage, true);
  assert.equal(coverageNotice("NATIONAL_APPEAL_CHAMBER", "2019-01-01").beyond_coverage, true);
  assert.equal(coverageNotice("NATIONAL_APPEAL_CHAMBER", "2018-01-01").beyond_coverage, false);
  assert.deepEqual(Object.keys(COURT_COVERAGE).sort(), ["CONSTITUTIONAL_TRIBUNAL", "NATIONAL_APPEAL_CHAMBER", "SUPREME"]);
});

test("etykiety rodzaju orzeczenia po polsku + kod SAOS", () => {
  assert.equal(judgmentTypeLabel("SENTENCE"), "wyrok (SAOS: SENTENCE)");
  assert.equal(judgmentTypeLabel("DECISION"), "postanowienie (SAOS: DECISION)");
  assert.equal(judgmentTypeLabel("RESOLUTION"), "uchwala (SAOS: RESOLUTION)");
  assert.equal(judgmentTypeLabel("REASONS"), "uzasadnienie (SAOS: REASONS)");
  assert.equal(judgmentTypeLabel("REGULATION"), "zarzadzenie (SAOS: REGULATION)");
  assert.equal(judgmentTypeLabel(undefined), "?");
  assert.equal(judgmentTypeLabel("NEW_KIND"), "NEW_KIND");
});

test("REGULATION z trescia 'UZASADNIENIE' -> uwaga; normalne publikacje bez uwagi", () => {
  assert.match(
    judgmentTypeMismatch("REGULATION", "Sygn. akt IX U 243/26 UZASADNIENIE Decyzją z 2 lutego 2026 r."),
    /SAOS klasyfikuje dokument jako zarzadzenie \(REGULATION\)/
  );
  assert.equal(judgmentTypeMismatch("REGULATION", "ZARZĄDZENIE Przewodniczący zarządza ..."), null);
  assert.equal(judgmentTypeMismatch("SENTENCE", "Sygnatura akt II C 2417/24 WYROK W IMIENIU RZECZYPOSPOLITEJ"), null);
  assert.equal(judgmentTypeMismatch("SENTENCE", "Sygn. akt I C 1/20 UZASADNIENIE wyroku"), null);
  assert.equal(judgmentTypeMismatch("REASONS", "WYROK W IMIENIU ... UZASADNIENIE"), null);
  assert.match(judgmentTypeMismatch("SENTENCE", "Sygn. akt V GC 1/20 POSTANOWIENIE Sąd ..."), /postanowienie/);
});

// --- przez protokol MCP -------------------------------------------------------------------

async function zAtrapa(odpowiedz, fn) {
  const zapytania = [];
  const s = http.createServer((req, res) => {
    zapytania.push(req.url);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(odpowiedz));
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const t = new StdioClientTransport({
    command: process.execPath,
    args: [join(ROOT, "dist", "index.js")],
    env: { ...process.env, SAOS_BASE_URL: `http://127.0.0.1:${s.address().port}/api` },
    stderr: "ignore",
  });
  const c = new Client({ name: "saos-meta", version: "1" });
  await c.connect(t);
  try {
    return await fn(c, zapytania);
  } finally {
    await c.close();
    s.close();
  }
}

test("search SUPREME od 2019 -> ostrzezenie NA POCZATKU + coverage_notice; parametry do SAOS poprawne", async () => {
  await zAtrapa({ items: [], info: { totalResults: 0 } }, async (c, zapytania) => {
    const r = await c.callTool({
      name: "search",
      arguments: { all: "umowa", courtType: "SUPREME", dateFrom: "2019-01-01" },
    });
    assert.notEqual(r.isError, true);
    assert.match(r.content[0].text, /^UWAGA POKRYCIE: SAOS zawiera orzeczenia Sadu Najwyzszego/);
    assert.match(r.content[0].text, /https:\/\/www\.sn\.pl\/orzecznictwo/);
    assert.equal(r.structuredContent.coverage_notice.beyond_coverage, true);
    const q = new URL(zapytania[0], "http://x").searchParams;
    assert.equal(q.get("courtType"), "SUPREME");
    assert.equal(q.get("judgmentDateFrom"), "2019-01-01");
    assert.equal(q.get("all"), "umowa");
  });
});

test("search COMMON -> bez ostrzezenia; Typ po polsku i uwaga przy REGULATION", async () => {
  const odp = {
    items: [
      { id: 1, courtType: "COMMON", courtCases: [{ caseNumber: "IX U 1095/25" }], judgmentType: "REGULATION", judgmentDate: "2026-11-26", textContent: "<p>UZASADNIENIE Orzeczeniem z 13 października 2025 r.</p>" },
      { id: 2, courtType: "COMMON", courtCases: [{ caseNumber: "V GC 1/25" }], judgmentType: "SENTENCE", judgmentDate: "2026-11-20", textContent: "<p>WYROK W IMIENIU RZECZYPOSPOLITEJ POLSKIEJ</p>" },
    ],
    info: { totalResults: 2 },
  };
  await zAtrapa(odp, async (c) => {
    const r = await c.callTool({ name: "search", arguments: { courtType: "COMMON", dateFrom: "2026-01-01" } });
    const t = r.content[0].text;
    assert.doesNotMatch(t, /POKRYCIE/);
    assert.equal(r.structuredContent.coverage_notice, null);
    assert.match(t, /Typ: zarzadzenie \(SAOS: REGULATION\)/);
    assert.match(t, /Uwaga: tresc zaczyna sie od "uzasadnienie"/);
    assert.match(t, /Typ: wyrok \(SAOS: SENTENCE\)/);
    const [c1, c2] = r.structuredContent.citations;
    assert.equal(c1.judgment_type, "REGULATION", "dane zrodla bez zmian");
    assert.equal(c1.judgment_type_pl, "zarzadzenie");
    assert.equal(c2.judgment_type_pl, "wyrok");
  });
});
