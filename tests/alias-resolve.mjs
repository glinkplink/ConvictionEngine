import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const extensions = [".ts", ".tsx", ".mts", ".mjs", ".js"];

function resolveCandidates(basePath, relative) {
  return [
    ...extensions.map((ext) => path.join(basePath, `${relative}${ext}`)),
    path.join(basePath, relative, "index.ts"),
    path.join(basePath, relative),
  ];
}

function firstExisting(candidates) {
  return candidates.find((candidate) => fs.existsSync(candidate));
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const relative = specifier.slice(2);
    const candidate = firstExisting(resolveCandidates(root, relative));
    if (candidate) {
      return nextResolve(pathToFileURL(candidate).href, context);
    }
  }

  if (specifier.startsWith(".") && context.parentURL && !path.extname(specifier)) {
    const parentDir = path.dirname(fileURLToPath(context.parentURL));
    const candidate = firstExisting(resolveCandidates(parentDir, specifier));
    if (candidate) {
      return nextResolve(pathToFileURL(candidate).href, context);
    }
  }

  return nextResolve(specifier, context);
}
