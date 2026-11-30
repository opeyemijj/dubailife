// Development only: Gold Souk Match without the server (?level=12). Nothing is saved or paid.
import { notFound } from "next/navigation";
import { MatchDemo } from "./MatchDemo";
export default async function Page({ searchParams }: { searchParams: Promise<{ level?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const q = await searchParams;
  return <MatchDemo level={Math.max(1, Number(q.level ?? 1))} />;
}
