"use client";

export function ManualTicket({ text, onArm, busy, liveBlocked, armEnabled, ticketRead, onTicketRead }: { text: string | null; onArm: () => void; busy: boolean; liveBlocked: boolean; armEnabled: boolean; ticketRead: boolean; onTicketRead: (read: boolean) => void }) {
  const canArm = armEnabled && ticketRead && Boolean(text);
  return <section className="panel lab1000x-panel"><span className="label">Manual ticket</span><h2>MANUAL ONLY — nothing submitted.</h2>{liveBlocked && <p className="text-amber">Live Lab policy adoption required. Live-account ARM stays blocked.</p>}<p>{text ? "Read this ticket, then confirm it. ARM stays off until that box is checked." : "ARM stays unavailable until a bound setup and risk calculation is on screen."}</p>{text && <label><input type="checkbox" checked={ticketRead} onChange={(event) => onTicketRead(event.target.checked)} /> I have read this ticket.</label>}{text && <pre className="lab1000x-ticket">{text}</pre>}<button type="button" className="primary-button" disabled={busy || !canArm} onClick={onArm}>ARM paper ticket</button></section>;
}
