import { NextResponse } from "next/server";
import { buildArchitectureGraph } from "@/lib/architecture";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json(buildArchitectureGraph());
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to build architecture graph",
      },
      { status: 500 },
    );
  }
}
