// Development only: the sneak-in party crash without the server (?guards=3). Nothing is saved or paid.
import { notFound } from "next/navigation";
import { SneakDemo } from "./SneakDemo";
export default async function Page({ searchParams }: { searchParams: Promise<{ guards?: string }> }) {
  if (process.env.NODE_ENV === "production") notFound();
  const q = await searchParams;
  return <SneakDemo guards={Math.min(5, Math.max(1, Number(q.guards ?? 3)))} />;
}
