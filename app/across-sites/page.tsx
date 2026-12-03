import Dashboard from '../components/Dashboard';
import { getDashboardState } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export default async function AcrossSitesPage() {
  return <Dashboard initial={await getDashboardState('cross')} />;
}
