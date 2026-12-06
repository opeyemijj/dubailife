import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SoloRace } from "@/components/racing/SoloRace";
import type { Sport } from "@/lib/autodrome";

// Racing on your own: practice, or race the computer (/race-solo/car|bike|horse|camel).
const SPORTS: Sport[] = ["car", "bike", "horse", "camel"];

export function generateStaticParams() {
  return SPORTS.map((sport) => ({ sport }));
}

export const metadata: Metadata = { title: "Race on your own", description: "Practise, or race the computer: cars, superbikes, horses and camels." };

export default async function Page({ params }: { params: Promise<{ sport: string }> }) {
  const { sport } = await params;
  if (!SPORTS.includes(sport as Sport)) notFound();
  return <SoloRace sport={sport as Sport} />;
}
