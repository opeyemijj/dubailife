// Development only: Kitchen Rush without the server (?k=kfc|mcd&level=5). Nothing is saved or paid.
import { notFound } from "next/navigation";
import { KitchenDemo } from "./KitchenDemo";
export default async function Page({ searchParams }: { searchParams: Promise<{ k?: string; level?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const q = await searchParams;
  return <KitchenDemo kitchen={q.k === "mcd" ? "mcd" : "kfc"} level={Math.max(1, Number(q.level ?? 1))} />;
}
