import { NextRequest, NextResponse } from "next/server";
import { loadGraphTable } from "@/lib/graphDataServer";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const name = params.get("name");
  if (!name) {
    return NextResponse.json({ error: "Missing name parameter" }, { status: 400 });
  }

  try {
    const filtersParam = params.get("filters");
    const columnFilters = filtersParam
      ? (JSON.parse(filtersParam) as Record<string, string[]>)
      : undefined;
    return NextResponse.json(
      loadGraphTable(name, {
        page: Number(params.get("page") ?? "1"),
        pageSize: Number(params.get("pageSize") ?? "200"),
        query: params.get("query") ?? "",
        sortColumn: params.get("sortColumn"),
        sortDirection: params.get("sortDirection") === "desc" ? "desc" : "asc",
        columnFilters,
      }),
    );
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to load canonical graph table",
      },
      { status: 500 },
    );
  }
}
