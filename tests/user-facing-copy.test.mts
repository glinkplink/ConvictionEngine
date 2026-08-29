import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const userFacingSources = [
  "components/Dashboard.tsx",
  "components/PerpOpenPositions.tsx",
  "components/PerpRiskConcentration.tsx",
  "components/PerpsPerformanceSummary.tsx",
  "components/FinraMonthlyReview.tsx",
  "components/Signal9WarehouseReview.tsx",
  "data/canonical.ts",
  "data/cockpit.ts",
  "collectors/registry.ts",
  "engine/conviction.ts",
];

test("bundled user-facing copy contains no question-mark glyphs", () => {
  const violations: string[] = [];
  for (const file of userFacingSources) {
    const source = readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node: ts.Node) => {
      const copyNode = ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node);
      if (copyNode && node.text.includes("?")) {
        const line = ast.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        violations.push(`${file}:${line} ${JSON.stringify(node.text)}`);
      }
      ts.forEachChild(node, visit);
    };
    visit(ast);
  }
  assert.deepEqual(violations, []);
});

test("dashboard copy does not present unset household rates as operative policy", () => {
  const dashboard = readFileSync(new URL("../components/Dashboard.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(dashboard, /ACTIVE PROFIT-SAVING RATE/);
  assert.doesNotMatch(dashboard, /Below the 15% minimum/);
  assert.doesNotMatch(dashboard, /CURRENT RATE/);
  assert.match(dashboard, /Canon α not set/);
  assert.match(dashboard, /cannot set a household saving rate without a Canon policy addendum/);
  assert.match(dashboard, /ILLUSTRATIVE EXAMPLE · not account data/);
  assert.match(dashboard, /HOUSEHOLD SAVING RATE/);
});

test("Perps risk concentration keeps the reference panel's visible labels and hierarchy", () => {
  const panel = readFileSync(new URL("../components/PerpRiskConcentration.tsx", import.meta.url), "utf8");
  assert.match(panel, /Risk &amp; Concentration/);
  assert.match(panel, /COLLATERAL STRESS/);
  assert.match(panel, /STOP PROTECTION/);
  assert.match(panel, /ACTION REQUIRED/);
  assert.match(panel, /Risk-to-stops/);
  assert.match(panel, />POSITION</);
  assert.match(panel, /sentenceCaseHeadline/);
  assert.match(panel, /Protected profit exceeds modeled downside/);
  assert.doesNotMatch(panel, /TOP RISK DRIVER/);
  assert.doesNotMatch(panel, /% AV \/ \$\{THEME_CRITICAL_LIMIT\}% limit/);
});
