import { Suspense } from "react";
import { Loading } from "@/components/ui";
import TripScreen from "@/components/TripScreen";

export default function TripPage() {
  return (
    <Suspense fallback={<Loading />}>
      <TripScreen />
    </Suspense>
  );
}
