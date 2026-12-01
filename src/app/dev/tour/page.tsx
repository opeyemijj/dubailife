// Development only: the walkthroughs (src/data/guide/tours.json) without signing in: the real map and phone, stand-ins
// for the buttons around them (same labels). /dev/tour?t=dubai|abu-dhabi|doha|home. Production builds answer 404.
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { TourDemo } from "./TourDemo";
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Suspense><TourDemo /></Suspense>;
}
