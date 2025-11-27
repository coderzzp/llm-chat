import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

export async function GET() {
  const speechKey = process.env.AZURE_SPEECH_KEY;
  const speechRegion = process.env.AZURE_SPEECH_REGION;

  if (!speechKey || !speechRegion) {
    return NextResponse.json(
      { error: 'Azure Speech credentials not configured' },
      { status: 500 }
    );
  }

  try {
    // Generate temporary auth token (expires in 10 minutes)
    const headers = { 
      'Ocp-Apim-Subscription-Key': speechKey,
      'Content-Type': 'application/x-www-form-urlencoded'
    };
    const tokenUrl = `https://${speechRegion}.api.cognitive.microsoft.com/sts/v1.0/issueToken`;
    
    const response = await fetch(tokenUrl, {
      method: 'POST',
      headers: headers
    });

    if (!response.ok) {
      throw new Error('Failed to fetch token');
    }

    const token = await response.text();
    return NextResponse.json({ token, region: speechRegion });
  } catch (error) {
    console.error('Token fetch error:', error);
    return NextResponse.json({ error: 'Failed to get token' }, { status: 500 });
  }
}

