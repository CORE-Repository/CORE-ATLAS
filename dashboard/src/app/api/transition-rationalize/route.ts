import { NextResponse } from "next/server";
import {
  buildRationalizePrompt,
  rationalizeRequestSchema,
  rationalizeResponseSchema,
} from "@/lib/transitionRationalize";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = rationalizeRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid payload", details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const apiKey =
    process.env.OPENAI_API_KEY ?? process.env.INDUSTRY50_OPENAI_API_KEY ?? "";
  if (!apiKey) {
    return NextResponse.json(
      {
        error:
          "Missing OPENAI_API_KEY or INDUSTRY50_OPENAI_API_KEY (set in dashboard .env.local or repo .env)",
      },
      { status: 503 },
    );
  }

  const baseUrl =
    process.env.TRANSITION_RATIONALIZE_BASE_URL ??
    process.env.INDUSTRY50_LLM_BASE_URL ??
    "https://api.openai.com/v1";
  const model =
    process.env.TRANSITION_RATIONALIZE_MODEL ??
    process.env.INDUSTRY50_LLM_MODEL ??
    "gpt-4o-mini";

  const prompt = buildRationalizePrompt(parsed.data);

  const completionRes = await fetch(`${baseUrl.replace(/\/$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content:
            "You are a concise labor-market and learning-path advisor. Output only valid JSON, no markdown.",
        },
        { role: "user", content: prompt },
      ],
    }),
  });

  if (!completionRes.ok) {
    const errText = await completionRes.text();
    return NextResponse.json(
      {
        error: `OpenAI error ${completionRes.status}`,
        detail: errText.slice(0, 2000),
      },
      { status: 502 },
    );
  }

  const completion = (await completionRes.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const raw = completion.choices?.[0]?.message?.content?.trim() ?? "";
  if (!raw) {
    return NextResponse.json({ error: "Empty model response" }, { status: 502 });
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return NextResponse.json(
      { error: "Model did not return JSON", raw: raw.slice(0, 1500) },
      { status: 502 },
    );
  }

  const out = rationalizeResponseSchema.safeParse(json);
  if (!out.success) {
    return NextResponse.json(
      {
        error: "Model JSON did not match schema",
        details: out.error.flatten(),
        raw: json,
      },
      { status: 502 },
    );
  }

  return NextResponse.json(out.data);
}
