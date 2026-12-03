import { NextResponse } from 'next/server';
import { AuditBusyError, compareAcrossSites } from '@/lib/audit';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** "Compare across sites" button: re-audits every site, then compares them. */
export async function POST() {
  try {
    return NextResponse.json(await compareAcrossSites());
  } catch (err) {
    if (err instanceof AuditBusyError) return NextResponse.json({ error: 'A comparison is already running — try again in a minute.' }, { status: 409 });
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
