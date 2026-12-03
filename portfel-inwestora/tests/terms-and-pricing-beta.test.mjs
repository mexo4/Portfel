import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const { resolveLegalDocument } = await import("../src/lib/legal-documents.ts");

// 3.12.2026: terms for the free beta, the legal pages and the price list in the public frame.
const source = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("the terms cover what a service provided electronically must say, and wait for the operator's data", () => {
  const { document, status } = resolveLegalDocument("terms");
  assert.equal(status, "draft", "published as a project until the operator's data is filled in and approved");
  const headings = document.sections.map((section) => section.heading);
  assert.equal(headings.length, 17);
  headings.forEach((heading, index) => assert.ok(heading.startsWith(`§ ${index + 1}.`), heading));
  const text = document.sections.flatMap((section) => section.paragraphs).join("\n");
  for (const required of [
    "art. 8 ustawy z dnia 18 lipca 2002 r. o świadczeniu usług drogą elektroniczną",
    "Wymagania techniczne",
    "treści o charakterze bezprawnym",
    "Darmowa beta",
    "co najmniej 30 dni wcześniej",
    "w terminie 14 dni od jej otrzymania",
    "odstąpić od umowy w terminie 14 dni",
    "Nie są rekomendacją inwestycyjną",
    "osobistego, niekomercyjnego użytku",
    "Nie składa zleceń",
  ]) assert.ok(text.includes(required) || headings.some((heading) => heading.includes(required)), required);
  assert.ok(text.includes("DO UZUPEŁNIENIA: imię i nazwisko albo nazwa firmy"), "the operator's data is left to fill in, not invented");
});

test("the legal pages, the price list and the sign-up use the public frame and say the beta is free", async () => {
  const legal = await source("src/components/PublicLegalPage.tsx");
  assert.match(legal, /import frame from "\.\/PublicToolShell\.module\.css";/);
  assert.doesNotMatch(legal, /marketing-shell/);
  const pricing = await source("src/app/pricing/page.tsx");
  assert.doesNotMatch(pricing, /Portfel Inwestora|Monetyzacja|marketing-shell/);
  const plans = await source("src/components/PricingPlans.tsx");
  assert.match(plans, /Darmowa beta/);
  assert.match(plans, /Te plany nie są jeszcze w sprzedaży/);
  const auth = await source("src/components/AuthCard.tsx");
  assert.match(auth, /Zakładając konto, akceptujesz <Link href="\/terms"/);
});
