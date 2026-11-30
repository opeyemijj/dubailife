// Development only: Dubai Dice Board without the server. Nothing is saved or paid.
import { notFound } from "next/navigation";
import { DiceDemo } from "./DiceDemo";
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <DiceDemo />;
}
