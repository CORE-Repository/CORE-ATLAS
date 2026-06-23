import { NextResponse } from "next/server";
import { loadOccupationStemSummaries } from "@/lib/graphDataServer";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(loadOccupationStemSummaries());
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to load occupation stem summaries",
      },
      { status: 500 },
    );
  }
}
