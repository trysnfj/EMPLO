import { test } from "node:test";
import assert from "node:assert/strict";
import { extractFacts, outcomeAndAward, OUTCOME, respondentType } from "../src/extract.js";

const judgment = (body) => `Case No: 1234567/2025
EMPLOYMENT TRIBUNALS
Claimant: Ms A Smith
Respondent: Acme Ltd
Heard at: Leeds
Representation
For the Claimant: Mr B Jones, counsel
For the Respondent: Ms C Brown, solicitor
JUDGMENT
${body}
REASONS
1. The claimant brought claims.`;

test("a claim that succeeds with a total award", () => {
  const f = extractFacts(judgment(`1. The claim of unfair dismissal is well founded and succeeds.
2. The respondent is ordered to pay the claimant a basic award of £3,000 and a compensatory award of £7,000, a total of £10,000.`), { respondent: "Acme Ltd" });
  assert.equal(f.outcome, OUTCOME.won);
  assert.equal(f.award, 10000);
  assert.equal(f.claimant_rep, 1);
  assert.equal(f.respondent_rep, 1);
});

test("one complaint struck out and another upheld is partly won (with s. abbreviations)", () => {
  const f = extractFacts(judgment(`The complaint of victimisation is struck out, on the grounds that the Employment Tribunal has no jurisdiction.
1. The Claimant was the victim of direct discrimination under s. 13 of the Equality Act in that he was not shortlisted.
2. The Respondent shall pay compensation to the Claimant in the agreed sum of £10,000 inclusive of interest.`), { respondent: "Ministry of Defence" });
  assert.equal(f.outcome, OUTCOME.partial);
  assert.equal(f.award, 10000);
});

test("claims that fail are lost, and 'not unfairly dismissed' is not a win", () => {
  const f = extractFacts(judgment("The claimant was not unfairly dismissed. The claim of disability discrimination is not well-founded and is dismissed."), {});
  assert.equal(f.outcome, OUTCOME.lost);
  assert.equal(f.award, null);
});

test("withdrawn and struck-out claims", () => {
  assert.equal(extractFacts(judgment("The claim is dismissed upon withdrawal by the claimant."), {}).outcome, OUTCOME.withdrawn);
  assert.equal(extractFacts(judgment("The claim is struck out because it has not been actively pursued."), {}).outcome, OUTCOME.struck);
});

test("a refused interim relief application has no outcome", () => {
  assert.equal(extractFacts(judgment("The application for interim relief is refused."), {}).outcome, OUTCOME.unknown);
});

test("respondent types", () => {
  assert.equal(respondentType("Leeds City Council"), 2);
  assert.equal(respondentType("Acme Ltd"), 1);
});

test("amounts: malformed figures and table row numbers are not read as awards", () => {
  const typo = outcomeAndAward(["The Judgment of the Employment Tribunal is that the respondent is ordered to pay the claimant the sum of £1,1541 in respect of annual leave accrued but not taken."]);
  assert.notEqual(typo.award, 1);
  const table = outcomeAndAward(["The claimant succeeded in claims for age and disability discrimination. The respondent is ordered to pay the following amounts to the claimant: loss £ 1 One week's loss of pay. The amount was agreed by the parties. £245.99"]);
  assert.notEqual(table.award, 1);
  const plain = outcomeAndAward(["The claim of unfair dismissal is well founded. The respondent is ordered to pay the claimant £1,250.50 and £ 12,000."]);
  assert.equal(plain.award, 13251);
});
