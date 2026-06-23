import { NextResponse } from "next/server";
import { loadGraphNetwork } from "@/lib/graphDataServer";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(loadGraphNetwork());
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to load canonical graph network payload",
      },
      { status: 500 },
    );
  }
}
