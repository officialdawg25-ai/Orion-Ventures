import { useState } from "react";
import { here, phone } from "./device";
import { useStore } from "./store";
const J = window.jarvis;
/** Signing in to the owner's own Orion account, for the figures only the owner may see. */
export function Account({ done, brief }: { done?: () => void; brief?: boolean }) {
  const a = useStore((s) => s.desk.account), [email, setEmail] = useState(""), [pw, setPw] = useState(""), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false), [open, setOpen] = useState(!brief);
  if (a.state === "in") return <div className="account"><p>Signed in as {a.email}.{a.portfolio && ` Portfolio: ${a.portfolio}.`}{a.note && ` ${a.note}`}</p><button onClick={() => void J.signOut()}>Sign out</button></div>;
  if (!open) return <div className="account"><p>{a.state === "expired" ? "Your sign-in has ended." : "Not signed in. Health history, alerts, tasks, agents and money come from your Orion account."}</p><button onClick={() => setOpen(true)}>Sign in</button></div>;
  return <form className="account" onSubmit={(e) => { e.preventDefault(); setBusy(true); setMsg(""); void J.signIn(email.trim(), pw).then((r) => { setBusy(false); setMsg(r.message); if (r.ok) { setPw(""); done?.(); } }, (x) => { setBusy(false); setMsg(String(x?.message ?? x)); }); }}>
    <p>{a.state === "expired" ? "Your sign-in has ended. Sign in again to see your figures." : `Use the email and password of your Orion Ventures account. The password goes only to Orion's sign-in service and isn't kept. The sign-in ${phone?.kind === "web" ? "stays in this browser, shared with the Orion site" : `is kept encrypted on this ${here}`}.`}</p>
    <label>Email<input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label><label>Password<input type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} /></label>
    {msg && <p role="alert" className="error">{msg}</p>}<button className="primary" disabled={busy}>{busy ? "Signing in" : "Sign in"}</button></form>;
}
