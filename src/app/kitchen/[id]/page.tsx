// Kitchen Rush at a fast-food restaurant (/kitchen/kfc, /kitchen/mcd): src/components/kitchen3d/KitchenRush.tsx.
import { notFound } from "next/navigation";
import { KITCHEN_IDS } from "@/lib/kitchens";
import { KitchenPage } from "./KitchenPage";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!(KITCHEN_IDS as readonly string[]).includes(id)) notFound();
  return <KitchenPage id={id as (typeof KITCHEN_IDS)[number]} />;
}
