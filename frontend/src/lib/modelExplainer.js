// Plain-English explanation of the forecast models, filled in with the numbers of the model trained in the
// browser. Shared by the dashboard ("How the forecast works") and the downloadable report.
//
// Returns sections: [{ title, paras: [string | { formula }], bullets?: [string] }]. Text is kept to
// characters the PDF's standard fonts can print (no minus sign, "≥" and so on).

import { RESPONDENT_TYPES, featureLabel, gbp, pct } from "@/lib/insights";

const nf = new Intl.NumberFormat("en-GB");
const lower = (t) => (/^[A-Z]{2}/.test(t) ? t : t.toLowerCase()); // "NHS & health" keeps its capitals
const n2 = (v) => (v >= 0 ? "+" : "-") + Math.abs(v).toFixed(2);

export function explainModel(model, categoryLabel, scenario) {
  if (!model || !model.ready) return [];
  const ev = model.evaluation;
  const label = (name) => featureLabel(name, categoryLabel);
  const odds = model.odds.filter((o) => Number.isFinite(o.or));
  const up = [...odds].sort((a, b) => b.beta - a.beta).slice(0, 3);
  const down = [...odds].sort((a, b) => a.beta - b.beta).slice(0, 3);
  const cats = model.space.cats.length;
  const sections = [];

  sections.push({
    title: "What it predicts",
    paras: [
      `The chance that a claimant wins at least part of their claim, if the tribunal decides it. The model learns from ${nf.format(model.total)} published decisions that ended in a win, a partial win or a loss; ${pct(model.baseRate)} of them were won at least in part.`,
      "Claims that were withdrawn, settled or struck out are left out of the training data, because the tribunal did not decide them on their merits. The forecast therefore answers: if this claim reaches a decision, how likely is the claimant to succeed?",
    ],
  });

  sections.push({
    title: "What it looks at",
    paras: ["Only facts known before a hearing, each recorded as 1 (applies) or 0 (does not apply):"],
    bullets: [
      `Claim types: one input for each of the ${cats} most common GOV.UK claim types, and one for any other type.`,
      "Jurisdiction: Scotland, compared with England & Wales.",
      "Representation: whether the claimant had a representative (or it is unknown), and whether the respondent was unrepresented, absent or unknown.",
      `Type of employer: ${RESPONDENT_TYPES.slice(1).map(lower).join(", ")}, compared with other employers.`,
      "Whether the claim has more than one claim type.",
      "Not the year of the decision, deliberately. The decisions analysed are spread unevenly across years, and a year input learned trends that were not real: carried forward to recent years, it inflated every forecast. Success rates have changed little over time, so the model treats all years alike, and years are used only to test it on decisions it has not seen.",
    ],
  });

  const calc = {
    title: "How a forecast is calculated",
    paras: [
      "Logistic regression gives every input a weight. To forecast, the weights of the inputs that apply are added to a starting weight (the intercept) to make a score, and the score is turned into a chance:",
      { formula: "score   z = b0 + b1 x1 + b2 x2 + ... + bk xk\nchance  p = 1 / (1 + e^(-z))" },
    ],
  };
  calc.paras.push("The logistic function turns any score into a probability between 0 and 1: a score of 0 is 50%, positive scores are above 50% and negative scores below. Because the score is a sum, each input moves the forecast by the same amount on this scale whatever else applies (no interactions between inputs are modelled).");
  if (scenario && scenario.out) {
    const b0 = model.beta[0];
    const parts = scenario.out.contrib.map((c) => `${label(c.name)} ${n2(c.value)}`);
    const z = b0 + scenario.out.contrib.reduce((s, c) => s + c.value, 0);
    calc.paras.push(`Worked example (the claim described on the dashboard: ${scenario.description}). Intercept ${n2(b0)}${parts.length ? `; ${parts.join("; ")}` : ""}. Score z = ${n2(z)}, so p = 1 / (1 + e^(${(-z).toFixed(2)})) = ${pct(scenario.out.p)}.`);
  }
  sections.push(calc);

  sections.push({
    title: "Reading the weights as odds ratios",
    paras: [
      "Odds are the chance of winning divided by the chance of losing: 50% is odds of 1, 75% is odds of 3. Raising e to the power of a weight gives an odds ratio: how much that input multiplies the odds, with the other inputs held the same. An odds ratio above 1 makes success more likely; below 1, less likely.",
      `In the current model the inputs that raise the odds most are ${up.map((o) => `${label(o.name)} (x${o.or.toFixed(2)})`).join(", ")}; those that lower them most are ${down.map((o) => `${label(o.name)} (x${o.or.toFixed(2)})`).join(", ")}.`,
      "These are associations in published decisions, not causes. Representation, for example, may go with stronger cases rather than make them stronger.",
    ],
  });

  sections.push({
    title: "How it is fitted",
    paras: [
      "The weights are chosen by maximum likelihood: the values that make the outcomes actually seen in past decisions most probable. Decisions with identical inputs are grouped (for example, 120 decisions with 70 wins) so the fit is fast enough to run in your browser.",
      "The fit uses Newton's method, which improves the weights step by step using the slope and curvature of the likelihood (12 steps). A small penalty on large weights (L2 or ridge regularisation, strength 1) pulls weights for rarely seen inputs towards zero, so a claim type with a handful of decisions cannot get an extreme effect by chance.",
    ],
  });

  if (ev) {
    sections.push({
      title: "How well it works",
      paras: [
        `To test it honestly the model is trained again on decisions before ${ev.testYears[0]} only, then asked to forecast the ${nf.format(ev.testN)} decisions from ${ev.testYears.join(" and ")}, which it has not seen. The published model is then trained on all years.`,
      ],
      bullets: [
        `AUC ${ev.auc.toFixed(2)}: the chance that a randomly chosen successful claim gets a higher forecast than a randomly chosen unsuccessful one. 0.5 is a coin toss and 1 is perfect; 0.6 to 0.7 is a modest but real signal.`,
        `Accuracy ${pct(ev.accuracy)}, against ${pct(ev.baselineAccuracy)} for always predicting the more common result.`,
        `Brier score ${ev.brier.toFixed(3)}, against ${ev.brierBaseline.toFixed(3)} for always forecasting the average rate (the mean squared error of the probabilities; lower is better).`,
        "Calibration: test decisions are grouped by forecast, and each group's forecast is compared with how often those claims actually succeeded. Points near the diagonal mean a forecast of 60% really does come true about 60% of the time.",
      ],
    });
  }

  if (model.award) {
    sections.push({
      title: "The award estimate",
      paras: [
        `A second model, fitted on the ${nf.format(model.award.n)} decisions where an award was found, uses the same inputs to predict the size of the award. Awards are placed on a scale of bands that widen as amounts grow (£0 to £500, £500 to £1,000, and so on up to £1m), which works like a logarithmic scale: doubling an award moves it a similar distance whether it is £2,000 or £20,000.`,
        `It is a weighted linear (ridge) regression on that scale. The typical award is the prediction turned back into pounds; the usual range is one standard deviation of past awards either side of it (about two in three similar awards fall inside).${scenario?.out?.award ? ` For the example claim: typical ${gbp(scenario.out.award.typical)}, range ${gbp(scenario.out.award.low)} to ${gbp(scenario.out.award.high)}.` : ""}`,
      ],
    });
  }

  sections.push({
    title: "Limits",
    bullets: [
      "It knows nothing about the facts, evidence, witnesses or law of a particular case, which decide real cases.",
      "It only sees published judgments. Most claims settle through Acas and are never published, and the claims that reach a hearing are not typical of all claims.",
      "Outcomes, awards and representation are read from judgment text by rules, so some training labels are wrong.",
      "It is a statistical summary of past decisions, not legal advice.",
    ],
  });
  return sections;
}

/** One-line description of a forecast scenario, for the worked example. */
export function describeScenario(x, categoryLabel) {
  const parts = [x.cats.map(categoryLabel).join(" + ") || "no claim type"];
  parts.push(x.country === "scotland" ? "Scotland" : "England & Wales");
  parts.push(x.crep === 1 ? "claimant represented" : x.crep === 0 ? "claimant unrepresented" : "claimant representation unknown");
  parts.push(x.rrep === 1 ? "respondent represented" : x.rrep === 0 ? "respondent unrepresented" : "respondent representation unknown");
  if (x.rtype > 0) parts.push(`employer: ${lower(RESPONDENT_TYPES[x.rtype])}`);
  return parts.join(", ");
}
