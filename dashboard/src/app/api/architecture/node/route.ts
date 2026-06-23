import { NextRequest, NextResponse } from "next/server";
import { loadNodePreview } from "@/lib/architecture";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const nodePath = request.nextUrl.searchParams.get("path");
  if (!nodePath) {
    return NextResponse.json({ error: "Missing path parameter" }, { status: 400 });
  }

  try {
    return NextResponse.json(loadNodePreview(nodePath));
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to load node preview",
      },
      { status: 500 },
    );
  }
}
