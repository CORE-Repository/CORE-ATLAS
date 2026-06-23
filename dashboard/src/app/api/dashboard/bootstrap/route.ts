import { NextResponse } from "next/server";
import { loadGraphBootstrap } from "@/lib/graphDataServer";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(loadGraphBootstrap());
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to load canonical graph bootstrap payload",
      },
      { status: 500 },
    );
  }
}
