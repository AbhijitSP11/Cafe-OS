import { redirect } from "next/navigation";
import { getUser, isPlatformAdmin, getMemberships } from "@/lib/auth/context";

// Auth-gated: reads the session per request, so this segment renders on the server at request time.
export const instant = false;

export default async function Home() {
  const user = await getUser();
  if (!user) redirect("/login");
  if ((await getMemberships()).length > 0) redirect("/app");
  if (await isPlatformAdmin()) redirect("/admin");
  redirect("/no-access");
}
