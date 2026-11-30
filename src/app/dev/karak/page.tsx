// Development only: Karak Rush without the server (?day=3). Nothing is saved or paid.
import { notFound } from "next/navigation";
import { KarakDemo } from "./KarakDemo";
export default async function Page({ searchParams }: { searchParams: Promise<{ day?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const q = await searchParams;
  return <KarakDemo day={Math.max(1, Number(q.day ?? 1))} />;
}
