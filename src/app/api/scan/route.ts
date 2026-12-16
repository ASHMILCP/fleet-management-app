import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  normalizeScanResponse,
  SCAN_UNAVAILABLE_MESSAGE,
  ScanFormType,
  VALID_SCAN_FORM_TYPES,
} from '@/lib/scan';

export const runtime = 'nodejs';

const MAX_IMAGE_BASE64_LENGTH = 1_500_000; // ~1.1 MB max payload after client resize

const FORM_PROMPTS: Record<ScanFormType, string> = {
  fuel: [
    'Extract fuel pump receipt/bill fields into a single JSON object with these EXACT keys:',
    '{ "fuel_type": "CNG" or "PETROL" or null, "amount": number or null, "quantity": number or null, "station": string or null, "bill_no": string or null, "date": "YYYY-MM-DD" or null }',
    'Rules: amount is total ₹ paid; quantity is kg (CNG) or liters (Petrol); date must be YYYY-MM-DD if printed; missing fields must be null.',
  ].join('\n'),
  uber_summary: [
    'Extract Uber Driver app earnings/summary screenshot fields into a single JSON object with these EXACT keys:',
    '{ "earnings": number or null, "trips": integer or null, "cash_collected": number or null, "date": "YYYY-MM-DD" or null }',
    'Rules: earnings is total Uber earnings in ₹; trips is integer count of completed trips; cash_collected is cash collected from riders in ₹ (0 if explicitly 0, null if not shown); date must be YYYY-MM-DD if shown; missing fields must be null.',
  ].join('\n'),
  odometer: [
    'Read the vehicle dashboard odometer display (total KM driven, NOT trip A/B unless only total is unreadable) into a single JSON object with this EXACT key:',
    '{ "reading": number or null }',
    'Rules: return only the numeric km reading as a number (no units), or null if unreadable.',
  ].join('\n'),
  expense: [
    'Extract toll, parking, car wash, or small repair receipt fields into a single JSON object with these EXACT keys:',
    '{ "type": "TOLL" | "PARKING" | "CAR_WASH" | "SMALL_REPAIR" | "OTHER" | null, "amount": number or null, "bill_no": string or null, "date": "YYYY-MM-DD" or null }',
    'Rules: amount is numeric ₹; date is YYYY-MM-DD if visible; missing fields must be null.',
  ].join('\n'),
  service: [
    'Extract vehicle service bill / garage invoice / dashboard warning details into a single JSON object with these EXACT keys:',
    '{ "service_type": "PERIODIC_20K" | "OIL_FILTER" | "BRAKES_TIRES" | "REPAIR" | "TYRE" | "BATTERY" | "NOISE_PROBLEM" | "ACCIDENT" | "OTHER" | null, "odometer": number or null, "amount": number or null, "workshop": string or null, "bill_no": string or null, "date": "YYYY-MM-DD" or null, "notes": string or null }',
    'Rules: odometer and amount must be numbers; date YYYY-MM-DD if visible; notes brief 1-line summary of work/issue; missing fields must be null.',
  ].join('\n'),
  income: [
    'Extract trip/payment receipt or income summary fields into a single JSON object with these EXACT keys:',
    '{ "source": string or null, "amount": number or null, "reference_no": string or null, "date": "YYYY-MM-DD" or null }',
    'Rules: amount must be numeric ₹; date YYYY-MM-DD if visible; missing fields must be null.',
  ].join('\n'),
};

function parseGeminiJson(text: string): unknown {
  const cleaned = text
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

async function callGeminiFlash(params: {
  apiKey: string;
  model: string;
  prompt: string;
  imageBase64: string;
  mimeType: string;
}) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    params.model
  )}:generateContent?key=${encodeURIComponent(params.apiKey)}`;

  return fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: [
                'You are a strict receipt & vehicle meter data extractor for FleetPro (India, currency INR ₹).',
                'Return ONLY a valid JSON object matching the schema. Do not include commentary.',
                params.prompt,
              ].join('\n\n'),
            },
            {
              inlineData: {
                mimeType: params.mimeType,
                data: params.imageBase64,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        responseMimeType: 'application/json',
      },
    }),
  });
}

export async function POST(req: NextRequest) {
  // 1. Require authenticated active DRIVER or ADMIN session
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('id, role, status')
      .eq('id', user.id)
      .maybeSingle();

    if (profileError || !profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 403 });
    }
    if (profile.status && profile.status !== 'ACTIVE') {
      return NextResponse.json({ error: 'Account is deactivated' }, { status: 403 });
    }
    if (profile.role !== 'DRIVER' && profile.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Driver or Admin access required' }, { status: 403 });
    }

    // 2. Check server-side Gemini API key
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) {
      return NextResponse.json(
        { error: SCAN_UNAVAILABLE_MESSAGE, code: 'NO_API_KEY' },
        { status: 503 }
      );
    }

    // 3. Parse & validate request body
    const body = await req.json();
    const formType = body?.formType as ScanFormType;
    const rawBase64 = typeof body?.imageBase64 === 'string' ? body.imageBase64.trim() : '';
    const mimeType =
      typeof body?.mimeType === 'string' && body.mimeType.startsWith('image/')
        ? body.mimeType
        : 'image/jpeg';

    if (!VALID_SCAN_FORM_TYPES.includes(formType)) {
      return NextResponse.json({ error: 'Invalid formType' }, { status: 400 });
    }
    if (!rawBase64 || rawBase64.length > MAX_IMAGE_BASE64_LENGTH) {
      return NextResponse.json(
        { error: SCAN_UNAVAILABLE_MESSAGE, code: 'INVALID_IMAGE' },
        { status: 400 }
      );
    }

    const imageBase64 = rawBase64.includes(',') ? rawBase64.split(',')[1] : rawBase64;
    const configuredModel = (process.env.GEMINI_MODEL || '').trim();
    const candidateModels = Array.from(
      new Set([
        ...(configuredModel ? [configuredModel] : []),
        'gemini-3.5-flash-lite',
        'gemini-flash-latest',
        'gemini-3.8-flash',
      ])
    );
    const prompt = FORM_PROMPTS[formType];

    // 4. Call Google Gemini Flash (fall back across active free-tier Flash models on 404/429/5xx)
    let geminiRes: Response | null = null;
    for (const model of candidateModels) {
      try {
        const res = await callGeminiFlash({
          apiKey,
          model,
          prompt,
          imageBase64,
          mimeType,
        });
        geminiRes = res;
        if (res.ok) break;
        if (res.status !== 404 && res.status !== 429 && res.status < 500) break;
      } catch {
        // try next fallback model
      }
    }

    if (!geminiRes || !geminiRes.ok) {
      const status = geminiRes?.status === 429 ? 429 : 502;
      return NextResponse.json(
        { error: SCAN_UNAVAILABLE_MESSAGE, code: geminiRes?.status === 429 ? 'RATE_LIMIT' : 'UPSTREAM_ERROR' },
        { status }
      );
    }

    const payload = await geminiRes.json();
    const candidateText =
      payload?.candidates?.[0]?.content?.parts
        ?.map((p: { text?: string }) => p?.text || '')
        .join('') || '';

    if (!candidateText) {
      return NextResponse.json(
        { error: SCAN_UNAVAILABLE_MESSAGE, code: 'EMPTY_RESPONSE' },
        { status: 502 }
      );
    }

    const parsedJson = parseGeminiJson(candidateText);
    const data = normalizeScanResponse(formType, parsedJson);

    // Image is discarded immediately once JSON is extracted; only JSON text is returned
    return NextResponse.json({
      formType,
      data,
    });
  } catch {
    return NextResponse.json(
      { error: SCAN_UNAVAILABLE_MESSAGE, code: 'SCAN_FAILED' },
      { status: 500 }
    );
  }
}
