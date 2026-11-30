// Sends a new lead to an external system (CRM, Google Sheet, etc.)
// Never throws: if the webhook fails, the lead is still saved locally.
export async function sendLeadWebhook(lead: Record<string, unknown>): Promise<boolean> {
  const url = process.env.LEAD_WEBHOOK_URL;
  if (!url) return false;

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ secret: process.env.LEAD_WEBHOOK_SECRET, ...lead }),
        signal: AbortSignal.timeout(8000),
      });
      const data: any = await res.json().catch(() => ({}));
      if (res.ok && data.ok) return true;
      console.error(`[webhook] attempt ${attempt} failed: ${res.status} ${JSON.stringify(data)}`);
    } catch (err) {
      console.error(`[webhook] attempt ${attempt} error: ${(err as Error).message}`);
    }
  }
  return false;
}