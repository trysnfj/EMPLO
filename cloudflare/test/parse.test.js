import { test } from "node:test";
import assert from "node:assert/strict";
import { slugId, parseTitle, parseJudge, makeExcerpt } from "../src/parse.js";
import { ftsQuery } from "../src/query.js";

test("slugId is stable, positive and fits a JS safe integer", () => {
  const a = slugId("j-crampton-v-dobson-building-contractors-ltd-6006599-slash-2025");
  assert.equal(a, slugId("j-crampton-v-dobson-building-contractors-ltd-6006599-slash-2025"));
  assert.ok(a > 0 && Number.isSafeInteger(a));
  assert.notEqual(a, slugId("j-crampton-v-dobson-building-contractors-ltd-6006599-slash-2024"));
});

test("parseTitle splits parties and case numbers", () => {
  assert.deepEqual(parseTitle("J Crampton v Dobson Building Contractors Ltd: 6006599/2025"),
    { claimant: "J Crampton", respondent: "Dobson Building Contractors Ltd", caseNumbers: ["6006599/2025"] });
  assert.deepEqual(parseTitle("Mrs B v X Ltd and Y Ltd: 2400001/2023 and 2400002/2023").caseNumbers,
    ["2400001/2023", "2400002/2023"]);
});

test("parseJudge handles initials, stops at titles and line ends", () => {
  assert.equal(parseJudge("Employment Judge B Campbell Ms N Smith"), "B Campbell");
  assert.equal(parseJudge("Approved by:\nEmployment Judge James\nNorth East Region"), "James");
  assert.equal(parseJudge("Employment Judge KJ Palmer"), "KJ Palmer");
  assert.equal(parseJudge("Employment Judge B"), null);
  assert.equal(parseJudge("no judge"), null);
});

test("makeExcerpt starts at the judgment", () => {
  const e = makeExcerpt("Case Number: 1/2024\nClaimant: A\nJUDGMENT\nThe claim succeeds.");
  assert.ok(e.startsWith("…JUDGMENT The claim succeeds."));
});

test("ftsQuery builds safe FTS5 expressions", () => {
  assert.equal(ftsQuery("unfair dismissal"), '{title body} : ("unfair" AND "dismissal")');
  assert.equal(ftsQuery('"selection pool" -redundancy'), '{title body} : ("selection pool") NOT {title body} : "redundancy"');
  assert.equal(ftsQuery('-"time limits" claim'), '{title body} : ("claim") NOT {title body} : "time limits"');
  assert.equal(ftsQuery('O\'Brien AND OR NEAR('), '{title body} : ("o\'brien" AND "and" AND "or" AND "near")');
  assert.equal(ftsQuery('-only'), null);
  assert.equal(ftsQuery('"'), null);
});
