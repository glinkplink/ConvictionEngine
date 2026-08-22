import Dashboard from "@/components/Dashboard";
import { seedSnapshot } from "@/data/canonical";

export default function Home() {
  return <Dashboard initialSnapshot={seedSnapshot} />;
}
