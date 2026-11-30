// Development only: Dune Bash without the server (?level=12). Nothing is saved or paid.
import { notFound } from "next/navigation";
import { DuneDemo } from "./DuneDemo";
export default async function Page({ searchParams }: { searchParams: Promise<{ level?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const q = await searchParams;
  return <DuneDemo level={Math.max(1, Number(q.level ?? 1))} />;
}
