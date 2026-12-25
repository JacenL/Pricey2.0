import { notFound } from "next/navigation";
import PhoneCheck from "./phone-check";

export default function Page() {
  // The main address is open to everyone until the password door exists. The other addresses are behind Vercel's protection.
  if (process.env.VERCEL_ENV === "production") notFound();
  return <PhoneCheck />;
}
