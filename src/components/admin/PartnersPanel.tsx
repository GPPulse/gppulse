import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";

// Paid placements: what came in through /advertise, what is booked, and what each run delivered.
// The tables are staff-only (row level security); the generated types don't know them yet.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

type Booking = { id: string; advertiser: string; placement: string; headline: string | null; body: string; cta_text: string | null; cta_url: string; logo_url: string | null; starts_on: string; ends_on: string; status: string; price_usd: number | null; notes: string | null };
type Inquiry = { id: string; name: string | null; email: string; company: string; website: string | null; interest: string | null; budget: string | null; message: string | null; status: string; created_at: string };
type Report = { delivered: number; opens: number; clicks: number; issues: { issue_number: number; subject: string; sent_at: string; delivered: number; opens: number; clicks: number }[] };

const today = () => new Date().toISOString().slice(0, 10);
const BLANK = { advertiser: "", placement: "presenting", headline: "", body: "", cta_text: "", cta_url: "https://", logo_url: "", starts_on: today(), ends_on: today(), price_usd: "", notes: "" };
const LIMITS: Record<string, number> = { presenting: 60, mid: 80, classified: 30 };
const words = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;
const pct = (a: number, b: number) => (b > 0 ? `${((100 * a) / b).toFixed(1)}%` : "n/a");

export function PartnersPanel() {
  const qc = useQueryClient();
  const [form, setForm] = useState({ ...BLANK });
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{ id: string; data: Report } | null>(null);

  const bookings = useQuery({ queryKey: ["ad-bookings"], queryFn: async () => { const { data, error } = await db.from("ad_bookings").select("*").order("starts_on", { ascending: false }).limit(200); if (error) throw error; return data as Booking[]; } });
  const inquiries = useQuery({ queryKey: ["ad-inquiries"], queryFn: async () => { const { data, error } = await db.from("ad_inquiries").select("*").order("created_at", { ascending: false }).limit(100); if (error) throw error; return data as Inquiry[]; } });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["ad-bookings"] }); qc.invalidateQueries({ queryKey: ["ad-inquiries"] }); };

  const over = words(form.body) > (LIMITS[form.placement] ?? 80);
  const save = async () => {
    if (!form.advertiser.trim() || !form.body.trim() || !/^https:\/\//i.test(form.cta_url.trim())) { toast.error("Advertiser, copy and an https link are required"); return; }
    setBusy(true);
    const row = {
      advertiser: form.advertiser.trim(), placement: form.placement, headline: form.headline.trim() || null, body: form.body.trim(),
      cta_text: form.cta_text.trim() || null, cta_url: form.cta_url.trim(), logo_url: form.logo_url.trim() || null,
      starts_on: form.starts_on, ends_on: form.ends_on < form.starts_on ? form.starts_on : form.ends_on,
      price_usd: form.price_usd === "" ? null : Number(form.price_usd), notes: form.notes.trim() || null, updated_at: new Date().toISOString(),
    };
    const { error } = editing ? await db.from("ad_bookings").update(row).eq("id", editing) : await db.from("ad_bookings").insert({ ...row, status: "draft" });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success(editing ? "Booking updated" : "Saved as a draft. Set it live when the copy is approved.");
    setForm({ ...BLANK }); setEditing(null); refresh();
  };
  const setStatus = async (id: string, status: string) => { const { error } = await db.from("ad_bookings").update({ status, updated_at: new Date().toISOString() }).eq("id", id); if (error) toast.error(error.message); else refresh(); };
  const setInquiry = async (id: string, status: string) => { const { error } = await db.from("ad_inquiries").update({ status }).eq("id", id); if (error) toast.error(error.message); else refresh(); };
  const edit = (b: Booking) => { setEditing(b.id); setForm({ advertiser: b.advertiser, placement: b.placement, headline: b.headline ?? "", body: b.body, cta_text: b.cta_text ?? "", cta_url: b.cta_url, logo_url: b.logo_url ?? "", starts_on: b.starts_on, ends_on: b.ends_on, price_usd: b.price_usd === null ? "" : String(b.price_usd), notes: b.notes ?? "" }); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const loadReport = async (id: string) => { const { data, error } = await db.rpc("ad_report", { p_booking: id }); if (error) toast.error(error.message); else setReport({ id, data: data as Report }); };
  const copyReport = async (b: Booking, r: Report) => {
    const lines = [`${b.advertiser}: ${b.placement} placement in The GP Pulse, ${b.starts_on} to ${b.ends_on}`, `Issues: ${r.issues.length} · Delivered: ${r.delivered} · Opens: ${r.opens} (${pct(r.opens, r.delivered)}) · Clicks: ${r.clicks} (${pct(r.clicks, r.delivered)} of delivered)`, ...r.issues.map((i) => `#${i.issue_number} ${new Date(i.sent_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}: ${i.delivered} delivered, ${i.opens} opens, ${i.clicks} clicks`)];
    await navigator.clipboard.writeText(lines.join("\n")); toast.success("Report copied");
  };

  const booked = (bookings.data ?? []).filter((b) => b.status !== "draft" && b.price_usd).reduce((a, b) => a + Number(b.price_usd), 0);
  const F = (k: keyof typeof BLANK) => ({ value: form[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm({ ...form, [k]: e.target.value }) });

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader><CardTitle>{editing ? "Edit booking" : "New booking"}</CardTitle><CardDescription>Runs in every weekday issue between the two dates, once it is set live. Presenting and mid-issue hold one partner a day; two booked on the same day take turns.</CardDescription></CardHeader>
        <CardContent className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-3">
            <div><Label>Advertiser</Label><Input {...F("advertiser")} /></div>
            <div><Label>Placement</Label><select value={form.placement} onChange={(e) => setForm({ ...form, placement: e.target.value })} className="w-full h-10 border rounded-md bg-background px-3 text-sm"><option value="presenting">Presenting (under the Lede)</option><option value="mid">Mid-issue</option><option value="classified">Classified</option></select></div>
            <div><Label>Price (USD, whole run)</Label><Input type="number" min="0" {...F("price_usd")} /></div>
            <div><Label>First issue</Label><Input type="date" {...F("starts_on")} /></div>
            <div><Label>Last issue</Label><Input type="date" {...F("ends_on")} /></div>
            <div><Label>Logo URL (optional, https)</Label><Input {...F("logo_url")} /></div>
          </div>
          <div><Label>Headline</Label><Input maxLength={110} {...F("headline")} /></div>
          <div><Label>Copy <span className={over ? "text-destructive" : "text-muted-foreground"}>({words(form.body)} of {LIMITS[form.placement]} words)</span></Label><Textarea rows={3} {...F("body")} /></div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div><Label>Button text</Label><Input maxLength={40} placeholder="Learn more" {...F("cta_text")} /></div>
            <div><Label>Link (https)</Label><Input {...F("cta_url")} /></div>
          </div>
          <div><Label>Notes (not shown to readers)</Label><Input {...F("notes")} /></div>
          <div className="flex gap-2"><Button onClick={save} disabled={busy}>{editing ? "Save changes" : "Save draft"}</Button>{editing && <Button variant="outline" onClick={() => { setEditing(null); setForm({ ...BLANK }); }}>Cancel</Button>}</div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Bookings</CardTitle><CardDescription>{booked > 0 ? `$${booked.toLocaleString()} booked across live, paused and finished runs.` : "Nothing booked yet."}</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {(bookings.data ?? []).map((b) => (
            <div key={b.id} className="border rounded-md p-3">
              <div className="flex flex-wrap items-center gap-2 justify-between">
                <div><span className="font-bold">{b.advertiser}</span> <Badge variant={b.status === "live" ? "default" : "secondary"}>{b.status}</Badge> <span className="text-xs text-muted-foreground">{b.placement} · {b.starts_on} to {b.ends_on}{b.price_usd ? ` · $${Number(b.price_usd).toLocaleString()}` : ""}</span></div>
                <div className="flex flex-wrap gap-1.5">
                  {b.status !== "live" && <Button size="sm" onClick={() => setStatus(b.id, "live")}>Set live</Button>}
                  {b.status === "live" && <Button size="sm" variant="outline" onClick={() => setStatus(b.id, "paused")}>Pause</Button>}
                  {b.status !== "done" && b.status !== "draft" && <Button size="sm" variant="outline" onClick={() => setStatus(b.id, "done")}>Finish</Button>}
                  <Button size="sm" variant="outline" onClick={() => edit(b)}>Edit</Button>
                  <Button size="sm" variant="outline" onClick={() => loadReport(b.id)}>Report</Button>
                </div>
              </div>
              <p className="text-sm mt-1.5">{b.headline ? <strong>{b.headline} </strong> : null}{b.body}</p>
              {report?.id === b.id && (
                <div className="mt-3 bg-secondary p-3 text-sm">
                  <p><strong>{report.data.issues.length}</strong> issues · <strong>{report.data.delivered}</strong> delivered · <strong>{report.data.opens}</strong> opens ({pct(report.data.opens, report.data.delivered)}) · <strong>{report.data.clicks}</strong> clicks ({pct(report.data.clicks, report.data.delivered)} of delivered)</p>
                  {report.data.issues.map((i) => <p key={i.issue_number} className="text-xs text-muted-foreground mt-0.5">#{i.issue_number} {i.subject}: {i.delivered} delivered, {i.opens} opens, {i.clicks} clicks</p>)}
                  <Button size="sm" variant="outline" className="mt-2" onClick={() => copyReport(b, report.data)}>Copy for the partner</Button>
                </div>
              )}
            </div>
          ))}
          {bookings.isError && <p className="text-sm text-destructive">Bookings could not be loaded. The partner_ads migration may not be applied yet.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Inquiries</CardTitle><CardDescription>From the form on /advertise.</CardDescription></CardHeader>
        <CardContent className="space-y-3">
          {(inquiries.data ?? []).length === 0 && <p className="text-sm text-muted-foreground">None yet.</p>}
          {(inquiries.data ?? []).map((q) => (
            <div key={q.id} className="border rounded-md p-3">
              <div className="flex flex-wrap items-center gap-2 justify-between">
                <div><span className="font-bold">{q.company}</span> <Badge variant={q.status === "new" ? "default" : "secondary"}>{q.status}</Badge> <span className="text-xs text-muted-foreground">{q.name ? `${q.name} · ` : ""}<a className="underline" href={`mailto:${q.email}`}>{q.email}</a> · {new Date(q.created_at).toLocaleDateString()}</span></div>
                <div className="flex gap-1.5">{["replied", "booked", "passed"].map((s) => <Button key={s} size="sm" variant="outline" onClick={() => setInquiry(q.id, s)}>{s}</Button>)}</div>
              </div>
              <p className="text-xs text-muted-foreground mt-1">{q.interest ?? ""}{q.budget ? ` · ${q.budget}` : ""}{q.website ? ` · ${q.website}` : ""}</p>
              {q.message && <p className="text-sm mt-1.5 whitespace-pre-wrap">{q.message}</p>}
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
