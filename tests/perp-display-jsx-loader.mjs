import { readFileSync } from "node:fs";
import ts from "typescript";

const stripUrl = new URL("../components/PerpOpenPositions.tsx", import.meta.url);

export async function load(url, context, nextLoad) {
  if (url !== stripUrl.href) return nextLoad(url, context);
  const { outputText } = ts.transpileModule(readFileSync(stripUrl, "utf8"), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext },
    fileName: stripUrl.pathname,
  });
  return { format: "module", source: outputText, shortCircuit: true };
}
