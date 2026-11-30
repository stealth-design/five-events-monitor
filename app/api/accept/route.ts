import { NextRequest, NextResponse } from 'next/server';
import { acceptEvent } from '@/lib/audit';
import { siteFrom } from '@/lib/sites';

export const dynamic = 'force-dynamic';

/** Accept one event's current state into the baseline. Body: { eventKey }, ?site=penthouse */
export async function POST(req: NextRequest) {
  try {
    const { eventKey } = (await req.json()) as { eventKey?: string };
    if (!eventKey) throw new Error('eventKey is required');
    await acceptEvent(siteFrom(req.nextUrl.searchParams.get('site')).id, eventKey);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
