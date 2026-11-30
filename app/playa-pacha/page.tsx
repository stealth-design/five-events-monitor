import Dashboard from '../components/Dashboard';
import { getDashboardState } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export default async function PlayaPachaPage() {
  return <Dashboard initial={await getDashboardState('playapacha')} />;
}
