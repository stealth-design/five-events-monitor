import { NextRequest, NextResponse } from 'next/server';
import { getDashboardState } from '@/lib/audit';
import { siteFrom } from '@/lib/sites';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  return NextResponse.json(await getDashboardState(siteFrom(req.nextUrl.searchParams.get('site')).id));
}
