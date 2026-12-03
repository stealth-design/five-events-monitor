import Dashboard from '../components/Dashboard';
import { getDashboardState } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export default async function PachaIconsPage() {
  return <Dashboard initial={await getDashboardState('pachaicons')} />;
}
