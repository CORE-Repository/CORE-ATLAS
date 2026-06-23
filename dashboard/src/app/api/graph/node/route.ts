import { NextRequest, NextResponse } from "next/server";
import { loadGraphNodeDetail } from "@/lib/graphDataServer";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing id parameter" }, { status: 400 });
  }

  try {
    return NextResponse.json(loadGraphNodeDetail(id));
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to load graph node detail",
      },
      { status: 500 },
    );
  }
}
