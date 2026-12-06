// Development only: racing on your own without signing in (?sport=car|bike|horse|camel). Production builds answer 404.
import { notFound } from "next/navigation";
import { SoloRace } from "@/components/racing/SoloRace";
import type { Sport } from "@/lib/autodrome";

export default async function Page({ searchParams }: { searchParams: Promise<{ sport?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const q = await searchParams;
  const sport = (["car", "bike", "horse", "camel"].includes(q.sport ?? "") ? q.sport : "car") as Sport;
  return <SoloRace sport={sport} demo />;
}
