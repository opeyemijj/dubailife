// Development only: the Play tab without signing in (quests don't load).
import { notFound } from "next/navigation";
import { PlayDemo } from "./PlayDemo";
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <PlayDemo />;
}
