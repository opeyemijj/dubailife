// Development only: Build the Burj without the server. Nothing is saved or paid.
import { notFound } from "next/navigation";
import { BurjDemo } from "./BurjDemo";
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <BurjDemo />;
}
