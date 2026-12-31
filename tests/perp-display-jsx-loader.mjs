import { readFileSync } from "node:fs";
import ts from "typescript";

const transpileTargets = [
  new URL("../components/PerpOpenPositions.tsx", import.meta.url),
  new URL("../components/PerpsLatentEntryRisk.tsx", import.meta.url),
];

export async function load(url, context, nextLoad) {
  const target = transpileTargets.find((item) => item.href === url);
  if (!target) return nextLoad(url, context);
  const { outputText } = ts.transpileModule(readFileSync(target, "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
    fileName: target.pathname,
  });
  return { format: "module", source: outputText, shortCircuit: true };
}
