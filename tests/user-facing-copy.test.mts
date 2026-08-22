import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const userFacingSources = [
  "components/Dashboard.tsx",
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
