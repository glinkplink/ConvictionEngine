import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { POST } from "../app/api/portfolio/import/route.ts";
import { closeSqliteConnection } from "../db/sqlite-connection.ts";
import { resetPortfolioStore, getPortfolioStore } from "../db/portfolio-store.ts";
import {
  sanitizeBrokerageFilename,
  saveBrokerageReportToImports,
} from "../importers/config.ts";

const originalPersistence = process.env.CE_PERSISTENCE;
const originalDbPath = process.env.CE_DB_PATH;
const originalImportsPath = process.env.CE_IMPORTS_PATH;

const pdfBytes = Uint8Array.from(Buffer.from("%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"));

function withTempDb<T>(run: (ctx: { dbPath: string; importsPath: string }) => Promise<T> | T): Promise<T> | T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-brokerage-upload-"));
  const dbPath = path.join(dir, "test.sqlite");
  const importsPath = path.join(dir, "imports");
  process.env.CE_PERSISTENCE = "sqlite";
  process.env.CE_DB_PATH = dbPath;
  process.env.CE_IMPORTS_PATH = importsPath;
  fs.mkdirSync(importsPath, { recursive: true });
  resetPortfolioStore();
  closeSqliteConnection();
  return run({ dbPath, importsPath });
}

function cleanupTemp(dbPath: string) {
  closeSqliteConnection();
  resetPortfolioStore();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
  if (originalPersistence === undefined) delete process.env.CE_PERSISTENCE;
  else process.env.CE_PERSISTENCE = originalPersistence;
  if (originalDbPath === undefined) delete process.env.CE_DB_PATH;
  else process.env.CE_DB_PATH = originalDbPath;
  if (originalImportsPath === undefined) delete process.env.CE_IMPORTS_PATH;
  else process.env.CE_IMPORTS_PATH = originalImportsPath;
}

test("sanitizeBrokerageFilename keeps the basename and blocks path traversal", () => {
  assert.equal(sanitizeBrokerageFilename("Account Summary.pdf"), "Account Summary.pdf");
  assert.equal(sanitizeBrokerageFilename("../../etc/passwd.pdf"), "passwd.pdf");
  assert.equal(sanitizeBrokerageFilename("..\\..\\secret.pdf"), "secret.pdf");
  assert.equal(sanitizeBrokerageFilename("/tmp/nested/Report.PDF"), "Report.PDF");
  assert.throws(() => sanitizeBrokerageFilename(".."), /Invalid brokerage report filename/);
  assert.throws(() => sanitizeBrokerageFilename(""), /Invalid brokerage report filename/);
});

test("saveBrokerageReportToImports preserves the original filename", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-imports-save-"));
  const importsPath = path.join(dir, "imports");
  try {
    const saved = saveBrokerageReportToImports("Account Summary.pdf", pdfBytes, importsPath);
    assert.equal(saved.savedFilename, "Account Summary.pdf");
    assert.equal(saved.renamed, false);
    assert.equal(saved.savedPath, path.join(importsPath, "Account Summary.pdf"));
    assert.equal(fs.readFileSync(saved.savedPath).equals(Buffer.from(pdfBytes)), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("saveBrokerageReportToImports suffixes duplicates and does not overwrite", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-imports-dup-"));
  const importsPath = path.join(dir, "imports");
  try {
    const first = saveBrokerageReportToImports("report.pdf", pdfBytes, importsPath);
    const secondBytes = Uint8Array.from(Buffer.from("%PDF-1.1\nsecond\n%%EOF\n"));
    const second = saveBrokerageReportToImports("report.pdf", secondBytes, importsPath);
    assert.equal(first.savedFilename, "report.pdf");
    assert.equal(second.savedFilename, "report-1.pdf");
    assert.equal(second.renamed, true);
    assert.equal(fs.readFileSync(first.savedPath).equals(Buffer.from(pdfBytes)), true);
    assert.equal(fs.readFileSync(second.savedPath).equals(Buffer.from(secondBytes)), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("saveBrokerageReportToImports rejects unsupported types and empty files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-imports-reject-"));
  const importsPath = path.join(dir, "imports");
  try {
    assert.throws(
      () => saveBrokerageReportToImports("holdings.csv", pdfBytes, importsPath),
      /Unsupported file type/,
    );
    assert.throws(
      () => saveBrokerageReportToImports("empty.pdf", new Uint8Array(), importsPath),
      /empty/,
    );
    assert.equal(fs.existsSync(importsPath) && fs.readdirSync(importsPath).length > 0, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("saveBrokerageReportToImports cannot write outside the imports directory", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ce-imports-escape-"));
  const importsPath = path.join(dir, "imports");
  const outside = path.join(dir, "outside.pdf");
  try {
    const saved = saveBrokerageReportToImports("../../outside.pdf", pdfBytes, importsPath);
    assert.equal(fs.existsSync(outside), false);
    assert.equal(path.dirname(saved.savedPath), path.resolve(importsPath));
    assert.equal(saved.savedFilename, "outside.pdf");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/portfolio/import with a file copies it into CE_IMPORTS_PATH then runs the importer", async () => {
  await withTempDb(async ({ dbPath, importsPath }) => {
    try {
      const form = new FormData();
      form.append("file", new File([pdfBytes], "schwab-account-summary.pdf", { type: "application/pdf" }));
      const response = await POST(new Request("http://localhost/api/portfolio/import", { method: "POST", body: form }));
      const body = await response.json() as {
        ok: boolean;
        error?: string;
        savedFilename?: string;
        savedPath?: string;
        import?: { sourceFilename: string; status: string };
      };
      const dest = path.join(importsPath, "schwab-account-summary.pdf");
      assert.equal(fs.existsSync(dest), true);
      assert.equal(body.savedFilename, "schwab-account-summary.pdf");
      assert.equal(body.savedPath, undefined);
      assert.equal(body.import?.sourceFilename, "schwab-account-summary.pdf");
      assert.equal(getPortfolioStore().readState().positions.length, 0);
      assert.equal(body.ok, false);
      assert.ok(body.error);
    } finally {
      cleanupTemp(dbPath);
    }
  });
});

test("POST /api/portfolio/import rejects unsupported file types before writing", async () => {
  await withTempDb(async ({ dbPath, importsPath }) => {
    try {
      const form = new FormData();
      form.append("file", new File(["not a pdf"], "notes.txt", { type: "text/plain" }));
      const response = await POST(new Request("http://localhost/api/portfolio/import", { method: "POST", body: form }));
      const body = await response.json() as { ok?: boolean; error?: string };
      assert.equal(response.status, 400);
      assert.match(body.error ?? "", /Unsupported file type/);
      assert.deepEqual(fs.readdirSync(importsPath), []);
    } finally {
      cleanupTemp(dbPath);
    }
  });
});

test("POST /api/portfolio/import keeps a path-traversal upload inside the imports directory", async () => {
  await withTempDb(async ({ dbPath, importsPath }) => {
    try {
      const form = new FormData();
      form.append("file", new File([pdfBytes], "../../escape.pdf", { type: "application/pdf" }));
      const response = await POST(new Request("http://localhost/api/portfolio/import", { method: "POST", body: form }));
      const body = await response.json() as { savedFilename?: string };
      assert.equal(body.savedFilename, "escape.pdf");
      assert.equal(fs.existsSync(path.join(path.dirname(importsPath), "escape.pdf")), false);
      assert.equal(fs.existsSync(path.join(importsPath, "escape.pdf")), true);
      assert.ok(response.status === 200 || response.status === 400);
    } finally {
      cleanupTemp(dbPath);
    }
  });
});

test("POST /api/portfolio/import without a file still imports the latest file in the directory", async () => {
  await withTempDb(async ({ dbPath, importsPath }) => {
    try {
      fs.writeFileSync(path.join(importsPath, "already-there.pdf"), pdfBytes);
      const response = await POST(new Request("http://localhost/api/portfolio/import", { method: "POST" }));
      const body = await response.json() as { savedFilename?: string; import?: { sourceFilename: string } };
      assert.equal(body.savedFilename, undefined);
      assert.equal(body.import?.sourceFilename, "already-there.pdf");
    } finally {
      cleanupTemp(dbPath);
    }
  });
});

test("POST /api/portfolio/import suffixes a colliding filename instead of overwriting", async () => {
  await withTempDb(async ({ dbPath, importsPath }) => {
    try {
      const original = path.join(importsPath, "report.pdf");
      fs.writeFileSync(original, "original-bytes");
      const form = new FormData();
      form.append("file", new File([pdfBytes], "report.pdf", { type: "application/pdf" }));
      const response = await POST(new Request("http://localhost/api/portfolio/import", { method: "POST", body: form }));
      const body = await response.json() as { savedFilename?: string; renamed?: boolean };
      assert.equal(body.savedFilename, "report-1.pdf");
      assert.equal(body.renamed, true);
      assert.equal(fs.readFileSync(original, "utf8"), "original-bytes");
      assert.equal(fs.existsSync(path.join(importsPath, "report-1.pdf")), true);
    } finally {
      cleanupTemp(dbPath);
    }
  });
});
