import Checklist from '../components/Checklist';
import { CHECKLISTS } from '@/lib/checklist';

export const metadata = { title: 'Events checklist' };

export default function ChecklistPage() {
  return <Checklist lists={CHECKLISTS} />;
}
