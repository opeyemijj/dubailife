// Your first job (the retention review, 2026-12-08): a shift at the Karak café, KFC or McDonald's. Open without an
// account: the shift is played here and kept on the device until they get their Emirates ID (sign up).
import type { Metadata } from "next";
import { FirstJob } from "./FirstJob";

export const metadata: Metadata = { title: "Get your first job · Dubai Life", description: "Work a shift at the Karak café, KFC or McDonald's. Free, no sign-up to start." };

export default function Page() {
  return <FirstJob />;
}
