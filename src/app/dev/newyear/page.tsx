// Development only: the New Year Sky Show without the server (?city=doha, ?at=midnight for the countdown, ?at=open to
// play as if the event were on). Nothing is saved or paid.
import { notFound } from "next/navigation";
import { NewYearDemo } from "./NewYearDemo";
export default async function Page({ searchParams }: { searchParams: Promise<{ city?: string; at?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const q = await searchParams;
  const city = q.city === "doha" || q.city === "abu-dhabi" ? q.city : "dubai";
  return <NewYearDemo city={city} at={q.at === "midnight" || q.at === "open" ? q.at : undefined} />;
}
