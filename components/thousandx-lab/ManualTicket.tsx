"use client";

export function ManualTicket({ text, onArm, busy, liveBlocked, armEnabled }: { text: string | null; onArm: () => void; busy: boolean; liveBlocked: boolean; armEnabled: boolean }) {
  return <section className="panel lab1000x-panel"><span className="label">Manual ticket</span><h2>MANUAL ONLY — nothing submitted.</h2>{liveBlocked && <p className="text-amber">Live Lab policy adoption required. Live-account ARM stays blocked.</p>}<p>{text ? "Hypothetical ticket. It is not a live-authorized instruction." : "ARM stays unavailable until a bound setup and risk calculation is on screen."}</p><button type="button" className="primary-button" disabled={busy || !armEnabled} onClick={onArm}>ARM paper ticket</button>{text && <pre className="lab1000x-ticket">{text}</pre>}</section>;
}
