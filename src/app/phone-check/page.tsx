import { notFound } from "next/navigation";
import PhoneCheck from "./phone-check";

export default function Page() {
  // A test tool, not part of the app. It works only on the addresses behind Vercel's own protection.
  if (process.env.VERCEL_ENV === "production") notFound();
  return <PhoneCheck />;
}
