// Development only: the help topics and tips, without signing in.
import { notFound } from "next/navigation";
import { HelpDemo } from "./HelpDemo";
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <HelpDemo />;
}
