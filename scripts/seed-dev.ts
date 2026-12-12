/**
 * Development seed: platform admin, JKT's Panwich (pilot) with owner + kitchen
 * staff, products and today's batches, plus a second tenant to prove
 * isolation. Idempotent. Never run against production.
 *
 *   pnpm seed:dev
 */
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const password = process.env.DEV_SEED_PASSWORD;
if (!serviceKey || !password) {
  console.error("Set SUPABASE_SERVICE_ROLE_KEY and DEV_SEED_PASSWORD (see .env.example).");
  process.exit(1);
}
if (!/127\.0\.0\.1|localhost/.test(url) && process.env.ALLOW_REMOTE_SEED !== "1") {
  console.error(`Refusing to seed non-local Supabase at ${url}. Set ALLOW_REMOTE_SEED=1 for a staging project.`);
  process.exit(1);
}

const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

async function user(email: string, name: string) {
  const { data: list } = await db.auth.admin.listUsers({ perPage: 200 });
  const found = list?.users.find((u) => u.email === email);
  if (found) return found.id;
  const { data, error } = await db.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { display_name: name },
  });
  if (error) throw error;
  return data.user.id;
}

async function tenant(slug: string, name: string, status: "active" | "onboarding", settings: Record<string, unknown>) {
  const { data, error } = await db
    .from("tenants")
    .upsert({ slug, name, status, activated_at: status === "active" ? new Date().toISOString() : null }, { onConflict: "slug" })
    .select("id")
    .single();
  if (error) throw error;
  const { error: sErr } = await db.from("tenant_settings").upsert({ tenant_id: data.id, ...settings });
  if (sErr) throw sErr;
  return data.id as string;
}

async function member(tenantId: string, userId: string, role: "owner" | "staff", display_name: string) {
  const { error } = await db
    .from("tenant_users")
    .upsert({ tenant_id: tenantId, user_id: userId, role, status: "active", display_name }, { onConflict: "tenant_id,user_id" });
  if (error) throw error;
}

const weekHours = Object.fromEntries(
  ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, { open: d !== "mon", from: "11:00", to: "21:30" }]),
);

function addDaysIso(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function todayIST() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

async function main() {
  const adminId = await user("admin@batchflow.test", "Platform Admin");
  await db.from("platform_admins").upsert({ user_id: adminId });

  const jkt = await tenant("jkts-panwich", "JKT's Panwich", "active", {
    owner_name: "JKT",
    category: "Home kitchen",
    description: "Small-batch panwiches, made fresh daily.",
    contact_phone: "+919800000000",
    contact_email: "owner@jkts.test",
    address: "Andheri West, Mumbai",
    operating_hours: weekHours,
    upi_id: "jktspanwich@okaxis",
    upi_payee_name: "JKT's Panwich",
    pickup_enabled: true,
    delivery_enabled: true,
    delivery_fee_paise: 4000,
    service_area: "Within 5 km of Andheri West",
  });
  await member(jkt, await user("owner@jkts.test", "JKT"), "owner", "JKT");
  await member(jkt, await user("staff@jkts.test", "Kitchen Staff"), "staff", "Kitchen Staff");

  const demo = await tenant("demo-bakery", "Demo Bakery", "onboarding", { owner_name: "Demo Owner" });
  await member(demo, await user("owner@demo.test", "Demo Owner"), "owner", "Demo Owner");

  const categoryIds: Record<string, string> = {};
  for (const [i, name] of ["Savoury", "Sweet"].entries()) {
    const { data, error } = await db
      .from("categories")
      .upsert({ tenant_id: jkt, name, sort_order: i }, { onConflict: "tenant_id,name" })
      .select("id")
      .single();
    if (error) throw error;
    categoryIds[name] = data.id;
  }

  const products = [
    { sku: "PW-CLASSIC", name: "Classic Panwich", price_paise: 14900, capacity: 40, category: "Savoury", description: "Butter-toasted, veggies, house chutney.", prep: "Toast 3 min per side." },
    { sku: "PW-PANEER", name: "Paneer Tikka Panwich", price_paise: 17900, capacity: 30, category: "Savoury", description: "Smoky paneer tikka, onions, mint mayo.", prep: "Grill paneer fresh; no onions if noted." },
    { sku: "PW-NUTELLA", name: "Nutella Banana Panwich", price_paise: 15900, capacity: 20, category: "Sweet", description: "Nutella, banana, a pinch of sea salt.", prep: "Slice banana to order." },
  ];
  const dates = [todayIST(), addDaysIso(todayIST(), 1)];
  for (const p of products) {
    const { data: prod, error } = await db
      .from("products")
      .upsert(
        { tenant_id: jkt, sku: p.sku, name: p.name, description: p.description, prep_instructions: p.prep, category_id: categoryIds[p.category], price_paise: p.price_paise, status: "active" },
        { onConflict: "tenant_id,sku" },
      )
      .select("id")
      .single();
    if (error) throw error;
    for (const date of dates) {
      const { error: bErr } = await db
        .from("inventory_batches")
        .upsert(
          { tenant_id: jkt, product_id: prod.id, batch_date: date, total_capacity: p.capacity },
          { onConflict: "product_id,batch_date", ignoreDuplicates: true },
        );
      if (bErr) throw bErr;
    }
  }

  // Pickup and delivery slots for today and tomorrow (IST), skipped if they already exist.
  for (const date of dates) {
    const { count } = await db.from("fulfilment_slots").select("id", { count: "exact", head: true }).eq("tenant_id", jkt).eq("slot_date", date);
    if (count) continue;
    const rows = [];
    for (const [from, to] of [["12:00", "13:00"], ["13:00", "14:00"], ["19:00", "20:00"], ["20:00", "21:00"]]) {
      for (const method of ["pickup", "delivery"] as const) {
        const starts = new Date(`${date}T${from}:00+05:30`);
        rows.push({
          tenant_id: jkt, method, slot_date: date,
          starts_at: starts.toISOString(), ends_at: new Date(`${date}T${to}:00+05:30`).toISOString(),
          capacity: method === "pickup" ? 10 : 6,
          cutoff_at: new Date(starts.getTime() - 30 * 60_000).toISOString(),
        });
      }
    }
    const { error } = await db.from("fulfilment_slots").insert(rows);
    if (error) throw error;
  }

  console.log("Seeded. Sign in with any of these (password = DEV_SEED_PASSWORD):");
  console.log("  admin@batchflow.test  platform admin");
  console.log("  owner@jkts.test       JKT's Panwich owner");
  console.log("  staff@jkts.test       JKT's Panwich kitchen staff");
  console.log("  owner@demo.test       Demo Bakery owner (onboarding)");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
