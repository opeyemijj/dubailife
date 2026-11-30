// Development only: walk the 3D Souk without the server (sample stalls and merchants). Nothing is saved or paid.
import { notFound } from "next/navigation";
import { SoukDemo } from "./SoukDemo";
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <SoukDemo />;
}
