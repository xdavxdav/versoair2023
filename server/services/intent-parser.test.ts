import test from "node:test";
import assert from "node:assert/strict";

import { parseUserIntentSync } from "./intent-parser.ts";

test("honors selected Google Translate language over raw query text", () => {
  assert.equal(
    parseUserIntentSync("je cherche un magasin de vetement a Windsor", "en")
      .language,
    "en",
  );

  assert.equal(
    parseUserIntentSync("i need a bike shop in Toronto", "fr").language,
    "fr",
  );

  assert.equal(
    parseUserIntentSync("magasin de vêtement à Windsor", "fr").language,
    "fr",
  );
});

test("matches broken sink in French even with typo (lavabot)", () => {
  const res = parseUserIntentSync("je viens de casser mon lavabot", "fr");
  assert.equal(res.sector, "batiment");
  assert.ok(res.urgency >= 8, `expected high urgency, got ${res.urgency}`);
});

test("matches roofing request in French", () => {
  const res = parseUserIntentSync(
    "je cherche quelqun pour refaire ma toiture",
    "fr",
  );
  assert.equal(res.sector, "batiment");
});

test("matches tailor / couturier in French", () => {
  const res = parseUserIntentSync(
    "jaimerai converser avec un couturier",
    "fr",
  );
  assert.equal(res.sector, "commerce");
});

test("matches urgent English plumbing with city", () => {
  const res = parseUserIntentSync("urgent plumber in Toronto", "en");
  assert.equal(res.sector, "batiment");
  assert.equal(res.location, "Toronto");
  assert.equal(res.countryCode, "CA");
});
