import { redirect } from "next/navigation";

// "/" has no content of its own. Middleware sends guests to /login; verified users land in Chat.
export default function RootPage(): never {
  redirect("/chat");
}
