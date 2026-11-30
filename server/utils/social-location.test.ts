import assert from "node:assert/strict";
import test from "node:test";

import {
  parseLocationScope,
  resolveLocation,
  scopeLevel,
  widenScope,
} from "./social-location";

test("parseLocationScope keeps only valid ids and upper-cases the country", () => {
  assert.deepEqual(
    parseLocationScope({ countryCode: "ci", cityId: "12", neighbourhoodId: "x" }),
    { countryCode: "CI", cityId: 12 },
  );
  assert.deepEqual(parseLocationScope({ countryCode: "CIV", cityId: "-3" }), {});
});

test("widenScope falls back neighbourhood -> city -> country -> global", () => {
  const full = { countryCode: "CA", cityId: 4, neighbourhoodId: 9 };
  assert.equal(scopeLevel(full), "neighbourhood");
  const city = widenScope(full);
  assert.deepEqual(city, { countryCode: "CA", cityId: 4 });
  const country = widenScope(city);
  assert.deepEqual(country, { countryCode: "CA" });
  assert.deepEqual(widenScope(country), {});
});

test("resolveLocation derives the wider levels from the neighbourhood", async () => {
  const query = async (_text: string, values?: unknown[]) => ({
    rows:
      values?.[0] === 9
        ? [{ neighbourhood_id: 9, city_id: 4, country_code: "CA" }]
        : [],
  });
  assert.deepEqual(
    await resolveLocation(query, { neighbourhoodId: 9, cityId: 77, countryCode: "CI" }),
    { neighbourhoodId: 9, cityId: 4, countryCode: "CA" },
  );
  assert.equal(await resolveLocation(query, { neighbourhoodId: 10 }), null);
  assert.equal(await resolveLocation(query, {}), null);
});
