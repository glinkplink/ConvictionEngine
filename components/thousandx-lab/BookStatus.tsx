"use client";

import type { LabBook } from "@/data/thousandx-lab";

function money(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "Unknown";
  return value.toLocaleString("en-US", { maximumFractionDigits: 2 });
}

function when(value: string | null): string {
  if (!value) return "";
  const date = Date.parse(value);
  if (!Number.isFinite(date)) return "";
  return new Date(date).toLocaleString();
}

export function BookStatus({ book }: { book: LabBook | null }) {
  if (!book) return null;
  const weekly = when(book.weeklyLockUntil);
  const stopout = when(book.stopoutLockUntil);
  const bookUsed = book.bookRisk === null || book.bookCap === null ? "Unknown" : `${money(book.bookRisk)} of ${money(book.bookCap)}`;
  const themeUsed = book.themeRisk === null || book.themeCap === null ? "Unknown" : `${money(book.themeRisk)} of ${money(book.themeCap)}`;
  const equityLabel = book.equityState === "paper" ? "Paper equity" : "Venue equity";
  const equityNote = book.equityState === "unknown"
    ? "No venue equity has been read. The paper seed is not this book's balance."
    : book.equityState === "stale"
      ? "The venue read is stale. These figures are not a fresh risk basis."
      : null;
  return (
    <section className="panel lab1000x-panel">
      <span className="label">Book</span>
      <h2>{book.openSlots} of {book.maxCampaigns} slots free</h2>
      <dl className="lab1000x-metrics">
        <div><dt>{equityLabel}</dt><dd>{money(book.tradingEquity)}</dd></div>
        <div><dt>NAV</dt><dd>{money(book.nav)}</dd></div>
        <div><dt>High-water mark</dt><dd>{money(book.highWaterNav)}</dd></div>
        <div><dt>Locked milestone</dt><dd>{book.lockedMilestone === null ? (book.equityState === "paper" ? "None" : "Unknown") : money(book.lockedMilestone)}</dd></div>
        <div><dt>Protected floor</dt><dd>{money(book.protectedFloor)}</dd></div>
        <div><dt>Open campaigns</dt><dd>{book.openCampaigns}</dd></div>
        <div><dt>Book risk used</dt><dd>{bookUsed}</dd></div>
        <div><dt>Largest theme risk</dt><dd>{themeUsed}{book.themeName ? ` · ${book.themeName}` : ""}</dd></div>
      </dl>
      <p>{weekly ? `New risk is paused until ${weekly}.` : "No weekly pause is active."} {stopout ? `Two stopouts pause new risk until ${stopout}.` : "No two-stopout pause is active."}</p>
      <p>Protected reserve is {money(book.protectedReserve)}. {equityNote}</p>
    </section>
  );
}
