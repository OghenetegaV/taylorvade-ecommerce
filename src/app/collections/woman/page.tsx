// src/app/collections/woman/page.tsx
// Shows the normal collection grid once any women's product is published;
// until then, a "Coming soon" page with an email signup. Checked on every
// request, so the page switches by itself the moment the first item goes live.
import { Suspense } from "react";
import CollectionPage from "@/components/CollectionPage";
import prisma from "@/lib/prisma";
import WomenComingSoon from "./WomenComingSoon";

export const metadata = { title: "Woman — Taylor Vade" };
export const dynamic = "force-dynamic";

export default async function WomanPage() {
  const count = await prisma.product
    .count({ where: { isPublished: true, genders: { has: "WOMEN" } } })
    .catch(() => 1); // if the check fails, fall back to the normal page

  if (count === 0) return <WomenComingSoon />;

  return (
    <Suspense>
      <CollectionPage title="Women" gender="WOMEN" />
    </Suspense>
  );
}
