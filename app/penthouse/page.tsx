import Dashboard from '../components/Dashboard';
import { getDashboardState } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export default async function PenthousePage() {
  return <Dashboard initial={await getDashboardState('penthouse')} />;
}
