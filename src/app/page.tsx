import { CheckerApp } from "@/components/CheckerApp";
import { missingKeys, REQUIRED_KEYS } from "@/lib/env";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const missing = missingKeys();
  return (
    <CheckerApp
      requiredKeys={REQUIRED_KEYS}
      missingKeyNames={missing.map((key) => key.name)}
    />
  );
}
