import test from "node:test";
import assert from "node:assert/strict";
import { companyWords, companyMatch, companyKey, groupNames } from "../src/company.js";

test("company words drop legal suffixes and joining words", () => {
  assert.deepEqual(companyWords("Tesco Stores Limited"), ["tesco", "stores"]);
  assert.deepEqual(companyWords("Marks & Spencer plc"), ["marks", "spencer"]);
  assert.deepEqual(companyWords("Sainsbury's Supermarkets Ltd"), ["sainsbury", "supermarkets"]);
  assert.deepEqual(companyWords("T/a Home Bargains"), ["home", "bargains"]);
  assert.deepEqual(companyWords("Ltd"), []);
});

test("company match: every word, last one as a prefix while typing", () => {
  assert.equal(companyMatch("Tesco Stores Ltd"), '"tesco"* AND "store"*');
  assert.equal(companyMatch("Sainsburys"), '"sainsbury"*');
  assert.equal(companyMatch("BT plc"), '"bt"');
  assert.equal(companyMatch("tesc", { prefix: true }), '"tesc"*');
  assert.equal(companyMatch("the ltd"), null);
});

test("name variants group as one employer, shown with the commonest spelling", () => {
  assert.equal(companyKey("Tesco Stores Limited"), companyKey("Tesco Stores Ltd and Others"));
  assert.equal(companyKey("The Football Association"), "football association");
  assert.equal(companyKey("Sainsbury’s Supermarkets Ltd"), companyKey("Sainsburys Supermarket Ltd"));
  const g = groupNames(["Tesco Stores Ltd", "Tesco Stores Ltd", "Tesco Stores Limited", "Tesco Stores Ltd and others", "Tesco plc"]);
  assert.deepEqual(g, [{ name: "Tesco Stores Ltd", count: 4 }, { name: "Tesco plc", count: 1 }]);
});
