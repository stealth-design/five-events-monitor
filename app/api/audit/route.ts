import { NextRequest, NextResponse } from 'next/server';
import { AuditBusyError, runAudit } from '@/lib/audit';
import { siteFrom } from '@/lib/sites';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Manual audit — the dashboard's "Run audit" button. ?site=penthouse (default: festive) */
export async function POST(req: NextRequest) {
  try {
    const run = await runAudit(siteFrom(req.nextUrl.searchParams.get('site')).id, 'manual');
    return NextResponse.json({ run }, { status: run.ok ? 200 : 502 });
  } catch (err) {
    if (err instanceof AuditBusyError) return NextResponse.json({ error: err.message }, { status: 409 });
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
