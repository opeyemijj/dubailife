// Kitchen Rush at a fast-food restaurant (/kitchen/kfc, /kitchen/mcd): src/components/counter/KitchenRush.tsx.
import { notFound } from "next/navigation";
import { KITCHEN_IDS } from "@/lib/kitchens";
import { KitchenPage } from "./KitchenPage";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ first?: string }> }) {
  const { id } = await params;
  const { first } = await searchParams;
  if (!(KITCHEN_IDS as readonly string[]).includes(id)) notFound();
  return <KitchenPage id={id as (typeof KITCHEN_IDS)[number]} first={first === "1"} />;
}
