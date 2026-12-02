import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { useEffect, useState, type ReactNode } from "react";

type DataTableShellProps<T> = {
  rows: T[];
  children: (visibleRows: T[]) => ReactNode;
  header?: ReactNode;
  loading?: boolean;
  className?: string;
  footerExtra?: ReactNode;
  testId?: string;
  hasMore?: boolean;
};

export function DataTableShell<T>({ rows, children, header, loading = false, className, footerExtra, testId, hasMore = false }: DataTableShellProps<T>) {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(10);
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const start = page * pageSize;
  const visibleRows = rows.slice(start, start + pageSize);

  useEffect(() => setPage((current) => Math.min(current, pageCount - 1)), [pageCount]);

  return (
    <div className={cn("overflow-hidden rounded-xl border border-border bg-card", className)} data-testid={testId}>
      {header}
      {children(visibleRows)}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-card px-4 py-3 sm:px-5">
        <p className="text-xs text-muted-foreground"><span className="font-semibold tabular-nums text-foreground">{loading ? "—" : `${rows.length}${hasMore ? "+" : ""}`}</span> results</p>
        <div className="inline-flex items-center overflow-hidden rounded-lg border border-border bg-background divide-x divide-border">
          <Button type="button" variant="ghost" size="icon-sm" className="h-8 w-8 rounded-none text-muted-foreground hover:bg-muted" disabled={loading || page <= 0} aria-label="Previous page" onClick={() => setPage((p) => Math.max(0, p - 1))}><ChevronLeft className="size-4" /></Button>
          <Button type="button" variant="ghost" size="icon-sm" className="h-8 w-8 rounded-none text-muted-foreground hover:bg-muted" disabled={loading || page >= pageCount - 1} aria-label="Next page" onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}><ChevronRight className="size-4" /></Button>
        </div>
        <Select value={String(pageSize)} onValueChange={(v) => { setPageSize(Number(v)); setPage(0); }}>
          <SelectTrigger size="sm" className="h-8 w-28 rounded-lg border-border bg-background px-3 text-xs text-muted-foreground" aria-label="Rows per page"><SelectValue /> <span>/ page</span></SelectTrigger>
          <SelectContent>{[10, 25, 50, 100].map((size) => <SelectItem key={size} value={String(size)}>{size}</SelectItem>)}</SelectContent>
        </Select>
        {footerExtra}
      </div>
    </div>
  );
}
