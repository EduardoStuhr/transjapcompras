import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.89.0";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const token = req.headers.get("Authorization")?.replace(/^Bearer /, "");
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return new Response(null, { status: 401 });
  const config = await db.rpc("push_credentials", { candidate: token });
  if (config.error || !config.data) return new Response(null, { status: 403 });
  const batch = await db.rpc("claim_push");
  if (batch.error) return new Response(null, { status: 503 });
  const vapidDetails = { subject: Deno.env.get("SUPABASE_URL")!, ...config.data };
  const results = await Promise.allSettled(batch.data.map(async (job) => {
    let expired = false;
    try {
      await webpush.sendNotification({ endpoint: job.endpoint, keys: job.keys }, JSON.stringify({
        id: job.notice, request: job.request_id, message: job.message
      }), { vapidDetails, TTL: 86400, timeout: 12000 });
    } catch (e) {
      if (e.statusCode !== 404 && e.statusCode !== 410) throw e;
      expired = true;
    }
    const done = await db.rpc("finish_push", { job_lease: job.lease, expired });
    if (done.error) throw done.error;
  }));
  return Response.json({ processed: results.filter(r => r.status === "fulfilled").length });
});
