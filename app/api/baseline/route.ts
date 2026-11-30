import { NextRequest, NextResponse } from 'next/server';
import { acceptLatestAsBaseline } from '@/lib/audit';
import { siteFrom } from '@/lib/sites';

export const dynamic = 'force-dynamic';

/** "Accept all" — the latest audit becomes the baseline. ?site=penthouse */
export async function POST(req: NextRequest) {
  try {
    const snap = await acceptLatestAsBaseline(siteFrom(req.nextUrl.searchParams.get('site')).id);
    return NextResponse.json({ ok: true, takenAt: snap.takenAt });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
}
