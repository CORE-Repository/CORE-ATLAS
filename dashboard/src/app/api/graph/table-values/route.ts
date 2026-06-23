import { NextRequest, NextResponse } from "next/server";
import { loadGraphTableColumnValues } from "@/lib/graphDataServer";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const name = params.get("name");
  const column = params.get("column");
  if (!name || !column) {
    return NextResponse.json(
      { error: "Missing name or column parameter" },
      { status: 400 },
    );
  }

  try {
    const filtersParam = params.get("filters");
    const columnFilters = filtersParam
      ? (JSON.parse(filtersParam) as Record<string, string[]>)
      : undefined;
    return NextResponse.json(
      loadGraphTableColumnValues(name, column, {
        query: params.get("query") ?? "",
        columnFilters,
      }),
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to load graph table column values",
      },
      { status: 500 },
    );
  }
}
